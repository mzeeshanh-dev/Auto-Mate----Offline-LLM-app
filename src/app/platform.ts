/**
 * Creates the concrete platform dependencies for the running device.
 * Kept separate from composition.ts so tests can build services with fakes.
 */
import { ExecuTorchEngine } from '../infrastructure/executorch/ExecuTorchEngine';
import { openOpSqliteDatabase } from '../infrastructure/database/OpSqliteDatabase';
import { nativeModelFiles } from '../infrastructure/native/AutoMateNative';
import { NetworkMonitor } from '../infrastructure/networking/NetworkMonitor';
import { WhisperEngine } from '../infrastructure/executorch/WhisperEngine';
import {
  NativeAudioCapture,
  NativeTts,
  androidPermissions,
} from '../infrastructure/voice/NativeVoice';
import { HttpSearchClient } from '../modules/search/services/SearchClient';
import { BraveClient, WikipediaClient } from '../modules/search/web/clients';
import { isHttpsBaseUrl } from '../modules/settings/types';
import { MyMemoryTranslator } from '../modules/translation/MyMemoryTranslator';
import { nativeSecrets } from '../infrastructure/native/secrets';
import type { PlatformDeps } from './composition';

export async function createPlatformDeps(): Promise<PlatformDeps> {
  const db = openOpSqliteDatabase();
  await db.execute('PRAGMA journal_mode = WAL');
  return {
    db,
    files: nativeModelFiles,
    engine: new ExecuTorchEngine(),
    network: new NetworkMonitor(),
    voice: {
      audio: new NativeAudioCapture(),
      stt: new WhisperEngine(),
      tts: new NativeTts(),
      permissions: androidPermissions,
    },
    secrets: nativeSecrets,
    translator: new MyMemoryTranslator(),
    searchClientFor: async settings => {
      switch (settings.searchProvider) {
        case 'wikipedia':
          return new WikipediaClient();
        case 'brave': {
          const key = await nativeSecrets.get('brave_api_key');
          return key ? new BraveClient(key) : null;
        }
        case 'proxy':
          return isHttpsBaseUrl(settings.searchProxyUrl)
            ? new HttpSearchClient(settings.searchProxyUrl)
            : null;
      }
    },
  };
}
