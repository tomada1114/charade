import { SAMPLE_RATE } from "./context.js";

const HEADER_BYTES = 44;
const BYTES_PER_SAMPLE = 4;
/** WAVE_FORMAT_IEEE_FLOAT. */
const IEEE_FLOAT = 3;

/**
 * A WAV file of `samples`: RIFF, IEEE float, 32-bit, mono, 48 kHz, little-endian. The
 * bytes are written here, not by a library, so the same track gives the same bytes on
 * every platform.
 */
export function encodeWav(samples: Float32Array): Uint8Array {
  const dataBytes = samples.length * BYTES_PER_SAMPLE;
  const bytes = new Uint8Array(HEADER_BYTES + dataBytes);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };
  ascii(0, "RIFF");
  view.setUint32(4, HEADER_BYTES - 8 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, IEEE_FLOAT, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * BYTES_PER_SAMPLE, true);
  view.setUint16(32, BYTES_PER_SAMPLE, true);
  view.setUint16(34, 8 * BYTES_PER_SAMPLE, true);
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);
  samples.forEach((sample, i) => {
    view.setFloat32(HEADER_BYTES + i * BYTES_PER_SAMPLE, sample, true);
  });
  return bytes;
}
