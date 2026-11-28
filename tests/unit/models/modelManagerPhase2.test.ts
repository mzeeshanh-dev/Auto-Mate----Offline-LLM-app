import { migrate } from '../../../src/core/database/migrations';
import {
  BUNDLED_MANIFEST,
  parseManifest,
  type ModelEntry,
} from '../../../src/modules/models/catalog/manifest';
import { theoreticalFootprint } from '../../../src/modules/models/compatibility/resourceModel';
import { MemoryCalibrationStore } from '../../../src/modules/models/repositories/CalibrationRepository';
import { SqliteModelRepository } from '../../../src/modules/models/repositories/ModelRepository';
import { ModelManager, isListed } from '../../../src/modules/models/services/ModelManager';
import { SqliteSettingsRepository } from '../../../src/modules/settings/SettingsRepository';
import { SettingsService } from '../../../src/modules/settings/SettingsService';
import type { InstallMarker } from '../../../src/infrastructure/native/AutoMateNative';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';
import { FakeModelFiles } from '../../support/FakeModelFiles';
import { FakeEngine } from '../../support/fakes';
import { FakeStt } from '../../support/FakeVoice';

const GiB = 1024 ** 3;
const manifest = parseManifest(BUNDLED_MANIFEST);
const byId = (id: string): ModelEntry => manifest.models.find(m => m.id === id)!;

function markerFor(e: ModelEntry): InstallMarker {
  return {
    modelId: e.id,
    version: e.version,
    installedAt: 1,
    files: e.files.map(f => ({
      fileName: f.fileName,
      sizeBytes: f.sizeBytes,
      sha256: f.sha256,
      actualSizeBytes: f.sizeBytes,
      absolutePath: `/data/user/0/com.automate.app/files/models/${e.id}/${e.version}/${f.fileName}`,
    })),
  };
}

async function setup(installed: string[] = [], files = new FakeModelFiles()) {
  for (const id of installed) {
    const e = byId(id);
    files.markers[`${e.id}@${e.version}`] = markerFor(e);
    files.storedBytes[`${e.id}@${e.version}`] = e.files.reduce((s, f) => s + f.sizeBytes, 0);
  }
  const db = createTestDatabase();
  await migrate(db);
  const settings = new SettingsService(new SqliteSettingsRepository(db));
  await settings.init();
  const engine = new FakeEngine();
  const stt = new FakeStt();
  const calibration = new MemoryCalibrationStore();
  const manager = new ModelManager({
    files,
    repository: new SqliteModelRepository(db),
    settings,
    engine,
    speech: { loadedModelId: () => stt.loadedModelId(), unload: () => stt.unload() },
    calibration,
    pollIntervalMs: 1_000_000,
  });
  await manager.init();
  return { manager, files, settings, engine, stt, calibration };
}

describe('catalog', () => {
  it('validates every bundled entry with pinned hashes, kinds and required files', () => {
    expect(manifest.models.map(m => [m.id, m.kind])).toEqual([
      ['qwen3-0.6b', 'llm'],
      ['qwen3-1.7b', 'llm'],
      ['qwen3-4b', 'llm'],
      ['whisper-base', 'stt'],
      ['whisper-tiny', 'stt'],
    ]);
    for (const m of manifest.models) {
      for (const f of m.files) {
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(f.url.startsWith('https://huggingface.co/software-mansion/')).toBe(true);
      }
    }
  });

  it('rejects an llm entry without architecture and an stt entry without a VAD file', () => {
    const llm = {
      ...(BUNDLED_MANIFEST as { models: object[] }).models[0],
      architecture: undefined,
    };
    expect(() => parseManifest({ schemaVersion: 1, models: [llm] })).toThrow();
    const stt = byId('whisper-base');
    const noVad = { ...stt, files: stt.files.filter(f => f.role !== 'vad') };
    expect(() => parseManifest({ schemaVersion: 1, models: [noVad] })).toThrow();
  });
});

describe('ModelManager phase 2', () => {
  it('lists models that fit this phone and hides the rest', async () => {
    const { manager } = await setup();
    const views = manager.state.getSnapshot().models;
    expect(isListed(views['qwen3-0.6b']!)).toBe(true);
    expect(isListed(views['qwen3-1.7b']!)).toBe(true);
    expect(isListed(views['qwen3-4b']!)).toBe(false);
    expect(views['qwen3-4b']!.resources?.verdict).toBe('too_large');
    expect(isListed(views['whisper-base']!)).toBe(true);
  });

  it('installs a voice model separately from the chat model', async () => {
    const { manager } = await setup(['qwen3-0.6b', 'whisper-base']);
    expect(manager.getActiveModel()?.modelId).toBe('qwen3-0.6b');
    expect(manager.getActiveModel()?.historyLimit).toBe(8);
    const speech = manager.getSpeechModel();
    expect(speech?.modelId).toBe('whisper-base');
    expect(speech?.vadPath.endsWith('fsmn_vad_xnnpack_fp32.pte')).toBe(true);
    await expect(manager.setActiveModel('whisper-base')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('prefers the better-ranked voice model when both are installed', async () => {
    const { manager } = await setup(['whisper-tiny', 'whisper-base']);
    expect(manager.getSpeechModel()?.modelId).toBe('whisper-base');
  });

  it('deleting unloads the model first, removes all files and reports bytes freed', async () => {
    const { manager, engine, files } = await setup(['qwen3-0.6b']);
    await engine.load(manager.getActiveModel()!);
    const before = manager.state.getSnapshot().storageBytes;
    const freed = await manager.deleteModel('qwen3-0.6b');
    expect(engine.state.getSnapshot().status).toBe('unloaded');
    expect(freed).toBe(before);
    expect(files.deleted).toContain('qwen3-0.6b@rne-v0.11.0');
    expect(manager.state.getSnapshot().storageBytes).toBe(0);
    expect(manager.getActiveModel()).toBeNull();
  });

  it('deleting the voice model unloads it from the speech runtime', async () => {
    const { manager, stt } = await setup(['qwen3-0.6b', 'whisper-base']);
    await stt.load(manager.getSpeechModel()!);
    await manager.deleteModel('whisper-base');
    expect(stt.loadedModelId()).toBeNull();
    expect(manager.getSpeechModel()).toBeNull();
    expect(manager.getActiveModel()?.modelId).toBe('qwen3-0.6b');
  });

  it('refuses to delete while generating', async () => {
    const { manager, engine } = await setup(['qwen3-0.6b']);
    engine.state.set({ status: 'generating', modelId: 'qwen3-0.6b', errorCode: null, loadMs: 1 });
    await expect(manager.deleteModel('qwen3-0.6b')).rejects.toMatchObject({ code: 'RUNTIME_BUSY' });
  });

  it('remove-all deletes every model, sweeps leftovers and resets state', async () => {
    const files = new FakeModelFiles();
    files.storedBytes['old-model@v0'] = 123; // leftover from an older app version
    const { manager, settings } = await setup(['qwen3-0.6b', 'whisper-base'], files);
    const freed = await manager.deleteAllModels();
    expect(freed).toBeGreaterThan(500_000_000);
    expect(files.orphanKeeps.at(-1)).toEqual([]);
    expect(files.storedBytes).toEqual({});
    expect(manager.getActiveModel()).toBeNull();
    expect(manager.getSpeechModel()).toBeNull();
    expect(settings.current.activeModelId).toBeNull();
    for (const v of Object.values(manager.state.getSnapshot().models)) {
      expect(v.state).toBe('IDLE');
    }
  });

  it('preload check uses the calibrated footprint and explains the shortfall', async () => {
    const files = new FakeModelFiles();
    files.device = { ...files.device, availRamBytes: 0.8 * GiB };
    const { manager } = await setup(['qwen3-0.6b'], files);
    await expect(manager.preloadCheck('qwen3-0.6b')).rejects.toMatchObject({
      code: 'INSUFFICIENT_MEMORY',
      message: expect.stringMatching(/needs about .* GB of memory/),
    });
  });

  it('measures the real footprint after the first reply and persists the calibration', async () => {
    const files = new FakeModelFiles();
    const { manager, calibration } = await setup(['qwen3-0.6b'], files);
    files.pssKb = 200 * 1024; // 200 MB before load
    await manager.preloadCheck('qwen3-0.6b');
    files.pssKb = (200 + 1300) * 1024; // +1.3 GB after a reply
    await manager.recordGeneration('qwen3-0.6b', { tokensPerSecond: 11, generatedTokens: 64 });
    const m = calibration.value.measurements.find(x => x.modelId === 'qwen3-0.6b')!;
    expect(m.footprintBytes).toBe(1300 * 1024 * 1024);
    expect(m.predictedBytes).toBe(theoreticalFootprint(byId('qwen3-0.6b')));
    expect(m.tokensPerSecond).toBe(11);
    // Other models now get a speed estimate derived from the measured bandwidth.
    const tps =
      manager.state.getSnapshot().models['qwen3-1.7b']!.resources?.predictedTokensPerSecond;
    expect(tps).toBeCloseTo((11 * 518271616) / 1307933568);
  });

  it('ignores too-short replies for calibration', async () => {
    const { manager, calibration } = await setup(['qwen3-0.6b']);
    await manager.recordGeneration('qwen3-0.6b', { tokensPerSecond: 20, generatedTokens: 3 });
    expect(calibration.value.measurements).toHaveLength(0);
  });
});
