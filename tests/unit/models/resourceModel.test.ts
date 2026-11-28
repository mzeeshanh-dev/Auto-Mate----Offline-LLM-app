import {
  BUNDLED_MANIFEST,
  parseManifest,
  type ModelEntry,
} from '../../../src/modules/models/catalog/manifest';
import {
  EMPTY_CALIBRATION,
  RUNTIME_OVERHEAD_BYTES,
  activationBytes,
  assessResources,
  calibrationFactor,
  deviceCapacity,
  freeNow,
  isOffered,
  kvCacheBytes,
  measuredBandwidth,
  predictedTokensPerSecond,
  theoreticalFootprint,
  withMeasurement,
  withReading,
  type Calibration,
  type MemoryReading,
} from '../../../src/modules/models/compatibility/resourceModel';

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;
const manifest = parseManifest(BUNDLED_MANIFEST);
const model = (id: string): ModelEntry => manifest.models.find(m => m.id === id)!;

/** Readings resembling the Nubia (7.62 GiB, ~3.2 GiB free when measured over adb). */
const NUBIA: MemoryReading = {
  totalRamBytes: 7.62 * GiB,
  availRamBytes: 3.17 * GiB,
  lowMemThresholdBytes: 0.25 * GiB,
  appPssBytes: 0.15 * GiB,
};

describe('memory estimate from published model facts', () => {
  it('computes the static KV cache from the export shape', () => {
    // 2 × 28 layers × 8 KV heads × 128 head dim × 2048 tokens × 4 bytes
    expect(kvCacheBytes(model('qwen3-0.6b'))).toBe(2 * 28 * 8 * 128 * 2048 * 4);
    expect(kvCacheBytes(model('qwen3-0.6b'))).toBe(448 * MiB);
    expect(kvCacheBytes(model('qwen3-4b'))).toBe(576 * MiB);
  });

  it('adds weights, KV cache, activations and runtime overhead', () => {
    const e = model('qwen3-1.7b');
    expect(theoreticalFootprint(e)).toBe(
      1307933568 + kvCacheBytes(e) + activationBytes(e) + RUNTIME_OVERHEAD_BYTES,
    );
  });

  it('orders models by size', () => {
    const [a, b, c] = ['qwen3-0.6b', 'qwen3-1.7b', 'qwen3-4b'].map(id =>
      theoreticalFootprint(model(id)),
    );
    expect(a).toBeLessThan(b!);
    expect(b).toBeLessThan(c!);
  });

  it('speech models have no KV cache term', () => {
    expect(kvCacheBytes(model('whisper-base'))).toBe(0);
    expect(theoreticalFootprint(model('whisper-base'))).toBe(
      266797312 + 1827808 + RUNTIME_OVERHEAD_BYTES,
    );
  });
});

describe('capacity from device readings', () => {
  it('subtracts what the OS uses, the low-memory threshold and a margin', () => {
    const os = NUBIA.totalRamBytes - NUBIA.availRamBytes - NUBIA.appPssBytes;
    expect(deviceCapacity(NUBIA, EMPTY_CALIBRATION)).toBe(
      NUBIA.totalRamBytes - os - NUBIA.lowMemThresholdBytes - 256 * MiB,
    );
  });

  it('remembers the lowest OS footprint ever seen', () => {
    let cal = withReading(EMPTY_CALIBRATION, NUBIA);
    const busier = { ...NUBIA, availRamBytes: 2 * GiB };
    cal = withReading(cal, busier);
    expect(cal.osFootprintBytes).toBeCloseTo(7.62 * GiB - 3.17 * GiB - 0.15 * GiB, -3);
    // Capacity is computed with the best (lowest) footprint, not the current busy one.
    expect(deviceCapacity(busier, cal)).toBe(deviceCapacity(NUBIA, cal));
  });

  it('ignores unusable readings', () => {
    const cal = withReading(EMPTY_CALIBRATION, { ...NUBIA, availRamBytes: 0 });
    expect(cal).toBe(EMPTY_CALIBRATION);
  });

  it('free-now counts memory held by the model that will be unloaded', () => {
    expect(freeNow(NUBIA, 0)).toBe(NUBIA.availRamBytes - NUBIA.lowMemThresholdBytes);
    expect(freeNow(NUBIA, GiB)).toBe(NUBIA.availRamBytes - NUBIA.lowMemThresholdBytes + GiB);
  });
});

describe('verdicts on a Nubia-like phone', () => {
  const cal = withReading(EMPTY_CALIBRATION, NUBIA);

  it('offers 0.6B and 1.7B and hides 4B (does not fit)', () => {
    expect(assessResources(model('qwen3-0.6b'), NUBIA, cal).verdict).toBe('fits');
    expect(assessResources(model('qwen3-1.7b'), NUBIA, cal).verdict).toBe('fits');
    const big = assessResources(model('qwen3-4b'), NUBIA, cal);
    expect(big.verdict).toBe('too_large');
    expect(isOffered(big)).toBe(false);
  });

  it('a 12 GB phone with plenty free fits the 4B model', () => {
    const big: MemoryReading = {
      totalRamBytes: 11.5 * GiB,
      availRamBytes: 7 * GiB,
      lowMemThresholdBytes: 0.3 * GiB,
      appPssBytes: 0.15 * GiB,
    };
    expect(
      assessResources(model('qwen3-4b'), big, withReading(EMPTY_CALIBRATION, big)).verdict,
    ).toBe('fits');
  });

  it('a "4 GB" phone (3.6 GiB reported) only fits the smallest model', () => {
    const small: MemoryReading = {
      totalRamBytes: 3.6 * GiB,
      availRamBytes: 1.8 * GiB,
      lowMemThresholdBytes: 0.2 * GiB,
      appPssBytes: 0.1 * GiB,
    };
    const c = withReading(EMPTY_CALIBRATION, small);
    expect(assessResources(model('qwen3-0.6b'), small, c).verdict).toBe('fits');
    expect(assessResources(model('qwen3-1.7b'), small, c).verdict).toBe('too_large');
  });

  it('a "3 GB" phone (2.8 GiB reported) with 1.4 GiB free cannot hold even 0.6B with its full KV cache', () => {
    const tiny: MemoryReading = {
      totalRamBytes: 2.8 * GiB,
      availRamBytes: 1.4 * GiB,
      lowMemThresholdBytes: 0.15 * GiB,
      appPssBytes: 0.1 * GiB,
    };
    expect(
      assessResources(model('qwen3-0.6b'), tiny, withReading(EMPTY_CALIBRATION, tiny)).verdict,
    ).toBe('too_large');
  });
});

describe('calibration from measured runs', () => {
  const measured = (over: Partial<Calibration['measurements'][number]> = {}) => ({
    modelId: 'qwen3-0.6b',
    footprintBytes: 1.3 * GiB,
    predictedBytes: theoreticalFootprint(model('qwen3-0.6b')),
    tokensPerSecond: 12,
    weightsBytes: 518271616,
    measuredAt: 1,
    ...over,
  });

  it('scales predictions by the worst measured ratio, never below 0.9', () => {
    const cal = withMeasurement(EMPTY_CALIBRATION, measured());
    const ratio = (1.3 * GiB) / theoreticalFootprint(model('qwen3-0.6b'));
    expect(calibrationFactor(cal)).toBeCloseTo(ratio);
    const optimistic = withMeasurement(EMPTY_CALIBRATION, measured({ footprintBytes: 100 * MiB }));
    expect(calibrationFactor(optimistic)).toBe(0.9);
    expect(calibrationFactor(EMPTY_CALIBRATION)).toBe(1);
  });

  it('predicts other models speed from the measured memory bandwidth', () => {
    const cal = withMeasurement(EMPTY_CALIBRATION, measured());
    expect(measuredBandwidth(cal)).toBe(12 * 518271616);
    expect(predictedTokensPerSecond(model('qwen3-0.6b'), cal)).toBe(12);
    expect(predictedTokensPerSecond(model('qwen3-1.7b'), cal)).toBeCloseTo(
      (12 * 518271616) / 1307933568,
    );
  });

  it('reports speed as unknown before anything was measured (no guessing)', () => {
    expect(predictedTokensPerSecond(model('qwen3-1.7b'), EMPTY_CALIBRATION)).toBeNull();
    const a = assessResources(model('qwen3-1.7b'), NUBIA, withReading(EMPTY_CALIBRATION, NUBIA));
    expect(a.predictedTokensPerSecond).toBeNull();
    expect(a.speedMeasured).toBe(false);
  });

  it('marks slow models and hides unusably slow ones', () => {
    const roomy: MemoryReading = { ...NUBIA, totalRamBytes: 16 * GiB, availRamBytes: 12 * GiB };
    const slowDevice = withMeasurement(
      withReading(EMPTY_CALIBRATION, roomy),
      measured({ tokensPerSecond: 6 }),
    );
    expect(assessResources(model('qwen3-1.7b'), roomy, slowDevice).verdict).toBe('slow'); // ~2.4 tok/s
    expect(assessResources(model('qwen3-4b'), roomy, slowDevice).verdict).toBe('too_slow'); // ~1.2 tok/s
  });

  it('keeps one (the newest) measurement per model', () => {
    let cal = withMeasurement(EMPTY_CALIBRATION, measured({ tokensPerSecond: 5 }));
    cal = withMeasurement(cal, measured({ tokensPerSecond: 9 }));
    expect(cal.measurements).toHaveLength(1);
    expect(cal.measurements[0]!.tokensPerSecond).toBe(9);
  });
});
