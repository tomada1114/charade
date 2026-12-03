import { defineSound, type SoundDefinition } from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

const whooshParams = {
  speed: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 2,
    unit: "x",
    doc: "How fast it passes; 2 is half as long, 0.5 twice as long.",
  },
} as const;

export const whooshSound: SoundDefinition<typeof whooshParams> = defineSound({
  name: "whoosh",
  description:
    "Air rushing past, as something moves fast: a band of noise that swells and dies away, 0.3 s long at speed 1. It has no sharp onset; it is loudest at about 40% of its length, so start it (at) a little before the fastest frame of the motion.",
  params: whooshParams,
  length: ({ speed }) => 0.3 / speed,
  synthesize(s, { speed }) {
    const swell = 0.12 / speed;
    const fall = 0.18 / speed;
    s.noise({ highpass: 500, lowpass: 2400, attack: swell, decay: fall, gain: 0.45 });
    s.noise({
      color: "pink",
      lowpass: 900,
      attack: swell,
      decay: fall,
      gain: 0.3,
    });
  },
  sample(stage: Stage): void {
    stage.sound(whooshSound, { at: 0.1 });
  },
});
