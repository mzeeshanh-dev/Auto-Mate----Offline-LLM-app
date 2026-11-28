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

export const DEFAULT_GENERATION_SETTINGS: GenerationSettings = {
  temperature: 0.7,
  topP: 0.9,
  maxNewTokens: 512,
  contextTokens: 2048,
  repetitionPenalty: 1.1,
  enableThinking: false,
};

export const AppSettingsSchema = z.object({
  themeMode: ThemeModeSchema,
  generation: GenerationSettingsSchema,
  /** Explicit consent for online web research. Off until the user enables it. */
  webResearchEnabled: z.boolean(),
  /** Allow the assistant to decide automatically when to search (requires consent). */
  autoResearch: z.boolean(),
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
  themeMode: 'system',
  generation: DEFAULT_GENERATION_SETTINGS,
  webResearchEnabled: false,
  autoResearch: true,
  downloadOnUnmeteredOnly: false,
  memoryEnabled: true,
  activeModelId: null,
  searchProxyUrl: DEFAULT_SEARCH_PROXY_URL,
};
