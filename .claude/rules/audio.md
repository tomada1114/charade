---
paths:
  - "src/audio/**"
---

# Audio: synthesis, mixing, measurement

`src/audio/` is a pure layer: no `node:` import, no clock, no unseeded random number, so
`check` synthesises and measures every sound without ffmpeg and a browser page can
bundle it later. ffmpeg only encodes the WAV this layer writes
(`.claude/rules/export.md` § Encoding). A sound is synthesised in code; no audio file is
ever an input.

## Format

- 48 000 Hz, mono, `Float32Array` throughout. A sound is synthesised once per segment,
  into a buffer of its whole `length(params)`, because it is a pure function of its
  definition, its params and its random key, `[seed, row, "sound", name, occurrence]`.
  The `Moment` it gets has the segment's start as `time`, its length as `duration`,
  `progress` 0 and that keyed source.
- The WAV is bytes written here (`encodeWav`): RIFF, `WAVE_FORMAT_IEEE_FLOAT` (3),
  32-bit, mono, 48 kHz, little-endian, a 44-byte header. Written by hand rather than by
  a library, so one track gives the same bytes on every platform.

## Time to samples

- Integer arithmetic only. A time in µs falls on sample
  `round_half_up(µs × 48000 / 1e6)`, computed as `⌊(µs × 12 + 125) / 250⌋`
  (`samplesAt`), so no floating step moves it.
- The mixed track is `round_half_up(frameCount × 48000 / fps)` samples (`trackLength`),
  computed as `⌊(frameCount × 96000 + fps) / (2 × fps)⌋`: as long as the video, one
  exact length at any fps, 7 included. A sound past its end is cut; the rest is silence.
- A seconds value inside `synthesize` (`at`, `duration`, `attack`…) becomes samples half
  up (`samplesOf`).

## The synthesis calls

- `SoundContext` has three members, and consumers receive it and never implement it, so
  a member or an option added later is a minor change and a removed one is breaking:
  - `tone({ wave, from, to?, curve?, at?, duration?, attack?, decay?, sustain?, release?, gain?, vibrato? })`,
    `wave` one of `sine`, `triangle`, `square`, `saw`, `curve` `linear` (default) or
    `exponential`, `vibrato` `{ rate, depth }` with depth below 1;
  - `noise({ color?, at?, duration?, attack?, decay?, gain?, lowpass?, highpass? })`,
    `color` `white` (default) or `pink`;
  - `partials({ base, ratios, decays, gain? })`, sine partials at ratios of `base`, for
    a bell or a glass.

  Each call adds into the sound's buffer, and what is past the buffer's end is dropped.
  Times are seconds from the sound's start.

- The envelope is a straight attack from 0, a decay that falls to `sustain` along
  `(1 − p)²`, a hold, and a straight `release` to 0 at the call's end. `gain` is the
  call's peak, default 0.5 (−6 dBFS), attack 0.002 s, release 0.005 s. `sustain`
  defaults to 0 with a decay and 1 without, and `duration` to `attack + decay` when the
  level falls to silence, otherwise to the rest of the sound. `noise` takes no `sustain`
  or `release`: it uses those defaults. `partials` are struck at 0 with the 0.002 s
  attack, each ringing down to −60 dB over its decay, with equal weights summing to
  `gain`.
- Noise draws from the keyed source by index: noise call `k` (counted within the sound)
  reads draws from `k × 2²⁶`, so a second call is not the first one again. Pink is Paul
  Kellet's filter over white; `lowpass` and `highpass` are RBJ biquads at Q 1/√2.
- Every number is validated when the call runs. Not finite: `NonFiniteSoundError`
  (`ERR_SCENE_NON_FINITE_SOUND`). Outside what the call takes (a negative time, a
  frequency not inside 0 to 24 000 Hz, an unknown wave or colour, lists of different
  lengths, a `gain` over 2): `SoundArgumentRangeError` (`ERR_SCENE_SOUND_OUT_OF_RANGE`).
  Both carry `call` and the option as `argument`, never the value. `check` reports
  either as `ERR_SCENE_SOUND_FAILED`.

## Mixing and measuring

- A sound cut short by `duration` keeps its first samples and fades linearly to the cut
  over 10 ms (480 samples), so it does not click.
- The mix is a plain sum of each sound × its `volume`, added at the sample its start
  falls on. No limiter and no normalisation: a peak over 1.0 is `check`'s warning
  `ERR_CHECK_SOUND_CLIPS`, for the author to fix by volume or timing, not a quiet change
  to what was written.
- Measurement is the peak (its magnitude and first sample), and RMS and zero crossings
  per 10 ms window from the track's start, the last window shorter. dBFS is
  `20 log10(level)`, `null` for silence. A built-in's peak at default params is at most
  −6 dBFS (0.501), at any seed, row and occurrence.
- The spectrogram a sound image draws is `spectrogram` in `src/audio/spectrum.ts`, a
  pure iterative radix-2 FFT written here rather than a dependency: periodic Hann
  windows of 1024 samples (21 ms, bins 46.875 Hz wide) every 256 samples, the first at
  sample 0 and the last the first to reach the end, zeros past it. A level is absolute,
  `|X| × 4 / 1024` so a full-scale sine on a bin's centre reads 0 dB, clamped to −90 dB
  before the logarithm and to 0 dB after: silence is −90 everywhere and nothing is
  divided by zero, and the image is never normalised to its own loudest bin, which would
  make a quiet sound look loud. At 50–200 Hz that is about four bins, so a low sweep
  such as `thud`'s reads as a band rather than a line; the window stays 1024 for time
  resolution at a frame's scale. `envelopeOf` beside it is the waveform's min/max per
  pixel column.
- A sound's sample record is the RMS (`Math.round(v × 1e4)`) and zero crossings per 10
  ms window of its sample's mix, never raw PCM: the last digit of a computed float is
  not stable across engines, and a snapshot of 48 000 numbers a second is no diff to
  review.
