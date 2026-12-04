import { defineSound, type SoundDefinition } from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

const thudParams = {
  weight: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 2,
    unit: "x",
    doc: "How heavy what lands is; heavier is lower and longer.",
  },
} as const;

export const thudSound: SoundDefinition<typeof thudParams> = defineSound({
  name: "thud",
  description:
    "A dull, low thump, as of something heavy landing or a body hitting the floor: a falling low tone under a muffled knock, 0.3 s long at weight 1. Its onset is at its start, so start it (at) on the frame of the contact.",
  params: thudParams,
  length: ({ weight }) => 0.3 * Math.sqrt(weight),
  synthesize(s, { weight }) {
    const ring = 0.28 * Math.sqrt(weight);
    s.tone({
      wave: "sine",
      from: 130 / Math.sqrt(weight),
      to: 48 / Math.sqrt(weight),
      curve: "exponential",
      attack: 0.002,
      decay: ring,
      gain: 0.35,
    });
    s.noise({ color: "pink", lowpass: 500, attack: 0.001, decay: 0.05, gain: 0.25 });
  },
  sample(stage: Stage): void {
    stage.sound(thudSound, { at: 0.1 });
  },
});
