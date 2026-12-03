import { defineSound, type SoundDefinition } from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

const slideDownParams = {
  pitch: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 2,
    unit: "x",
    doc: "How high the whole glide is; 2 is an octave up, 0.5 an octave down.",
  },
  length: {
    type: "number",
    default: 0.6,
    min: 0.2,
    max: 2,
    unit: "s",
    doc: "How long the glide takes from its high end to its low end.",
  },
} as const;

export const slideDownSound: SoundDefinition<typeof slideDownParams> = defineSound({
  name: "slideDown",
  description:
    "A slide whistle falling, for something dropping, sinking or a plan going wrong: a breathy whistle that glides two octaves down over its length, 0.6 s at the default. Its onset is at its start, soft over 0.03 s, so start it (at) on the frame the fall begins and give length the fall's duration.",
  params: slideDownParams,
  length: ({ length }) => length,
  synthesize(s, { pitch, length }) {
    const glide = {
      from: 1680 * pitch,
      to: 420 * pitch,
      curve: "exponential",
      duration: length,
      attack: 0.03,
      release: 0.05,
      vibrato: { rate: 6, depth: 0.012 },
    } as const;
    s.tone({ wave: "sine", ...glide, gain: 0.36 });
    s.tone({
      wave: "sine",
      ...glide,
      from: glide.from * 2,
      to: glide.to * 2,
      gain: 0.05,
    });
    s.noise({
      highpass: 1500,
      lowpass: 5000,
      duration: length,
      attack: 0.03,
      gain: 0.04,
    });
  },
  sample(stage: Stage): void {
    stage.sound(slideDownSound, { at: 0.1 });
  },
});
