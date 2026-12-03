import { defineSound, type SoundDefinition } from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

const tadaParams = {
  pitch: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 2,
    unit: "x",
    doc: "How high the two notes are; 2 is an octave up, 0.5 an octave down.",
  },
} as const;

/** When the second, higher note is struck, in seconds. */
const SECOND = 0.12;
/** The bright overtones of each note, as multiples of its pitch. */
const RATIOS = [1, 2, 3, 4.01];

export const tadaSound: SoundDefinition<typeof tadaParams> = defineSound({
  name: "tada",
  description:
    "A short ta-da, for a reveal, a trick done or a proud finish: two bright bell-like notes, a short one and then a fifth higher a longer one that rings out, 0.9 s in all. Its onset is at its start and the second note lands 0.12 s later, so start it (at) just before the frame of the reveal.",
  params: tadaParams,
  length: () => 0.9,
  synthesize(s, { pitch }) {
    // partials strikes only at the sound's start, so it carries the first note and
    // tones at the same overtones carry the second.
    s.partials({
      base: 523 * pitch,
      ratios: RATIOS,
      decays: [0.3, 0.2, 0.12, 0.08],
      gain: 0.4,
    });
    RATIOS.forEach((ratio, k) => {
      s.tone({
        wave: "sine",
        from: 784 * pitch * ratio,
        at: SECOND,
        attack: 0.003,
        decay: 0.78 / (k + 1),
        gain: [0.24, 0.1, 0.06, 0.04][k] ?? 0,
      });
    });
  },
  sample(stage: Stage): void {
    stage.sound(tadaSound, { at: 0.1 });
  },
});
