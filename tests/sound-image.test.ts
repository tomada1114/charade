import { describe, expect, it } from "vitest";

import { trackLength } from "../src/audio/mix.js";
import { envelopeOf, spectrogram, windowCentre } from "../src/audio/spectrum.js";
import { RecordingContext } from "../src/check/recorder.js";
import {
  drawSoundImage,
  FLOOR_GREY,
  greyOf,
  sampleTrack,
  soundImageLayout,
  spectrogramRuns,
} from "../src/check/sound-image.js";
import { scene } from "../src/index.js";

/** A sine of `hz` at `amplitude`, `length` samples at 48 kHz. */
function sine(hz: number, amplitude: number, length: number): Float32Array {
  return Float32Array.from(
    { length },
    (_, i) => amplitude * Math.sin((2 * Math.PI * hz * i) / 48_000),
  );
}

describe("spectrogram", () => {
  it("is the −90 dB floor everywhere for silence, with nothing divided by zero", () => {
    const { columns } = spectrogram(new Float32Array(4800));
    // 4800 samples every 256: 19 windows of 513 bins.
    expect(columns).toHaveLength(19);
    for (const column of columns) {
      expect(column).toHaveLength(513);
      expect(column.every((level) => level === -90)).toBe(true);
    }
  });

  it("has one window for an empty track", () => {
    const { columns } = spectrogram(new Float32Array(0));
    expect(columns).toHaveLength(1);
    expect(columns[0]?.every((level) => level === -90)).toBe(true);
  });

  it("reads a full-scale sine at a bin's centre as 0 dB in that bin", () => {
    // 1500 Hz is bin 32 exactly (46.875 Hz a bin).
    const { columns } = spectrogram(sine(1500, 1, 4096));
    const middle = columns[4];
    expect(middle?.[32]).toBeCloseTo(0, 2);
    // A Hann window's neighbours are 6 dB down, and far bins at the floor.
    expect(middle?.[33]).toBeCloseTo(-6.02, 1);
    expect(middle?.[200]).toBe(-90);
  });

  it("reads a sine at half scale 6 dB down", () => {
    const { columns } = spectrogram(sine(1500, 0.5, 4096));
    expect(columns[4]?.[32]).toBeCloseTo(-6.02, 1);
  });

  it("never reads above 0 dB", () => {
    const { columns } = spectrogram(sine(1500, 2, 4096));
    expect(columns[4]?.[32]).toBe(0);
  });

  it("centres window k at (256 k + 512) / 48000 s", () => {
    expect(windowCentre(0)).toBeCloseTo(512 / 48_000, 12);
    expect(windowCentre(10)).toBeCloseTo(3072 / 48_000, 12);
  });
});

describe("envelopeOf", () => {
  it("gives each column the lowest and highest sample of its stretch", () => {
    const samples = Float32Array.from([0, 0.5, -0.25, 1, -1, 0.75]);
    const { min, max } = envelopeOf(samples, 3);
    expect([...min]).toEqual([0, -0.25, -1]);
    expect([...max]).toEqual([0.5, 1, 0.75]);
  });

  it("fills more columns than samples from the sample each starts on", () => {
    const { min, max } = envelopeOf(Float32Array.from([0.5, -0.5]), 4);
    expect([...min]).toEqual([0.5, 0.5, -0.5, -0.5]);
    expect([...max]).toEqual([0.5, 0.5, -0.5, -0.5]);
  });

  it("is zeros for an empty track", () => {
    const { min, max } = envelopeOf(new Float32Array(0), 2);
    expect([...min, ...max]).toEqual([0, 0, 0, 0]);
  });
});

describe("a sound image", () => {
  it("is 1568 px wide, two 280 px panels over a time axis", () => {
    expect(soundImageLayout()).toEqual({
      width: 1568,
      height: 628,
      left: 72,
      plotWidth: 1480,
      waveTop: 8,
      spectrumTop: 296,
      panelHeight: 280,
      axisTop: 576,
    });
  });

  it.each([
    { db: 0, grey: 0 },
    { db: -45, grey: 120 },
    { db: -90, grey: 240 },
    { db: -120, grey: 240 },
    { db: 3, grey: 0 },
  ])("draws $db dB in grey $grey", ({ db, grey }) => {
    expect(greyOf(db)).toBe(grey);
  });

  it("draws silence as the floor's grey over the whole panel, window by window", () => {
    const layout = soundImageLayout();
    const runs = spectrogramRuns(new Float32Array(4800), layout);
    expect(runs.every((run) => run.grey === FLOOR_GREY)).toBe(true);
    expect(runs.every((run) => run.height === layout.panelHeight)).toBe(true);
    expect(runs[0]?.x).toBe(layout.left);
    const last = runs.at(-1);
    expect((last?.x ?? 0) + (last?.width ?? 0)).toBe(layout.left + layout.plotWidth);
    // The runs tile the panel's width with no gap or overlap.
    const covered = runs.reduce((sum, run) => sum + run.width, 0);
    expect(covered).toBe(layout.plotWidth);
  });

  it("puts a 1500 Hz tone darkest at its row of the log axis", () => {
    const layout = soundImageLayout();
    const runs = spectrogramRuns(sine(1500, 0.5, 9600), layout);
    const darkest = runs.reduce((best, run) => (run.grey < best.grey ? run : best));
    // log(1500 / 50) / log(16000 / 50) of the way up from the bottom: row 113 of 280.
    const row = darkest.y - layout.spectrumTop;
    expect(row).toBeGreaterThanOrEqual(110);
    expect(row).toBeLessThanOrEqual(116);
    expect(darkest.grey).toBeLessThan(30);
  });

  it("mixes a sample scene from 0 to the end of its last frame", () => {
    const built = scene({ duration: 0.5 }, (stage) => {
      stage.sound("pop", { at: 0.1 });
    });
    // 0.5 s at 30 fps: frames 0 to 15, 16 frames long.
    expect(sampleTrack(built)).toHaveLength(trackLength(16, 30));
    expect(trackLength(16, 30)).toBe(25_600);
  });

  it.each([
    { seconds: 0.4, labels: ["0.00 s", "0.05 s", "0.40 s"] },
    { seconds: 2.5, labels: ["0.0 s", "0.5 s", "1.0 s", "2.5 s"] },
  ])("labels a $seconds s track's time axis at exact times", ({ seconds, labels }) => {
    const ctx = new RecordingContext();
    drawSoundImage(ctx, new Float32Array(Math.round(seconds * 48_000)), 30);
    const texts = ctx.log
      .filter(({ call }) => call === "fillText")
      .map(({ args }) => args[0]);
    for (const label of labels) {
      expect(texts).toContain(label);
    }
    expect(
      texts.filter((text) => typeof text === "string" && text.endsWith(" s")),
    ).toHaveLength(seconds === 0.4 ? 9 : 6);
  });

  it("draws a track on a recording context, and an empty one too", () => {
    const built = scene((stage) => {
      stage.sound("thud", { at: 0.1 });
    });
    const ctx = new RecordingContext();
    drawSoundImage(ctx, sampleTrack(built), 30);
    expect(ctx.log.length).toBeGreaterThan(1480);
    const empty = new RecordingContext();
    drawSoundImage(empty, new Float32Array(0), 30);
    expect(empty.log.some(({ call }) => call === "fillText")).toBe(true);
  });
});
