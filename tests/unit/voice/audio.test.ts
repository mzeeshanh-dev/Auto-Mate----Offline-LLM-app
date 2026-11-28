import {
  HighPassFilter,
  base64ToBytes,
  concat,
  keepSegments,
  normalise,
  pcm16ToFloat32,
} from '../../../src/modules/voice/audio/pcm';
import { DEFAULT_ENDPOINTER, Endpointer } from '../../../src/modules/voice/audio/endpointer';

describe('PCM helpers', () => {
  it('decodes base64 exactly like Buffer does', () => {
    for (const len of [0, 1, 2, 3, 4, 5, 31, 1600]) {
      const bytes = Buffer.from(Array.from({ length: len }, (_, i) => (i * 37 + 11) % 256));
      expect(Array.from(base64ToBytes(bytes.toString('base64')))).toEqual(Array.from(bytes));
    }
  });

  it('rejects invalid base64', () => {
    expect(() => base64ToBytes('ab$d')).toThrow();
    expect(() => base64ToBytes('abcde')).toThrow();
  });

  it('converts little-endian int16 to floats', () => {
    const buf = Buffer.alloc(8);
    buf.writeInt16LE(0, 0);
    buf.writeInt16LE(16384, 2);
    buf.writeInt16LE(-32768, 4);
    buf.writeInt16LE(32767, 6);
    const f = pcm16ToFloat32(new Uint8Array(buf));
    expect(Array.from(f)).toEqual([0, 0.5, -1, 32767 / 32768]);
  });

  it('high-pass filter removes a DC offset and keeps speech-band signal', () => {
    const rate = 16000;
    const hp = new HighPassFilter(rate, 80);
    const dc = hp.process(new Float32Array(rate).fill(0.5));
    expect(Math.abs(dc[dc.length - 1]!)).toBeLessThan(0.01);

    const hp2 = new HighPassFilter(rate, 80);
    const tone = new Float32Array(rate).map((_, i) => Math.sin((2 * Math.PI * 1000 * i) / rate));
    const out = hp2.process(tone);
    const peak = Math.max(...Array.from(out.slice(rate / 2)).map(Math.abs));
    expect(peak).toBeGreaterThan(0.95);
  });

  it('filter state carries across chunks (no discontinuity)', () => {
    const rate = 16000;
    const signal = new Float32Array(3200).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / rate));
    const whole = new HighPassFilter(rate).process(signal);
    const split = new HighPassFilter(rate);
    const joined = concat([
      split.process(signal.subarray(0, 1600)),
      split.process(signal.subarray(1600)),
    ]);
    expect(Array.from(joined)).toEqual(Array.from(whole));
  });

  it('normalises quiet audio with a capped gain and leaves loud audio alone', () => {
    const quiet = new Float32Array([0.05, -0.1, 0.02]);
    expect(Math.max(...Array.from(normalise(quiet)).map(Math.abs))).toBeCloseTo(0.8, 5); // gain capped at 8
    const loud = new Float32Array([0.9, -0.5]);
    expect(normalise(loud)).toBe(loud);
  });

  it('keeps only VAD speech segments', () => {
    const rate = 10;
    const s = new Float32Array(30).map((_, i) => i);
    const kept = keepSegments(s, rate, [
      { start: 0.5, end: 1 },
      { start: 2, end: 2.3 },
    ]);
    expect(Array.from(kept)).toEqual([5, 6, 7, 8, 9, 20, 21, 22]);
  });
});

describe('Endpointer (end of speech)', () => {
  const run = (e: Endpointer, level: number, n: number) => {
    const events: string[] = [];
    for (let i = 0; i < n; i++) {
      const ev = e.push(level);
      if (ev !== 'none') {
        events.push(ev);
      }
    }
    return events;
  };

  it('detects speech, then ends the turn after the configured silence', () => {
    const e = new Endpointer({ ...DEFAULT_ENDPOINTER, silenceMs: 1000 });
    expect(run(e, 0.003, 5)).toEqual([]); // quiet room: calibration + background
    expect(run(e, 0.1, 6)).toEqual(['speech_start']);
    expect(run(e, 0.003, 9)).toEqual([]);
    expect(run(e, 0.003, 1)).toEqual(['end_of_turn']);
    expect(e.heardSpeech).toBe(true);
  });

  it('adapts to loud background noise instead of treating it as speech', () => {
    const e = new Endpointer({ ...DEFAULT_ENDPOINTER, noSpeechTimeoutMs: 4000 });
    // Constant street noise at RMS 0.05 (well above the absolute minimum).
    const events = run(e, 0.05, 40);
    expect(events).toEqual(['no_speech']);
  });

  it('hears speech over background noise', () => {
    const e = new Endpointer(DEFAULT_ENDPOINTER);
    run(e, 0.05, 10);
    expect(run(e, 0.3, 5)).toEqual(['speech_start']);
  });

  it('ignores speech that starts during calibration when computing the background', () => {
    const e = new Endpointer(DEFAULT_ENDPOINTER);
    e.push(0.3);
    e.push(0.004);
    e.push(0.3);
    expect(e.noiseFloor).toBeCloseTo(0.004);
  });

  it('times out when nobody speaks and caps very long turns', () => {
    const quiet = new Endpointer({ ...DEFAULT_ENDPOINTER, noSpeechTimeoutMs: 2000 });
    expect(run(quiet, 0.002, 30)).toEqual(['no_speech']);

    const long = new Endpointer({ ...DEFAULT_ENDPOINTER, maxTurnMs: 3000 });
    run(long, 0.002, 3);
    expect(run(long, 0.3, 40)).toEqual(['speech_start', 'max_length']);
  });

  it('does not end on short pauses between words', () => {
    const e = new Endpointer({ ...DEFAULT_ENDPOINTER, silenceMs: 1200 });
    run(e, 0.002, 3);
    run(e, 0.2, 5);
    expect(run(e, 0.002, 8)).toEqual([]); // 800 ms pause
    expect(run(e, 0.2, 3)).toEqual([]);
    expect(run(e, 0.002, 12)).toEqual(['end_of_turn']);
  });
});
