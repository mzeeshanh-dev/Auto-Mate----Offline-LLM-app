/**
 * PCM helpers for the voice pipeline (pure functions, no native code).
 * Byte-level decoding (base64, little-endian int16) needs bit operations.
 */
/* eslint-disable no-bitwise */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP = (() => {
  const t = new Int16Array(256).fill(-1);
  for (let i = 0; i < B64.length; i++) {
    t[B64.charCodeAt(i)] = i;
  }
  return t;
})();

/** Decodes standard base64 (no line breaks) to bytes. Throws on invalid input. */
export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[=]+$/, '');
  if (clean.length % 4 === 1) {
    throw new Error('invalid base64 length');
  }
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = LOOKUP[clean.charCodeAt(i)]!;
    const b = LOOKUP[clean.charCodeAt(i + 1)]!;
    const c = i + 2 < clean.length ? LOOKUP[clean.charCodeAt(i + 2)]! : 0;
    const d = i + 3 < clean.length ? LOOKUP[clean.charCodeAt(i + 3)]! : 0;
    if (a < 0 || b < 0 || c < 0 || d < 0) {
      throw new Error('invalid base64 character');
    }
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    out[o++] = (n >> 16) & 0xff;
    if (i + 2 < clean.length) {
      out[o++] = (n >> 8) & 0xff;
    }
    if (i + 3 < clean.length) {
      out[o++] = n & 0xff;
    }
  }
  return out.subarray(0, o);
}

/** Little-endian signed 16-bit PCM → float samples in [-1, 1). */
export function pcm16ToFloat32(bytes: Uint8Array): Float32Array {
  const n = Math.floor(bytes.length / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = bytes[2 * i]! | (bytes[2 * i + 1]! << 8);
    if (v >= 0x8000) {
      v -= 0x10000;
    }
    out[i] = v / 32768;
  }
  return out;
}

/**
 * First-order high-pass filter (removes DC offset and low rumble such as
 * traffic, fans and handling noise below ~cutoff Hz; speech energy is above it).
 * Stateful across chunks so there is no click at chunk boundaries.
 */
export class HighPassFilter {
  private prevIn = 0;
  private prevOut = 0;
  private readonly alpha: number;

  constructor(sampleRate: number, cutoffHz = 80) {
    const rc = 1 / (2 * Math.PI * cutoffHz);
    const dt = 1 / sampleRate;
    this.alpha = rc / (rc + dt);
  }

  process(input: Float32Array): Float32Array {
    const out = new Float32Array(input.length);
    let pi = this.prevIn;
    let po = this.prevOut;
    for (let i = 0; i < input.length; i++) {
      const x = input[i]!;
      po = this.alpha * (po + x - pi);
      pi = x;
      out[i] = po;
    }
    this.prevIn = pi;
    this.prevOut = po;
    return out;
  }

  reset(): void {
    this.prevIn = 0;
    this.prevOut = 0;
  }
}

/** Peak-normalises quiet recordings (gain capped) so Whisper gets a usable level. */
export function normalise(samples: Float32Array, targetPeak = 0.9, maxGain = 8): Float32Array {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]!);
    if (a > peak) {
      peak = a;
    }
  }
  if (peak <= 0) {
    return samples;
  }
  const gain = Math.min(maxGain, targetPeak / peak);
  if (gain <= 1.05) {
    return samples;
  }
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = samples[i]! * gain;
  }
  return out;
}

/** Concatenates chunks into one buffer. */
export function concat(chunks: readonly Float32Array[]): Float32Array {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** Keeps only the given [start, end) second ranges (speech segments from VAD). */
export function keepSegments(
  samples: Float32Array,
  sampleRate: number,
  segments: ReadonlyArray<{ start: number; end: number }>,
): Float32Array {
  const parts: Float32Array[] = [];
  for (const seg of segments) {
    const a = Math.max(0, Math.floor(seg.start * sampleRate));
    const b = Math.min(samples.length, Math.ceil(seg.end * sampleRate));
    if (b > a) {
      parts.push(samples.subarray(a, b));
    }
  }
  return concat(parts);
}
