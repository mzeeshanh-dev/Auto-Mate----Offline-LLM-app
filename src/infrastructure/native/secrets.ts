import { AppError } from '../../core/errors/AppError';
import NativeAutoMate from './specs/NativeAutoMate';

/** Names the native store accepts (it rejects anything else). */
export type SecretName = 'brave_api_key' | 'tavily_api_key' | `groq_key_${string}`;

/** User-provided secrets, encrypted with an Android Keystore key. Never logged, never in the APK. */
export interface SecretPort {
  get(name: SecretName): Promise<string | null>;
  set(name: SecretName, value: string): Promise<void>;
  remove(name: SecretName): Promise<void>;
}

function native() {
  if (!NativeAutoMate) {
    throw new AppError('UNKNOWN', 'AutoMateNative module is not available in this build');
  }
  return NativeAutoMate;
}

export const nativeSecrets: SecretPort = {
  async get(name) {
    const value = await native().secretGet(name);
    return value ? value : null;
  },
  async set(name, value) {
    await native().secretSet(name, value);
  },
  async remove(name) {
    await native().secretDelete(name);
  },
};

/** In-memory store for tests. */
export class MemorySecrets implements SecretPort {
  values = new Map<SecretName, string>();
  async get(name: SecretName) {
    return this.values.get(name) ?? null;
  }
  async set(name: SecretName, value: string) {
    this.values.set(name, value);
  }
  async remove(name: SecretName) {
    this.values.delete(name);
  }
}
