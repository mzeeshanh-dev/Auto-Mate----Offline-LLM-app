import { BUNDLED_MANIFEST, parseManifest } from '../../../src/modules/models/catalog/manifest';
import {
  assessCompatibility,
  canLoadNow,
  deviceTier,
  requiredStorage,
  type DeviceCapabilities,
} from '../../../src/modules/models/compatibility/compatibility';

const GiB = 1024 ** 3;
const entry = parseManifest(BUNDLED_MANIFEST).models[0]!;

function device(p: Partial<DeviceCapabilities> = {}): DeviceCapabilities {
  return {
    totalRamBytes: 7.6 * GiB,
    availRamBytes: 3 * GiB,
    lowMemory: false,
    apiLevel: 34,
    abis: ['arm64-v8a'],
    freeStorageBytes: 50 * GiB,
    manufacturer: 'x',
    model: 'y',
    isEmulator: false,
    ...p,
  };
}

describe('device tiers', () => {
  it.each([
    [{ abis: ['armeabi-v7a'] }, 'unsupported'],
    [{ apiLevel: 25 }, 'unsupported'],
    [{ totalRamBytes: 2 * GiB }, 'unsupported'],
    [{ totalRamBytes: 3.6 * GiB }, 'low'],
    [{ apiLevel: 29 }, 'low'],
    [{ totalRamBytes: 7.6 * GiB }, 'mid'],
    [{ totalRamBytes: 11.5 * GiB }, 'high'],
    [{ abis: ['x86_64'] }, 'mid'],
  ])('%j -> %s', (patch, tier) => {
    expect(deviceTier(device(patch as Partial<DeviceCapabilities>))).toBe(tier);
  });
});

describe('assessCompatibility', () => {
  it('supports a modern 8 GB arm64 phone', () => {
    const r = assessCompatibility(entry, device());
    expect(r.verdict).toBe('supported');
    expect(r.reasons).toEqual([]);
  });

  it('rejects 32-bit-only devices with a clear reason', () => {
    const r = assessCompatibility(entry, device({ abis: ['armeabi-v7a', 'armeabi'] }));
    expect(r.verdict).toBe('unsupported');
    expect(r.reasons[0]).toMatch(/64-bit/);
  });

  it('marks API 26-32 as best effort', () => {
    const r = assessCompatibility(entry, device({ apiLevel: 28 }));
    expect(r.verdict).toBe('best_effort');
    expect(r.warnings.join(' ')).toMatch(/best-effort/);
  });

  it('rejects devices with too little physical RAM', () => {
    const r = assessCompatibility(entry, device({ totalRamBytes: 2 * GiB }));
    expect(r.verdict).toBe('unsupported');
    expect(r.reasons.join(' ')).toMatch(/RAM/);
  });

  it('warns (but allows) low free storage, emulator and low-memory state', () => {
    const r = assessCompatibility(
      entry,
      device({ freeStorageBytes: 0.1 * GiB, isEmulator: true, lowMemory: true }),
    );
    expect(r.verdict).toBe('supported');
    expect(r.warnings.length).toBe(3);
  });

  it('recommends smaller context on weaker tiers', () => {
    expect(
      assessCompatibility(entry, device({ totalRamBytes: 3.6 * GiB })).recommendedContextTokens,
    ).toBe(1024);
    expect(
      assessCompatibility(entry, device({ totalRamBytes: 12 * GiB })).recommendedContextTokens,
    ).toBe(4096);
  });

  it('requires artifact size plus headroom in storage', () => {
    expect(requiredStorage(entry)).toBeGreaterThan(530_000_000);
  });

  it('refuses to load when free memory is clearly insufficient', () => {
    expect(canLoadNow(entry, device({ availRamBytes: 0.3 * GiB })).ok).toBe(false);
    expect(canLoadNow(entry, device({ availRamBytes: 2 * GiB })).ok).toBe(true);
  });
});
