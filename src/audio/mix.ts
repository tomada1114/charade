import { BUILTIN_VOCABULARY } from "../scene/builtins.js";
import type { SoundDefinition } from "../scene/define.js";
import { isRecord, microsOf } from "../scene/values.js";
import { randomSource } from "../timeline/random.js";
import { type Micros, toSeconds } from "../timeline/time.js";
import type { Timeline } from "../timeline/timeline.js";
import { SAMPLE_RATE, SynthContext } from "./context.js";

/** The fade at a cut: 10 ms, so a sound cut short does not click. */
export const CUT_FADE_SAMPLES = 480;

/** One sound of a timeline, as the mixer plays it. */
export interface SoundCue {
  /** `row<i>/sound/<name>/<occurrence>`, as findings name it. */
  readonly id: string;
  readonly row: number;
  readonly name: string;
  readonly occurrence: number;
  /** When it starts, in microseconds. */
  readonly start: Micros;
  /** When it stops, in microseconds: its length, or where `duration` cut it. */
  readonly end: Micros;
  /** Its whole length, in microseconds, from `length(params)`. */
  readonly length: Micros;
  readonly definition: SoundDefinition;
  readonly params: Readonly<Record<string, unknown>>;
  readonly volume: number;
}

/**
 * The sample a time in microseconds falls on, a half up: `µs × 48000 / 1e6`, computed
 * as `(µs × 12 + 125) / 250` in integers so no rounding step moves it.
 */
export function samplesAt(micros: Micros): number {
  return Math.floor((micros * 12 + 125) / 250);
}

/**
 * The length of a scene's audio track in samples: as long as its video,
 * `frameCount × 48000 / fps` rounded half up, so any fps gives one exact length.
 */
export function trackLength(frameCount: number, fps: number): number {
  return Math.floor((frameCount * SAMPLE_RATE * 2 + fps) / (2 * fps));
}

function isSoundDefinition(value: unknown): value is SoundDefinition {
  return (
    isRecord(value) &&
    value["kind"] === "sound" &&
    typeof value["name"] === "string" &&
    typeof value["synthesize"] === "function" &&
    typeof value["length"] === "function"
  );
}

/**
 * Every sound of `timeline`, in time order (then row, then track order). A segment
 * whose definition cannot be found — a name the built-ins lack, a parsed timeline's
 * placeholder — or whose data is not a sound's plays nothing and is left out.
 */
export function soundCues(timeline: Timeline): SoundCue[] {
  const cues: SoundCue[] = [];
  const builtins = BUILTIN_VOCABULARY.sound as Readonly<Record<string, unknown>>;
  timeline.rows.forEach((row, index) => {
    for (const track of row.tracks) {
      if (track.kind !== "sound") {
        continue;
      }
      for (const segment of track.segments) {
        const { data } = segment;
        if (!isRecord(data) || data["kind"] !== "sound" || segment.end === null) {
          continue;
        }
        const name = data["name"];
        const given = data["definition"];
        const definition =
          given === null && typeof name === "string" && Object.hasOwn(builtins, name)
            ? builtins[name]
            : given;
        const params = data["params"];
        const volume = data["volume"];
        if (
          !isSoundDefinition(definition) ||
          !isRecord(params) ||
          typeof volume !== "number" ||
          !Number.isFinite(volume) ||
          segment.end <= segment.start
        ) {
          continue;
        }
        const length = lengthOf(definition, params) ?? segment.end - segment.start;
        cues.push({
          id: `row${String(index)}/sound/${track.name}/${String(track.occurrence)}`,
          row: index,
          name: track.name,
          occurrence: track.occurrence,
          start: segment.start,
          end: segment.end,
          length,
          definition,
          params,
          volume,
        });
      }
    }
  });
  // A stable sort: equal starts keep row and track order.
  return cues.sort((a, b) => a.start - b.start);
}

function lengthOf(
  definition: SoundDefinition,
  params: Readonly<Record<string, unknown>>,
): Micros | undefined {
  let given: unknown;
  try {
    given = definition.length(params as never);
  } catch {
    return undefined;
  }
  const micros = microsOf(given);
  return micros !== undefined && samplesAt(micros) > 0 ? micros : undefined;
}

/**
 * The samples of one sound at volume 1: its whole length synthesised once, then, when
 * its segment is shorter than that, cut there with a straight 10 ms fade to the cut.
 * What `synthesize` throws is thrown.
 */
export function synthesizeCue(cue: SoundCue, seed: number): Float32Array {
  const random = randomSource({
    seed,
    row: cue.row,
    kind: "sound",
    name: cue.name,
    occurrence: cue.occurrence,
  });
  const context = new SynthContext(Math.max(1, samplesAt(cue.length)), random);
  cue.definition.synthesize(context, cue.params as never, {
    time: toSeconds(cue.start),
    duration: toSeconds(cue.length),
    progress: 0,
    random,
  });
  const played = Math.max(1, samplesAt(cue.end - cue.start));
  if (cue.end - cue.start >= cue.length || played >= context.buffer.length) {
    return context.buffer;
  }
  const cut = context.buffer.slice(0, played);
  const fade = Math.min(CUT_FADE_SAMPLES, played);
  for (let i = 0; i < fade; i += 1) {
    const index = played - fade + i;
    cut[index] = (cut[index] ?? 0) * ((fade - i) / fade);
  }
  return cut;
}

/** One sound's samples and where it plays. */
export interface MixPart {
  readonly cue: SoundCue;
  readonly samples: Float32Array;
}

/**
 * The scene's audio track: `length` samples of silence, each part added at its start
 * times its volume. A plain sum, with no limiter; what is past the end is dropped.
 */
export function mix(parts: readonly MixPart[], length: number): Float32Array {
  const track = new Float32Array(length);
  for (const { cue, samples } of parts) {
    const start = samplesAt(cue.start);
    const count = Math.min(samples.length, length - start);
    for (let i = 0; i < count; i += 1) {
      track[start + i] = (track[start + i] ?? 0) + (samples[i] ?? 0) * cue.volume;
    }
  }
  return track;
}

/** Every sound of `timeline` synthesised and mixed into a track `frameCount` frames long. */
export function mixScene(timeline: Timeline, frameCount: number): Float32Array {
  const parts = soundCues(timeline).map((cue) => ({
    cue,
    samples: synthesizeCue(cue, timeline.seed),
  }));
  return mix(parts, trackLength(frameCount, timeline.fps));
}
