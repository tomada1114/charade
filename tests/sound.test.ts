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
  defineAction,
  defineEffect,
  defineSound,
  InvalidDefinitionError,
  type Moment,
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
        nearest: ["ding", "boing"],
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

/** The sound segments of row `row`, as `[id, start, end, volume]`. */
function soundsOf(built: Scene, row = 0): [string, number, number, unknown][] {
  return (built.timeline.rows[row]?.tracks ?? [])
    .filter((track) => track.kind === "sound")
    .flatMap((track) =>
      track.segments.map(
        (segment) =>
          [
            `row${String(row)}/sound/${track.name}/${String(track.occurrence)}`,
            segment.start,
            segment.end ?? Infinity,
            (segment.data as { readonly volume?: unknown }).volume,
          ] as [string, number, number, unknown],
      ),
    );
}

/** A sine at its loudest from its start: 0.5, −6 dBFS, for 0.2 s. */
const tone = defineSound({
  name: "tone",
  description: "A steady sine at -6 dBFS, made for a test.",
  length: () => 0.2,
  synthesize(s) {
    s.tone({ wave: "sine", from: 440, attack: 0.001, gain: 0.5 });
  },
});

describe("the sounds an action makes (#113)", () => {
  // REQ-001
  it("records throw's whoosh on the actor's row, starting on the span's release", () => {
    let span: Span<"release"> | undefined;
    const built = scene((stage) => {
      const ball = stage.prop("ball");
      span = stage.actor().do("throw", { ball });
    });
    expect(built.findings).toEqual([]);
    // The default throw: a 0.45 s wind-up, then 0.65 of a 0.26 s whip.
    expect(span?.marks.release).toBe(0.619);
    expect(soundsOf(built)).toEqual([[WHOOSH, 619_000, 919_000, 1]]);
    const track = built.timeline.rows[0]?.tracks.find((t) => t.kind === "sound");
    expect(track?.segments[0]?.data).toEqual({
      kind: "sound",
      name: "whoosh",
      definition: null,
      params: { speed: 1 },
      volume: 1,
    });
  });

  it("starts a throw's whoosh on its release wherever the throw starts", () => {
    let span: Span<"release"> | undefined;
    const built = scene((stage) => {
      const ball = stage.prop("ball");
      span = stage.actor().do("throw", { ball, at: 1.3, mood: "focused" });
    });
    const release = span?.marks.release ?? Number.NaN;
    expect(soundsOf(built)[0]?.[1]).toBe(Math.round(release * 1e6));
    expect(soundsOf(built)[0]?.[1]).toBe(2_269_000);
  });

  // Boundary: recording happens when the call is recorded.
  it("records the whoosh of a throw cut before its release at the release", () => {
    const built = scene((stage) => {
      const ball = stage.prop("ball");
      const actor = stage.actor();
      actor.do("throw", { ball });
      // A full-body pose: all fourteen angles, from 0.3 s.
      actor.pose(
        {
          pelvis: 0,
          spine: 0,
          chest: 0,
          neck: 0,
          shoulderL: 0,
          shoulderR: 0,
          elbowL: 0,
          elbowR: 0,
          hipL: 0,
          hipR: 0,
          kneeL: 0,
          kneeR: 0,
          ankleL: 0,
          ankleR: 0,
        },
        { at: 0.3 },
      );
    });
    expect(built.findings).toEqual([]);
    expect(soundsOf(built)).toEqual([[WHOOSH, 619_000, 919_000, 1]]);
  });

  it.each([
    ["0.5", 0.5],
    ["0", 0],
    ["2", 2],
  ])("multiplies a.do's volume of %s into the sound's", (_label, volume) => {
    const built = scene((stage) => {
      const ball = stage.prop("ball");
      stage.actor().do("throw", { ball, volume });
    });
    expect(built.findings).toEqual([]);
    expect(soundsOf(built)[0]?.[3]).toBe(volume);
  });

  it("lists a muted throw's whoosh in the cue list as silent", () => {
    const built = scene((stage) => {
      const ball = stage.prop("ball");
      stage.actor().do("throw", { ball, volume: 0 });
    });
    const { sounds } = checkScene(built);
    expect(sounds).toEqual([
      expect.objectContaining({ id: WHOOSH, start: 0.619, peakDb: null }),
    ]);
  });

  // Boundary: multiplied, not clamped.
  it("multiplies 2 by a sound's own 1.5 into 3, and check reports the clipping", () => {
    const shout = defineAction({
      name: "shout",
      description: "Plays a loud tone.",
      build(clip) {
        clip.sound(tone, { at: 0.1, volume: 1.5 });
        clip.wait(0.5);
      },
    });
    const built = scene((stage) => {
      stage.actor().do(shout, { volume: 2 });
    });
    expect(built.findings).toEqual([]);
    expect(soundsOf(built, 0)).toEqual([["row0/sound/tone/0", 100_000, 300_000, 3]]);
    expect(checkScene(built).findings).toEqual([
      expect.objectContaining({ code: "ERR_CHECK_SOUND_CLIPS", severity: "warning" }),
    ]);
  });

  it("counts clip.sound's at from the action's start and returns the span in its time", () => {
    let local: Span | undefined;
    const knock = defineAction({
      name: "knock",
      description: "Knocks once.",
      build(clip) {
        clip.wait(0.5);
        local = clip.sound("thud", { at: 0.25, duration: 0.1 });
      },
    });
    const built = scene((stage) => {
      stage.actor().do(knock, { at: 1 });
    });
    expect(local).toEqual({ start: 0.25, end: 0.35, duration: 0.1, marks: {} });
    expect(soundsOf(built)).toEqual([["row0/sound/thud/0", 1_250_000, 1_350_000, 1]]);
  });

  it("starts a clip sound without at on the action's start", () => {
    const tap = defineAction({
      name: "tap",
      description: "Taps.",
      build(clip) {
        clip.wait(0.2);
        clip.sound("pop");
      },
    });
    const built = scene((stage) => {
      const actor = stage.actor();
      actor.wait(0.7);
      actor.do(tap);
    });
    expect(soundsOf(built)[0]?.[1]).toBe(700_000);
  });

  it("moves no cursor, and lengthens the scene past the action's end", () => {
    let next: Span | undefined;
    const ring = defineAction({
      name: "ring",
      description: "Rings a bell.",
      build(clip) {
        clip.sound("ding");
        clip.wait(0.2);
      },
    });
    const built = scene((stage) => {
      const actor = stage.actor();
      actor.do(ring);
      next = actor.wait(0.1);
    });
    expect(next?.start).toBe(0.2);
    // The ding is 1.2 s long, past the wait.
    expect(lastFrameOf(built.timeline)).toBe(36);
  });

  it.each([
    ["3", 3, "ERR_SCENE_OUT_OF_RANGE", 2],
    ["-1", -1, "ERR_SCENE_OUT_OF_RANGE", 0],
    ["NaN", Number.NaN, "ERR_SCENE_OUT_OF_RANGE", 1],
    ['"loud"', "loud", "ERR_SCENE_INVALID_VALUE", 1],
  ])("reports a.do's volume of %s and uses %s", (_label, volume, code, used) => {
    const built = scene((stage) => {
      const ball = stage.prop("ball");
      stage.actor().do("throw", { ball, volume } as never);
    });
    expect(built.findings).toEqual([
      expect.objectContaining({ code, row: 0, target: "row0/actor/actor/0" }),
    ]);
    expect(soundsOf(built)[0]?.[3]).toBe(used);
  });

  it("reports a clip sound that is unknown, and records the rest of the action", () => {
    const hum = defineAction({
      name: "hum",
      description: "Hums.",
      build(clip) {
        (clip as unknown as { sound(name: string): Span }).sound("wosh");
        clip.wait(0.5);
      },
    });
    const built = scene((stage) => {
      stage.actor().do(hum);
    });
    expect(built.findings).toEqual([
      expect.objectContaining({ code: "ERR_SCENE_UNKNOWN_SOUND", nearest: ["whoosh"] }),
    ]);
    expect(lastFrameOf(built.timeline)).toBe(15);
  });

  it("plays a sound of another row's actor on that actor's row", () => {
    const built = scene({ rows: 2 }, (stage) => {
      const ball = stage.row(1).prop("ball");
      stage.row(1).actor().do("throw", { ball });
    });
    expect(soundsOf(built, 0)).toEqual([]);
    expect(soundsOf(built, 1)).toEqual([["row1/sound/whoosh/0", 619_000, 919_000, 1]]);
  });

  it("throws when a clip sound is played after the scene returned", () => {
    let kept: { sound(name: string): Span } | undefined;
    const keep = defineAction({
      name: "keep",
      description: "Keeps its clip.",
      build(clip) {
        kept = clip as unknown as { sound(name: string): Span };
        clip.wait(0.1);
      },
    });
    scene((stage) => {
      stage.actor().do(keep);
    });
    expect(() => kept?.sound("pop")).toThrow(
      expect.objectContaining({ code: "ERR_SCENE_CLOSED" }),
    );
  });
});

describe("the sounds an effect makes (#113)", () => {
  // REQ-003
  it.each([
    ["impact", "thud", 300_000],
    ["speedLines", "whoosh", 300_000],
    ["sparkle", "sparkle", 460_000],
  ])("starts %s's %s at the effect's at", (effect, sound, length) => {
    const built = scene({ duration: 3 }, (stage) => {
      (stage as unknown as { effect(name: string, options: object): Span }).effect(
        effect,
        { at: 2, duration: 0.4 },
      );
    });
    expect(built.findings).toEqual([]);
    expect(soundsOf(built)).toEqual([
      [`row0/sound/${sound}/0`, 2_000_000, 2_000_000 + length, 1],
    ]);
  });

  it("records impact's thud at volume 0 when the effect asks for it, silent in the cue list", () => {
    const built = scene({ duration: 3 }, (stage) => {
      stage.effect("impact", { at: 2, volume: 0 });
    });
    expect(built.findings).toEqual([]);
    expect(soundsOf(built)).toEqual([["row0/sound/thud/0", 2_000_000, 2_300_000, 0]]);
    expect(checkScene(built).sounds).toEqual([
      expect.objectContaining({ start: 2, peakDb: null }),
    ]);
  });

  // Boundary: once, not once per period.
  it("makes one sparkle sound at the start of a sparkle open-ended over 10 s", () => {
    const built = scene({ duration: 10 }, (stage) => {
      stage.effect("sparkle", { on: stage.actor() });
    });
    expect(built.findings).toEqual([]);
    expect(soundsOf(built)).toEqual([["row0/sound/sparkle/0", 0, 460_000, 1]]);
  });

  it("runs sounds once with the effect's params and its start, duration and progress 0", () => {
    const moments: Moment[] = [];
    const params: unknown[] = [];
    const flash = defineEffect({
      name: "flash",
      description: "Flashes.",
      params: { size: { type: "number", default: 1, doc: "How big." } },
      draw: () => undefined,
      sounds(clip, resolved, moment) {
        moments.push(moment);
        params.push(resolved);
        clip.sound("pop");
      },
    });
    const built = scene({ duration: 3 }, (stage) => {
      stage.effect(flash, { at: 1, duration: 0.5, size: 2 });
      stage.effect(flash, { at: 1.5 });
    });
    expect(built.findings).toEqual([]);
    expect(params).toEqual([{ size: 2 }, { size: 1 }]);
    expect(
      moments.map(({ time, duration, progress }) => [time, duration, progress]),
    ).toEqual([
      [1, 0.5, 0],
      [1.5, Infinity, 0],
    ]);
    expect(moments[0]?.random.float(0)).not.toBe(moments[1]?.random.float(0));
    expect(soundsOf(built).map(([id, start]) => [id, start])).toEqual([
      ["row0/sound/pop/0", 1_000_000],
      ["row0/sound/pop/1", 1_500_000],
    ]);
  });

  it("records a sound at an open-ended effect's end as nothing, without a finding", () => {
    let span: Span | undefined;
    const tail = defineEffect({
      name: "tail",
      description: "A sound at its end.",
      draw: () => undefined,
      sounds(clip, _params, { duration }) {
        span = clip.sound("pop", { at: duration });
      },
    });
    const open = scene({ duration: 2 }, (stage) => {
      stage.effect(tail, { at: 1 });
    });
    expect(open.findings).toEqual([]);
    expect(soundsOf(open)).toEqual([]);
    expect(span?.start).toBe(Infinity);
    const bounded = scene({ duration: 2 }, (stage) => {
      stage.effect(tail, { at: 1, duration: 0.5 });
    });
    expect(bounded.findings).toEqual([]);
    expect(soundsOf(bounded)).toEqual([["row0/sound/pop/0", 1_500_000, 1_580_000, 1]]);
  });

  it("multiplies row.effect's volume into the sounds its sounds method plays", () => {
    const pair = defineEffect({
      name: "pair",
      description: "Two pops.",
      draw: () => undefined,
      sounds(clip) {
        clip.sound("pop", { volume: 0.5 });
        clip.sound("pop", { at: 0.1, volume: 2 });
      },
    });
    const built = scene({ duration: 1 }, (stage) => {
      stage.effect(pair, { volume: 1.5 });
    });
    expect(soundsOf(built).map(([, , , volume]) => volume)).toEqual([0.75, 3]);
  });

  it("reports row.effect's volume out of range and clamps it", () => {
    const built = scene({ duration: 3 }, (stage) => {
      stage.effect("impact", { at: 1, volume: 5 });
    });
    expect(built.findings).toEqual([
      expect.objectContaining({
        code: "ERR_SCENE_OUT_OF_RANGE",
        target: "row0/effect/impact/0",
        measured: { value: 5, min: 0, max: 2 },
      }),
    ]);
    expect(soundsOf(built)[0]?.[3]).toBe(2);
  });

  it("leaves an effect without sounds silent", () => {
    // Every built-in effect makes a sound since #114, so this one is a user's.
    const glow = defineEffect({
      name: "glow",
      description: "Glows without a sound.",
      draw: () => undefined,
    });
    const built = scene({ duration: 1 }, (stage) => {
      stage.effect(glow, { on: stage.actor() });
    });
    expect(soundsOf(built)).toEqual([]);
  });
});

describe("a scene of built-ins that make sound, written with names", () => {
  it("serialises without the lossy marker and plays the same mix after parsing", () => {
    const built = scene({ duration: 4 }, (stage) => {
      const ball = stage.prop("ball");
      const actor = stage.actor();
      actor.do("walk", { footsteps: true });
      actor.do("throw", { ball, from: 0.9, to: { x: 1.1, y: 0 } });
      stage.effect("impact", { at: 3 });
      stage.effect("sparkle", { on: actor });
    });
    const text = serializeTimeline(built.timeline);
    expect(text.startsWith('{"version":1,"lossy":false,')).toBe(true);
    const parsed = parseTimeline(text);
    if (!parsed.ok) {
      throw new Error(parsed.reason);
    }
    expect(mixScene(parsed.document.timeline, 121)).toEqual(
      mixScene(built.timeline, 121),
    );
    expect(
      soundCues(built.timeline)
        .map((cue) => cue.name)
        .sort(),
    ).toEqual(["sparkle", "step", "step", "step", "step", "thud", "whoosh"]);
  });
});

describe("the eight sounds of #114", () => {
  // REQ-003
  it.each(["slideUp", "slideDown"] as const)(
    "records %s with length 2 as a segment of 2 s",
    (name) => {
      const built = scene({ duration: 3 }, (stage) => {
        stage.sound(name, { at: 0.5, length: 2 });
      });
      expect(built.findings).toEqual([]);
      expect(soundsOf(built)).toEqual([
        [`row0/sound/${name}/0`, 500_000, 2_500_000, 1],
      ]);
    },
  );

  it("records slideDown at 2 with length 1.2 from 2.000 to 3.200 s", () => {
    const built = scene({ duration: 4 }, (stage) => {
      stage.sound("slideDown", { at: 2, length: 1.2 });
    });
    expect(soundsOf(built)).toEqual([
      ["row0/sound/slideDown/0", 2_000_000, 3_200_000, 1],
    ]);
  });

  // Boundary: length is the sound's own parameter, so duration still cuts it short.
  it("cuts slideUp with length 2 at a duration of 0.5 s", () => {
    const built = scene({ duration: 3 }, (stage) => {
      stage.sound("slideUp", { length: 2, duration: 0.5 });
    });
    expect(built.findings).toEqual([]);
    expect(soundsOf(built)).toEqual([["row0/sound/slideUp/0", 0, 500_000, 1]]);
    expect(built.timeline.rows[0]?.tracks[0]?.segments[0]?.data).toMatchObject({
      params: { length: 2, pitch: 1 },
    });
  });

  it("reports a length past 2 s as out of range and plays 2 s", () => {
    const built = scene({ duration: 3 }, (stage) => {
      stage.sound("slideDown", { length: 5 });
    });
    expect(built.findings).toEqual([
      expect.objectContaining({ code: "ERR_SCENE_OUT_OF_RANGE" }),
    ]);
    expect(soundsOf(built)).toEqual([["row0/sound/slideDown/0", 0, 2_000_000, 1]]);
  });

  // REQ-004
  it("starts a drip at the start of a sweat effect", () => {
    const built = scene({ duration: 3 }, (stage) => {
      stage.effect("sweat", { on: stage.actor(), at: 1.5, duration: 1 });
    });
    expect(built.findings).toEqual([]);
    expect(soundsOf(built)).toEqual([["row0/sound/drip/0", 1_500_000, 1_600_000, 1]]);
  });

  it("makes one drip at the start of a sweat open-ended over 10 s", () => {
    const built = scene({ duration: 10 }, (stage) => {
      stage.effect("sweat", { on: stage.actor() });
    });
    expect(built.findings).toEqual([]);
    expect(soundsOf(built)).toEqual([["row0/sound/drip/0", 0, 100_000, 1]]);
  });
});
