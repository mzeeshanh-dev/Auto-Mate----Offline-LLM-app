import { readString, type SqlDatabase } from '../../core/database/SqlDatabase';
import { logger } from '../../core/logging/logger';
import { AppSettingsSchema, DEFAULT_SETTINGS, SETTINGS_REVISION, type AppSettings } from './types';

/** Defaults shipped before revision 2; a stored value equal to these was never chosen by the user. */
const REVISION_1_DEFAULTS = { temperature: 0.7, repetitionPenalty: 1.1 } as const;

/**
 * One-time upgrade of settings saved by an older app version. Only values that
 * still equal the old shipped defaults are moved to the new defaults, so a
 * user's own choices are never overwritten.
 */
export function upgradeStoredSettings(raw: Record<string, unknown>): Record<string, unknown> {
  const revision = typeof raw.settingsRevision === 'number' ? raw.settingsRevision : 1;
  if (revision >= SETTINGS_REVISION) {
    return raw;
  }
  const generation = { ...((raw.generation as Record<string, unknown> | undefined) ?? {}) };
  if (generation.temperature === REVISION_1_DEFAULTS.temperature) {
    generation.temperature = DEFAULT_SETTINGS.generation.temperature;
  }
  if (generation.repetitionPenalty === REVISION_1_DEFAULTS.repetitionPenalty) {
    generation.repetitionPenalty = DEFAULT_SETTINGS.generation.repetitionPenalty;
  }
  return { ...raw, generation, settingsRevision: SETTINGS_REVISION };
}

const KEY = 'app_settings_v1';

export interface SettingsRepository {
  load(): Promise<AppSettings>;
  save(settings: AppSettings): Promise<void>;
}

export class SqliteSettingsRepository implements SettingsRepository {
  constructor(private readonly db: SqlDatabase) {}

  async load(): Promise<AppSettings> {
    const result = await this.db.execute('SELECT value_json FROM app_settings WHERE key = ?', [
      KEY,
    ]);
    const row = result.rows[0];
    if (!row) {
      return DEFAULT_SETTINGS;
    }
    try {
      const parsedJson: unknown = JSON.parse(readString(row, 'value_json'));
      const raw =
        typeof parsedJson === 'object' && parsedJson !== null
          ? upgradeStoredSettings(parsedJson as Record<string, unknown>)
          : parsedJson;
      // Merge with defaults so newly added settings get a value after upgrades.
      const merged =
        typeof raw === 'object' && raw !== null
          ? {
              ...DEFAULT_SETTINGS,
              ...(raw as Record<string, unknown>),
              generation: {
                ...DEFAULT_SETTINGS.generation,
                ...(((raw as Record<string, unknown>).generation as object | undefined) ?? {}),
              },
              voice: {
                ...DEFAULT_SETTINGS.voice,
                ...(((raw as Record<string, unknown>).voice as object | undefined) ?? {}),
              },
            }
          : raw;
      const parsed = AppSettingsSchema.safeParse(merged);
      if (parsed.success) {
        return parsed.data;
      }
      logger.warn('settings.invalid_stored_value', { issues: parsed.error.issues.length });
    } catch {
      logger.warn('settings.corrupt_json');
    }
    return DEFAULT_SETTINGS;
  }

  async save(settings: AppSettings): Promise<void> {
    const valid = AppSettingsSchema.parse(settings);
    await this.db.execute(
      'INSERT INTO app_settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
      [KEY, JSON.stringify(valid)],
    );
  }
}
