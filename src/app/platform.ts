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
import { TavilyClient } from '../modules/search/web/tavily';
import { isHttpsBaseUrl } from '../modules/settings/types';
import { MyMemoryTranslator } from '../modules/translation/MyMemoryTranslator';
import { nativeSecrets } from '../infrastructure/native/secrets';
import type { PlatformDeps } from './composition';
import NativeAutoMate from '../infrastructure/native/specs/NativeAutoMate';
import { xhrTransport } from '../infrastructure/networking/XhrTransport';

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
    hasher: {
      hash: (password, salt, iterations) =>
        NativeAutoMate!.hashPassword(password, salt, iterations),
      randomBytes: count => NativeAutoMate!.randomBytes(count),
    },
    http: xhrTransport,
    groqTranscribe: NativeAutoMate
      ? (secretName, pcm, model, language, prompt) =>
          NativeAutoMate!.groqTranscribe(secretName, pcm, model, language, prompt)
      : null,
    searchClientFor: async settings => {
      switch (settings.searchProvider) {
        case 'tavily': {
          const key = await nativeSecrets.get('tavily_api_key');
          return key ? new TavilyClient(key) : new WikipediaClient();
        }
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
