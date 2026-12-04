import { describe, expect, it } from "vitest";

import {
  NonFiniteSoundError,
  SoundArgumentRangeError,
  SynthContext,
} from "../src/audio/context.js";
import { decibels, peakOf, windowsOf } from "../src/audio/measure.js";
import {
  mixScene,
  samplesAt,
  soundCues,
  synthesizeCue,
  trackLength,
} from "../src/audio/mix.js";
import { encodeWav } from "../src/audio/wav.js";
import { builtinSounds, defineSound, scene, type SoundContext } from "../src/index.js";
import { randomSource } from "../src/timeline/random.js";

const random = (seed = 0): ReturnType<typeof randomSource> =>
  randomSource({ seed, row: 0, kind: "sound", name: "test", occurrence: 0 });

/** A fresh context of `samples` samples, and what `synth` rendered into it. */
function render(samples: number, synth: (s: SoundContext) => void): Float32Array {
  const context = new SynthContext(samples, random());
  synth(context);
  return context.buffer;
}

describe("sample times", () => {
  it.each([
    ["0 µs", 0, 0],
    ["10 µs, under half a sample", 10, 0],
    ["11 µs, over half a sample", 11, 1],
    ["1.2 s", 1_200_000, 57_600],
    ["one frame at 30 fps", 33_333, 1600],
  ])("puts %s on sample %i", (_label, micros, sample) => {
    expect(samplesAt(micros)).toBe(sample);
  });

  it.each([
    ["121 frames at 30 fps", 121, 30, 193_600],
    ["8 frames at 7 fps", 8, 7, 54_857],
    ["1 frame at 256 fps, a half up", 1, 256, 188],
    ["no frames", 0, 30, 0],
  ])("makes the track of %s as long as the video", (_label, frames, fps, length) => {
    expect(trackLength(frames, fps)).toBe(length);
  });
});

describe("WAV bytes", () => {
  it("writes a 44-byte header for mono 32-bit float at 48 kHz", () => {
    const bytes = encodeWav(Float32Array.of(0.5, -1));
    const view = new DataView(bytes.buffer);
    const text = (offset: number): string =>
      String.fromCharCode(...bytes.subarray(offset, offset + 4));
    expect(bytes.length).toBe(52);
    expect(text(0)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(44);
    expect(text(8)).toBe("WAVE");
    expect(text(12)).toBe("fmt ");
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(3);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(48_000);
    expect(view.getUint32(28, true)).toBe(192_000);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getUint16(34, true)).toBe(32);
    expect(text(36)).toBe("data");
    expect(view.getUint32(40, true)).toBe(8);
    expect(view.getFloat32(44, true)).toBe(0.5);
    expect(view.getFloat32(48, true)).toBe(-1);
  });

  it("writes an empty track as a header alone", () => {
    expect(encodeWav(new Float32Array(0)).length).toBe(44);
  });
});

describe("measuring", () => {
  it("finds the loudest sample and where it first is", () => {
    expect(peakOf(Float32Array.of(0.1, -0.75, 0.75))).toEqual({
      value: 0.75,
      index: 1,
    });
    expect(peakOf(new Float32Array(3))).toEqual({ value: 0, index: 0 });
  });

  it("gives full scale as 0 dBFS and silence as none", () => {
    expect(decibels(1)).toBe(0);
    expect(decibels(0.1)).toBeCloseTo(-20, 10);
    expect(decibels(0)).toBeNull();
  });

  it("measures each 10 ms window, the last one shorter", () => {
    const samples = new Float32Array(960 + 2);
    samples.fill(0.5, 0, 480);
    samples[960] = 1;
    samples[961] = -1;
    const { rms, crossings } = windowsOf(samples);
    expect(rms).toEqual([0.5, 0, 1]);
    expect(crossings).toEqual([0, 0, 1]);
  });
});

describe("the synthesis calls", () => {
  it("holds a tone at its gain and fades it out over its release", () => {
    const samples = render(4800, (s) => {
      s.tone({ wave: "square", from: 100 });
    });
    expect(peakOf(samples).value).toBe(0.5);
    expect(samples[0]).toBe(0);
    expect(samples[4799]).toBe(0);
  });

  it("starts a call at its at and ends it after its duration", () => {
    const samples = render(4800, (s) => {
      s.tone({ wave: "sine", from: 440, at: 0.01, duration: 0.02 });
    });
    expect(peakOf(samples.subarray(0, 480)).value).toBe(0);
    expect(peakOf(samples.subarray(480, 1440)).value).toBeGreaterThan(0.4);
    expect(peakOf(samples.subarray(1440)).value).toBe(0);
  });

  it("lasts attack plus decay when it decays to silence", () => {
    const samples = render(4800, (s) => {
      s.noise({ attack: 0.002, decay: 0.008 });
    });
    expect(peakOf(samples.subarray(480)).value).toBe(0);
    expect(peakOf(samples.subarray(0, 480)).value).toBeGreaterThan(0);
  });

  it("holds noise without a decay to the end of the sound", () => {
    const samples = render(4800, (s) => {
      s.noise({ color: "pink", lowpass: 2000, highpass: 100 });
    });
    expect(peakOf(samples.subarray(4000, 4500)).value).toBeGreaterThan(0);
  });

  it("ignores the tone-only envelope options when noise is given them", () => {
    const plain = render(4800, (s) => {
      s.noise({ decay: 0.05 });
    });
    const widened = render(4800, (s) => {
      s.noise({ decay: 0.05, sustain: 1, release: 0.05 } as never);
    });
    expect(widened).toEqual(plain);
  });

  it("strikes partials at the sound's start and keeps them under their gain", () => {
    const samples = render(48_000, (s) => {
      s.partials({ base: 440, ratios: [1, 2.76], decays: [1, 0.5], gain: 0.4 });
    });
    expect(samples[0]).toBe(0);
    expect(peakOf(samples).value).toBeLessThanOrEqual(0.4);
    expect(peakOf(samples).value).toBeGreaterThan(0.3);
  });

  it("ignores a start and attack given to partials", () => {
    const options = { base: 440, ratios: [1], decays: [0.5] };
    const plain = render(4800, (s) => {
      s.partials(options);
    });
    const widened = render(4800, (s) => {
      s.partials({ ...options, at: 0.05, attack: 0.05 } as never);
    });
    expect(widened).toEqual(plain);
  });

  it("glides a tone exponentially and wobbles it with vibrato", () => {
    const samples = render(4800, (s) => {
      s.tone({
        wave: "triangle",
        from: 200,
        to: 800,
        curve: "exponential",
        vibrato: { rate: 6, depth: 0.1 },
      });
      s.tone({ wave: "saw", from: 300, gain: 0.1 });
    });
    expect(peakOf(samples).value).toBeGreaterThan(0.4);
  });

  it("draws different noise from different seeds and the same from one", () => {
    const noise = (seed: number): Float32Array => {
      const context = new SynthContext(480, random(seed));
      context.noise({});
      return context.buffer;
    };
    expect(noise(1)).toEqual(noise(1));
    expect(noise(1)).not.toEqual(noise(2));
  });

  it("draws a second noise call apart from the first", () => {
    const twice = render(480, (s) => {
      s.noise({ gain: 1 });
      s.noise({ gain: 1 });
    });
    const once = render(480, (s) => {
      s.noise({ gain: 1 });
    });
    expect(twice).not.toEqual(once.map((value) => value * 2));
  });

  const call = (synth: (s: SoundContext) => void): unknown => {
    try {
      render(480, synth);
    } catch (error) {
      return error;
    }
    return undefined;
  };

  it.each([
    [
      "a tone without a wave",
      (s: SoundContext) => s.tone({ from: 440 } as never),
      "tone",
      "wave",
    ],
    [
      "an unknown wave",
      (s: SoundContext) => s.tone({ wave: "pulse", from: 440 } as never),
      "tone",
      "wave",
    ],
    [
      "a frequency at Nyquist",
      (s: SoundContext) => s.tone({ wave: "sine", from: 24_000 }),
      "tone",
      "from",
    ],
    [
      "a frequency of 0",
      (s: SoundContext) => s.tone({ wave: "sine", from: 440, to: 0 }),
      "tone",
      "to",
    ],
    [
      "an unknown curve",
      (s: SoundContext) => s.tone({ wave: "sine", from: 1, curve: "log" } as never),
      "tone",
      "curve",
    ],
    [
      "a negative at",
      (s: SoundContext) => s.tone({ wave: "sine", from: 1, at: -1 }),
      "tone",
      "at",
    ],
    [
      "a sustain over 1",
      (s: SoundContext) => s.tone({ wave: "sine", from: 1, sustain: 2 }),
      "tone",
      "sustain",
    ],
    ["a gain over 2", (s: SoundContext) => s.noise({ gain: 3 }), "noise", "gain"],
    [
      "an unknown colour",
      (s: SoundContext) => s.noise({ color: "brown" } as never),
      "noise",
      "color",
    ],
    [
      "a vibrato that is not an object",
      (s: SoundContext) => s.tone({ wave: "sine", from: 1, vibrato: 1 } as never),
      "tone",
      "vibrato",
    ],
    [
      "a negative vibrato rate",
      (s: SoundContext) =>
        s.tone({ wave: "sine", from: 1, vibrato: { rate: -1, depth: 0 } }),
      "tone",
      "vibrato.rate",
    ],
    [
      "a vibrato depth of 1",
      (s: SoundContext) =>
        s.tone({ wave: "sine", from: 1, vibrato: { rate: 1, depth: 1 } }),
      "tone",
      "vibrato.depth",
    ],
    [
      "options that are not an object",
      (s: SoundContext) => s.noise(null as never),
      "noise",
      "options",
    ],
    [
      "ratios that are not a list",
      (s: SoundContext) => s.partials({ base: 1, ratios: 1, decays: [1] } as never),
      "partials",
      "ratios",
    ],
    [
      "lists of different lengths",
      (s: SoundContext) => s.partials({ base: 1, ratios: [1, 2], decays: [1] }),
      "partials",
      "decays",
    ],
    [
      "no partials",
      (s: SoundContext) => s.partials({ base: 1, ratios: [], decays: [] }),
      "partials",
      "decays",
    ],
    [
      "a partial at Nyquist",
      (s: SoundContext) => s.partials({ base: 12_000, ratios: [1, 2], decays: [1, 1] }),
      "partials",
      "ratios[1]",
    ],
    [
      "a decay of 0",
      (s: SoundContext) => s.partials({ base: 1, ratios: [1], decays: [0] }),
      "partials",
      "decays[0]",
    ],
  ])("rejects %s as out of range", (_label, synth, member, argument) => {
    const error = call(synth);
    expect(error).toBeInstanceOf(SoundArgumentRangeError);
    expect(error).toMatchObject({
      code: "ERR_SCENE_SOUND_OUT_OF_RANGE",
      call: member,
      argument,
    });
  });

  it.each([
    [
      "NaN",
      (s: SoundContext) => s.tone({ wave: "sine", from: Number.NaN }),
      "tone",
      "from",
    ],
    [
      "an infinite duration",
      (s: SoundContext) => s.noise({ duration: Infinity }),
      "noise",
      "duration",
    ],
    ["a string", (s: SoundContext) => s.noise({ gain: "1" } as never), "noise", "gain"],
    [
      "a NaN ratio",
      (s: SoundContext) => s.partials({ base: 1, ratios: [Number.NaN], decays: [1] }),
      "partials",
      "ratios[0]",
    ],
    [
      "a NaN vibrato depth",
      (s: SoundContext) =>
        s.tone({ wave: "sine", from: 1, vibrato: { rate: 1, depth: Number.NaN } }),
      "tone",
      "vibrato.depth",
    ],
  ])("rejects %s as not finite", (_label, synth, member, argument) => {
    const error = call(synth);
    expect(error).toBeInstanceOf(NonFiniteSoundError);
    expect(error).toMatchObject({
      code: "ERR_SCENE_NON_FINITE_SOUND",
      call: member,
      argument,
    });
  });
});

describe("cues and the mix", () => {
  it("synthesises a sound the same way every time", () => {
    const built = scene({ duration: 2 }, (stage) => {
      stage.sound("whoosh", { at: 0.5 });
      stage.sound("sparkle", { at: 1 });
    });
    const once = mixScene(built.timeline, 61);
    expect(mixScene(built.timeline, 61)).toEqual(once);
    expect(once.length).toBe(96_000 + 1600);
  });

  it("plays a sound from the sample its start falls on, at its volume", () => {
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound("pop", { at: 0.5, volume: 0.5 });
    });
    const [cue] = soundCues(built.timeline);
    if (cue === undefined) throw new Error("no cue");
    const alone = synthesizeCue(cue, built.timeline.seed);
    const track = mixScene(built.timeline, 31);
    expect(peakOf(track.subarray(0, 24_000)).value).toBe(0);
    expect(track[24_000 + 100]).toBeCloseTo((alone[100] ?? 0) * 0.5, 7);
  });

  // #113 REQ-002
  it("records the whoosh of a throw at volume 0 and mixes silence there", () => {
    const thrown = (volume?: number): ReturnType<typeof scene> =>
      scene({ duration: 2 }, (stage) => {
        const ball = stage.prop("ball");
        stage.actor().do("throw", volume === undefined ? { ball } : { ball, volume });
      });
    const muted = thrown(0);
    const [cue] = soundCues(muted.timeline);
    expect(cue).toMatchObject({ name: "whoosh", start: 619_000, volume: 0 });
    const track = mixScene(muted.timeline, 61);
    // The whoosh plays from sample 0.619 × 48 000 = 29 712 for 0.3 s.
    expect(peakOf(track.subarray(29_712, 29_712 + 14_400)).value).toBe(0);
    const loud = mixScene(thrown().timeline, 61);
    expect(peakOf(loud.subarray(29_712, 29_712 + 14_400)).value).toBeGreaterThan(0.1);
  });

  it("mixes a throw at volume 0.5 at half the amplitude, 6 dB lower", () => {
    const thrown = (volume: number): Float32Array =>
      mixScene(
        scene({ duration: 2 }, (stage) => {
          const ball = stage.prop("ball");
          stage.actor().do("throw", { ball, volume });
        }).timeline,
        61,
      );
    const full = peakOf(thrown(1)).value;
    expect(peakOf(thrown(0.5)).value).toBeCloseTo(full / 2, 7);
  });

  it("cuts a sound at its duration with a 10 ms fade to the cut", () => {
    const built = scene({ duration: 2 }, (stage) => {
      stage.sound("ding", { duration: 0.1 });
    });
    const [cue] = soundCues(built.timeline);
    if (cue === undefined) throw new Error("no cue");
    const samples = synthesizeCue(cue, 0);
    expect(samples.length).toBe(4800);
    expect(Math.abs(samples[4799] ?? 1)).toBeLessThanOrEqual(1 / 480);
    expect(peakOf(samples.subarray(0, 4320)).value).toBeGreaterThan(0.1);
  });

  it("drops what plays past the end of the track", () => {
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound("ding", { at: 1 });
    });
    expect(mixScene(built.timeline, 31).length).toBe(48_000 + 1600);
  });

  it("leaves out a sound whose definition cannot be found", () => {
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound("pop");
    });
    const row = built.timeline.rows[0];
    const track = row?.tracks[0];
    if (track === undefined) throw new Error("no track");
    const broken = (data: unknown): typeof built.timeline => ({
      ...built.timeline,
      rows: [{ tracks: [{ ...track, segments: [{ start: 0, end: 80_000, data }] }] }],
    });
    const segment = track.segments[0];
    const data = segment?.data as Record<string, unknown>;
    expect(soundCues(broken(data))).toHaveLength(1);
    expect(soundCues(broken({ ...data, name: "hum" }))).toEqual([]);
    expect(
      soundCues(broken({ ...data, definition: { $omitted: "function" } })),
    ).toEqual([]);
    expect(soundCues(broken({ ...data, kind: "prop" }))).toEqual([]);
    expect(soundCues(broken({ ...data, volume: Number.NaN }))).toEqual([]);
    expect(soundCues(broken({ ...data, params: null }))).toEqual([]);
    expect(soundCues(broken(null))).toEqual([]);
  });

  it("uses the segment's span when a definition's length throws after the build", () => {
    let calls = 0;
    const flaky = defineSound({
      name: "flaky",
      description: "Silent, with a length that throws after its first call.",
      length: () => {
        calls += 1;
        if (calls > 1) throw new Error("no");
        return 0.1;
      },
      synthesize() {
        // silent
      },
    });
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound(flaky);
    });
    expect(soundCues(built.timeline)[0]?.length).toBe(100_000);
  });

  // REQ-003 and the headroom every built-in keeps.
  it.each(Object.keys(builtinSounds))(
    "keeps %s under -6 dBFS at any seed, row or occurrence",
    (name) => {
      const built = scene({ duration: 2, rows: 2 }, (stage) => {
        for (const index of [0, 1]) {
          stage.row(index).sound(name as never, { at: 0 });
          stage.row(index).sound(name as never, { at: 1 });
        }
      });
      for (const seed of [0, 1, 7, 12_345]) {
        for (const cue of soundCues(built.timeline)) {
          expect(peakOf(synthesizeCue(cue, seed)).value).toBeLessThanOrEqual(0.501);
        }
      }
    },
  );
});
