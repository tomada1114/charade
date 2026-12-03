import { defineSound, type SoundDefinition } from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

const buzzerParams = {
  pitch: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 2,
    unit: "x",
    doc: "How high it buzzes; 2 is an octave up, 0.5 an octave down.",
  },
} as const;

export const buzzerSound: SoundDefinition<typeof buzzerParams> = defineSound({
  name: "buzzer",
  description:
    "A quiz show's wrong-answer buzzer, for a mistake or a no: a harsh, low, steady buzz of two square waves a little out of tune, 0.5 s long. Its onset is at its start, so start it (at) on the frame the answer is judged wrong.",
  params: buzzerParams,
  length: () => 0.5,
  synthesize(s, { pitch }) {
    for (const hz of [110, 116]) {
      s.tone({
        wave: "square",
        from: hz * pitch,
        duration: 0.5,
        attack: 0.005,
        release: 0.04,
        gain: 0.22,
      });
    }
  },
  sample(stage: Stage): void {
    stage.sound(buzzerSound, { at: 0.1 });
  },
});
