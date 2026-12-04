import { defineSound, type SoundDefinition } from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

const dripParams = {
  pitch: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 2,
    unit: "x",
    doc: "How high it is; 2 is an octave up, 0.5 an octave down, as a smaller or a bigger drop.",
  },
} as const;

export const dripSound: SoundDefinition<typeof dripParams> = defineSound({
  name: "drip",
  description:
    "A single drop of water, as of a drip or a bead of sweat: a short round blip whose pitch springs upwards, 0.1 s long. Its onset is at its start, so start it (at) on the frame the drop falls or flies off; the sweat effect plays one at its start.",
  params: dripParams,
  length: () => 0.1,
  synthesize(s, { pitch }) {
    s.tone({
      wave: "sine",
      from: 600 * pitch,
      to: 1500 * pitch,
      curve: "exponential",
      duration: 0.09,
      attack: 0.002,
      decay: 0.088,
      gain: 0.42,
    });
  },
  sample(stage: Stage): void {
    stage.sound(dripSound, { at: 0.1 });
  },
});
