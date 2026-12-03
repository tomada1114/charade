import { defineSound, type SoundDefinition } from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

const boingParams = {
  pitch: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 2,
    unit: "x",
    doc: "How high it twangs; 2 is an octave up, 0.5 an octave down.",
  },
} as const;

/** The engine's fixed sample rate, in hertz. */
const SAMPLE_RATE = 48_000;
/** Seconds of the whole boing. */
const LENGTH = 0.5;
/** Seconds of one vibrato cycle, and about one piece of the boing. */
const PIECE = 0.1;
/** The vibrato's depth in each piece: it dies away fast, as a spring's does. */
const DEPTHS = [0.2, 0.11, 0.06, 0.03, 0.012];
/** The level at the start of each piece, and at the end of the last. */
const LEVELS = [0.42, 0.32, 0.22, 0.13, 0.06, 0.02];

/** The glide's frequency `t` seconds in: an octave down over the whole boing. */
function glideAt(pitch: number, t: number): number {
  return 440 * pitch * 0.5 ** (t / LENGTH);
}

/**
 * The phase, in cycles, that a tone call gliding from `from` to `to` over `samples`
 * with `depth` of vibrato has reached at its end, summed as the tone call sums it.
 */
function cyclesOf(from: number, to: number, depth: number, samples: number): number {
  let cycles = 0;
  for (let i = 0; i < samples; i += 1) {
    const p = samples > 1 ? i / (samples - 1) : 0;
    const vibrato = 1 + depth * Math.sin((2 * Math.PI * i) / (PIECE * SAMPLE_RATE));
    cycles += (from * (to / from) ** p * vibrato) / SAMPLE_RATE;
  }
  return cycles;
}

export const boingSound: SoundDefinition<typeof boingParams> = defineSound({
  name: "boing",
  description:
    "A spring's boing, for a bounce, a jump or a jack-in-the-box: a twang whose pitch falls by an octave while it wobbles hard at first and settles fast, 0.5 s long. Its onset is at its start, so start it (at) on the frame the bounce leaves the ground.",
  params: boingParams,
  length: () => LENGTH,
  synthesize(s, { pitch }) {
    // A tone's vibrato keeps one depth, so the boing is pieces of one falling glide,
    // each about a vibrato cycle long. A tone starts at phase 0, so each piece ends
    // where the one before it has come round to a whole cycle, and the wave runs on
    // through the join without a click.
    const last = DEPTHS.length - 1;
    let start = 0;
    DEPTHS.forEach((depth, k) => {
      const from = glideAt(pitch, start / SAMPLE_RATE);
      let end = Math.round(LENGTH * SAMPLE_RATE);
      if (k < last) {
        end = Math.round((k + 1) * PIECE * SAMPLE_RATE);
        // Two Newton steps onto the nearest whole cycle.
        for (let step = 0; step < 2; step += 1) {
          const to = glideAt(pitch, end / SAMPLE_RATE);
          const cycles = cyclesOf(from, to, depth, end - start);
          end += Math.round(((Math.round(cycles) - cycles) * SAMPLE_RATE) / to);
        }
      }
      const begin = LEVELS[k] ?? 0;
      const finish = LEVELS[k + 1] ?? 0;
      const seconds = (end - start) / SAMPLE_RATE;
      s.tone({
        wave: "sine",
        from,
        to: glideAt(pitch, end / SAMPLE_RATE),
        curve: "exponential",
        at: start / SAMPLE_RATE,
        duration: seconds,
        attack: k === 0 ? 0.002 : 0,
        decay: seconds,
        sustain: finish / begin,
        release: k === last ? 0.03 : 0,
        gain: begin,
        vibrato: { rate: 1 / PIECE, depth },
      });
      start = end;
    });
  },
  sample(stage: Stage): void {
    stage.sound(boingSound, { at: 0.1 });
  },
});
