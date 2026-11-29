import { migrate } from '../../../src/core/database/migrations';
import {
  COMPACT_SYSTEM_PROMPT,
  GROUNDED_SYSTEM_PROMPT,
  LOCAL_SYSTEM_PROMPT,
  VOICE_MODE_ADDENDUM,
  systemPromptFor,
} from '../../../src/modules/chat/services/prompts';
import type { Message } from '../../../src/modules/chat/types';
import {
  buildContext,
  findRepeatedReplies,
  similarity,
} from '../../../src/modules/memory/context/ContextBuilder';
import {
  SqliteSettingsRepository,
  upgradeStoredSettings,
} from '../../../src/modules/settings/SettingsRepository';
import { DEFAULT_SETTINGS } from '../../../src/modules/settings/types';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';

let seq = 0;
function msg(role: 'user' | 'assistant', content: string): Message {
  seq++;
  return {
    id: `m${seq}`,
    conversationId: 'c1',
    seq,
    role,
    content,
    status: 'complete',
    createdAt: seq,
    updatedAt: seq,
    modelId: null,
    grounding: role === 'assistant' ? 'local' : null,
    notice: null,
    errorCode: null,
  } as unknown as Message;
}

const REFUSAL = 'Sorry, I am Auto Mate and I can guide you only about vehicles.';

describe('system prompt design', () => {
  it('is general purpose and never limits itself to one topic', () => {
    expect(LOCAL_SYSTEM_PROMPT).toMatch(/any everyday topic/);
    expect(LOCAL_SYSTEM_PROMPT).toMatch(/Never claim you can only help with one subject/);
    expect(LOCAL_SYSTEM_PROMPT).not.toMatch(/vehicle|bike|car/i);
  });

  it('contains no quoted example sentence a small model could parrot (seen on device)', () => {
    for (const prompt of [LOCAL_SYSTEM_PROMPT, COMPACT_SYSTEM_PROMPT]) {
      expect(prompt).not.toMatch(/"[^"]{6,}"/);
    }
  });

  it('spells out the Roman Urdu rule (Latin letters, not Urdu/Hindi script)', () => {
    for (const p of [LOCAL_SYSTEM_PROMPT, COMPACT_SYSTEM_PROMPT, GROUNDED_SYSTEM_PROMPT]) {
      expect(p).toMatch(/Roman Urdu/);
    }
    expect(LOCAL_SYSTEM_PROMPT).toMatch(/English letters/);
  });

  it('adds the spoken-reply rules only in voice mode', () => {
    expect(systemPromptFor({ grounded: false, voice: false })).toBe(LOCAL_SYSTEM_PROMPT);
    expect(systemPromptFor({ grounded: false, voice: true })).toContain(VOICE_MODE_ADDENDUM);
    expect(systemPromptFor({ grounded: true, voice: false })).toBe(GROUNDED_SYSTEM_PROMPT);
    expect(systemPromptFor({ grounded: false, voice: false, compact: true })).toBe(
      COMPACT_SYSTEM_PROMPT,
    );
    // Grounding rules always win over the compact variant.
    expect(systemPromptFor({ grounded: true, voice: false, compact: true })).toBe(
      GROUNDED_SYSTEM_PROMPT,
    );
  });
});

describe('repetition-loop breaker', () => {
  it('scores near-identical replies as similar and different ones as not', () => {
    expect(
      similarity(REFUSAL, 'Sorry, I am Auto Mate. I can guide you only about vehicles!'),
    ).toBeGreaterThan(0.8);
    expect(similarity(REFUSAL, 'Paris is the capital of France.')).toBeLessThan(0.2);
  });

  it('finds every copy of a repeated reply', () => {
    const h = [
      msg('user', 'hi'),
      msg('assistant', REFUSAL),
      msg('user', 'what is 2+2'),
      msg('assistant', REFUSAL),
      msg('user', 'tell me a joke'),
      msg('assistant', 'Why did the chicken cross the road?'),
    ];
    const ids = findRepeatedReplies(h);
    expect(ids).toEqual(new Set([h[1]!.id, h[3]!.id]));
  });

  it('removes the loop (replies and the questions before them) from the prompt', () => {
    const h = [
      msg('user', 'hi'),
      msg('assistant', REFUSAL),
      msg('user', 'what is 2+2'),
      msg('assistant', REFUSAL),
      msg('user', 'tell me a joke'),
      msg('assistant', 'Why did the chicken cross the road?'),
    ];
    const ctx = buildContext({
      systemPrompt: 'S',
      history: h,
      userMessage: 'how do I boil an egg?',
      promptBudgetTokens: 4000,
    });
    const text = ctx.messages.map(m => m.content).join('\n');
    expect(text).not.toContain('guide you only');
    expect(text).not.toContain('what is 2+2');
    expect(text).toContain('chicken');
    expect(ctx.loopExcludedCount).toBe(4);
  });

  it('keeps a single, non-repeated answer', () => {
    const h = [msg('user', 'hi'), msg('assistant', REFUSAL)];
    const ctx = buildContext({
      systemPrompt: 'S',
      history: h,
      userMessage: 'q',
      promptBudgetTokens: 4000,
    });
    expect(ctx.loopExcludedCount).toBe(0);
    expect(ctx.messages).toHaveLength(4);
  });

  it('caps history for small models and never starts with an orphan reply', () => {
    const h = Array.from({ length: 10 }, (_, i) =>
      msg(i % 2 === 0 ? 'user' : 'assistant', `turn ${i} with distinct words number ${i * 7}`),
    );
    const ctx = buildContext({
      systemPrompt: 'S',
      history: h,
      userMessage: 'q',
      promptBudgetTokens: 4000,
      maxHistoryMessages: 3,
    });
    const roles = ctx.messages.map(m => m.role);
    expect(roles[1]).toBe('user');
    expect(ctx.messages.length).toBeLessThanOrEqual(1 + 3 + 1);
  });
});

describe('settings upgrade (phase 2 defaults)', () => {
  it('ships temperature 0.1 by default', () => {
    expect(DEFAULT_SETTINGS.generation.temperature).toBe(0.1);
    expect(DEFAULT_SETTINGS.voice.language).toBe('en');
  });

  it('moves the old shipped defaults to the new ones, but keeps user choices', () => {
    expect(
      upgradeStoredSettings({ generation: { temperature: 0.7, repetitionPenalty: 1.1 } })
        .generation,
    ).toEqual({ temperature: 0.1, repetitionPenalty: 1.15 });
    expect(
      upgradeStoredSettings({ generation: { temperature: 0.4, repetitionPenalty: 1.3 } })
        .generation,
    ).toEqual({ temperature: 0.4, repetitionPenalty: 1.3 });
    const current = { settingsRevision: 2, generation: { temperature: 0.7 } };
    expect(upgradeStoredSettings(current)).toBe(current);
  });

  it('loads phase-1 settings from the database with the upgrade and voice defaults applied', async () => {
    const db = createTestDatabase();
    await migrate(db);
    const old = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
    delete old.settingsRevision;
    delete old.voice;
    old.generation = { ...DEFAULT_SETTINGS.generation, temperature: 0.7, repetitionPenalty: 1.1 };
    await db.execute('INSERT INTO app_settings (key, value_json) VALUES (?, ?)', [
      'app_settings_v1',
      JSON.stringify(old),
    ]);
    const loaded = await new SqliteSettingsRepository(db).load();
    expect(loaded.generation.temperature).toBe(0.1);
    expect(loaded.settingsRevision).toBe(2);
    expect(loaded.voice).toEqual(DEFAULT_SETTINGS.voice);
  });
});
