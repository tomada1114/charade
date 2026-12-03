import {
  defineSound,
  type NoParams,
  type SoundDefinition,
} from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

export const stepSound: SoundDefinition<NoParams> = defineSound({
  name: "step",
  description:
    "A soft footfall, a sole tapping the ground: a short muffled knock over a low thump, 0.06 s long and quiet beside the other sounds. Its onset is at its start, so start it (at) on the frame the foot lands; walk and run play one at each landing when footsteps is on.",
  length: () => 0.06,
  synthesize(s) {
    s.tone({
      wave: "sine",
      from: 170,
      to: 90,
      curve: "exponential",
      attack: 0.002,
      decay: 0.055,
      gain: 0.22,
    });
    s.noise({
      color: "pink",
      highpass: 150,
      lowpass: 1400,
      attack: 0.001,
      decay: 0.035,
      gain: 0.2,
    });
  },
  sample(stage: Stage): void {
    stage.sound(stepSound, { at: 0.1 });
  },
});
