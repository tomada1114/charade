import { CharadeError } from "../errors.js";
import type { RandomSource } from "../timeline/random.js";

/** Samples per second of every buffer this layer makes. */
export const SAMPLE_RATE = 48_000;

/**
 * The shape of a tone's wave.
 *
 * @public
 */
export type Waveform = "sine" | "triangle" | "square" | "saw";

/**
 * How a tone's frequency moves from `from` to `to`: in a straight line, or by equal
 * ratios, which the ear hears as an even glide.
 *
 * @public
 */
export type ToneCurve = "linear" | "exponential";

/**
 * The colour of a noise: `white` has equal energy at every frequency and hisses;
 * `pink` loses energy as the frequency rises and rumbles.
 *
 * @public
 */
export type NoiseColor = "white" | "pink";

/**
 * A wobble of a tone's frequency.
 *
 * @public
 */
export interface Vibrato {
  /** Wobbles per second. */
  readonly rate: number;
  /** How far the frequency swings each way, as a fraction of it, such as `0.02`. */
  readonly depth: number;
}

/**
 * The options of {@link SoundContext.tone}. Times are seconds from the sound's start.
 *
 * @public
 */
export interface ToneOptions {
  /** The wave's shape. */
  readonly wave: Waveform;
  /** The frequency at the start, in hertz. */
  readonly from: number;
  /** The frequency at the end, in hertz. Defaults to `from`: a steady pitch. */
  readonly to?: number;
  /** How the frequency glides from `from` to `to`. Defaults to `linear`. */
  readonly curve?: ToneCurve;
  /** When the tone starts. Defaults to 0. */
  readonly at?: number;
  /**
   * How long the tone lasts. Defaults to `attack + decay` when the level decays to
   * silence, otherwise to the rest of the sound.
   */
  readonly duration?: number;
  /** Seconds to rise from silence to full, in a straight line. Defaults to 0.002. */
  readonly attack?: number;
  /** Seconds to fall from full to `sustain` after the attack. Defaults to 0: no fall. */
  readonly decay?: number;
  /** The level held after the decay, 0 to 1. Defaults to 0 with a decay, 1 without. */
  readonly sustain?: number;
  /** Seconds of a straight fade to silence at the end. Defaults to 0.005. */
  readonly release?: number;
  /** The tone's peak level, linear, 0 to 2. Defaults to 0.5, which is −6 dBFS. */
  readonly gain?: number;
  /** A wobble of the frequency. Defaults to none. */
  readonly vibrato?: Vibrato;
}

/**
 * The options of {@link SoundContext.noise}. Times are seconds from the sound's start.
 *
 * @public
 */
export interface NoiseOptions {
  /** The noise's colour. Defaults to `white`. */
  readonly color?: NoiseColor;
  /** When the noise starts. Defaults to 0. */
  readonly at?: number;
  /**
   * How long the noise lasts. Defaults to `attack + decay` with a decay, otherwise to
   * the rest of the sound. It ends with a 5 ms fade.
   */
  readonly duration?: number;
  /** Seconds to rise from silence to full, in a straight line. Defaults to 0.002. */
  readonly attack?: number;
  /** Seconds to fall from full to silence after the attack. Defaults to 0: no fall. */
  readonly decay?: number;
  /** The noise's peak level, linear, 0 to 2. Defaults to 0.5, which is −6 dBFS. */
  readonly gain?: number;
  /** Cut what is above this frequency, in hertz. Defaults to none. */
  readonly lowpass?: number;
  /** Cut what is below this frequency, in hertz. Defaults to none. */
  readonly highpass?: number;
}

/**
 * The options of {@link SoundContext.partials}: sine partials at ratios of one base
 * frequency, struck at the sound's start and each ringing down on its own, as a bell
 * or a glass does.
 *
 * @public
 */
export interface PartialsOptions {
  /** The base frequency, in hertz. */
  readonly base: number;
  /** Each partial's frequency as a multiple of `base`, such as `[1, 2.76, 5.4]`. */
  readonly ratios: readonly number[];
  /** Seconds each partial takes to ring down to −60 dB, one per ratio. */
  readonly decays: readonly number[];
  /** The peak level of all partials together, linear, 0 to 2. Defaults to 0.5. */
  readonly gain?: number;
}

/**
 * What a sound's `synthesize` writes with. Each call adds into the sound's buffer, so
 * calls layer; times are seconds from the sound's start, and anything past the sound's
 * `length` is dropped.
 *
 * @remarks
 * A sound is handed one and never implements it, so a member added later is a minor
 * change. A number that is not finite throws `ERR_SCENE_NON_FINITE_SOUND`, naming the
 * call and the option.
 *
 * @example
 * ```ts
 * import { defineSound } from "charade";
 *
 * // Two calls layer: a falling tone over a short hiss, both from the start.
 * const zapSound = defineSound({
 *   name: "zap",
 *   description: "A short electric zap falling from 2 kHz; its onset is at the start.",
 *   length: () => 0.2,
 *   synthesize(s: SoundContext) {
 *     s.tone({ wave: "saw", from: 2000, to: 200, curve: "exponential", decay: 0.2 });
 *     s.noise({ highpass: 3000, decay: 0.05, gain: 0.2 });
 *   },
 * });
 * console.log(zapSound.kind);
 * // => "sound"
 * ```
 *
 * @public
 */
export interface SoundContext {
  /** Add a tone: a wave whose frequency glides from `from` to `to`. */
  tone(options: ToneOptions): void;
  /** Add a noise, optionally filtered. */
  noise(options: NoiseOptions): void;
  /** Add sine partials that ring down, as a struck bell does. */
  partials(options: PartialsOptions): void;
}

/**
 * A sound call was given a number that is not finite. `call` names the member and
 * `argument` the option, such as `from` or `decays[1]`, never the value.
 */
export class NonFiniteSoundError extends CharadeError {
  readonly code = "ERR_SCENE_NON_FINITE_SOUND" as const;

  readonly call: string;

  readonly argument: string;

  constructor(call: string, argument: string) {
    super(`Option ${argument} of ${call} is not a finite number.`);
    this.call = call;
    this.argument = argument;
  }
}

/**
 * A sound call was given a value outside what it takes: a negative time, a frequency
 * that is not above 0, an unknown wave or colour, or lists of different lengths.
 * `call` names the member and `argument` the option, never the value.
 */
export class SoundArgumentRangeError extends CharadeError {
  readonly code = "ERR_SCENE_SOUND_OUT_OF_RANGE" as const;

  readonly call: string;

  readonly argument: string;

  constructor(call: string, argument: string) {
    super(`Option ${argument} of ${call} is out of range.`);
    this.call = call;
    this.argument = argument;
  }
}

const NYQUIST = SAMPLE_RATE / 2;
const DEFAULT_GAIN = 0.5;
const DEFAULT_ATTACK = 0.002;
const DEFAULT_RELEASE = 0.005;
/** A partial's decay is to −60 dB: e^(−6.9078) is 0.001. */
const RING_DOWN = Math.log(1000);
/** Draw indices are split between noise calls, 2^26 each: 23 minutes of samples. */
const DRAWS_PER_NOISE = 2 ** 26;

const WAVES: readonly Waveform[] = ["sine", "triangle", "square", "saw"];
const CURVES: readonly ToneCurve[] = ["linear", "exponential"];
const COLORS: readonly NoiseColor[] = ["white", "pink"];

interface Envelope {
  /** First sample of the call. */
  readonly start: number;
  /** Samples the call lasts. */
  readonly length: number;
  readonly attack: number;
  readonly decay: number;
  readonly sustain: number;
  readonly release: number;
  readonly gain: number;
}

/**
 * The {@link SoundContext} a sound is synthesised on: it renders every call into one
 * buffer of a fixed length.
 */
export class SynthContext implements SoundContext {
  readonly buffer: Float32Array;

  readonly #random: RandomSource;

  #noiseCalls = 0;

  constructor(samples: number, random: RandomSource) {
    this.buffer = new Float32Array(samples);
    this.#random = random;
  }

  tone(options: ToneOptions): void {
    const bag = optionsBag("tone", options);
    const wave = choice("tone", bag, "wave", WAVES, undefined);
    const from = frequency("tone", bag, "from", undefined);
    const to = frequency("tone", bag, "to", from);
    const curve = choice("tone", bag, "curve", CURVES, "linear");
    const vibrato = vibratoOf(bag);
    const envelope = envelopeOf("tone", bag, this.buffer.length);
    const { start, length } = envelope;
    let phase = 0;
    for (let i = 0; i < length && start + i < this.buffer.length; i += 1) {
      const p = length > 1 ? i / (length - 1) : 0;
      let f = curve === "linear" ? from + (to - from) * p : from * (to / from) ** p;
      if (vibrato !== undefined) {
        f *=
          1 + vibrato.depth * Math.sin((2 * Math.PI * vibrato.rate * i) / SAMPLE_RATE);
      }
      const value = waveAt(wave, phase) * level(envelope, i);
      this.#add(start + i, value);
      phase = (phase + (2 * Math.PI * f) / SAMPLE_RATE) % (2 * Math.PI);
    }
  }

  noise(options: NoiseOptions): void {
    const bag = optionsBag("noise", options);
    const color = choice("noise", bag, "color", COLORS, "white");
    const lowpass = cutoff("noise", bag, "lowpass");
    const highpass = cutoff("noise", bag, "highpass");
    const envelope = envelopeOf("noise", bag, this.buffer.length);
    const { start, length } = envelope;
    const offset = this.#noiseCalls * DRAWS_PER_NOISE;
    this.#noiseCalls += 1;
    const pink = color === "pink" ? pinkFilter() : undefined;
    const low = lowpass === undefined ? undefined : biquad("lowpass", lowpass);
    const high = highpass === undefined ? undefined : biquad("highpass", highpass);
    for (let i = 0; i < length && start + i < this.buffer.length; i += 1) {
      let value = this.#random.float(offset + (i % DRAWS_PER_NOISE)) * 2 - 1;
      if (pink !== undefined) value = pink(value);
      if (low !== undefined) value = low(value);
      if (high !== undefined) value = high(value);
      this.#add(start + i, value * level(envelope, i));
    }
  }

  partials(options: PartialsOptions): void {
    const bag = optionsBag("partials", options);
    const base = frequency("partials", bag, "base", undefined);
    const ratios = numberList("partials", bag, "ratios");
    const decays = numberList("partials", bag, "decays");
    if (ratios.length !== decays.length || ratios.length === 0) {
      throw new SoundArgumentRangeError("partials", "decays");
    }
    ratios.forEach((ratio, index) => {
      if (ratio <= 0 || base * ratio >= NYQUIST) {
        throw new SoundArgumentRangeError("partials", `ratios[${String(index)}]`);
      }
    });
    decays.forEach((decay, index) => {
      if (decay <= 0) {
        throw new SoundArgumentRangeError("partials", `decays[${String(index)}]`);
      }
    });
    const gain = ranged("partials", bag, "gain", DEFAULT_GAIN, 0, 2);
    const attack = samplesOf(DEFAULT_ATTACK);
    const length = samplesOf(Math.max(...decays));
    const each = gain / ratios.length;
    for (let i = 0; i < length && i < this.buffer.length; i += 1) {
      const t = i / SAMPLE_RATE;
      let value = 0;
      for (let k = 0; k < ratios.length; k += 1) {
        const decay = decays[k] ?? 1;
        if (t < decay) {
          const f = base * (ratios[k] ?? 1);
          value += Math.sin(2 * Math.PI * f * t) * Math.exp((-RING_DOWN * t) / decay);
        }
      }
      const rise = i < attack ? i / attack : 1;
      this.#add(i, value * each * rise);
    }
  }

  #add(index: number, value: number): void {
    this.buffer[index] = (this.buffer[index] ?? 0) + value;
  }
}

/** A count of samples, a half up, from seconds. */
export function samplesOf(seconds: number): number {
  return Math.floor(seconds * SAMPLE_RATE + 0.5);
}

function optionsBag(call: string, options: unknown): Readonly<Record<string, unknown>> {
  if (typeof options !== "object" || options === null) {
    throw new SoundArgumentRangeError(call, "options");
  }
  return options as Readonly<Record<string, unknown>>;
}

function finite(call: string, argument: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new NonFiniteSoundError(call, argument);
  }
  return value;
}

function ranged(
  call: string,
  bag: Readonly<Record<string, unknown>>,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = bag[key];
  if (raw === undefined) return fallback;
  const value = finite(call, key, raw);
  if (value < min || value > max) {
    throw new SoundArgumentRangeError(call, key);
  }
  return value;
}

function frequency(
  call: string,
  bag: Readonly<Record<string, unknown>>,
  key: string,
  fallback: number | undefined,
): number {
  const raw = bag[key];
  if (raw === undefined && fallback !== undefined) return fallback;
  const value = finite(call, key, raw);
  if (value <= 0 || value >= NYQUIST) {
    throw new SoundArgumentRangeError(call, key);
  }
  return value;
}

function cutoff(
  call: string,
  bag: Readonly<Record<string, unknown>>,
  key: string,
): number | undefined {
  return bag[key] === undefined ? undefined : frequency(call, bag, key, undefined);
}

function choice<T extends string>(
  call: string,
  bag: Readonly<Record<string, unknown>>,
  key: string,
  values: readonly T[],
  fallback: T | undefined,
): T {
  const raw = bag[key];
  if (raw === undefined && fallback !== undefined) return fallback;
  const found = values.find((value) => value === raw);
  if (found === undefined) {
    throw new SoundArgumentRangeError(call, key);
  }
  return found;
}

function numberList(
  call: string,
  bag: Readonly<Record<string, unknown>>,
  key: string,
): number[] {
  const raw = bag[key];
  if (!Array.isArray(raw)) {
    throw new SoundArgumentRangeError(call, key);
  }
  return raw.map((value: unknown, index) =>
    finite(call, `${key}[${String(index)}]`, value),
  );
}

function vibratoOf(
  bag: Readonly<Record<string, unknown>>,
): { rate: number; depth: number } | undefined {
  const raw = bag["vibrato"];
  if (raw === undefined) return undefined;
  if (typeof raw !== "object" || raw === null) {
    throw new SoundArgumentRangeError("tone", "vibrato");
  }
  const vibrato = raw as Readonly<Record<string, unknown>>;
  const rate = finite("tone", "vibrato.rate", vibrato["rate"]);
  const depth = finite("tone", "vibrato.depth", vibrato["depth"]);
  if (rate < 0) throw new SoundArgumentRangeError("tone", "vibrato.rate");
  if (depth < 0 || depth >= 1)
    throw new SoundArgumentRangeError("tone", "vibrato.depth");
  return { rate, depth };
}

function envelopeOf(
  call: string,
  bag: Readonly<Record<string, unknown>>,
  bufferLength: number,
): Envelope {
  const at = ranged(call, bag, "at", 0, 0, Infinity);
  const attack = ranged(call, bag, "attack", DEFAULT_ATTACK, 0, Infinity);
  const decay = ranged(call, bag, "decay", 0, 0, Infinity);
  const shaped = call === "tone";
  const held = decay > 0 ? 0 : 1;
  const sustain = shaped ? ranged(call, bag, "sustain", held, 0, 1) : held;
  const release = shaped
    ? ranged(call, bag, "release", DEFAULT_RELEASE, 0, Infinity)
    : DEFAULT_RELEASE;
  const gain = ranged(call, bag, "gain", DEFAULT_GAIN, 0, 2);
  const start = samplesOf(at);
  const rest = Math.max(0, bufferLength - start);
  const raw = bag["duration"];
  let length: number;
  if (raw !== undefined) {
    length = samplesOf(ranged(call, bag, "duration", 0, 0, Infinity));
  } else if (sustain === 0) {
    length = samplesOf(attack + decay);
  } else {
    length = rest;
  }
  return {
    start,
    length,
    attack: samplesOf(attack),
    decay: samplesOf(decay),
    sustain,
    release: Math.min(samplesOf(release), length),
    gain,
  };
}

/** The envelope's level at sample `i` of its call. */
function level(envelope: Envelope, i: number): number {
  const { attack, decay, sustain, release, length, gain } = envelope;
  let value: number;
  if (i < attack) {
    value = i / attack;
  } else if (i - attack < decay) {
    const p = (i - attack) / decay;
    value = sustain + (1 - sustain) * (1 - p) ** 2;
  } else {
    value = decay > 0 ? sustain : 1;
  }
  const left = length - i;
  if (release > 0 && left <= release) {
    value *= (left - 1) / release;
  }
  return value * gain;
}

function waveAt(wave: Waveform, phase: number): number {
  switch (wave) {
    case "sine":
      return Math.sin(phase);
    case "triangle":
      return (2 / Math.PI) * Math.asin(Math.sin(phase));
    case "square":
      return phase < Math.PI ? 1 : -1;
    case "saw":
      return phase / Math.PI - 1;
  }
}

/** Paul Kellet's refined pink filter, scaled so its level is near white noise's. */
function pinkFilter(): (white: number) => number {
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  return (white) => {
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const out = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    return out * 0.11;
  };
}

/** An RBJ cookbook biquad at Q = 1/√2, direct form I. */
function biquad(
  type: "lowpass" | "highpass",
  frequencyHz: number,
): (x: number) => number {
  const w = (2 * Math.PI * frequencyHz) / SAMPLE_RATE;
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const cos = Math.cos(w);
  const a0 = 1 + alpha;
  const b1 = (type === "lowpass" ? 1 - cos : -(1 + cos)) / a0;
  const b0 = (type === "lowpass" ? (1 - cos) / 2 : (1 + cos) / 2) / a0;
  const b2 = b0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return (x) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}
