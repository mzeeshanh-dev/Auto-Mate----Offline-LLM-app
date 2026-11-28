import { AppError, toAppError, type AppErrorCode } from '../../../core/errors/AppError';
import { logger } from '../../../core/logging/logger';
import { Store, type ReadableStore } from '../../../core/state/Store';
import {
  downloadKey,
  type DeviceInfo,
  type DownloadStatus,
  type InstallMarker,
  type ModelFilePort,
} from '../../../infrastructure/native/AutoMateNative';
import type { ActiveModel, ModelPort } from '../../chat/services/ports';
import type { SettingsService } from '../../settings/SettingsService';
import {
  BUNDLED_MANIFEST,
  parseManifest,
  totalSize,
  type Manifest,
  type ModelEntry,
} from '../catalog/manifest';
import {
  assessCompatibility,
  canLoadNow,
  type CompatibilityReport,
} from '../compatibility/compatibility';
import {
  isActive,
  isInstalled,
  recoveryState,
  transition,
  type DownloadEvent,
  type DownloadState,
} from '../download/downloadMachine';
import type { ModelRepository } from '../repositories/ModelRepository';
import type { InferenceEngine, InstalledModelFiles } from '../runtime/types';

export interface ModelView {
  readonly entry: ModelEntry;
  readonly state: DownloadState;
  readonly bytesDone: number;
  readonly bytesTotal: number;
  readonly errorCode: string | null;
  readonly compatibility: CompatibilityReport | null;
  /** Download is enqueued but waiting for a network/unmetered network. */
  readonly waitingForNetwork: boolean;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
}

export interface ModelsState {
  readonly device: DeviceInfo | null;
  readonly models: Readonly<Record<string, ModelView>>;
  readonly activeModelId: string | null;
  readonly ready: boolean;
}

/** Translate native error strings into stable app codes. */
export function mapNativeError(code: string | undefined): AppErrorCode {
  switch (code) {
    case 'CHECKSUM_MISMATCH':
      return 'CHECKSUM_MISMATCH';
    case 'SIZE_MISMATCH':
      return 'SIZE_MISMATCH';
    case 'INSUFFICIENT_STORAGE':
      return 'INSUFFICIENT_STORAGE';
    case 'UNSAFE_PATH':
      return 'UNSAFE_PATH';
    case 'INVALID_MANIFEST':
    case 'INSECURE_URL':
    case 'HOST_NOT_ALLOWED':
      return 'INVALID_MANIFEST';
    default:
      return 'DOWNLOAD_FAILED';
  }
}

/** Happy-path event sequence; used to advance through states the worker skipped between polls. */
const PATH: ReadonlyArray<[DownloadState, DownloadEvent]> = [
  ['QUEUED', 'BEGIN'],
  ['DOWNLOADING', 'TRANSFER_DONE'],
  ['VERIFYING', 'VERIFIED'],
  ['INSTALLING', 'INSTALLED'],
];

export function advance(from: DownloadState, target: DownloadState): DownloadState {
  let current = from;
  for (let guard = 0; guard < PATH.length && current !== target; guard++) {
    const step = PATH.find(([s]) => s === current);
    if (!step) {
      break;
    }
    current = transition(current, step[1]);
  }
  return current;
}

export interface ModelManagerDeps {
  readonly files: ModelFilePort;
  readonly repository: ModelRepository;
  readonly settings: SettingsService;
  readonly engine: InferenceEngine | null;
  readonly manifest?: unknown;
  readonly pollIntervalMs?: number;
  readonly now?: () => number;
}

export class ModelManager implements ModelPort {
  readonly manifest: Manifest;
  private readonly store: Store<ModelsState>;
  private readonly installed = new Map<string, InstalledModelFiles>();
  private readonly pausedByUser = new Set<string>();
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private polling = false;
  private unsubscribeMemory: (() => void) | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: ModelManagerDeps) {
    this.manifest = parseManifest(deps.manifest ?? BUNDLED_MANIFEST);
    this.now = deps.now ?? Date.now;
    const models: Record<string, ModelView> = {};
    for (const entry of this.manifest.models) {
      models[entry.id] = {
        entry,
        state: 'IDLE',
        bytesDone: 0,
        bytesTotal: totalSize(entry),
        errorCode: null,
        compatibility: null,
        waitingForNetwork: false,
        startedAt: null,
        finishedAt: null,
      };
    }
    this.store = new Store<ModelsState>({
      device: null,
      models,
      activeModelId: null,
      ready: false,
    });
  }

  get state(): ReadableStore<ModelsState> {
    return this.store;
  }

  entry(modelId: string): ModelEntry {
    const e = this.manifest.models.find(m => m.id === modelId);
    if (!e) {
      throw new AppError('NOT_FOUND', 'Unknown model');
    }
    return e;
  }

  // ---------------------------------------------------------------------------
  // Startup reconciliation

  async init(): Promise<void> {
    await this.refreshDevice();
    const records = await this.deps.repository.listDownloads();
    for (const entry of this.manifest.models) {
      const record = records.find(r => r.modelId === entry.id && r.version === entry.version);
      if (!record) {
        // Files may exist from an install whose DB write was lost: adopt only if they verify.
        await this.adoptIfInstalled(entry);
        continue;
      }
      let state = recoveryState(record.state);
      if (isInstalled(state)) {
        const ok = await this.verifyInstalled(entry);
        if (!ok) {
          logger.warn('models.installed_files_invalid', { modelId: entry.id });
          state = 'IDLE';
          await this.deps.repository.removeInstalled(entry.id, entry.version);
        }
      }
      this.patch(entry.id, {
        state,
        bytesDone: record.bytesDone,
        errorCode: record.errorCode,
        startedAt: record.startedAt,
        finishedAt: record.finishedAt,
      });
      if (state !== record.state) {
        await this.persist(entry.id);
      }
      if (state === 'QUEUED') {
        // Make sure the background job exists (it may have been lost with the process).
        const status = await this.deps.files.getDownloadStatus(
          downloadKey(entry.id, entry.version),
        );
        if (
          status.workState === 'NONE' ||
          status.workState === 'CANCELLED' ||
          status.workState === 'FAILED'
        ) {
          this.patch(entry.id, { state: 'PAUSED', bytesDone: status.partialBytes });
          await this.persist(entry.id);
        }
      }
    }

    // Remove abandoned temp/staging dirs and files of models not in the catalog.
    const keep = this.manifest.models
      .filter(m => {
        const s = this.view(m.id).state;
        return isInstalled(s) || isActive(s) || s === 'PAUSED' || s === 'ERROR';
      })
      .map(m => ({ modelId: m.id, version: m.version }));
    try {
      const removed = await this.deps.files.cleanupOrphans(keep);
      if (removed > 0) {
        logger.info('models.orphans_removed', { count: removed });
      }
    } catch (e) {
      logger.warn('models.cleanup_failed', { code: toAppError(e).code });
    }

    const settings = this.deps.settings.current;
    const active =
      settings.activeModelId && this.installed.has(settings.activeModelId)
        ? settings.activeModelId
        : this.installed.keys().next().value ?? null;
    this.store.update(s => ({ ...s, activeModelId: active, ready: true }));

    this.unsubscribeMemory = this.deps.files.onMemoryPressure(
      level => void this.onMemoryPressure(level),
    );
    if (this.hasActiveDownloads()) {
      this.schedulePoll(0);
    }
  }

  dispose(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
    }
    this.pollTimer = null;
    this.unsubscribeMemory?.();
  }

  async refreshDevice(): Promise<void> {
    try {
      const device = await this.deps.files.getDeviceInfo();
      this.store.update(s => {
        const models: Record<string, ModelView> = {};
        for (const [id, v] of Object.entries(s.models)) {
          models[id] = { ...v, compatibility: assessCompatibility(v.entry, device) };
        }
        return { ...s, device, models };
      });
    } catch (e) {
      logger.warn('models.device_info_failed', { code: toAppError(e).code });
    }
  }

  // ---------------------------------------------------------------------------
  // ModelPort

  getActiveModel(): ActiveModel | null {
    const id = this.store.getSnapshot().activeModelId;
    if (!id) {
      return null;
    }
    const files = this.installed.get(id);
    if (!files) {
      return null;
    }
    return { ...files, displayName: this.entry(id).displayName };
  }

  async setActiveModel(modelId: string): Promise<void> {
    if (!this.installed.has(modelId)) {
      throw new AppError('MODEL_NOT_INSTALLED', 'Model is not installed');
    }
    const engine = this.deps.engine;
    if (
      engine &&
      engine.state.getSnapshot().modelId &&
      engine.state.getSnapshot().modelId !== modelId
    ) {
      await engine.unload();
    }
    this.store.update(s => ({ ...s, activeModelId: modelId }));
    await this.deps.settings.update({ activeModelId: modelId });
  }

  // ---------------------------------------------------------------------------
  // Download lifecycle

  async startDownload(modelId: string): Promise<void> {
    const entry = this.entry(modelId);
    const current = this.view(modelId);
    if (isActive(current.state)) {
      throw new AppError('DOWNLOAD_IN_PROGRESS', 'This model is already downloading');
    }
    if (isInstalled(current.state)) {
      return;
    }
    const startEvent: DownloadEvent = current.state === 'ERROR' ? 'RETRY' : 'START';
    const fromState = current.state === 'PAUSED' ? null : current.state;

    try {
      if (fromState !== null) {
        this.go(modelId, startEvent);
        await this.refreshDevice();
        const compat = this.view(modelId).compatibility;
        if (!compat) {
          throw new AppError('MODEL_INCOMPATIBLE', 'Could not read device information');
        }
        if (compat.verdict === 'unsupported') {
          throw new AppError('MODEL_INCOMPATIBLE', compat.reasons.join(' '));
        }
        this.go(modelId, 'COMPATIBLE');
        const device = this.store.getSnapshot().device;
        const status = await this.deps.files.getDownloadStatus(
          downloadKey(entry.id, entry.version),
        );
        const remaining = compat.requiredStorageBytes - status.partialBytes;
        if (device && device.freeStorageBytes < remaining) {
          throw new AppError('INSUFFICIENT_STORAGE', 'Not enough free storage');
        }
        this.go(modelId, 'STORAGE_OK');
      } else {
        this.go(modelId, 'RESUME');
      }
      this.pausedByUser.delete(modelId);
      this.patch(modelId, {
        startedAt: this.view(modelId).startedAt ?? this.now(),
        errorCode: null,
        finishedAt: null,
      });
      await this.deps.files.enqueueDownload({
        modelId: entry.id,
        version: entry.version,
        displayName: entry.displayName,
        unmeteredOnly: this.deps.settings.current.downloadOnUnmeteredOnly,
        files: entry.files.map(f => ({
          fileName: f.fileName,
          url: f.url,
          sizeBytes: f.sizeBytes,
          sha256: f.sha256,
        })),
      });
      await this.persist(modelId);
      logger.info('models.download_enqueued', { modelId });
      this.schedulePoll(0);
    } catch (e) {
      const error = toAppError(e, 'DOWNLOAD_FAILED');
      await this.toError(modelId, error.code);
      throw error;
    }
  }

  async pauseDownload(modelId: string): Promise<void> {
    const entry = this.entry(modelId);
    const v = this.view(modelId);
    if (v.state !== 'QUEUED' && v.state !== 'DOWNLOADING') {
      return;
    }
    this.pausedByUser.add(modelId);
    await this.deps.files.pauseDownload(downloadKey(entry.id, entry.version));
    this.go(modelId, 'PAUSE');
    await this.persist(modelId);
  }

  async cancelDownload(modelId: string): Promise<void> {
    const entry = this.entry(modelId);
    const v = this.view(modelId);
    if (!isActive(v.state) && v.state !== 'PAUSED' && v.state !== 'ERROR') {
      return;
    }
    this.pausedByUser.add(modelId);
    await this.deps.files.cancelDownload(downloadKey(entry.id, entry.version));
    this.go(modelId, 'CANCEL');
    this.patch(modelId, { bytesDone: 0 });
    await this.persist(modelId);
  }

  async deleteModel(modelId: string): Promise<void> {
    const entry = this.entry(modelId);
    const engine = this.deps.engine;
    if (engine && engine.state.getSnapshot().modelId === modelId) {
      if (engine.state.getSnapshot().status === 'generating') {
        throw new AppError('RUNTIME_BUSY', 'Stop the current response before deleting the model');
      }
      await engine.unload();
    }
    await this.deps.files.deleteModel(entry.id, entry.version);
    await this.deps.repository.removeInstalled(entry.id, entry.version);
    await this.deps.repository.deleteDownload(entry.id, entry.version);
    this.installed.delete(modelId);
    this.patch(modelId, {
      state: 'IDLE',
      bytesDone: 0,
      errorCode: null,
      startedAt: null,
      finishedAt: null,
    });
    if (this.store.getSnapshot().activeModelId === modelId) {
      const next = this.installed.keys().next().value ?? null;
      this.store.update(s => ({ ...s, activeModelId: next }));
      await this.deps.settings.update({ activeModelId: next });
    }
    logger.info('models.deleted', { modelId });
  }

  /** Full SHA-256 re-check of installed files (slow: reads every byte). */
  async verifyIntegrity(modelId: string): Promise<boolean> {
    const entry = this.entry(modelId);
    for (const file of entry.files) {
      const actual = await this.deps.files.sha256File(entry.id, entry.version, file.fileName);
      if (actual !== file.sha256) {
        logger.warn('models.integrity_failed', { modelId, file: file.role });
        await this.deleteModel(modelId);
        await this.toError(modelId, 'CHECKSUM_MISMATCH');
        return false;
      }
    }
    return true;
  }

  /** Validates a model can be loaded now (memory) before the engine is asked to load it. */
  async preloadCheck(modelId: string): Promise<void> {
    await this.refreshDevice();
    const device = this.store.getSnapshot().device;
    if (device) {
      const check = canLoadNow(this.entry(modelId), device);
      if (!check.ok) {
        throw new AppError('INSUFFICIENT_MEMORY', check.reason ?? 'Not enough memory');
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Internals

  private view(modelId: string): ModelView {
    const v = this.store.getSnapshot().models[modelId];
    if (!v) {
      throw new AppError('NOT_FOUND', 'Unknown model');
    }
    return v;
  }

  private patch(modelId: string, patch: Partial<ModelView>): void {
    this.store.update(s => ({
      ...s,
      models: { ...s.models, [modelId]: { ...this.view(modelId), ...patch } },
    }));
  }

  private go(modelId: string, event: DownloadEvent): void {
    this.patch(modelId, { state: transition(this.view(modelId).state, event) });
  }

  private async persist(modelId: string): Promise<void> {
    const v = this.view(modelId);
    await this.deps.repository.saveDownload(
      {
        modelId: v.entry.id,
        version: v.entry.version,
        state: v.state,
        bytesDone: v.bytesDone,
        bytesTotal: v.bytesTotal,
        errorCode: v.errorCode,
        startedAt: v.startedAt,
        finishedAt: v.finishedAt,
      },
      this.now(),
    );
  }

  private async toError(modelId: string, code: string): Promise<void> {
    // ERROR is reachable from every non-terminal state; set it directly.
    this.patch(modelId, { state: 'ERROR', errorCode: code, waitingForNetwork: false });
    await this.persist(modelId).catch(() => undefined);
  }

  private hasActiveDownloads(): boolean {
    return Object.values(this.store.getSnapshot().models).some(
      v =>
        v.state === 'QUEUED' ||
        v.state === 'DOWNLOADING' ||
        v.state === 'VERIFYING' ||
        v.state === 'INSTALLING',
    );
  }

  private schedulePoll(delay: number): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
    }
    this.pollTimer = setTimeout(() => void this.poll(), delay);
  }

  /** Visible for tests: one reconciliation pass with the background jobs. */
  async poll(): Promise<void> {
    if (this.polling) {
      return;
    }
    this.polling = true;
    try {
      for (const entry of this.manifest.models) {
        const v = this.view(entry.id);
        if (!['QUEUED', 'DOWNLOADING', 'VERIFYING', 'INSTALLING'].includes(v.state)) {
          continue;
        }
        const status = await this.deps.files.getDownloadStatus(
          downloadKey(entry.id, entry.version),
        );
        await this.applyStatus(entry, status);
      }
    } catch (e) {
      logger.warn('models.poll_failed', { code: toAppError(e).code });
    } finally {
      this.polling = false;
      if (this.hasActiveDownloads()) {
        this.schedulePoll(this.deps.pollIntervalMs ?? 1000);
      } else {
        this.pollTimer = null;
      }
    }
  }

  private async applyStatus(entry: ModelEntry, status: DownloadStatus): Promise<void> {
    const id = entry.id;
    const v = this.view(id);
    const total = status.bytesTotal && status.bytesTotal > 0 ? status.bytesTotal : v.bytesTotal;
    const done =
      status.bytesDone !== undefined && status.bytesDone >= 0
        ? status.bytesDone
        : Math.max(v.bytesDone, status.partialBytes);

    switch (status.workState) {
      case 'ENQUEUED':
      case 'BLOCKED':
        this.patch(id, {
          waitingForNetwork: status.workState === 'ENQUEUED' && v.state === 'QUEUED',
          bytesDone: Math.max(v.bytesDone, status.partialBytes),
        });
        return;
      case 'RUNNING': {
        const phase =
          status.phase === 'VERIFYING' || status.phase === 'INSTALLING'
            ? status.phase
            : 'DOWNLOADING';
        const next = advance(v.state, phase);
        this.patch(id, {
          state: next,
          bytesDone: done,
          bytesTotal: total,
          waitingForNetwork: false,
        });
        if (next !== v.state) {
          await this.persist(id);
        }
        return;
      }
      case 'SUCCEEDED': {
        this.patch(id, { state: advance(v.state, 'INSTALLING') });
        const ok = await this.verifyInstalled(entry);
        if (!ok) {
          await this.deps.files.deleteModel(entry.id, entry.version);
          await this.toError(id, 'CHECKSUM_MISMATCH');
          return;
        }
        this.patch(id, {
          state: 'READY',
          bytesDone: total,
          bytesTotal: total,
          finishedAt: this.now(),
          waitingForNetwork: false,
          errorCode: null,
        });
        await this.persist(id);
        if (!this.store.getSnapshot().activeModelId) {
          await this.setActiveModel(id);
        }
        logger.info('models.installed', {
          modelId: id,
          seconds: v.startedAt ? Math.round((this.now() - v.startedAt) / 1000) : -1,
        });
        return;
      }
      case 'FAILED':
        await this.toError(id, mapNativeError(status.errorCode));
        logger.warn('models.download_failed', { modelId: id, native: status.errorCode ?? '' });
        return;
      case 'CANCELLED':
      case 'NONE':
        if (this.pausedByUser.has(id)) {
          return;
        }
        // Job vanished (process death, OS cancellation): keep partial data, let the user resume.
        this.patch(id, {
          state: v.state === 'QUEUED' || v.state === 'DOWNLOADING' ? 'PAUSED' : v.state,
          bytesDone: status.partialBytes,
        });
        if (v.state === 'VERIFYING' || v.state === 'INSTALLING') {
          this.patch(id, { state: 'PAUSED' });
        }
        await this.persist(id);
        return;
    }
  }

  /** Checks the install marker against the trusted manifest and real file sizes. */
  private async verifyInstalled(entry: ModelEntry): Promise<boolean> {
    let marker: InstallMarker | null;
    try {
      marker = await this.deps.files.readInstallMarker(entry.id, entry.version);
    } catch {
      return false;
    }
    if (!marker || marker.modelId !== entry.id || marker.version !== entry.version) {
      return false;
    }
    const paths: Record<string, string> = {};
    for (const expected of entry.files) {
      const actual = marker.files.find(f => f.fileName === expected.fileName);
      if (
        !actual ||
        actual.sha256 !== expected.sha256 ||
        actual.sizeBytes !== expected.sizeBytes ||
        actual.actualSizeBytes !== expected.sizeBytes ||
        !actual.absolutePath.startsWith('/')
      ) {
        return false;
      }
      paths[expected.role] = actual.absolutePath;
    }
    const files: InstalledModelFiles = {
      modelId: entry.id,
      version: entry.version,
      modelPath: paths.model!,
      tokenizerPath: paths.tokenizer!,
      tokenizerConfigPath: paths.tokenizer_config!,
      contextLength: entry.contextLength,
    };
    this.installed.set(entry.id, files);
    await this.deps.repository.markInstalled(
      entry.id,
      entry.version,
      JSON.stringify(entry),
      files.modelPath.replace(/\/[^/]+$/, ''),
      this.now(),
    );
    return true;
  }

  private async adoptIfInstalled(entry: ModelEntry): Promise<void> {
    if (await this.verifyInstalled(entry)) {
      this.patch(entry.id, { state: 'READY', bytesDone: totalSize(entry) });
      await this.persist(entry.id);
    }
  }

  private async onMemoryPressure(level: number): Promise<void> {
    const engine = this.deps.engine;
    if (!engine) {
      return;
    }
    const s = engine.state.getSnapshot();
    if (s.status === 'loaded') {
      logger.warn('models.unload_on_memory_pressure', { level });
      await engine.unload();
    }
  }
}
