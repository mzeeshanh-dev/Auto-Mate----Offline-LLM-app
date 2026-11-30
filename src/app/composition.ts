/**
 * Composition root: the only place where concrete infrastructure is wired to
 * services. Everything else receives dependencies through constructors, which
 * keeps modules testable and replaceable.
 */
import type { SqlDatabase } from '../core/database/SqlDatabase';
import { migrate } from '../core/database/migrations';
import { logger, type Logger } from '../core/logging/logger';
import type { ModelFilePort } from '../infrastructure/native/AutoMateNative';
import type { NetworkMonitor } from '../infrastructure/networking/NetworkMonitor';
import { BenchmarkService } from '../modules/activity/BenchmarkService';
import { MetricsRepository } from '../modules/activity/MetricsRepository';
import {
  SqliteConversationRepository,
  SqliteMessageRepository,
  SqliteSummaryRepository,
  type ConversationRepository,
} from '../modules/chat/repositories/ConversationRepository';
import { ChatService } from '../modules/chat/services/ChatService';
import { MemoryService } from '../modules/memory/MemoryService';
import { SummaryService } from '../modules/memory/SummaryService';
import { SqliteModelRepository } from '../modules/models/repositories/ModelRepository';
import { SqliteCalibrationRepository } from '../modules/models/repositories/CalibrationRepository';
import { VoiceService } from '../modules/voice/VoiceService';
import { Dictation } from '../modules/voice/Dictation';
import { SpeechPlayer } from '../modules/voice/SpeechPlayer';
import type {
  AudioCapturePort,
  PermissionPort,
  SpeechToTextPort,
  TtsPort,
} from '../modules/voice/ports';
import { RuntimeLifecycle } from '../modules/models/runtime/RuntimeLifecycle';
import type { InferenceEngine } from '../modules/models/runtime/types';
import { ModelManager } from '../modules/models/services/ModelManager';
import { SourceRepository } from '../modules/search/repositories/SourceRepository';
import { ResearchService } from '../modules/search/services/ResearchService';
import type { SearchClient } from '../modules/search/services/SearchClient';
import { SqliteSettingsRepository } from '../modules/settings/SettingsRepository';
import { SettingsService } from '../modules/settings/SettingsService';
import type { AppSettings } from '../modules/settings/types';
import type { TranslatorPort } from '../modules/translation/MyMemoryTranslator';
import { AuthService, type PasswordHasher } from '../modules/auth/AuthService';
import { CloudAgent } from '../modules/cloud/CloudAgent';
import { GroqClient, type HttpTransport } from '../modules/cloud/GroqClient';
import { GroqKeyPool } from '../modules/cloud/GroqKeyPool';
import { GroqSpeech, type NativeGroqTranscribe } from '../modules/cloud/GroqSpeech';
import { readPage } from '../modules/search/web/clients';
import { TavilyClient } from '../modules/search/web/tavily';
import type { SecretPort } from '../infrastructure/native/secrets';

export interface AppServices {
  readonly db: SqlDatabase;
  readonly logger: Logger;
  readonly settings: SettingsService;
  readonly conversations: ConversationRepository;
  readonly chat: ChatService;
  readonly models: ModelManager;
  readonly engine: InferenceEngine;
  readonly memory: MemoryService;
  readonly metrics: MetricsRepository;
  readonly benchmark: BenchmarkService;
  readonly research: ResearchService;
  readonly sources: SourceRepository;
  readonly network: NetworkMonitor;
  readonly files: ModelFilePort;
  readonly voice: VoiceService;
  readonly dictation: Dictation;
  readonly speaker: SpeechPlayer;
  readonly secrets: SecretPort;
  readonly auth: AuthService;
  readonly groqKeys: GroqKeyPool;
  readonly http: HttpTransport;
}

export interface VoicePlatform {
  readonly audio: AudioCapturePort;
  readonly stt: SpeechToTextPort;
  readonly tts: TtsPort;
  readonly permissions: PermissionPort;
}

export interface PlatformDeps {
  readonly db: SqlDatabase;
  readonly files: ModelFilePort;
  readonly engine: InferenceEngine;
  readonly network: NetworkMonitor;
  /** Builds the research client for the configured provider (Wikipedia, Brave with the user's key, or proxy). */
  readonly searchClientFor: (
    settings: AppSettings,
  ) => SearchClient | null | Promise<SearchClient | null>;
  /** Encrypted storage for user-provided keys (Android Keystore). */
  readonly secrets: SecretPort;
  readonly voice: VoicePlatform;
  /** Online Roman Urdu ⇄ English translation (used only when the user enables it). */
  readonly translator?: TranslatorPort | null;
  /** PBKDF2 hashing and secure randomness (native). */
  readonly hasher?: PasswordHasher;
  /** Streaming HTTP for Groq. */
  readonly http?: HttpTransport;
  /** Groq Whisper upload done natively (the key stays out of JavaScript). */
  readonly groqTranscribe?: NativeGroqTranscribe | null;
}

/** Used when a platform does not provide networking (tests): every request fails. */
const OFFLINE_HTTP: HttpTransport = {
  post: () => Promise.reject(new Error('no network in this environment')),
  get: () => Promise.reject(new Error('no network in this environment')),
};
const UNAVAILABLE_HASHER: PasswordHasher = {
  hash: () => Promise.reject(new Error('password hashing is not available')),
  randomBytes: () => Promise.reject(new Error('secure random is not available')),
};

export async function createAppServices(deps: PlatformDeps): Promise<AppServices> {
  const startedAt = Date.now();
  const schemaVersion = await migrate(deps.db);

  const settings = new SettingsService(new SqliteSettingsRepository(deps.db));
  await settings.init();

  const conversations = new SqliteConversationRepository(deps.db);
  const messages = new SqliteMessageRepository(deps.db);
  const summaries = new SqliteSummaryRepository(deps.db);
  const sources = new SourceRepository(deps.db);
  const metrics = new MetricsRepository(deps.db);
  const memory = new MemoryService(deps.db);
  await memory.refresh();

  deps.network.start();

  const models = new ModelManager({
    files: deps.files,
    repository: new SqliteModelRepository(deps.db),
    settings,
    engine: deps.engine,
    speech: {
      loadedModelId: () => deps.voice.stt.loadedModelId(),
      unload: () => deps.voice.stt.unload(),
    },
    calibration: new SqliteCalibrationRepository(deps.db),
  });
  await models.init();

  const research = new ResearchService({
    settings,
    network: deps.network,
    sources,
    clientFor: deps.searchClientFor,
  });

  const http = deps.http ?? OFFLINE_HTTP;
  const auth = new AuthService(deps.db, deps.hasher ?? UNAVAILABLE_HASHER);
  await auth.init();

  const groqKeys = new GroqKeyPool(deps.db, deps.secrets, key => GroqClient.validateKey(http, key));
  await groqKeys.init();
  const groq = new GroqClient(groqKeys, http);
  const isOnline = () => deps.network.state.getSnapshot().online !== false;
  const cloud = new CloudAgent({
    client: groq,
    pool: groqKeys,
    settings,
    research,
    isOnline,
    readWebpage: async url => {
      const tavilyKey = await deps.secrets.get('tavily_api_key').catch(() => null);
      if (tavilyKey) {
        return new TavilyClient(tavilyKey).readPage(url).catch(() => null);
      }
      const page = await readPage(fetch, url).catch(() => null);
      return page ? page.text.slice(0, 8000) : null;
    },
  });
  const cloudStt = deps.groqTranscribe
    ? new GroqSpeech(groqKeys, groq, settings, deps.groqTranscribe, isOnline)
    : null;

  const chat = new ChatService({
    conversations,
    messages,
    summaries,
    settings,
    engine: deps.engine,
    models,
    research,
    memory,
    summarizer: new SummaryService(deps.engine, messages, summaries),
    metrics,
    translator: deps.translator ?? null,
    cloud,
  });
  await chat.recover();

  new RuntimeLifecycle(deps.engine).start();

  const benchmark = new BenchmarkService(deps.engine, models, deps.files, metrics);

  const voice = new VoiceService({
    ...deps.voice,
    chat,
    settings,
    speechModel: () => models.getSpeechModel(),
    hasChatModel: () => models.getActiveModel() !== null || cloud.available(),
    cloudStt,
  });
  const dictation = new Dictation({
    audio: deps.voice.audio,
    stt: deps.voice.stt,
    permissions: deps.voice.permissions,
    settings,
    speechModel: () => models.getSpeechModel(),
    cloudStt,
  });
  const speaker = new SpeechPlayer(deps.voice.tts, settings);

  logger.info('app.services_ready', { schemaVersion, ms: Date.now() - startedAt });
  return {
    db: deps.db,
    logger,
    settings,
    conversations,
    chat,
    models,
    engine: deps.engine,
    memory,
    metrics,
    benchmark,
    research,
    sources,
    network: deps.network,
    files: deps.files,
    voice,
    dictation,
    speaker,
    secrets: deps.secrets,
    auth,
    groqKeys,
    http,
  };
}
