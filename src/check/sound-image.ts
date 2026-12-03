import { SAMPLE_RATE } from "../audio/context.js";
import { mixScene } from "../audio/mix.js";
import {
  BIN_HZ,
  envelopeOf,
  SPECTRUM_FLOOR_DB,
  SPECTRUM_HOP,
  SPECTRUM_WINDOW,
  spectrogram,
} from "../audio/spectrum.js";
import type { DrawingContext } from "../draw/context.js";
import { INK, PAPER } from "../draw/figure.js";
import type { Scene } from "../scene/scene.js";
import { lastFrameOf } from "./check.js";
import { SHEET_EDGE } from "./sheet.js";

/** The lowest and highest frequency a spectrogram shows, in Hz, on a log axis. */
export const SPECTRUM_LOW_HZ = 50;
export const SPECTRUM_HIGH_HZ = 16_000;

/** The grey of the floor, −90 dB: a light grey, so a silent panel still reads as one. */
export const FLOOR_GREY = 240;

const PAD = 8;
const GUTTER = 72;
const PANEL_HEIGHT = 280;
const AXIS_HEIGHT = 52;
const FONT = "16px sans-serif";
const SMALL_FONT = "13px sans-serif";
const GUIDE = "#c8c8c8";
/** −6 dBFS, the peak a built-in keeps to at default params. */
const HEADROOM = 10 ** (-6 / 20);

/** Where each part of a sound image goes, in image pixels. */
export interface SoundImageLayout {
  readonly width: number;
  readonly height: number;
  /** The plot area's left edge and width, shared by both panels and the axis. */
  readonly left: number;
  readonly plotWidth: number;
  readonly waveTop: number;
  readonly spectrumTop: number;
  readonly panelHeight: number;
  readonly axisTop: number;
}

/** The layout of every sound image: {@link SHEET_EDGE} wide, two panels and an axis. */
export function soundImageLayout(): SoundImageLayout {
  const waveTop = PAD;
  const spectrumTop = waveTop + PANEL_HEIGHT + PAD;
  const axisTop = spectrumTop + PANEL_HEIGHT;
  return {
    width: SHEET_EDGE,
    height: axisTop + AXIS_HEIGHT,
    left: GUTTER,
    plotWidth: SHEET_EDGE - GUTTER - PAD * 2,
    waveTop,
    spectrumTop,
    panelHeight: PANEL_HEIGHT,
    axisTop,
  };
}

/** The mix of a sample scene, from 0 to the end of its last frame. */
export function sampleTrack(built: Scene): Float32Array {
  return mixScene(built.timeline, (lastFrameOf(built.timeline) ?? 0) + 1);
}

/** One run of equal grey in a spectrogram panel, in image pixels. */
export interface GreyRun {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** 0 (black, 0 dB) to {@link FLOOR_GREY} (−90 dB and below). */
  readonly grey: number;
}

/** The grey a level in dB is drawn in: louder is darker. */
export function greyOf(db: number): number {
  const clamped = Math.min(0, Math.max(SPECTRUM_FLOOR_DB, db));
  return Math.round((FLOOR_GREY * clamped) / SPECTRUM_FLOOR_DB) + 0;
}

/** The frequency at the centre of panel row `y` of `height`, top 16 kHz, bottom 50 Hz. */
function frequencyAt(y: number, height: number): number {
  const fraction = 1 - (y + 0.5) / height;
  return SPECTRUM_LOW_HZ * (SPECTRUM_HIGH_HZ / SPECTRUM_LOW_HZ) ** fraction;
}

/** The panel row a frequency falls in. */
function rowOf(hz: number, height: number): number {
  const fraction =
    Math.log(hz / SPECTRUM_LOW_HZ) / Math.log(SPECTRUM_HIGH_HZ / SPECTRUM_LOW_HZ);
  return (1 - fraction) * height;
}

/**
 * The spectrogram panel as runs of equal grey: each window spans the columns nearest
 * its centre, each row's level is interpolated between the two bins around its
 * frequency, and neighbouring rows of one grey are one run.
 */
export function spectrogramRuns(
  samples: Float32Array,
  layout: SoundImageLayout,
): GreyRun[] {
  const { columns } = spectrogram(samples);
  const { left, plotWidth, spectrumTop, panelHeight } = layout;
  const seconds = Math.max(samples.length, 1) / SAMPLE_RATE;
  const xOf = (time: number): number =>
    Math.round(left + (Math.max(0, Math.min(seconds, time)) / seconds) * plotWidth);
  const greys: number[][] = columns.map((column) =>
    Array.from({ length: panelHeight }, (_, y) => {
      const position = frequencyAt(y, panelHeight) / BIN_HZ;
      const low = Math.floor(position);
      const part = position - low;
      const db =
        (column[low] ?? SPECTRUM_FLOOR_DB) * (1 - part) +
        (column[low + 1] ?? SPECTRUM_FLOOR_DB) * part;
      return greyOf(db);
    }),
  );
  const runs: GreyRun[] = [];
  greys.forEach((rows, k) => {
    // Window k spans from halfway after the previous centre to halfway before the next.
    const centre = (k * SPECTRUM_HOP + SPECTRUM_WINDOW / 2) / SAMPLE_RATE;
    const half = SPECTRUM_HOP / 2 / SAMPLE_RATE;
    const x0 = k === 0 ? left : xOf(centre - half);
    const x1 = k === greys.length - 1 ? left + plotWidth : xOf(centre + half);
    if (x1 <= x0) {
      return;
    }
    let start = 0;
    for (let y = 1; y <= rows.length; y += 1) {
      if (y === rows.length || rows[y] !== rows[start]) {
        runs.push({
          x: x0,
          y: spectrumTop + start,
          width: x1 - x0,
          height: y - start,
          grey: rows[start] ?? FLOOR_GREY,
        });
        start = y;
      }
    }
  });
  return runs;
}

/** Seconds between labelled ticks: about ten labels across the track. */
function labelStep(seconds: number): number {
  // Each prints exactly at its label's decimals: no 0.25, which one decimal would round.
  const steps = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60];
  return steps.find((step) => seconds / step <= 12) ?? 60;
}

function text(
  ctx: DrawingContext,
  value: string,
  x: number,
  y: number,
  align: "left" | "right" | "center",
): void {
  ctx.textAlign = align;
  ctx.fillText(value, x, y);
}

/**
 * Draws a sound image of `samples` played at `fps`: the waveform as a min/max envelope
 * per pixel column on top, its spectrogram beneath on a log frequency axis from 50 Hz
 * to 16 kHz in greys from 0 dB (black) to −90 dB, and under both a time axis in seconds
 * with a tick at every frame.
 */
export function drawSoundImage(
  ctx: DrawingContext,
  samples: Float32Array,
  fps: number,
  layout: SoundImageLayout = soundImageLayout(),
): void {
  const { width, height, left, plotWidth, waveTop, spectrumTop, panelHeight, axisTop } =
    layout;
  const seconds = Math.max(samples.length, 1) / SAMPLE_RATE;
  const xOf = (time: number): number => left + (time / seconds) * plotWidth;
  ctx.reset();
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = "middle";

  // The waveform: full scale is the panel's edge, with guides at 0 and ±6 dBFS.
  const middle = waveTop + panelHeight / 2;
  const amplitude = panelHeight / 2;
  ctx.fillStyle = GUIDE;
  for (const level of [0, HEADROOM, -HEADROOM]) {
    ctx.fillRect(left, Math.round(middle - level * amplitude), plotWidth, 1);
  }
  const { min, max } = envelopeOf(samples, plotWidth);
  ctx.fillStyle = INK;
  for (let c = 0; c < plotWidth; c += 1) {
    const top = Math.round(middle - Math.min(1, max[c] ?? 0) * amplitude);
    const bottom = Math.round(middle - Math.max(-1, min[c] ?? 0) * amplitude);
    ctx.fillRect(left + c, top, 1, Math.max(1, bottom - top));
  }

  for (const run of spectrogramRuns(samples, layout)) {
    ctx.fillStyle = `rgb(${String(run.grey)}, ${String(run.grey)}, ${String(run.grey)})`;
    ctx.fillRect(run.x, run.y, run.width, run.height);
  }

  ctx.strokeStyle = INK;
  ctx.lineWidth = 1;
  for (const top of [waveTop, spectrumTop]) {
    ctx.strokeRect(left - 0.5, top - 0.5, plotWidth + 1, panelHeight + 1);
  }

  // The vertical scales, in the gutter.
  ctx.fillStyle = INK;
  ctx.font = SMALL_FONT;
  const gutterRight = left - 6;
  text(ctx, "+1", gutterRight, waveTop + 8, "right");
  text(ctx, "-6 dB", gutterRight, Math.round(middle - HEADROOM * amplitude), "right");
  text(ctx, "0", gutterRight, middle, "right");
  text(ctx, "-6 dB", gutterRight, Math.round(middle + HEADROOM * amplitude), "right");
  text(ctx, "-1", gutterRight, waveTop + panelHeight - 8, "right");
  for (const [hz, label] of [
    [16_000, "16 kHz"],
    [4000, "4k"],
    [1000, "1k"],
    [100, "100"],
    [50, "50 Hz"],
  ] as const) {
    const y = Math.min(
      spectrumTop + panelHeight - 8,
      Math.max(spectrumTop + 8, spectrumTop + rowOf(hz, panelHeight)),
    );
    text(ctx, label, gutterRight, y, "right");
    ctx.fillRect(left - 4, Math.round(spectrumTop + rowOf(hz, panelHeight)), 4, 1);
  }

  // The time axis: a short tick at every frame, a long one with a label at every step.
  const frames = Math.floor(seconds * fps + 1e-9);
  for (let frame = 0; frame <= frames; frame += 1) {
    ctx.fillRect(Math.round(xOf(frame / fps)), axisTop, 1, 6);
  }
  const step = labelStep(seconds);
  ctx.font = FONT;
  for (let i = 0; i * step <= seconds + 1e-9; i += 1) {
    const x = Math.round(xOf(i * step));
    ctx.fillRect(x, axisTop, 1, 12);
    const label = `${(i * step).toFixed(step < 0.1 ? 2 : step < 1 ? 1 : 0)} s`;
    const align = i === 0 ? "left" : x > left + plotWidth - 40 ? "right" : "center";
    text(ctx, label, x, axisTop + 24, align);
  }
  ctx.font = SMALL_FONT;
  text(
    ctx,
    `ticks: every frame at ${String(fps)} fps`,
    left + plotWidth,
    axisTop + 42,
    "right",
  );
}
