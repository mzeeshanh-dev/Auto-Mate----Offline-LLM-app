import { Store, type ReadableStore } from '../../core/state/Store';
import { logger } from '../../core/logging/logger';
import type { SettingsRepository } from './SettingsRepository';
import { AppSettingsSchema, DEFAULT_SETTINGS, type AppSettings } from './types';

export class SettingsService {
  private readonly store = new Store<AppSettings>(DEFAULT_SETTINGS);

  constructor(private readonly repository: SettingsRepository) {}

  get state(): ReadableStore<AppSettings> {
    return this.store;
  }

  get current(): AppSettings {
    return this.store.getSnapshot();
  }

  async init(): Promise<void> {
    this.store.set(await this.repository.load());
  }

  /** Validates, persists, then publishes. Invalid patches are rejected. */
  async update(patch: Partial<AppSettings>): Promise<void> {
    const next = AppSettingsSchema.parse({ ...this.current, ...patch });
    await this.repository.save(next);
    this.store.set(next);
    logger.info('settings.updated', { keys: Object.keys(patch).join(',') });
  }
}
