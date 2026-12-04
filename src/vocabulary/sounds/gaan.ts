import { defineSound, type SoundDefinition } from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

const gaanParams = {
  pitch: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 2,
    unit: "x",
    doc: "How high the chord is; 2 is an octave up, 0.5 an octave down.",
  },
} as const;

export const gaanSound: SoundDefinition<typeof gaanParams> = defineSound({
  name: "gaan",
  description:
    "A shock, the manga 'gaan!': a heavy, dissonant low chord struck once like a piano's bass and left ringing, fading over 1.5 s. Its onset is at its start, so start it (at) on the frame the bad news lands or the face falls.",
  params: gaanParams,
  length: () => 1.5,
  synthesize(s, { pitch }) {
    // A low G, its octave and twelfth, each with a note a semitone or a tritone off it:
    // the close pairs beat against each other, which is what makes the chord sour.
    s.partials({
      base: 98 * pitch,
      ratios: [1, 1.414, 1.498, 2, 2.12, 3],
      decays: [1.5, 1.4, 1.3, 1.1, 1.0, 0.7],
      gain: 0.52,
    });
    s.tone({
      wave: "saw",
      from: 98 * pitch,
      attack: 0.002,
      decay: 0.5,
      gain: 0.07,
    });
    s.noise({ color: "pink", lowpass: 600, attack: 0.001, decay: 0.08, gain: 0.12 });
  },
  sample(stage: Stage): void {
    stage.sound(gaanSound, { at: 0.1 });
  },
});
