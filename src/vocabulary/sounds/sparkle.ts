import { defineSound, type SoundDefinition } from "../../scene/define.js";
import type { Stage } from "../../scene/handles.js";

const sparkleParams = {
  count: {
    type: "number",
    default: 8,
    min: 3,
    max: 16,
    doc: "How many high ticks it has.",
  },
} as const;

/** Seconds between the starts of two ticks, before their jitter. */
const SPACING = 0.045;

export const sparkleSound: SoundDefinition<typeof sparkleParams> = defineSound({
  name: "sparkle",
  description:
    "A shimmer of tiny high chimes, as of magic or something shiny: quick ticks at scattered high pitches, about 0.45 s long at the default count. Its onset is at its start, so start it (at) on the frame the sparkle appears; the pitches are scattered from the scene's seed.",
  params: sparkleParams,
  length: ({ count }) => Math.round(count) * SPACING + 0.1,
  synthesize(s, { count }, { random }) {
    const ticks = Math.round(count);
    for (let i = 0; i < ticks; i += 1) {
      s.tone({
        wave: "sine",
        from: 2600 + 2400 * random.float(i),
        // The first tick is on the start, which is the onset the description promises.
        at: i === 0 ? 0 : i * SPACING + 0.015 * random.float(ticks + i),
        attack: 0.002,
        decay: 0.08,
        gain: 0.2 * (1 - (0.5 * i) / ticks),
      });
    }
  },
  sample(stage: Stage): void {
    stage.sound(sparkleSound, { at: 0.1 });
  },
});
