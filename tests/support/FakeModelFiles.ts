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

  async getDeviceInfo() {
    return this.device;
  }
  async getRuntimeMetrics(): Promise<RuntimeMetrics> {
    return {
      pssKb: 1000,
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
    this.deleted.push(`${modelId}@${version}`);
    this.markers[`${modelId}@${version}`] = null;
  }
  async cleanupOrphans() {
    return 0;
  }
  onMemoryPressure(listener: (level: number) => void) {
    this.memoryListener = listener;
    return () => {
      this.memoryListener = null;
    };
  }
}
