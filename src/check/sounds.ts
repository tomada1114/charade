import { SAMPLE_RATE } from "../audio/context.js";
import { decibels, peakOf, WINDOW_SAMPLES } from "../audio/measure.js";
import {
  mix,
  type MixPart,
  soundCues,
  synthesizeCue,
  trackLength,
} from "../audio/mix.js";
import { CharadeError } from "../errors.js";
import { toSeconds } from "../timeline/time.js";
import type { Timeline } from "../timeline/timeline.js";
import type { Finding } from "./findings.js";
import { readFinding, watchReads } from "./reads.js";

/** One sound as the cue list shows it, the way an agent that cannot hear sees it. */
export interface SoundReport {
  /** `row<i>/sound/<name>/<occurrence>`. */
  readonly id: string;
  readonly name: string;
  /** When it starts and stops, in seconds. */
  readonly start: number;
  readonly end: number;
  /** The frame on screen when it starts, and the last frame before it stops. */
  readonly startFrame: number;
  readonly endFrame: number;
  /** Its loudest sample at its volume, in dBFS to a tenth; `null` when it is silent. */
  readonly peakDb: number | null;
}

/** What checking a scene's sounds found. */
export interface SoundCheck {
  readonly findings: readonly Finding[];
  /** The sounds that synthesised, in time order. */
  readonly sounds: readonly SoundReport[];
}

const tenth = (value: number): number => Math.round(value * 10) / 10 + 0;

/**
 * Synthesises every sound of `timeline` once, each in a watch of its own, and mixes
 * them into a track `frameCount` frames long. A sound that throws is
 * `ERR_SCENE_SOUND_FAILED` and plays nothing; a clock or random read names the sound;
 * a mixed peak above 1.0 is the warning `ERR_CHECK_SOUND_CLIPS`.
 */
export function checkSounds(timeline: Timeline, frameCount: number): SoundCheck {
  const { fps } = timeline;
  const findings: Finding[] = [];
  const parts: MixPart[] = [];
  const sounds: SoundReport[] = [];
  for (const cue of soundCues(timeline)) {
    const result = watchReads(() => synthesizeCue(cue, timeline.seed));
    for (const read of new Set(result.reads)) {
      findings.push(
        readFinding(read, { subject: cue.id, row: cue.row, target: cue.id }),
      );
    }
    if (!result.ok) {
      findings.push(failure(result.error, cue.row, cue.id));
      continue;
    }
    parts.push({ cue, samples: result.value });
    const level = decibels(peakOf(result.value).value * cue.volume);
    sounds.push({
      id: cue.id,
      name: cue.name,
      start: toSeconds(cue.start),
      end: toSeconds(cue.end),
      startFrame: Math.floor((cue.start * fps) / 1_000_000),
      endFrame: Math.max(
        Math.floor((cue.start * fps) / 1_000_000),
        Math.ceil((cue.end * fps) / 1_000_000) - 1,
      ),
      peakDb: level === null ? null : tenth(level),
    });
  }
  if (parts.length > 0) {
    const track = mix(parts, trackLength(frameCount, fps));
    const peak = peakOf(track);
    if (peak.value > 1) {
      const first = Math.floor(peak.index / WINDOW_SAMPLES) * WINDOW_SAMPLES;
      const last = Math.min(first + WINDOW_SAMPLES, track.length);
      // Up, not to the nearest: a peak just over 1.0 must not read as +0.0 dBFS.
      const peakDb = Math.ceil((decibels(peak.value) ?? 0) * 10) / 10;
      findings.push({
        code: "ERR_CHECK_SOUND_CLIPS",
        severity: "warning",
        message: `The mixed sound peaks at +${peakDb.toFixed(1)} dBFS between ${(first / SAMPLE_RATE).toFixed(3)} and ${(last / SAMPLE_RATE).toFixed(3)} s, above full scale, so it will distort.`,
        fix: "Lower the volume of the sounds that play together there, or move one of them.",
        time: [first / SAMPLE_RATE, last / SAMPLE_RATE],
        frames: [
          Math.floor((first * fps) / SAMPLE_RATE),
          Math.max(
            Math.floor((first * fps) / SAMPLE_RATE),
            Math.ceil((last * fps) / SAMPLE_RATE) - 1,
          ),
        ],
        measured: { peakDb },
      });
    }
  }
  return { findings, sounds };
}

function failure(error: unknown, row: number, id: string): Finding {
  const reason =
    error instanceof CharadeError
      ? `${error.code} (${error.message})`
      : error instanceof Error
        ? error.message
        : String(error);
  return {
    code: "ERR_SCENE_SOUND_FAILED",
    severity: "error",
    message: `${id} could not be synthesised: ${reason}.`,
    fix: "Make the sound's synthesize return without throwing, and give its calls finite numbers in range only.",
    row,
    target: id,
  };
}

/**
 * The cue list as text: `sounds:`, then one line per sound in time order with its
 * start, frame, name, id, length and peak. No sounds is no block at all.
 */
export function formatSounds(sounds: readonly SoundReport[]): string {
  if (sounds.length === 0) {
    return "";
  }
  const lines = sounds.map(
    (sound) =>
      `  ${sound.start.toFixed(3)} s  frame ${String(sound.startFrame)}  ♪ ${sound.name}  ${sound.id}  ${(sound.end - sound.start).toFixed(3)} s  ${
        sound.peakDb === null ? "silent" : `peak ${sound.peakDb.toFixed(1)} dBFS`
      }\n`,
  );
  return `sounds:\n${lines.join("")}`;
}
