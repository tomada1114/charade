import { SAMPLE_RATE } from "./context.js";

/** A measuring window: 10 ms. */
export const WINDOW_SAMPLES: number = SAMPLE_RATE / 100;

/** The loudest sample: its magnitude and the first index it occurs at. */
export interface Peak {
  readonly value: number;
  readonly index: number;
}

/** The largest magnitude in `samples` and where it first occurs; 0 at 0 when silent. */
export function peakOf(samples: Float32Array): Peak {
  let value = 0;
  let index = 0;
  samples.forEach((sample, i) => {
    const magnitude = Math.abs(sample);
    if (magnitude > value) {
      value = magnitude;
      index = i;
    }
  });
  return { value, index };
}

/** A level in dBFS, `20 log10`, or `null` for silence, which has none. */
export function decibels(level: number): number | null {
  return level > 0 ? 20 * Math.log10(level) : null;
}

/** Per 10 ms window, from the start: the RMS level and the zero crossings. */
export interface Windows {
  readonly rms: readonly number[];
  readonly crossings: readonly number[];
}

/**
 * The RMS level and the count of sign changes between neighbouring samples in each
 * 10 ms window of `samples`; the last window may be shorter. A crossing is counted in
 * the window of the later sample.
 */
export function windowsOf(samples: Float32Array): Windows {
  const rms: number[] = [];
  const crossings: number[] = [];
  for (let start = 0; start < samples.length; start += WINDOW_SAMPLES) {
    const end = Math.min(start + WINDOW_SAMPLES, samples.length);
    let sum = 0;
    let count = 0;
    for (let i = start; i < end; i += 1) {
      const sample = samples[i] ?? 0;
      sum += sample * sample;
      if (i > 0 && sample < 0 !== (samples[i - 1] ?? 0) < 0) {
        count += 1;
      }
    }
    rms.push(Math.sqrt(sum / (end - start)));
    crossings.push(count);
  }
  return { rms, crossings };
}
