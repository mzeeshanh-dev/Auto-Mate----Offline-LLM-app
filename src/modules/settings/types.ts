import { z } from 'zod';
import { DEFAULT_SEARCH_PROXY_URL } from '../../config/buildConfig';
import { isSafeHttpsUrl } from '../../shared/utils/url';

/** https URL with a dotted host and no credentials (strict parser; RN URL does not validate). */
export function isHttpsBaseUrl(raw: string): boolean {
  return isSafeHttpsUrl(raw);
}

export const ThemeModeSchema = z.enum(['system', 'light', 'dark']);
export type ThemeMode = z.infer<typeof ThemeModeSchema>;

/**
 * Generation defaults. Bounds are deliberately conservative for small on-device
 * models; values outside are rejected rather than clamped silently.
 */
export const GenerationSettingsSchema = z.object({
  temperature: z.number().min(0).max(2),
  topP: z.number().gt(0).max(1),
  maxNewTokens: z.number().int().min(16).max(2048),
  contextTokens: z.number().int().min(512).max(8192),
  repetitionPenalty: z.number().min(1).max(2),
  enableThinking: z.boolean(),
});
export type GenerationSettings = z.infer<typeof GenerationSettingsSchema>;

/**
 * Temperature 0.1 is a product decision (phase 2): near-deterministic answers
 * from small models. Repetition is countered by the repetition penalty and by
 * the context builder dropping repeated assistant replies.
 */
export const DEFAULT_GENERATION_SETTINGS: GenerationSettings = {
  temperature: 0.1,
  topP: 0.9,
  maxNewTokens: 512,
  contextTokens: 2048,
  repetitionPenalty: 1.15,
  enableThinking: false,
};

/** Spoken language for voice input and output. Roman Urdu = Urdu/Hindi written in Latin letters. */
export const VoiceLanguageSchema = z.enum(['en', 'roman-ur']);
export type VoiceLanguage = z.infer<typeof VoiceLanguageSchema>;

export const VoiceSettingsSchema = z.object({
  language: VoiceLanguageSchema,
  /** Read assistant replies aloud in voice mode. */
  autoSpeak: z.boolean(),
  /** Start listening again after a spoken reply (hands-free conversation). */
  handsFree: z.boolean(),
  /** Text-to-speech rate (1 = normal). */
  speechRate: z.number().min(0.5).max(2),
  /** Seconds of silence after speech that end a voice turn. */
  endOfSpeechSilenceSec: z.number().min(0.6).max(3),
  /** Preferred speaking voice. */
  voiceGender: z.enum(['female', 'male']),
});
export type VoiceSettings = z.infer<typeof VoiceSettingsSchema>;

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  language: 'en',
  autoSpeak: true,
  handsFree: false,
  speechRate: 1,
  endOfSpeechSilenceSec: 1.2,
  voiceGender: 'female',
};

/** Bumped when stored settings need a one-time upgrade (see SettingsRepository.load). */
export const SETTINGS_REVISION = 2;

/**
 * Where web research comes from:
 * - wikipedia: built in, no key, encyclopedic and frequently updated;
 * - brave: full web and news through the user's own Brave Search API key (stored encrypted on the device);
 * - proxy: a self-hosted Auto Mate search proxy (docs/deployment/search-proxy.md).
 */
export const SearchProviderSchema = z.enum(['tavily', 'wikipedia', 'brave', 'proxy']);
export type SearchProvider = z.infer<typeof SearchProviderSchema>;

export const AppSettingsSchema = z.object({
  settingsRevision: z.number().int().min(1),
  themeMode: ThemeModeSchema,
  generation: GenerationSettingsSchema,
  voice: VoiceSettingsSchema,
  /** Explicit consent for online web research. Off until the user enables it. */
  webResearchEnabled: z.boolean(),
  /** Allow the assistant to decide automatically when to search (requires consent). */
  autoResearch: z.boolean(),
  /** Ask the user before every web search the assistant wants to run. */
  askBeforeSearch: z.boolean(),
  searchProvider: SearchProviderSchema,
  /**
   * Translate Roman Urdu through MyMemory (online, free): the model reads and
   * answers in English, and the answer is translated back to Urdu. Off until
   * the user enables it, because message text leaves the phone.
   */
  translationEnabled: z.boolean(),
  /** General assistant or the vehicle expert (extra rules and tools). */
  assistantMode: z.enum(['general', 'vehicle']),
  /**
   * Use Groq (cloud) when the admin has added keys and the phone is online; the
   * on-device model is the fallback. Message text is sent to Groq.
   */
  cloudEnabled: z.boolean(),
  /** Groq chat model id (the admin picks from Groq's model list). */
  cloudModel: z.string().min(1).max(100),
  /** Small fast Groq model for helper tasks (Roman Urdu clean-up of transcripts). */
  cloudFastModel: z.string().min(1).max(100),
  /** Groq Whisper model for speech to text. */
  cloudSttModel: z.string().min(1).max(100),
  /** Only download models on unmetered networks. */
  downloadOnUnmeteredOnly: z.boolean(),
  /** Inject user-approved memories into prompts. */
  memoryEnabled: z.boolean(),
  /** Installed model selected for chat. */
  activeModelId: z.string().nullable(),
  /** HTTPS base URL of the search proxy (no secrets). Empty = research not configured. */
  searchProxyUrl: z
    .string()
    .max(300)
    .refine(v => v === '' || isHttpsBaseUrl(v), 'must be an https URL'),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const DEFAULT_SETTINGS: AppSettings = {
  settingsRevision: SETTINGS_REVISION,
  themeMode: 'system',
  generation: DEFAULT_GENERATION_SETTINGS,
  voice: DEFAULT_VOICE_SETTINGS,
  webResearchEnabled: false,
  autoResearch: true,
  askBeforeSearch: true,
  searchProvider: 'wikipedia',
  translationEnabled: false,
  assistantMode: 'general',
  cloudEnabled: true,
  cloudModel: 'llama-3.3-70b-versatile',
  cloudFastModel: 'llama-3.1-8b-instant',
  cloudSttModel: 'whisper-large-v3-turbo',
  downloadOnUnmeteredOnly: false,
  memoryEnabled: true,
  activeModelId: null,
  searchProxyUrl: DEFAULT_SEARCH_PROXY_URL,
};
