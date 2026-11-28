import { readString, type SqlDatabase } from '../../core/database/SqlDatabase';
import { logger } from '../../core/logging/logger';
import { AppSettingsSchema, DEFAULT_SETTINGS, type AppSettings } from './types';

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
      const raw: unknown = JSON.parse(readString(row, 'value_json'));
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
