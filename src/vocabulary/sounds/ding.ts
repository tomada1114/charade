import { defineSound, type SoundDefinition } from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

const dingParams = {
  pitch: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 2,
    unit: "x",
    doc: "How high it rings; 2 is an octave up, 0.5 an octave down.",
  },
} as const;

export const dingSound: SoundDefinition<typeof dingParams> = defineSound({
  name: "ding",
  description:
    "A small bell struck once, as for an idea or a right answer: a clear ring with metallic overtones that fades over 1.2 s. Its onset is at its start, so start it (at) on the frame the idea lands.",
  params: dingParams,
  length: () => 1.2,
  synthesize(s, { pitch }) {
    s.partials({
      base: 1320 * pitch,
      ratios: [1, 2.76, 5.4, 8.93],
      decays: [1.2, 0.6, 0.3, 0.15],
      gain: 0.5,
    });
  },
  sample(stage: Stage): void {
    stage.sound(dingSound, { at: 0.1 });
  },
});
