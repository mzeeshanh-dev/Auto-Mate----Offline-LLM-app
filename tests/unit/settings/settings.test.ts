import { migrate } from '../../../src/core/database/migrations';
import { SqliteSettingsRepository } from '../../../src/modules/settings/SettingsRepository';
import { SettingsService } from '../../../src/modules/settings/SettingsService';
import { DEFAULT_SETTINGS } from '../../../src/modules/settings/types';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';

async function setup() {
  const db = createTestDatabase();
  await migrate(db);
  const repo = new SqliteSettingsRepository(db);
  return { db, repo };
}

describe('settings', () => {
  it('returns defaults on first launch (web research consent is OFF)', async () => {
    const { repo } = await setup();
    const s = await repo.load();
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(s.webResearchEnabled).toBe(false);
  });

  it('persists and restores updates across service instances', async () => {
    const { repo } = await setup();
    const a = new SettingsService(repo);
    await a.init();
    await a.update({ themeMode: 'dark' });
    const b = new SettingsService(repo);
    await b.init();
    expect(b.current.themeMode).toBe('dark');
  });

  it('rejects invalid values without persisting them', async () => {
    const { repo } = await setup();
    const svc = new SettingsService(repo);
    await svc.init();
    await expect(
      svc.update({ generation: { ...DEFAULT_SETTINGS.generation, temperature: 9 } }),
    ).rejects.toThrow();
    expect((await repo.load()).generation.temperature).toBe(
      DEFAULT_SETTINGS.generation.temperature,
    );
  });

  it('falls back to defaults when the stored JSON is corrupt', async () => {
    const { db, repo } = await setup();
    await db.execute("INSERT INTO app_settings VALUES ('app_settings_v1', '{not json')");
    expect(await repo.load()).toEqual(DEFAULT_SETTINGS);
  });

  it('fills in settings added in newer versions', async () => {
    const { db, repo } = await setup();
    await db.execute("INSERT INTO app_settings VALUES ('app_settings_v1', ?)", [
      JSON.stringify({ themeMode: 'light' }),
    ]);
    const s = await repo.load();
    expect(s.themeMode).toBe('light');
    expect(s.generation).toEqual(DEFAULT_SETTINGS.generation);
  });
});
