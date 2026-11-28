import type { ModelEntry } from '../catalog/manifest';
import { totalSize } from '../catalog/manifest';

/** Facts about the device, read from Android APIs (never "virtual RAM"). */
export interface DeviceCapabilities {
  /** ActivityManager.MemoryInfo.totalMem: physical RAM visible to the OS. */
  readonly totalRamBytes: number;
  readonly availRamBytes: number;
  readonly lowMemory: boolean;
  readonly apiLevel: number;
  readonly abis: readonly string[];
  readonly freeStorageBytes: number;
  readonly manufacturer: string;
  readonly model: string;
  readonly isEmulator: boolean;
}

export type DeviceTier = 'unsupported' | 'low' | 'mid' | 'high';

const GiB = 1024 ** 3;

/**
 * Initial tier thresholds (see docs/architecture/device-compatibility.md).
 * totalMem reports slightly less than the marketed RAM (kernel reservations),
 * so thresholds sit a little below marketing sizes (e.g. "4 GB" ≈ 3.6 GiB).
 */
export function deviceTier(caps: DeviceCapabilities): DeviceTier {
  const arm64 = caps.abis.includes('arm64-v8a');
  const x64 = caps.abis.includes('x86_64');
  if ((!arm64 && !x64) || caps.apiLevel < 26 || caps.totalRamBytes < 2.6 * GiB) {
    return 'unsupported';
  }
  if (caps.totalRamBytes < 5.2 * GiB || caps.apiLevel < 33) {
    return 'low';
  }
  if (caps.totalRamBytes < 10.5 * GiB) {
    return 'mid';
  }
  return 'high';
}

export type CompatibilityVerdict = 'supported' | 'best_effort' | 'unsupported';

export interface CompatibilityReport {
  readonly verdict: CompatibilityVerdict;
  readonly tier: DeviceTier;
  readonly reasons: readonly string[];
  readonly warnings: readonly string[];
  /** Suggested context window for this device/model. */
  readonly recommendedContextTokens: number;
  readonly requiredStorageBytes: number;
}

/** Free space needed: artifacts + 20% headroom + 300 MB reserve for the OS/app. */
export function requiredStorage(entry: ModelEntry): number {
  return Math.ceil(totalSize(entry) * 1.2) + 300 * 1024 ** 2;
}

function fmtGiB(bytes: number): string {
  return `${(bytes / GiB).toFixed(1)} GB`;
}

export function assessCompatibility(
  entry: ModelEntry,
  caps: DeviceCapabilities,
): CompatibilityReport {
  const reasons: string[] = [];
  const warnings: string[] = [];
  const tier = deviceTier(caps);
  const req = entry.requirements;

  const abiOk = req.abis.some(a => caps.abis.includes(a));
  if (!abiOk) {
    reasons.push(
      `This model needs a 64-bit processor (${req.abis.join(' or ')}). This device reports ${
        caps.abis.join(', ') || 'unknown'
      }.`,
    );
  }
  if (caps.apiLevel < req.minApiLevel) {
    reasons.push(
      `Requires Android API ${req.minApiLevel} or newer (this device: API ${caps.apiLevel}).`,
    );
  }
  if (caps.totalRamBytes < req.minRamBytes * 0.87) {
    reasons.push(
      `Requires about ${fmtGiB(req.minRamBytes)} of RAM (this device: ${fmtGiB(
        caps.totalRamBytes,
      )}).`,
    );
  }

  const required = requiredStorage(entry);
  if (caps.freeStorageBytes < required) {
    warnings.push(
      `Needs ${fmtGiB(required)} of free storage; ${fmtGiB(caps.freeStorageBytes)} available.`,
    );
  }
  if (caps.apiLevel < req.supportedApiLevel && caps.apiLevel >= req.minApiLevel) {
    warnings.push(
      `Android API ${caps.apiLevel} is best-effort; API ${req.supportedApiLevel}+ is the tested baseline.`,
    );
  }
  if (caps.totalRamBytes < req.recommendedRamBytes * 0.87 && reasons.length === 0) {
    warnings.push(
      'This device has limited RAM. Expect slower responses and a smaller conversation memory.',
    );
  }
  if (caps.isEmulator) {
    warnings.push('Running on an emulator. Performance does not represent real devices.');
  }
  if (caps.lowMemory) {
    warnings.push(
      'The system currently reports low memory. Close other apps before loading the model.',
    );
  }

  const verdict: CompatibilityVerdict =
    reasons.length > 0
      ? 'unsupported'
      : tier === 'low' || caps.apiLevel < req.supportedApiLevel
      ? 'best_effort'
      : 'supported';

  const recommendedContextTokens =
    tier === 'high'
      ? Math.min(4096, entry.contextLength)
      : tier === 'mid'
      ? Math.min(2048, entry.contextLength)
      : 1024;

  return {
    verdict,
    tier,
    reasons,
    warnings,
    recommendedContextTokens,
    requiredStorageBytes: required,
  };
}

/** Runtime pre-load check: refuses to load when available memory is clearly too low. */
export function canLoadNow(
  entry: ModelEntry,
  caps: DeviceCapabilities,
): { ok: boolean; reason?: string } {
  const modelBytes = entry.files.find(f => f.role === 'model')?.sizeBytes ?? 0;
  // The model weights are mmapped/loaded plus KV cache and activations; require ~1.3x free.
  const needed = modelBytes * 1.3;
  if (caps.availRamBytes > 0 && caps.availRamBytes < needed) {
    return {
      ok: false,
      reason: `Only ${fmtGiB(caps.availRamBytes)} of memory is free; about ${fmtGiB(
        needed,
      )} is needed to load the model.`,
    };
  }
  return { ok: true };
}
