/**
 * TurboModule spec (codegen). Complex payloads cross the bridge as JSON strings
 * and are validated with zod on the JS side (src/infrastructure/native/AutoMateNative.ts).
 */
import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface Spec extends TurboModule {
  /** JSON: device capabilities (RAM, API level, ABIs, storage, thermal, battery). */
  getDeviceInfo(): Promise<string>;
  /** JSON: process memory, thermal status and battery for benchmarks. */
  getRuntimeMetrics(): Promise<string>;
  /** Absolute app-private directory that holds installed models. */
  getModelsRoot(): Promise<string>;
  /** Enqueues (or keeps) a unique background download job. JSON request. */
  enqueueDownload(requestJson: string): Promise<void>;
  /** Stops the job but keeps partial files so it can resume with HTTP Range. */
  pauseDownload(key: string): Promise<void>;
  /** Stops the job and deletes partial files. */
  cancelDownload(key: string): Promise<void>;
  /** JSON: WorkManager state + progress for the job. */
  getDownloadStatus(key: string): Promise<string>;
  /** JSON or empty string: install marker written after verification. */
  readInstallMarker(modelId: string, version: string): Promise<string>;
  /** SHA-256 (lowercase hex) of a file inside the models root. */
  sha256File(modelId: string, version: string, fileName: string): Promise<string>;
  /** Deletes an installed model directory (and any partial download). */
  deleteModel(modelId: string, version: string): Promise<void>;
  /** Removes model and temp directories not listed in keepJson ([{modelId,version}]). Returns count removed. */
  cleanupOrphans(keepJson: string): Promise<number>;
}

export default TurboModuleRegistry.get<Spec>('AutoMateNative');
