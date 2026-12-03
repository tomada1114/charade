import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { mixScene, soundCues } from "../src/audio/mix.js";
import { checkScene, lastFrameOf } from "../src/check/check.js";
import { describeState, formatState } from "../src/check/describe.js";
import { installReadWatch } from "../src/check/reads.js";
import { RecordingContext } from "../src/check/recorder.js";
import { formatSounds } from "../src/check/sounds.js";
import { drawFrame } from "../src/draw/frame.js";
import { watchGlobals } from "../src/export/watch.js";
import {
  defineSound,
  InvalidDefinitionError,
  ReservedParameterError,
  type Scene,
  scene,
  type SoundContext,
  type NoParams,
  type SoundDefinition,
  type Span,
  type Stage,
} from "../src/index.js";
import { parseTimeline, serializeTimeline } from "../src/timeline/json.js";

const WHOOSH = "row0/sound/whoosh/0";

/** A silent sound of `seconds`, whose synthesize runs `body`. */
function silent(
  name: string,
  seconds: number,
  body: (s: SoundContext) => void = () => undefined,
): SoundDefinition<NoParams> {
  return defineSound({
    name,
    description: "A sound made for a test.",
    length: () => seconds,
    synthesize: body,
  });
}

describe("row.sound", () => {
  // REQ-001
  it("records a built-in on a sound track from its at for its length", () => {
    let span: Span | undefined;
    const built = scene({ duration: 2 }, (stage) => {
      span = stage.sound("whoosh", { at: 1.2 });
    });
    expect(built.findings).toEqual([]);
    const [track] = built.timeline.rows[0]?.tracks ?? [];
    expect(track).toMatchObject({ kind: "sound", name: "whoosh", occurrence: 0 });
    expect(track?.segments).toEqual([
      {
        start: 1_200_000,
        end: 1_500_000,
        data: {
          kind: "sound",
          name: "whoosh",
          definition: null,
          params: { speed: 1 },
          volume: 1,
        },
      },
    ]);
    expect(span).toMatchObject({ start: 1.2, end: 1.5 });
    expect(soundCues(built.timeline).map((cue) => cue.id)).toEqual([WHOOSH]);
  });

  it("numbers a second sound of one name on one row as occurrence 1", () => {
    const built = scene({ duration: 2 }, (stage) => {
      stage.sound("pop");
      stage.sound("pop", { at: 1 });
    });
    expect(soundCues(built.timeline).map((cue) => cue.id)).toEqual([
      "row0/sound/pop/0",
      "row0/sound/pop/1",
    ]);
  });

  it("keeps a sound passed as a definition on its segment", () => {
    const beep = silent("beep", 0.25);
    const built = scene({ duration: 1 }, (stage) => {
      stage.row(0).sound(beep, { at: 0.5 });
    });
    const segment = built.timeline.rows[0]?.tracks[0]?.segments[0];
    expect(segment).toMatchObject({ start: 500_000, end: 750_000 });
    expect((segment?.data as { definition: unknown }).definition).toBe(beep);
  });

  it("resolves a sound's parameters into its length", () => {
    const built = scene({ duration: 2 }, (stage) => {
      stage.sound("whoosh", { speed: 2 });
    });
    expect(built.timeline.rows[0]?.tracks[0]?.segments[0]).toMatchObject({
      start: 0,
      end: 150_000,
    });
  });

  it("cuts a sound at a duration shorter than its length", () => {
    const built = scene({ duration: 2 }, (stage) => {
      stage.sound("ding", { at: 0.5, duration: 0.25 });
    });
    expect(built.timeline.rows[0]?.tracks[0]?.segments[0]).toMatchObject({
      start: 500_000,
      end: 750_000,
    });
  });

  it("never plays a sound past its length, whatever duration says", () => {
    const built = scene({ duration: 2 }, (stage) => {
      stage.sound("pop", { duration: 1 });
    });
    expect(built.timeline.rows[0]?.tracks[0]?.segments[0]?.end).toBe(80_000);
  });

  // REQ-002
  it("lengthens a scene without a duration to the end of its last sound", () => {
    const built = scene((stage) => {
      stage.actor().pose({ spine: 0.2 }, { duration: 1 });
      stage.sound("pop", { at: 1 });
    });
    expect(lastFrameOf(built.timeline)).toBe(33);
  });

  it("does not lengthen a scene whose duration is given", () => {
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound("ding", { at: 0.5 });
    });
    expect(lastFrameOf(built.timeline)).toBe(30);
  });

  it("makes a scene of a sound alone as long as the sound", () => {
    const built = scene((stage) => {
      stage.sound("ding");
    });
    expect(lastFrameOf(built.timeline)).toBe(36);
  });

  it("does not move an actor's cursor", () => {
    let span: Span | undefined;
    scene((stage) => {
      const actor = stage.actor();
      stage.sound("ding");
      span = actor.wait(0.5);
    });
    expect(span?.start).toBe(0);
  });

  it.each([
    ["0", 0, 0],
    ["2", 2, 2],
    ["0.25", 0.25, 0.25],
  ])("records a volume of %s as given", (_label, volume, recorded) => {
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound("pop", { volume });
    });
    expect(built.findings).toEqual([]);
    expect(soundCues(built.timeline)[0]?.volume).toBe(recorded);
  });

  it.each([
    ["3", 3, 2],
    ["-1", -1, 0],
  ])("clamps a volume of %s into 0 to 2 with a finding", (_label, volume, used) => {
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound("pop", { volume });
    });
    expect(built.findings).toEqual([
      expect.objectContaining({
        code: "ERR_SCENE_OUT_OF_RANGE",
        row: 0,
        target: "row0/sound/pop/0",
        measured: { value: volume, min: 0, max: 2 },
      }),
    ]);
    expect(soundCues(built.timeline)[0]?.volume).toBe(used);
  });

  it.each([
    ["a string", "loud", "ERR_SCENE_INVALID_VALUE"],
    ["NaN", Number.NaN, "ERR_SCENE_OUT_OF_RANGE"],
    ["an infinity", Infinity, "ERR_SCENE_OUT_OF_RANGE"],
  ])("uses volume 1 for %s with a finding", (_label, volume, code) => {
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound("pop", { volume: volume as number });
    });
    expect(built.findings.map((finding) => finding.code)).toEqual([code]);
    expect(soundCues(built.timeline)[0]?.volume).toBe(1);
  });

  it.each([
    ["0", 0],
    ["under one sample", 0.00001],
  ])(
    "plays the whole sound for a duration of %s, with a finding",
    (_label, duration) => {
      const built = scene({ duration: 1 }, (stage) => {
        stage.sound("pop", { duration });
      });
      expect(built.findings.map((finding) => finding.code)).toEqual([
        "ERR_SCENE_OUT_OF_RANGE",
      ]);
      expect(built.timeline.rows[0]?.tracks[0]?.segments[0]?.end).toBe(80_000);
    },
  );

  it("reports an unknown built-in with the nearest names and records nothing", () => {
    const built = scene({ duration: 1 }, (stage) => {
      (stage.sound as unknown as (name: string) => Span)("dong");
    });
    expect(built.findings).toEqual([
      expect.objectContaining({
        code: "ERR_SCENE_UNKNOWN_SOUND",
        row: 0,
        nearest: ["ding"],
      }),
    ]);
    expect(built.timeline.rows[0]?.tracks).toEqual([]);
  });

  it("reports an unknown option with the nearest names", () => {
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound("pop", { volumes: 1 } as never);
    });
    expect(built.findings).toEqual([
      expect.objectContaining({
        code: "ERR_SCENE_UNKNOWN_OPTION",
        nearest: ["volume"],
      }),
    ]);
  });

  it.each([
    ["0", 0],
    ["NaN", Number.NaN],
    ["a string", "long"],
    ["under one sample", 0.00001],
  ])("does not play a sound whose length is %s", (_label, length) => {
    const odd = defineSound({
      name: "odd",
      description: "A sound with no usable length.",
      length: () => length as number,
      synthesize: () => undefined,
    });
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound(odd);
    });
    expect(built.findings).toEqual([
      expect.objectContaining({
        code: "ERR_SCENE_OUT_OF_RANGE",
        target: "row0/sound/odd/0",
      }),
    ]);
    expect(built.timeline.rows[0]?.tracks).toEqual([]);
  });

  it("does not play a sound whose length throws, with a finding", () => {
    const odd = defineSound({
      name: "odd",
      description: "A sound whose length throws.",
      length: () => {
        throw new Error("no length");
      },
      synthesize: () => undefined,
    });
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound(odd);
    });
    expect(built.findings).toEqual([
      expect.objectContaining({
        code: "ERR_SCENE_SOUND_FAILED",
        target: "row0/sound/odd/0",
      }),
    ]);
    expect(built.timeline.rows[0]?.tracks).toEqual([]);
  });

  it("asks for a row on a scene with more than one", () => {
    const built = scene({ duration: 1, rows: 2 }, (stage) => {
      stage.sound("pop");
      stage.row(1).sound("pop");
    });
    expect(built.findings.map((finding) => finding.code)).toEqual([
      "ERR_SCENE_ROW_REQUIRED",
    ]);
    expect(soundCues(built.timeline).map((cue) => cue.id)).toEqual([
      "row0/sound/pop/0",
      "row1/sound/pop/0",
    ]);
  });
});

describe("defineSound", () => {
  it("reserves volume as a parameter name", () => {
    const define = (): unknown =>
      defineSound({
        name: "loud",
        description: "A sound with a parameter named like an option.",
        params: { volume: { type: "number", default: 1, doc: "How loud." } },
        length: () => 1,
        synthesize: () => undefined,
      });
    expect(define).toThrow(ReservedParameterError);
    try {
      define();
    } catch (error) {
      expect(error).toMatchObject({
        code: "ERR_DEFINE_RESERVED_PARAMETER",
        kind: "sound",
      });
    }
  });

  it.each([
    ["without a length", undefined, "length"],
    ["with a length that is a number", 1, "length"],
  ])("rejects a sound %s", (_label, length, path) => {
    const define = (): unknown =>
      defineSound({
        name: "bare",
        description: "A sound with no length function.",
        length,
        synthesize: () => undefined,
      } as never);
    expect(define).toThrow(InvalidDefinitionError);
    try {
      define();
    } catch (error) {
      expect(error).toMatchObject({ kind: "sound", path });
    }
  });

  it("rejects a sound without synthesize", () => {
    const define = (): unknown =>
      defineSound({
        name: "mute",
        description: "A sound with nothing to play.",
        length: () => 1,
      } as never);
    expect(define).toThrow(InvalidDefinitionError);
  });
});

describe("what a sound leaves alone", () => {
  it("draws every frame and describes every row as it does without the sound", () => {
    const play = (withSound: boolean): Scene =>
      scene({ duration: 1, fps: 10 }, (stage) => {
        stage.actor().pose({ shoulderR: 1 }, { duration: 1 });
        stage.label("hello", { duration: 1 });
        if (withSound) {
          stage.sound("whoosh", { at: 0.2 });
        }
      });
    const plain = play(false);
    const loud = play(true);
    const log = (built: Scene, frame: number): unknown => {
      const ctx = new RecordingContext();
      drawFrame(ctx, built, frame);
      return ctx.log;
    };
    for (let frame = 0; frame <= 10; frame += 1) {
      expect(log(loud, frame)).toEqual(log(plain, frame));
      // Only the sound lines differ; the rows' items are the same.
      expect(describeState(loud, frame).rows).toEqual(describeState(plain, frame).rows);
    }
    expect(checkScene(loud).findings).toEqual(checkScene(plain).findings);
  });
});

describe("the state description's sounds", () => {
  /** A whoosh from 0.9 to 1.2 s at 30 fps: frames 27 to 35. */
  const whooshing = scene({ duration: 2 }, (stage) => {
    stage.actor().wait(2);
    stage.sound("whoosh", { at: 0.9 });
  });

  // REQ-004
  it("marks the sound started on the frame its start falls in", () => {
    const state = describeState(whooshing, 27);
    expect(state.sounds).toEqual([
      {
        id: WHOOSH,
        name: "whoosh",
        start: 0.9,
        end: 1.2,
        startedThisFrame: true,
      },
    ]);
    expect(formatState(state)).toContain(
      `\n  sound ${WHOOSH} whoosh 0.900–1.200 s (started this frame)\n`,
    );
  });

  it.each([
    { label: "the frame before it starts", frame: 26, lines: [] },
    {
      label: "a later frame it still sounds in",
      frame: 35,
      lines: [`  sound ${WHOOSH} whoosh 0.900–1.200 s`],
    },
    { label: "the frame its end falls on", frame: 36, lines: [] },
  ])("describes $label", ({ frame, lines }) => {
    const text = formatState(describeState(whooshing, frame));
    expect(text.split("\n").filter((line) => line.startsWith("  sound "))).toEqual(
      lines,
    );
  });

  it("gives a sound shorter than a frame a line on the frame it starts in", () => {
    const blip = silent("blip", 0.005);
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound(blip, { at: 0.91 });
    });
    // 0.91 s at 30 fps is inside frame 27, [0.9, 0.9333…).
    expect(describeState(built, 27).sounds).toEqual([
      {
        id: "row0/sound/blip/0",
        name: "blip",
        start: 0.91,
        end: 0.915,
        startedThisFrame: true,
      },
    ]);
    expect(describeState(built, 26).sounds).toEqual([]);
    expect(describeState(built, 28).sounds).toEqual([]);
    expect(formatState(describeState(built, 27))).toBe(
      "state at 0.9 s (frame 27)\nrow 0\n  sound row0/sound/blip/0 blip 0.910–0.915 s (started this frame)\n",
    );
  });

  it("starts a sound on the frame boundary in that frame, not the one before", () => {
    const built = scene({ duration: 1, fps: 10 }, (stage) => {
      stage.sound("pop", { at: 0.3 });
    });
    expect(describeState(built, 2).sounds).toEqual([]);
    expect(describeState(built, 3).sounds[0]?.startedThisFrame).toBe(true);
  });

  it("lists each sound under its own row, after the row's items", () => {
    const built = scene({ duration: 2, rows: 2 }, (stage) => {
      stage.row(0).actor().wait(2);
      stage.row(1).sound("thud", { at: 0 });
      stage.row(0).sound("ding", { at: 0 });
    });
    const text = formatState(describeState(built, 0));
    expect(text).toMatch(
      /^state at 0 s \(frame 0\)\nrow 0\n {2}actor .+\n.+\n.+\n {2}sound row0\/sound\/ding\/0 ding 0\.000–1\.200 s \(started this frame\)\nrow 1\n {2}sound row1\/sound\/thud\/0 thud 0\.000–0\.300 s \(started this frame\)\n$/,
    );
  });

  it("gives each sound exactly id, name, start, end and startedThisFrame", () => {
    const [sound] = describeState(whooshing, 30).sounds;
    expect(Object.keys(sound ?? {}).sort()).toEqual([
      "end",
      "id",
      "name",
      "start",
      "startedThisFrame",
    ]);
  });
});

describe("the timeline's JSON form", () => {
  it("round-trips a built-in by name, losslessly, to the same mix", () => {
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound("sparkle", { at: 0.2, volume: 0.5, count: 5 });
    });
    const text = serializeTimeline(built.timeline);
    const parsed = parseTimeline(text);
    if (!parsed.ok) throw new Error("did not parse");
    expect(parsed.document.lossy).toBe(false);
    expect(mixScene(parsed.document.timeline, 31)).toEqual(
      mixScene(built.timeline, 31),
    );
  });

  it("marks a sound passed as a definition lossy, and plays nothing after parsing", () => {
    const beep = silent("beep", 0.25, (s) => {
      s.tone({ wave: "sine", from: 440 });
    });
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound(beep);
    });
    const parsed = parseTimeline(serializeTimeline(built.timeline));
    if (!parsed.ok) throw new Error("did not parse");
    expect(parsed.document.lossy).toBe(true);
    expect(soundCues(parsed.document.timeline)).toEqual([]);
  });
});

describe("checking sounds", () => {
  it("lists each sound with its start, frames and peak", () => {
    const built = scene({ duration: 2 }, (stage) => {
      stage.sound("whoosh", { at: 1.2 });
      stage.sound("pop", { at: 0.1, volume: 0 });
    });
    const { sounds, findings } = checkScene(built);
    expect(findings).toEqual([]);
    expect(sounds).toEqual([
      {
        id: "row0/sound/pop/0",
        name: "pop",
        start: 0.1,
        end: 0.18,
        startFrame: 3,
        endFrame: 5,
        peakDb: null,
      },
      {
        id: WHOOSH,
        name: "whoosh",
        start: 1.2,
        end: 1.5,
        startFrame: 36,
        endFrame: 44,
        peakDb: expect.any(Number) as number,
      },
    ]);
    const whoosh = sounds[1]?.peakDb ?? 0;
    expect(whoosh).toBeLessThan(-6);
    expect(whoosh).toBeGreaterThan(-20);
    expect(Math.round(whoosh * 10)).toBe(whoosh * 10);
  });

  it("prints the cue list as one line per sound", () => {
    const built = scene({ duration: 2 }, (stage) => {
      stage.sound("whoosh", { at: 1.2 });
      stage.sound("pop", { at: 0.1, volume: 0 });
    });
    const text = formatSounds(checkScene(built).sounds);
    expect(text).toMatch(
      /^sounds:\n {2}0\.100 s {2}frame 3 {2}♪ pop {2}row0\/sound\/pop\/0 {2}0\.080 s {2}silent\n {2}1\.200 s {2}frame 36 {2}♪ whoosh {2}row0\/sound\/whoosh\/0 {2}0\.300 s {2}peak -\d+\.\d dBFS\n$/u,
    );
  });

  it("prints nothing for a scene without sounds", () => {
    const built = scene({ duration: 1 }, (stage) => {
      stage.actor();
    });
    expect(checkScene(built).sounds).toEqual([]);
    expect(formatSounds([])).toBe("");
  });

  // REQ-004
  it("warns when the mix clips, naming the loudest 10 ms window", () => {
    const built = scene({ duration: 2 }, (stage) => {
      stage.sound("ding", { at: 0.5, volume: 2 });
      stage.sound("ding", { at: 0.5, volume: 2 });
    });
    const { findings } = checkScene(built);
    expect(findings).toHaveLength(1);
    const [finding] = findings;
    expect(finding).toMatchObject({
      code: "ERR_CHECK_SOUND_CLIPS",
      severity: "warning",
    });
    const [from, to] = finding?.time ?? [0, 0];
    expect(from).toBeGreaterThanOrEqual(0.5);
    expect(from).toBeLessThan(0.6);
    expect(to - from).toBeCloseTo(0.01, 9);
    expect(finding?.frames?.[0]).toBe(Math.floor(from * 30));
    expect(finding?.measured?.["peakDb"]).toBeGreaterThan(0);
  });

  it("does not warn at full scale or below", () => {
    const full = defineSound({
      name: "full",
      description: "A square wave at exactly full scale.",
      length: () => 0.1,
      synthesize(s) {
        s.tone({ wave: "square", from: 100, gain: 1 });
      },
    });
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound(full);
    });
    const { findings, sounds } = checkScene(built);
    expect(findings).toEqual([]);
    expect(sounds[0]?.peakDb).toBe(0);
  });

  it("reports a peak just over full scale as above 0 dBFS", () => {
    // 1.005 is +0.043 dBFS, which rounds to the nearest tenth as 0.0.
    const over = defineSound({
      name: "over",
      description: "A square wave a hair over full scale.",
      length: () => 0.1,
      synthesize(s) {
        s.tone({ wave: "square", from: 100, gain: 1.005 });
      },
    });
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound(over);
    });
    const [finding] = checkScene(built).findings;
    expect(finding?.code).toBe("ERR_CHECK_SOUND_CLIPS");
    expect(finding?.measured?.["peakDb"]).toBe(0.1);
  });

  it("reports a sound that throws, leaves it out and keeps the rest", () => {
    const broken = silent("broken", 0.1, (s) => {
      s.tone({ wave: "sine", from: -1 });
    });
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound(broken);
      stage.sound("pop", { at: 0.5 });
    });
    const { findings, sounds } = checkScene(built);
    expect(findings).toEqual([
      expect.objectContaining({
        code: "ERR_SCENE_SOUND_FAILED",
        severity: "error",
        row: 0,
        target: "row0/sound/broken/0",
      }),
    ]);
    expect(sounds.map((sound) => sound.id)).toEqual(["row0/sound/pop/0"]);
  });

  it.each([
    ["a thrown string", "no"],
    ["a thrown error", new Error("no")],
  ])("reports %s from a sound", (_label, thrown) => {
    const broken = silent("broken", 0.1, () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- a sound may throw anything
      throw thrown;
    });
    const built = scene({ duration: 1 }, (stage) => {
      stage.sound(broken);
    });
    expect(checkScene(built).findings.map((finding) => finding.code)).toEqual([
      "ERR_SCENE_SOUND_FAILED",
    ]);
  });
});

describe("clock and random reads in a sound", () => {
  let previous: ReturnType<typeof installReadWatch>;
  beforeEach(() => {
    previous = installReadWatch(watchGlobals);
  });
  afterEach(() => {
    installReadWatch(previous);
  });

  // REQ-007
  it.each([
    ["Math.random", () => Math.random(), "ERR_CHECK_UNSEEDED_RANDOM"],
    ["Date.now", () => Date.now(), "ERR_CHECK_CLOCK_READ"],
    ["performance.now", () => performance.now(), "ERR_CHECK_CLOCK_READ"],
  ])("names the sound that reads %s, once", (_label, read, code) => {
    const reading = silent("reading", 0.1, (s) => {
      s.tone({ wave: "sine", from: 440, gain: read() * 0 });
      read();
    });
    const built = scene({ duration: 1 }, (stage: Stage) => {
      stage.sound(reading);
    });
    const { findings } = checkScene(built);
    expect(findings).toEqual([
      expect.objectContaining({
        code,
        severity: "error",
        row: 0,
        target: "row0/sound/reading/0",
      }),
    ]);
  });
});
