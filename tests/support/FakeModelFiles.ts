import type {
  DeviceInfo,
  DownloadRequestPayload,
  DownloadStatus,
  InstallMarker,
  ModelFilePort,
  RuntimeMetrics,
} from '../../src/infrastructure/native/AutoMateNative';

const GiB = 1024 ** 3;

export const NUBIA_LIKE_DEVICE: DeviceInfo = {
  totalRamBytes: 7.6 * GiB,
  availRamBytes: 3 * GiB,
  lowMemory: false,
  lowMemThresholdBytes: 0.25 * GiB,
  appPssBytes: 0.2 * GiB,
  apiLevel: 34,
  release: '14',
  abis: ['arm64-v8a', 'armeabi-v7a', 'armeabi'],
  freeStorageBytes: 100 * GiB,
  manufacturer: 'TestCo',
  model: 'Test Phone',
  socModel: 'T7280',
  cpuCores: 8,
  isEmulator: false,
  thermalStatus: 0,
  batteryPct: 80,
  charging: false,
};

/** Scriptable stand-in for the native download/file layer. */
export class FakeModelFiles implements ModelFilePort {
  device: DeviceInfo = { ...NUBIA_LIKE_DEVICE };
  status: Record<string, DownloadStatus> = {};
  markers: Record<string, InstallMarker | null> = {};
  hashes: Record<string, string> = {};
  enqueued: DownloadRequestPayload[] = [];
  deleted: string[] = [];
  paused: string[] = [];
  cancelled: string[] = [];
  memoryListener: ((level: number) => void) | null = null;
  /** Bytes on disk per "modelId@version", returned by deleteModel. */
  storedBytes: Record<string, number> = {};
  /** Process PSS reported by getRuntimeMetrics (kB). */
  pssKb = 1000;
  orphanKeeps: Array<ReadonlyArray<{ modelId: string; version: string }>> = [];

  async getDeviceInfo() {
    return this.device;
  }
  async getRuntimeMetrics(): Promise<RuntimeMetrics> {
    return {
      pssKb: this.pssKb,
      nativeHeapBytes: 1,
      availRamBytes: this.device.availRamBytes,
      lowMemory: false,
      thermalStatus: 0,
      batteryPct: 80,
      charging: false,
      timestamp: 1,
    };
  }
  async enqueueDownload(request: DownloadRequestPayload) {
    this.enqueued.push(request);
    this.status[`model-${request.modelId}-${request.version}`] = {
      workState: 'ENQUEUED',
      partialBytes: 0,
    };
  }
  async pauseDownload(key: string) {
    this.paused.push(key);
    this.status[key] = {
      workState: 'CANCELLED',
      partialBytes: this.status[key]?.partialBytes ?? 0,
    };
  }
  async cancelDownload(key: string) {
    this.cancelled.push(key);
    this.status[key] = { workState: 'CANCELLED', partialBytes: 0 };
  }
  async getDownloadStatus(key: string): Promise<DownloadStatus> {
    return this.status[key] ?? { workState: 'NONE', partialBytes: 0 };
  }
  async readInstallMarker(modelId: string, version: string) {
    return this.markers[`${modelId}@${version}`] ?? null;
  }
  async sha256File(modelId: string, version: string, fileName: string) {
    return this.hashes[`${modelId}@${version}/${fileName}`] ?? '';
  }
  async deleteModel(modelId: string, version: string) {
    const key = `${modelId}@${version}`;
    this.deleted.push(key);
    this.markers[key] = null;
    const freed = this.storedBytes[key] ?? 0;
    delete this.storedBytes[key];
    return freed;
  }
  async getModelStorageBytes() {
    return Object.values(this.storedBytes).reduce((a, b) => a + b, 0);
  }
  async cleanupOrphans(keep: ReadonlyArray<{ modelId: string; version: string }>) {
    this.orphanKeeps.push(keep);
    let removed = 0;
    for (const key of Object.keys(this.storedBytes)) {
      if (!keep.some(k => `${k.modelId}@${k.version}` === key)) {
        delete this.storedBytes[key];
        this.markers[key] = null;
        removed++;
      }
    }
    return removed;
  }
  onMemoryPressure(listener: (level: number) => void) {
    this.memoryListener = listener;
    return () => {
      this.memoryListener = null;
    };
  }
}
