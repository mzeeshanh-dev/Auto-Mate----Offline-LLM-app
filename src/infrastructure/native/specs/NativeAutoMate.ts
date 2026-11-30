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
  /** Deletes an installed model directory, partial and staging files. Resolves with bytes freed. */
  deleteModel(modelId: string, version: string): Promise<number>;
  /** Total bytes currently stored under the models root (installed + partial). */
  getModelStorageBytes(): Promise<number>;
  /** Starts 16-bit mono microphone capture. JSON: which platform effects are active. */
  startAudioCapture(sampleRate: number): Promise<string>;
  stopAudioCapture(): Promise<void>;
  /** JSON: TTS engine readiness and per-language availability. */
  ttsInfo(): Promise<string>;
  /** Queues (or, with flush, replaces) speech. Resolves "OK" or a reason code. */
  ttsSpeak(
    text: string,
    languageTag: string,
    rate: number,
    utteranceId: string,
    flush: boolean,
    gender: string,
  ): Promise<string>;
  ttsStop(): Promise<void>;
  /** Opens the system screen that installs text-to-speech voice data. Resolves false if none exists. */
  ttsInstallData(): Promise<boolean>;
  /** Encrypted (Android Keystore AES-GCM) storage for allowlisted user secrets. */
  secretSet(name: string, value: string): Promise<void>;
  /** Resolves "" when the secret is absent. */
  secretGet(name: string): Promise<string>;
  secretDelete(name: string): Promise<void>;
  /** PBKDF2-HMAC-SHA256, base64. */
  hashPassword(password: string, saltB64: string, iterations: number): Promise<string>;
  /** Secure random bytes, base64. */
  randomBytes(count: number): Promise<string>;
  /** Groq Whisper upload; the key is read natively by secret name. Returns JSON {status, body, headers}. */
  groqTranscribe(
    secretName: string,
    pcm16Base64: string,
    model: string,
    language: string,
    prompt: string,
  ): Promise<string>;
  /** Removes model and temp directories not listed in keepJson ([{modelId,version}]). Returns count removed. */
  cleanupOrphans(keepJson: string): Promise<number>;
}

export default TurboModuleRegistry.get<Spec>('AutoMateNative');
