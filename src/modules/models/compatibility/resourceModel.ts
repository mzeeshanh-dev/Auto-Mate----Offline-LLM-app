import type { ModelEntry } from '../catalog/manifest';

/**
 * Resource model: can this device run this model, and how fast?
 *
 * Every input is either a published fact about the model (file sizes, the
 * transformer shape from config.json, the static KV-cache length of the
 * ExecuTorch export) or a measurement taken on this device. Nothing is keyed
 * on device names or marketing RAM sizes.
 *
 * Memory (bytes the model needs while generating):
 *
 *   weights      = size of the .pte (packed weights are resident while decoding:
 *                  every weight is read for every generated token)
 *   kvCache      = 2 (K and V) × layers × kvHeads × headDim × maxSeqLen × bytesPerValue
 *                  (ExecuTorch allocates the cache for the full export length up front)
 *   activations  = maxSeqLen × hiddenSize × 4 bytes × ACTIVATION_BUFFERS
 *                  (largest prefill chunk; a theoretical upper bound)
 *   runtime      = RUNTIME_OVERHEAD (tokenizer, ExecuTorch + XNNPACK workspaces)
 *
 *   predicted    = (weights + kvCache + activations + runtime) × calibration
 *
 * `calibration` is measured: after a model has generated a reply, the real
 * growth of this process's memory (PSS) is divided by the prediction. The
 * largest observed ratio is applied to every model (never below
 * MIN_CALIBRATION, so measurement noise cannot make the estimate optimistic).
 *
 * Capacity (bytes the app may use without pushing Android into low memory):
 *
 *   osFootprint  = totalRam − availRam − appPss   (measured; the lowest value
 *                  seen across launches is kept: that is what the OS itself needs)
 *   capacity     = totalRam − osFootprint − lowMemoryThreshold − SAFETY_MARGIN
 *   freeNow      = availRam − lowMemoryThreshold + memory held by our loaded model
 *
 *   fits device  ⇔ predicted ≤ capacity        (decides whether the model is listed)
 *   loadable now ⇔ predicted ≤ freeNow         (checked right before loading)
 *
 * Speed: decoding is limited by memory bandwidth because each token reads all
 * weights once. From any measured run, bandwidth = tokensPerSecond × weights.
 * Predicted speed for another model = bandwidth ÷ its weights. With no
 * measurement yet, speed is reported as unknown (never guessed).
 */

const MiB = 1024 ** 2;
export const RUNTIME_OVERHEAD_BYTES = 160 * MiB;
export const ACTIVATION_BUFFERS = 6;
export const SAFETY_MARGIN_BYTES = 256 * MiB;
export const MIN_CALIBRATION = 0.9;
export const MAX_CALIBRATION = 3;
/** Below this predicted speed a chat model is not usable and is hidden. */
export const MIN_USABLE_TOKENS_PER_SECOND = 1.5;
/** Below this predicted speed a chat model is shown with a "slow" warning. */
export const SLOW_TOKENS_PER_SECOND = 4;

export interface MemoryReading {
  readonly totalRamBytes: number;
  readonly availRamBytes: number;
  /** ActivityManager.MemoryInfo.threshold: below this availMem, Android starts killing apps. */
  readonly lowMemThresholdBytes: number;
  /** This app's PSS at the time of the reading. */
  readonly appPssBytes: number;
}

/** A measured run of a model on this device. */
export interface ModelMeasurement {
  readonly modelId: string;
  /** PSS growth from before load to after a reply (bytes). */
  readonly footprintBytes: number;
  /** Prediction (uncalibrated) for the same model, for the ratio. */
  readonly predictedBytes: number;
  /** Decode speed of that run. */
  readonly tokensPerSecond: number;
  /** Bytes of weights read per token (model file size). */
  readonly weightsBytes: number;
  readonly measuredAt: number;
}

export interface Calibration {
  /** Lowest OS footprint seen on this device (bytes), or null before the first reading. */
  readonly osFootprintBytes: number | null;
  readonly measurements: readonly ModelMeasurement[];
}

export const EMPTY_CALIBRATION: Calibration = { osFootprintBytes: null, measurements: [] };

export function weightsBytes(entry: ModelEntry): number {
  return entry.files
    .filter(f => f.role === 'model' || f.role === 'vad')
    .reduce((s, f) => s + f.sizeBytes, 0);
}

export function kvCacheBytes(entry: ModelEntry): number {
  const a = entry.architecture;
  if (!a) {
    return 0;
  }
  return 2 * a.layers * a.kvHeads * a.headDim * a.maxSeqLen * a.kvBytesPerValue;
}

export function activationBytes(entry: ModelEntry): number {
  const a = entry.architecture;
  if (!a) {
    return 0;
  }
  return a.maxSeqLen * a.hiddenSize * 4 * ACTIVATION_BUFFERS;
}

/** Uncalibrated first-principles estimate (bytes). */
export function theoreticalFootprint(entry: ModelEntry): number {
  return (
    weightsBytes(entry) + kvCacheBytes(entry) + activationBytes(entry) + RUNTIME_OVERHEAD_BYTES
  );
}

/** Ratio measured ÷ predicted, clamped to [MIN_CALIBRATION, MAX_CALIBRATION]; 1 with no data. */
export function calibrationFactor(cal: Calibration): number {
  const ratios = cal.measurements
    .filter(m => m.predictedBytes > 0 && m.footprintBytes > 0)
    .map(m => m.footprintBytes / m.predictedBytes);
  if (ratios.length === 0) {
    return 1;
  }
  return Math.min(MAX_CALIBRATION, Math.max(MIN_CALIBRATION, ...ratios));
}

export function predictedFootprint(entry: ModelEntry, cal: Calibration): number {
  return Math.round(theoreticalFootprint(entry) * calibrationFactor(cal));
}

/** OS footprint from one reading (never negative). */
export function osFootprintOf(reading: MemoryReading): number {
  return Math.max(0, reading.totalRamBytes - reading.availRamBytes - reading.appPssBytes);
}

/** Keeps the lowest OS footprint ever observed (what the system needs with little else running). */
export function withReading(cal: Calibration, reading: MemoryReading): Calibration {
  if (reading.totalRamBytes <= 0 || reading.availRamBytes <= 0) {
    return cal;
  }
  const fp = osFootprintOf(reading);
  const next = cal.osFootprintBytes === null ? fp : Math.min(cal.osFootprintBytes, fp);
  return next === cal.osFootprintBytes ? cal : { ...cal, osFootprintBytes: next };
}

/** Adds (or replaces) the measurement for a model; keeps the newest per model. */
export function withMeasurement(cal: Calibration, m: ModelMeasurement): Calibration {
  return {
    ...cal,
    measurements: [...cal.measurements.filter(x => x.modelId !== m.modelId), m],
  };
}

export function deviceCapacity(reading: MemoryReading, cal: Calibration): number {
  const os = Math.min(cal.osFootprintBytes ?? Number.POSITIVE_INFINITY, osFootprintOf(reading));
  return Math.max(
    0,
    reading.totalRamBytes - os - reading.lowMemThresholdBytes - SAFETY_MARGIN_BYTES,
  );
}

export function freeNow(reading: MemoryReading, heldByLoadedModelBytes: number): number {
  return Math.max(0, reading.availRamBytes - reading.lowMemThresholdBytes + heldByLoadedModelBytes);
}

/** Effective memory bandwidth (bytes/s) from measurements; median; null with none. */
export function measuredBandwidth(cal: Calibration): number | null {
  const values = cal.measurements
    .filter(m => m.tokensPerSecond > 0 && m.weightsBytes > 0)
    .map(m => m.tokensPerSecond * m.weightsBytes)
    .sort((a, b) => a - b);
  if (values.length === 0) {
    return null;
  }
  const mid = Math.floor(values.length / 2);
  return values.length % 2 === 1 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

export function predictedTokensPerSecond(entry: ModelEntry, cal: Calibration): number | null {
  if (entry.kind !== 'llm') {
    return null;
  }
  const own = cal.measurements.find(m => m.modelId === entry.id && m.tokensPerSecond > 0);
  if (own) {
    return own.tokensPerSecond;
  }
  const bw = measuredBandwidth(cal);
  const w = weightsBytes(entry);
  return bw !== null && w > 0 ? bw / w : null;
}

export type FitVerdict = 'fits' | 'slow' | 'too_large' | 'too_slow';

export interface ResourceAssessment {
  readonly verdict: FitVerdict;
  readonly predictedBytes: number;
  readonly capacityBytes: number;
  /** Measured, or derived from a measured bandwidth; null when nothing was measured yet. */
  readonly predictedTokensPerSecond: number | null;
  /** True when the speed number comes from this exact model's own run. */
  readonly speedMeasured: boolean;
  readonly calibrated: boolean;
}

export function assessResources(
  entry: ModelEntry,
  reading: MemoryReading,
  cal: Calibration,
): ResourceAssessment {
  const predictedBytes = predictedFootprint(entry, cal);
  const capacityBytes = deviceCapacity(reading, cal);
  const tps = predictedTokensPerSecond(entry, cal);
  const speedMeasured = cal.measurements.some(m => m.modelId === entry.id && m.tokensPerSecond > 0);
  let verdict: FitVerdict = 'fits';
  if (predictedBytes > capacityBytes) {
    verdict = 'too_large';
  } else if (tps !== null && tps < MIN_USABLE_TOKENS_PER_SECOND) {
    verdict = 'too_slow';
  } else if (tps !== null && tps < SLOW_TOKENS_PER_SECOND) {
    verdict = 'slow';
  }
  return {
    verdict,
    predictedBytes,
    capacityBytes,
    predictedTokensPerSecond: tps,
    speedMeasured,
    calibrated: cal.measurements.length > 0,
  };
}

/** Whether a model should be offered on this device at all. */
export function isOffered(a: ResourceAssessment): boolean {
  return a.verdict === 'fits' || a.verdict === 'slow';
}
