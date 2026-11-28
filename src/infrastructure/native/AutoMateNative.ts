import { DeviceEventEmitter } from 'react-native';
import { z } from 'zod';
import { AppError } from '../../core/errors/AppError';
import NativeAutoMate from './specs/NativeAutoMate';
import type { DeviceCapabilities } from '../../modules/models/compatibility/compatibility';

export const DeviceInfoSchema = z.object({
  totalRamBytes: z.number(),
  availRamBytes: z.number(),
  lowMemory: z.boolean(),
  /** ActivityManager.MemoryInfo.threshold (0 when an older native layer does not report it). */
  lowMemThresholdBytes: z.number().default(0),
  /** This process's PSS when the reading was taken (0 when not reported). */
  appPssBytes: z.number().default(0),
  apiLevel: z.number().int(),
  release: z.string(),
  abis: z.array(z.string()),
  freeStorageBytes: z.number(),
  manufacturer: z.string(),
  model: z.string(),
  socModel: z.string(),
  cpuCores: z.number().int(),
  isEmulator: z.boolean(),
  thermalStatus: z.number().int(),
  batteryPct: z.number().int(),
  charging: z.boolean(),
});
export type DeviceInfo = z.infer<typeof DeviceInfoSchema> & DeviceCapabilities;

export const RuntimeMetricsSchema = z.object({
  pssKb: z.number(),
  nativeHeapBytes: z.number(),
  availRamBytes: z.number(),
  lowMemory: z.boolean(),
  thermalStatus: z.number().int(),
  batteryPct: z.number().int(),
  charging: z.boolean(),
  timestamp: z.number(),
});
export type RuntimeMetrics = z.infer<typeof RuntimeMetricsSchema>;

export const DownloadStatusSchema = z.object({
  workState: z.enum(['NONE', 'ENQUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'BLOCKED', 'CANCELLED']),
  partialBytes: z.number(),
  runAttemptCount: z.number().optional(),
  phase: z.string().optional(),
  bytesDone: z.number().optional(),
  bytesTotal: z.number().optional(),
  errorCode: z.string().optional(),
  errorMessage: z.string().optional(),
  stopReason: z.number().optional(),
});
export type DownloadStatus = z.infer<typeof DownloadStatusSchema>;

export const InstallMarkerSchema = z.object({
  modelId: z.string(),
  version: z.string(),
  installedAt: z.number(),
  files: z.array(
    z.object({
      fileName: z.string(),
      sizeBytes: z.number(),
      sha256: z.string(),
      actualSizeBytes: z.number(),
      absolutePath: z.string(),
    }),
  ),
});
export type InstallMarker = z.infer<typeof InstallMarkerSchema>;

export interface DownloadRequestPayload {
  readonly modelId: string;
  readonly version: string;
  readonly displayName: string;
  readonly unmeteredOnly: boolean;
  readonly files: ReadonlyArray<{
    fileName: string;
    url: string;
    sizeBytes: number;
    sha256: string;
  }>;
}

/** Port used by the model manager; the native implementation is below, tests use a fake. */
export interface ModelFilePort {
  getDeviceInfo(): Promise<DeviceInfo>;
  getRuntimeMetrics(): Promise<RuntimeMetrics>;
  enqueueDownload(request: DownloadRequestPayload): Promise<void>;
  pauseDownload(key: string): Promise<void>;
  cancelDownload(key: string): Promise<void>;
  getDownloadStatus(key: string): Promise<DownloadStatus>;
  readInstallMarker(modelId: string, version: string): Promise<InstallMarker | null>;
  sha256File(modelId: string, version: string, fileName: string): Promise<string>;
  /** Resolves with the number of bytes freed on disk. */
  deleteModel(modelId: string, version: string): Promise<number>;
  getModelStorageBytes(): Promise<number>;
  cleanupOrphans(keep: ReadonlyArray<{ modelId: string; version: string }>): Promise<number>;
  onMemoryPressure(listener: (level: number) => void): () => void;
}

export function downloadKey(modelId: string, version: string): string {
  return `model-${modelId}-${version}`;
}

function parseJson<T>(schema: z.ZodType<T>, raw: string, what: string): T {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (cause) {
    throw new AppError('VALIDATION_FAILED', `Invalid ${what} from native layer`, { cause });
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new AppError('VALIDATION_FAILED', `Unexpected ${what} from native layer`);
  }
  return parsed.data;
}

function requireNative() {
  if (!NativeAutoMate) {
    throw new AppError('UNKNOWN', 'AutoMateNative module is not available in this build');
  }
  return NativeAutoMate;
}

export const nativeModelFiles: ModelFilePort = {
  async getDeviceInfo() {
    return parseJson(DeviceInfoSchema, await requireNative().getDeviceInfo(), 'device info');
  },
  async getRuntimeMetrics() {
    return parseJson(
      RuntimeMetricsSchema,
      await requireNative().getRuntimeMetrics(),
      'runtime metrics',
    );
  },
  async enqueueDownload(request) {
    await requireNative().enqueueDownload(JSON.stringify(request));
  },
  async pauseDownload(key) {
    await requireNative().pauseDownload(key);
  },
  async cancelDownload(key) {
    await requireNative().cancelDownload(key);
  },
  async getDownloadStatus(key) {
    return parseJson(
      DownloadStatusSchema,
      await requireNative().getDownloadStatus(key),
      'download status',
    );
  },
  async readInstallMarker(modelId, version) {
    const raw = await requireNative().readInstallMarker(modelId, version);
    return raw ? parseJson(InstallMarkerSchema, raw, 'install marker') : null;
  },
  async sha256File(modelId, version, fileName) {
    return requireNative().sha256File(modelId, version, fileName);
  },
  async deleteModel(modelId, version) {
    return requireNative().deleteModel(modelId, version);
  },
  async getModelStorageBytes() {
    return requireNative().getModelStorageBytes();
  },
  async cleanupOrphans(keep) {
    return requireNative().cleanupOrphans(JSON.stringify(keep));
  },
  onMemoryPressure(listener) {
    const sub = DeviceEventEmitter.addListener('AutoMateMemoryPressure', (e: { level?: number }) =>
      listener(typeof e?.level === 'number' ? e.level : 0),
    );
    return () => sub.remove();
  },
};
