import { SAMPLE_RATE } from "./context.js";

/** A spectrogram's window, in samples: 1024, about 21 ms at 48 kHz. */
export const SPECTRUM_WINDOW = 1024;

/** How far one spectrogram window is from the next, in samples. */
export const SPECTRUM_HOP = 256;

/** The quietest level a spectrogram shows, in dB; anything quieter, silence included, is it. */
export const SPECTRUM_FLOOR_DB = -90;

/** The width of one frequency bin, in Hz: 46.875. */
export const BIN_HZ: number = SAMPLE_RATE / SPECTRUM_WINDOW;

const FLOOR_LEVEL = 10 ** (SPECTRUM_FLOOR_DB / 20);

/** A periodic Hann window, whose sum is exactly half its length. */
const HANN = Float64Array.from(
  { length: SPECTRUM_WINDOW },
  (_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / SPECTRUM_WINDOW),
);

/** The bit-reversed order of a window's indices, for the in-place FFT. */
const REVERSED = Uint32Array.from({ length: SPECTRUM_WINDOW }, (_, index) => {
  let reversed = 0;
  for (let bit = 1, rest = index; bit < SPECTRUM_WINDOW; bit <<= 1, rest >>= 1) {
    reversed = (reversed << 1) | (rest & 1);
  }
  return reversed;
});

/** In place, an iterative radix-2 FFT of one window. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 0; i < n; i += 1) {
    const j = REVERSED[i] ?? i;
    if (j > i) {
      const r = re[i] ?? 0;
      re[i] = re[j] ?? 0;
      re[j] = r;
      const m = im[i] ?? 0;
      im[i] = im[j] ?? 0;
      im[j] = m;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size / 2;
    const step = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k += 1) {
        const cos = Math.cos(step * k);
        const sin = Math.sin(step * k);
        const a = start + k;
        const b = a + half;
        const br = re[b] ?? 0;
        const bi = im[b] ?? 0;
        const tr = br * cos - bi * sin;
        const ti = br * sin + bi * cos;
        const ar = re[a] ?? 0;
        const ai = im[a] ?? 0;
        re[b] = ar - tr;
        im[b] = ai - ti;
        re[a] = ar + tr;
        im[a] = ai + ti;
      }
    }
  }
}

/** A short-time spectrum: one column of levels per window. */
export interface Spectrogram {
  /**
   * Per window, the level of each bin from 0 Hz to the Nyquist frequency
   * (`SPECTRUM_WINDOW / 2 + 1` bins), in dB from {@link SPECTRUM_FLOOR_DB} to 0.
   */
  readonly columns: readonly Float32Array[];
}

/**
 * The spectrogram of `samples`: Hann windows of {@link SPECTRUM_WINDOW} samples every
 * {@link SPECTRUM_HOP}, the first starting at sample 0 and the last being the first to
 * reach the end, zeros past it. A level is absolute, 0 dB being a full-scale sine, and
 * clamped to the floor before its logarithm is taken, so silence is the floor and
 * nothing is divided by zero.
 */
export function spectrogram(samples: Float32Array): Spectrogram {
  const count = Math.max(1, Math.ceil(samples.length / SPECTRUM_HOP));
  const bins = SPECTRUM_WINDOW / 2 + 1;
  // A full-scale sine at a bin's centre reaches `sum(window) / 2`, a quarter of the window.
  const scale = 4 / SPECTRUM_WINDOW;
  const re = new Float64Array(SPECTRUM_WINDOW);
  const im = new Float64Array(SPECTRUM_WINDOW);
  const columns: Float32Array[] = [];
  for (let k = 0; k < count; k += 1) {
    const start = k * SPECTRUM_HOP;
    for (let n = 0; n < SPECTRUM_WINDOW; n += 1) {
      re[n] = (samples[start + n] ?? 0) * (HANN[n] ?? 0);
      im[n] = 0;
    }
    fft(re, im);
    const column = new Float32Array(bins);
    for (let bin = 0; bin < bins; bin += 1) {
      const level = Math.hypot(re[bin] ?? 0, im[bin] ?? 0) * scale;
      column[bin] = Math.min(0, 20 * Math.log10(Math.max(level, FLOOR_LEVEL)));
    }
    columns.push(column);
  }
  return { columns };
}

/** The time a spectrogram's window `k` is centred on, in seconds. */
export function windowCentre(k: number): number {
  return (k * SPECTRUM_HOP + SPECTRUM_WINDOW / 2) / SAMPLE_RATE;
}

/** The lowest and highest sample of each of `count` equal stretches of `samples`. */
export interface Envelope {
  readonly min: Float32Array;
  readonly max: Float32Array;
}

/**
 * The min/max envelope of `samples` over `count` columns: column `c` covers samples
 * `⌊c × length / count⌋` up to the next column's first, and at least the one it starts
 * on, so a track shorter than its columns still fills them. An empty track is zeros.
 */
export function envelopeOf(samples: Float32Array, count: number): Envelope {
  const min = new Float32Array(count);
  const max = new Float32Array(count);
  const { length } = samples;
  if (length === 0) {
    return { min, max };
  }
  for (let c = 0; c < count; c += 1) {
    const first = Math.min(length - 1, Math.floor((c * length) / count));
    const end = Math.max(first + 1, Math.floor(((c + 1) * length) / count));
    let low = Infinity;
    let high = -Infinity;
    for (let i = first; i < end; i += 1) {
      const sample = samples[i] ?? 0;
      low = Math.min(low, sample);
      high = Math.max(high, sample);
    }
    min[c] = low;
    max[c] = high;
  }
  return { min, max };
}
