import { migrate } from '../../../src/core/database/migrations';
import { notchPath } from '../../../src/app/navigation/AnimatedTabBar';
import { SqliteSettingsRepository } from '../../../src/modules/settings/SettingsRepository';
import { SettingsService } from '../../../src/modules/settings/SettingsService';
import { DEFAULT_SETTINGS } from '../../../src/modules/settings/types';
import { SpeechPlayer } from '../../../src/modules/voice/SpeechPlayer';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';
import { FakeTts } from '../../support/FakeVoice';

async function setup() {
  const db = createTestDatabase();
  await migrate(db);
  const settings = new SettingsService(new SqliteSettingsRepository(db));
  await settings.init();
  const tts = new FakeTts();
  return { settings, tts, player: new SpeechPlayer(tts, settings) };
}

const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));

describe('SpeechPlayer (Speak on a reply)', () => {
  it('reads a reply sentence by sentence without markdown, in the chosen voice', async () => {
    const { player, tts, settings } = await setup();
    await settings.update({ voice: { ...settings.current.voice, voiceGender: 'male' } });
    tts.autoFinish = false;
    await player.play('m1', '## Tea\n**Boil** water. Add tea leaves [1]. See https://x.com');
    expect(player.state.getSnapshot().messageId).toBe('m1');
    expect(tts.spoken.map(u => u.text)).toEqual(['Tea', 'Boil water.', 'Add tea leaves.', 'See']);
    expect(tts.spoken.every(u => u.gender === 'male')).toBe(true);
    expect(tts.spoken[0]!.flush).toBe(true);
    expect(tts.spoken.slice(1).every(u => !u.flush)).toBe(true);
  });

  it('clears the speaking state when the last sentence finishes', async () => {
    const { player } = await setup();
    await player.play('m1', 'One. Two.');
    await tick(10);
    expect(player.state.getSnapshot().messageId).toBeNull();
  });

  it('toggle stops the same message; another message replaces it', async () => {
    const { player, tts } = await setup();
    tts.autoFinish = false;
    await player.toggle('m1', 'Hello there.');
    await player.toggle('m1', 'Hello there.');
    expect(player.state.getSnapshot().messageId).toBeNull();
    expect(tts.stops).toBeGreaterThan(0);
    await player.toggle('m1', 'Hello there.');
    await player.toggle('m2', 'Second reply.');
    expect(player.state.getSnapshot().messageId).toBe('m2');
  });

  it('speaks Roman Urdu replies with the Hindi voice in Devanagari', async () => {
    const { player, tts } = await setup();
    await player.play('m1', 'Aap kaise hain? Main theek hoon.');
    expect(tts.spoken[0]).toMatchObject({ tag: 'hi-IN', text: 'आप कैसे हैं?' });
  });

  it('reports nothing to say for empty text', async () => {
    const { player, tts } = await setup();
    expect(await player.play('m1', '```\ncode only\n```')).toBe(false);
    expect(tts.spoken).toHaveLength(0);
  });
});

describe('voice settings', () => {
  it('defaults to the female voice', () => {
    expect(DEFAULT_SETTINGS.voice.voiceGender).toBe('female');
  });
});

describe('tab bar notch', () => {
  it('cuts a semicircle in the middle of the top edge', () => {
    const d = notchPath(400, 64);
    expect(d.startsWith('M0,0')).toBe(true);
    expect(d).toMatch(/A38,38 0 0 0 /);
    expect(d).toContain('H400');
    expect(d.endsWith('Z')).toBe(true);
  });
});
