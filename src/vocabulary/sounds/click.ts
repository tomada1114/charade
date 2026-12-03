import {
  defineSound,
  type NoParams,
  type SoundDefinition,
} from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

export const clickSound: SoundDefinition<NoParams> = defineSound({
  name: "click",
  description:
    "A dry click, as of a switch, a button, a pen or a camera: one tiny sharp tick with no ring, 0.015 s long. Its onset is at its start, so start it (at) on the frame the switch or button is pressed.",
  length: () => 0.015,
  synthesize(s) {
    s.noise({ highpass: 2500, attack: 0.0003, decay: 0.005, gain: 0.25 });
    s.tone({
      wave: "sine",
      from: 3400,
      to: 2600,
      attack: 0.0003,
      decay: 0.008,
      gain: 0.15,
    });
  },
  sample(stage: Stage): void {
    stage.sound(clickSound, { at: 0.1 });
  },
});
