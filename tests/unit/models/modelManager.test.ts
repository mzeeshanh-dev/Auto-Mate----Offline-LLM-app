import { migrate } from '../../../src/core/database/migrations';
import { BUNDLED_MANIFEST, parseManifest } from '../../../src/modules/models/catalog/manifest';
import { SqliteModelRepository } from '../../../src/modules/models/repositories/ModelRepository';
import { ModelManager, mapNativeError } from '../../../src/modules/models/services/ModelManager';
import { SqliteSettingsRepository } from '../../../src/modules/settings/SettingsRepository';
import { SettingsService } from '../../../src/modules/settings/SettingsService';
import type { InstallMarker } from '../../../src/infrastructure/native/AutoMateNative';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';
import { FakeModelFiles } from '../../support/FakeModelFiles';
import { FakeEngine } from '../../support/fakes';

const entry = parseManifest(BUNDLED_MANIFEST).models[0]!;
const KEY = `model-${entry.id}-${entry.version}`;
const GiB = 1024 ** 3;

function validMarker(): InstallMarker {
  return {
    modelId: entry.id,
    version: entry.version,
    installedAt: 1,
    files: entry.files.map(f => ({
      fileName: f.fileName,
      sizeBytes: f.sizeBytes,
      sha256: f.sha256,
      actualSizeBytes: f.sizeBytes,
      absolutePath: `/data/user/0/com.automate.app/files/models/${entry.id}/${entry.version}/${f.fileName}`,
    })),
  };
}

async function setup(files = new FakeModelFiles()) {
  const db = createTestDatabase();
  await migrate(db);
  const settings = new SettingsService(new SqliteSettingsRepository(db));
  await settings.init();
  const repository = new SqliteModelRepository(db);
  const engine = new FakeEngine();
  const manager = new ModelManager({
    files,
    repository,
    settings,
    engine,
    pollIntervalMs: 1_000_000,
  });
  await manager.init();
  return { db, files, repository, settings, engine, manager };
}

const state = (m: ModelManager) => m.state.getSnapshot().models[entry.id]!;

afterEach(() => jest.useRealTimers());

describe('ModelManager', () => {
  it('starts empty on first install: no model, IDLE, no active model', async () => {
    const { manager } = await setup();
    expect(state(manager).state).toBe('IDLE');
    expect(manager.getActiveModel()).toBeNull();
    expect(state(manager).compatibility?.verdict).toBe('supported');
  });

  it('downloads, verifies and installs, then becomes the active model', async () => {
    const { manager, files } = await setup();
    await manager.startDownload(entry.id);
    expect(state(manager).state).toBe('QUEUED');
    expect(files.enqueued).toHaveLength(1);
    expect(files.enqueued[0]!.files[0]!.sha256).toBe(entry.files[0]!.sha256);

    files.status[KEY] = {
      workState: 'RUNNING',
      partialBytes: 0,
      phase: 'DOWNLOADING',
      bytesDone: 1000,
      bytesTotal: 2000,
    };
    await manager.poll();
    expect(state(manager).state).toBe('DOWNLOADING');
    expect(state(manager).bytesDone).toBe(1000);

    files.status[KEY] = { workState: 'SUCCEEDED', partialBytes: 0, phase: 'READY' };
    files.markers[`${entry.id}@${entry.version}`] = validMarker();
    await manager.poll();
    expect(state(manager).state).toBe('READY');
    const active = manager.getActiveModel();
    expect(active?.modelPath).toMatch(/\.pte$/);
    expect(active?.tokenizerConfigPath).toMatch(/tokenizer_config\.json$/);
  });

  it('prevents duplicate concurrent downloads', async () => {
    const { manager } = await setup();
    await manager.startDownload(entry.id);
    await expect(manager.startDownload(entry.id)).rejects.toMatchObject({
      code: 'DOWNLOAD_IN_PROGRESS',
    });
  });

  it('refuses to install when the marker hash does not match the trusted manifest', async () => {
    const { manager, files } = await setup();
    await manager.startDownload(entry.id);
    const bad = validMarker();
    bad.files[0] = { ...bad.files[0]!, sha256: 'f'.repeat(64) };
    files.markers[`${entry.id}@${entry.version}`] = bad;
    files.status[KEY] = { workState: 'SUCCEEDED', partialBytes: 0 };
    await manager.poll();
    expect(state(manager).state).toBe('ERROR');
    expect(state(manager).errorCode).toBe('CHECKSUM_MISMATCH');
    expect(files.deleted).toContain(`${entry.id}@${entry.version}`);
    expect(manager.getActiveModel()).toBeNull();
  });

  it('refuses truncated files even if the marker claims success', async () => {
    const { manager, files } = await setup();
    await manager.startDownload(entry.id);
    const bad = validMarker();
    bad.files[0] = { ...bad.files[0]!, actualSizeBytes: 100 };
    files.markers[`${entry.id}@${entry.version}`] = bad;
    files.status[KEY] = { workState: 'SUCCEEDED', partialBytes: 0 };
    await manager.poll();
    expect(state(manager).state).toBe('ERROR');
  });

  it('maps native failures to typed errors', async () => {
    const { manager, files } = await setup();
    await manager.startDownload(entry.id);
    files.status[KEY] = { workState: 'FAILED', partialBytes: 0, errorCode: 'CHECKSUM_MISMATCH' };
    await manager.poll();
    expect(state(manager).errorCode).toBe('CHECKSUM_MISMATCH');
    expect(mapNativeError('HOST_NOT_ALLOWED')).toBe('INVALID_MANIFEST');
    expect(mapNativeError('HTTP_503')).toBe('DOWNLOAD_FAILED');
  });

  it('rejects incompatible devices before downloading', async () => {
    const files = new FakeModelFiles();
    files.device = { ...files.device, abis: ['armeabi-v7a'] };
    const { manager } = await setup(files);
    await expect(manager.startDownload(entry.id)).rejects.toMatchObject({
      code: 'MODEL_INCOMPATIBLE',
    });
    expect(state(manager).state).toBe('ERROR');
    expect(files.enqueued).toHaveLength(0);
  });

  it('rejects when storage is insufficient', async () => {
    const files = new FakeModelFiles();
    files.device = { ...files.device, freeStorageBytes: 0.2 * GiB };
    const { manager } = await setup(files);
    await expect(manager.startDownload(entry.id)).rejects.toMatchObject({
      code: 'INSUFFICIENT_STORAGE',
    });
    expect(files.enqueued).toHaveLength(0);
  });

  it('pauses and resumes, keeping partial data', async () => {
    const { manager, files } = await setup();
    await manager.startDownload(entry.id);
    files.status[KEY] = {
      workState: 'RUNNING',
      partialBytes: 0,
      phase: 'DOWNLOADING',
      bytesDone: 5000,
      bytesTotal: 10000,
    };
    await manager.poll();
    await manager.pauseDownload(entry.id);
    expect(state(manager).state).toBe('PAUSED');
    expect(files.paused).toEqual([KEY]);
    await manager.startDownload(entry.id);
    expect(state(manager).state).toBe('QUEUED');
    expect(files.enqueued).toHaveLength(2);
  });

  it('cancel deletes partial data and returns to CANCELLED', async () => {
    const { manager, files } = await setup();
    await manager.startDownload(entry.id);
    await manager.cancelDownload(entry.id);
    expect(state(manager).state).toBe('CANCELLED');
    expect(files.cancelled).toEqual([KEY]);
  });

  it('recovers after process death mid-download: job lost -> PAUSED with partial bytes', async () => {
    const files = new FakeModelFiles();
    const first = await setup(files);
    await first.manager.startDownload(entry.id);
    files.status[KEY] = {
      workState: 'RUNNING',
      partialBytes: 0,
      phase: 'DOWNLOADING',
      bytesDone: 7000,
      bytesTotal: 10000,
    };
    await first.manager.poll();
    first.manager.dispose();

    // Process dies; WorkManager job gone.
    files.status[KEY] = { workState: 'NONE', partialBytes: 7000 };
    const settings = new SettingsService(new SqliteSettingsRepository(first.db));
    await settings.init();
    const again = new ModelManager({
      files,
      repository: new SqliteModelRepository(first.db),
      settings,
      engine: new FakeEngine(),
      pollIntervalMs: 1_000_000,
    });
    await again.init();
    expect(again.state.getSnapshot().models[entry.id]!.state).toBe('PAUSED');
    expect(again.state.getSnapshot().models[entry.id]!.bytesDone).toBe(7000);
    again.dispose();
  });

  it('restores an installed model on restart and drops it if files disappeared', async () => {
    const files = new FakeModelFiles();
    const first = await setup(files);
    await first.manager.startDownload(entry.id);
    files.markers[`${entry.id}@${entry.version}`] = validMarker();
    files.status[KEY] = { workState: 'SUCCEEDED', partialBytes: 0 };
    await first.manager.poll();
    first.manager.dispose();

    const settings = new SettingsService(new SqliteSettingsRepository(first.db));
    await settings.init();
    const restarted = new ModelManager({
      files,
      repository: new SqliteModelRepository(first.db),
      settings,
      engine: null,
    });
    await restarted.init();
    expect(restarted.getActiveModel()?.modelId).toBe(entry.id);
    restarted.dispose();

    files.markers[`${entry.id}@${entry.version}`] = null; // user cleared app files / corruption
    const settings2 = new SettingsService(new SqliteSettingsRepository(first.db));
    await settings2.init();
    const again = new ModelManager({
      files,
      repository: new SqliteModelRepository(first.db),
      settings: settings2,
      engine: null,
    });
    await again.init();
    expect(again.state.getSnapshot().models[entry.id]!.state).toBe('IDLE');
    expect(again.getActiveModel()).toBeNull();
    again.dispose();
  });

  it('deletes an installed model, unloading it first', async () => {
    const { manager, files, engine } = await setup();
    await manager.startDownload(entry.id);
    files.markers[`${entry.id}@${entry.version}`] = validMarker();
    files.status[KEY] = { workState: 'SUCCEEDED', partialBytes: 0 };
    await manager.poll();
    await engine.load(manager.getActiveModel()!);
    await manager.deleteModel(entry.id);
    expect(engine.state.getSnapshot().status).toBe('unloaded');
    expect(state(manager).state).toBe('IDLE');
    expect(manager.getActiveModel()).toBeNull();
  });

  it('full integrity re-check removes a tampered model', async () => {
    const { manager, files } = await setup();
    await manager.startDownload(entry.id);
    files.markers[`${entry.id}@${entry.version}`] = validMarker();
    files.status[KEY] = { workState: 'SUCCEEDED', partialBytes: 0 };
    await manager.poll();
    for (const f of entry.files) {
      files.hashes[`${entry.id}@${entry.version}/${f.fileName}`] = f.sha256;
    }
    expect(await manager.verifyIntegrity(entry.id)).toBe(true);
    files.hashes[`${entry.id}@${entry.version}/${entry.files[0]!.fileName}`] = '0'.repeat(64);
    expect(await manager.verifyIntegrity(entry.id)).toBe(false);
    expect(state(manager).errorCode).toBe('CHECKSUM_MISMATCH');
  });

  it('unloads the model under memory pressure', async () => {
    const { manager, files, engine } = await setup();
    await manager.startDownload(entry.id);
    files.markers[`${entry.id}@${entry.version}`] = validMarker();
    files.status[KEY] = { workState: 'SUCCEEDED', partialBytes: 0 };
    await manager.poll();
    await engine.load(manager.getActiveModel()!);
    files.memoryListener?.(15);
    await Promise.resolve();
    await Promise.resolve();
    expect(engine.state.getSnapshot().status).toBe('unloaded');
  });

  it('refuses to load when available memory is too low', async () => {
    const files = new FakeModelFiles();
    files.device = { ...files.device, availRamBytes: 0.2 * GiB };
    const { manager } = await setup(files);
    await expect(manager.preloadCheck(entry.id)).rejects.toMatchObject({
      code: 'INSUFFICIENT_MEMORY',
    });
  });
});
