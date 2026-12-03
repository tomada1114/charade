import { defineSound, type SoundDefinition } from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

const popParams = {
  pitch: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 2,
    unit: "x",
    doc: "How high it is; 2 is an octave up, 0.5 an octave down.",
  },
} as const;

export const popSound: SoundDefinition<typeof popParams> = defineSound({
  name: "pop",
  description:
    "A short, bright pop, like a bubble or a cork: a blip that drops quickly in pitch over a soft click, 0.08 s long. Its onset is at its start, so start it (at) on the frame something appears or bursts.",
  params: popParams,
  length: () => 0.08,
  synthesize(s, { pitch }) {
    s.tone({
      wave: "sine",
      from: 900 * pitch,
      to: 260 * pitch,
      curve: "exponential",
      attack: 0.001,
      decay: 0.07,
      gain: 0.4,
    });
    s.noise({ highpass: 2500, attack: 0.0005, decay: 0.012, gain: 0.1 });
  },
  sample(stage: Stage): void {
    stage.sound(popSound, { at: 0.1 });
  },
});
