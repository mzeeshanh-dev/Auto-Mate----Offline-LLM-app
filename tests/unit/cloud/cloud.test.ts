import * as crypto from 'crypto';
import { migrate } from '../../../src/core/database/migrations';
import {
  AuthService,
  SEED_ADMIN,
  type PasswordHasher,
} from '../../../src/modules/auth/AuthService';
import {
  freezeUntil,
  GroqKeyPool,
  parseResetMs,
  DEFAULT_LIMITS,
} from '../../../src/modules/cloud/GroqKeyPool';
import { GroqClient, parseSse, type HttpTransport } from '../../../src/modules/cloud/GroqClient';
import { carLoan, convertUnits, runCloudTool } from '../../../src/modules/cloud/cloudTools';
import { CloudAgent } from '../../../src/modules/cloud/CloudAgent';
import { cloudSystemPrompt, systemPromptFor } from '../../../src/modules/chat/services/prompts';
import { SqliteSettingsRepository } from '../../../src/modules/settings/SettingsRepository';
import { SettingsService } from '../../../src/modules/settings/SettingsService';
import { MemorySecrets } from '../../../src/infrastructure/native/secrets';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';
import { FakeEngine, FakeModelPort } from '../../support/fakes';
import { ChatService } from '../../../src/modules/chat/services/ChatService';
import * as repos from '../../../src/modules/chat/repositories/ConversationRepository';

/** Same PBKDF2 as the native module (javax.crypto PBKDF2WithHmacSHA256). */
const nodeHasher: PasswordHasher = {
  hash: async (password, salt, iterations) =>
    crypto
      .pbkdf2Sync(password, Buffer.from(salt, 'base64'), iterations, 32, 'sha256')
      .toString('base64'),
  randomBytes: async n => crypto.randomBytes(n).toString('base64'),
};

async function db() {
  const d = createTestDatabase();
  await migrate(d);
  return d;
}

describe('accounts', () => {
  jest.setTimeout(30_000);

  it('seeds the admin, who can sign in with the given password', async () => {
    const auth = new AuthService(await db(), nodeHasher);
    await auth.init();
    expect(auth.state.getSnapshot().status).toBe('signed_out');
    const user = await auth.signIn('Admin@Zeeshan.com ', 'Professor@410035');
    expect(user.role).toBe('admin');
    expect(auth.isAdmin()).toBe(true);
  });

  it('stores no plain-text password', () => {
    expect(JSON.stringify(SEED_ADMIN)).not.toContain('Professor');
  });

  it('signs up, keeps the session across restarts, and signs out', async () => {
    const d = await db();
    const auth = new AuthService(d, nodeHasher);
    await auth.init();
    await auth.signUp('Ali', 'ali@example.com', 'secret123');
    expect(auth.currentUser?.role).toBe('user');
    const again = new AuthService(d, nodeHasher);
    await again.init();
    expect(again.currentUser?.email).toBe('ali@example.com');
    await again.signOut();
    const third = new AuthService(d, nodeHasher);
    await third.init();
    expect(third.state.getSnapshot().status).toBe('signed_out');
  });

  it('rejects weak passwords, duplicate emails and wrong passwords, and locks after 5 tries', async () => {
    const auth = new AuthService(await db(), nodeHasher);
    await auth.init();
    await expect(auth.signUp('A', 'a@example.com', 'short')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await auth.signUp('A', 'a@example.com', 'goodpass1');
    await auth.signOut();
    await expect(auth.signUp('B', 'A@example.com', 'goodpass1')).rejects.toMatchObject({
      code: 'EMAIL_TAKEN',
    });
    for (let i = 0; i < 4; i++) {
      await expect(auth.signIn('a@example.com', 'wrong')).rejects.toMatchObject({
        code: 'AUTH_FAILED',
      });
    }
    await expect(auth.signIn('a@example.com', 'wrong')).rejects.toMatchObject({
      code: 'AUTH_LOCKED',
    });
    await expect(auth.signIn('a@example.com', 'goodpass1')).rejects.toMatchObject({
      code: 'AUTH_LOCKED',
    });
    await expect(auth.signIn('nobody@example.com', 'x')).rejects.toMatchObject({
      code: 'AUTH_FAILED',
    });
  });

  it('lets only the admin manage users; disabled users cannot sign in', async () => {
    const d = await db();
    const auth = new AuthService(d, nodeHasher);
    await auth.init();
    await auth.signUp('U', 'u@example.com', 'goodpass1');
    await expect(auth.listUsers()).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    await auth.signOut();
    await auth.signIn(SEED_ADMIN.email, 'Professor@410035');
    const users = await auth.listUsers();
    const u = users.find(x => x.email === 'u@example.com')!;
    await auth.setUserStatus(u.id, 'disabled');
    await auth.signOut();
    await expect(auth.signIn('u@example.com', 'goodpass1')).rejects.toMatchObject({
      code: 'AUTH_DISABLED',
    });
  });

  it('changes the password', async () => {
    const auth = new AuthService(await db(), nodeHasher);
    await auth.init();
    await auth.signIn(SEED_ADMIN.email, 'Professor@410035');
    await auth.changePassword('Professor@410035', 'NewAdmin2026');
    await auth.signOut();
    await expect(auth.signIn(SEED_ADMIN.email, 'Professor@410035')).rejects.toBeTruthy();
    await expect(auth.signIn(SEED_ADMIN.email, 'NewAdmin2026')).resolves.toBeTruthy();
  });
});

describe('Groq key pool: round robin with a 97% cutoff', () => {
  const ok = async () => ({ ok: true, models: ['llama-3.3-70b-versatile'] });
  const key = (n: number) => `gsk_${String(n).repeat(30)}`;

  async function pool(now: { t: number }) {
    const secrets = new MemorySecrets();
    const p = new GroqKeyPool(await db(), secrets, ok, () => now.t);
    await p.init();
    return { p, secrets };
  }

  it('parses Groq reset durations', () => {
    expect(parseResetMs('2m59.56s')).toBe(179_560);
    expect(parseResetMs('7.66s')).toBe(7660);
    expect(parseResetMs('1h2m3s')).toBe(3_723_000);
    expect(parseResetMs('120ms')).toBe(120);
    expect(parseResetMs('30')).toBe(30_000);
  });

  it('validates and stores keys encrypted; rejects keys that are not Groq keys', async () => {
    const now = { t: 1_000_000 };
    const { p, secrets } = await pool(now);
    await expect(p.addKey('bad', 'sk-123')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const info = await p.addKey('Main', key(1));
    expect(info.last4).toBe('1111');
    expect([...secrets.values.values()]).toEqual([key(1)]);
    expect(p.availableModels).toContain('llama-3.3-70b-versatile');
  });

  it('rotates between keys', async () => {
    const now = { t: 1_000_000 };
    const { p } = await pool(now);
    await p.addKey('A', key(1));
    await p.addKey('B', key(2));
    const ids = [(await p.lease())!.id, (await p.lease())!.id, (await p.lease())!.id];
    expect(ids[0]).not.toBe(ids[1]);
    expect(ids[2]).toBe(ids[0]);
  });

  it('freezes a key at 97% of RPM and makes it active again after the minute', async () => {
    const now = { t: 1_000_000 };
    const { p } = await pool(now);
    const a = await p.addKey('A', key(1));
    await p.setLimits(a.id, { ...DEFAULT_LIMITS, rpm: 30 });
    for (let i = 0; i < 29; i++) {
      await p.report(a.id, { status: 200, tokens: 10, headers: {} });
      now.t += 100;
    }
    // 29 >= 0.97 * 30 = 29.1? No: 29 < 29.1, still usable.
    expect(p.hasUsableKey()).toBe(true);
    await p.report(a.id, { status: 200, tokens: 10, headers: {} });
    const frozen = p.keys.getSnapshot()[0]!;
    expect(frozen.frozenUntil).toBeGreaterThan(now.t);
    expect(frozen.freezeReason).toContain('RPM');
    expect(await p.lease()).toBeNull();
    now.t += 61_000;
    expect(await p.lease()).not.toBeNull();
  });

  it("uses Groq's headers for RPD and TPM and freezes until their reset", async () => {
    const now = { t: 5_000_000 };
    const { p } = await pool(now);
    const a = await p.addKey('A', key(1));
    await p.report(a.id, {
      status: 200,
      tokens: 500,
      headers: {
        'x-ratelimit-limit-requests': '1000',
        'x-ratelimit-remaining-requests': '20',
        'x-ratelimit-reset-requests': '2h0m0s',
        'x-ratelimit-limit-tokens': '12000',
        'x-ratelimit-remaining-tokens': '11500',
        'x-ratelimit-reset-tokens': '2.5s',
      },
    });
    const info = p.keys.getSnapshot()[0]!;
    expect(info.frozenUntil).toBe(now.t + 2 * 3_600_000);
    expect(info.limits.tpm).toBe(12000);
  });

  it('freezes on 429 for retry-after, disables on 401, and the admin can disable and unfreeze', async () => {
    const now = { t: 9_000_000 };
    const { p } = await pool(now);
    const a = await p.addKey('A', key(1));
    const b = await p.addKey('B', key(2));
    await p.report(a.id, { status: 429, tokens: 0, headers: { 'retry-after': '12' } });
    expect(p.keys.getSnapshot().find(k => k.id === a.id)!.frozenUntil).toBe(now.t + 12_000);
    await p.report(b.id, { status: 401, tokens: 0, headers: {} });
    expect(p.keys.getSnapshot().find(k => k.id === b.id)!.enabled).toBe(false);
    expect(await p.lease()).toBeNull();
    await p.unfreeze(a.id);
    expect((await p.lease())!.id).toBe(a.id);
    await p.setEnabled(a.id, false);
    expect(await p.lease()).toBeNull();
  });

  it('computes freeze times for daily token limits', () => {
    const state = {
      limits: { rpm: 1000, rpd: 100_000, tpm: 1_000_000, tpd: 1000 },
      usage: [[0, 980] as [number, number]],
      headerRpd: null,
      headerRpdRemaining: null,
      headerRpdResetAt: null,
      headerTpm: null,
      headerTpmRemaining: null,
      headerTpmResetAt: null,
      totalRequests: 1,
      totalTokens: 980,
    };
    expect(freezeUntil(state, 1000)).toEqual({ until: 86_400_000, reason: 'TPD at 97%' });
  });
});

describe('Groq streaming', () => {
  it('parses content, tool calls and usage from server-sent events', () => {
    const sse = [
      'data: {"model":"m","choices":[{"delta":{"content":"Hel"}}]}',
      'data: {"choices":[{"delta":{"content":"lo"}}]}',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"calculator","arguments":"{\\"expr"}}]}}]}',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ession\\":\\"2+2\\"}"}}]},"finish_reason":"tool_calls"}],"x_groq":{"usage":{"total_tokens":42}}}',
      'data: [DONE]',
    ].join('\n\n');
    expect(parseSse(sse)).toEqual({
      content: 'Hello',
      toolCalls: [{ id: 'c1', name: 'calculator', arguments: '{"expression":"2+2"}' }],
      finishReason: 'tool_calls',
      tokens: 42,
      model: 'm',
    });
  });
});

describe('cloud tools', () => {
  const ctx = {
    now: new Date(Date.UTC(2026, 10, 30, 10)),
    webSearch: async (q: string) => `RESULTS for ${q}`,
    readWebpage: async () => 'page',
  };

  it('calculates car loans and fuel cost exactly', async () => {
    const loan = carLoan({
      price: 5_000_000,
      down_payment: 1_000_000,
      annual_rate_percent: 0,
      months: 40,
    });
    expect(loan.monthly_instalment).toBe(100_000);
    expect(
      JSON.parse(
        await runCloudTool(
          'fuel_cost',
          '{"distance_km":300,"km_per_litre":15,"price_per_litre":260}',
          ctx,
        ),
      ),
    ).toEqual({
      litres: 20,
      cost: 5200,
    });
  });

  it('converts units including fuel economy', () => {
    expect(convertUnits(100, 'km', 'mi')).toBeCloseTo(62.137, 2);
    expect(convertUnits(100, 'c', 'f')).toBe(212);
    expect(convertUnits(15, 'kmpl', 'l100km')).toBeCloseTo(6.667, 2);
    expect(() => convertUnits(1, 'kg', 'km')).toThrow();
  });

  it('rejects unknown tools and invalid arguments without running anything', async () => {
    expect(await runCloudTool('delete_files', '{}', ctx)).toContain('Unknown tool');
    expect(await runCloudTool('decode_vin', '{"vin":"bad vin!"}', ctx)).toContain(
      'Invalid arguments',
    );
    expect(await runCloudTool('web_search', '{"query":"Corolla price Pakistan"}', ctx)).toBe(
      'RESULTS for Corolla price Pakistan',
    );
  });
});

describe('prompts', () => {
  it('keeps the on-device prompt short and gives the cloud the full rules', () => {
    const local = systemPromptFor({ grounded: false, voice: false, mode: 'vehicle' });
    const cloud = cloudSystemPrompt({
      voice: false,
      mode: 'vehicle',
      webTools: true,
      today: 'Mon Nov 30 2026',
    });
    expect(local).toContain('Vehicle mode');
    expect(cloud).toContain('Vehicle mode rules');
    expect(cloud).toContain('never write Urdu, Hindi');
    expect(cloud).toContain('[1]');
    expect(local.length).toBeLessThan(cloud.length);
  });
});

describe('cloud agent', () => {
  function sse(parts: { content?: string; call?: { name: string; args: string } }) {
    const chunks = [];
    if (parts.content) {
      chunks.push(
        `data: ${JSON.stringify({
          choices: [{ delta: { content: parts.content }, finish_reason: 'stop' }],
        })}`,
      );
    }
    if (parts.call) {
      chunks.push(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 't1',
                    function: { name: parts.call.name, arguments: parts.call.args },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        })}`,
      );
    }
    return chunks.join('\n\n') + '\n\ndata: [DONE]\n\n';
  }

  async function setup(responses: string[], status = 200) {
    const d = await db();
    const settings = new SettingsService(new SqliteSettingsRepository(d));
    await settings.init();
    const secrets = new MemorySecrets();
    const pool = new GroqKeyPool(d, secrets, async () => ({ ok: true, models: [] }));
    await pool.init();
    await pool.addKey('A', `gsk_${'a'.repeat(30)}`);
    const bodies: string[] = [];
    const http: HttpTransport = {
      post: async (_url, headers, body, onText) => {
        expect(headers.Authorization).toBe(`Bearer gsk_${'a'.repeat(30)}`);
        bodies.push(body);
        const text = responses.shift() ?? sse({ content: 'done' });
        onText?.(text);
        return { status, headers: {}, text };
      },
      get: async () => ({ status: 200, headers: {}, text: '{"data":[]}' }),
    };
    const searches: string[] = [];
    const research = {
      decide: async () => ({ kind: 'none' as const }),
      availability: async () => ({ ok: true as const, needsApproval: true }),
      research: async (q: string) => {
        searches.push(q);
        return {
          ok: true as const,
          evidence: 'SOURCES\n[1] Corolla price 2026: PKR 7,000,000',
          sources: [
            { id: 's1', url: 'https://example.pk/corolla', title: 'Corolla', domain: 'example.pk' },
          ],
        };
      },
      finalizeCitations: async (_id: string, text: string) => ({ text, notice: null }),
      sourcesForMessages: async () => ({}),
    };
    const agent = new CloudAgent({
      client: new GroqClient(pool, http),
      pool,
      settings,
      research: research as never,
      isOnline: () => true,
    });
    return { agent, bodies, searches, settings };
  }

  const base = (approve: 'once' | 'decline' = 'once') => ({
    messages: [{ role: 'user' as const, content: 'Corolla ki price kya hai?' }],
    assistantMessageId: 'm1',
    webAllowed: true,
    onText: () => undefined,
    onPhase: () => undefined,
    requestApproval: async () => approve,
    stopped: () => false,
    now: new Date(),
  });

  it('searches the web when the model asks, with approval, then answers with sources', async () => {
    const { agent, bodies, searches } = await setup([
      sse({ call: { name: 'web_search', args: '{"query":"Toyota Corolla price Pakistan 2026"}' } }),
      sse({ content: 'Corolla ki qeemat taqreeban PKR 70 lakh hai [1].' }),
    ]);
    expect(agent.available()).toBe(true);
    const result = await agent.run(base());
    expect(searches).toEqual(['Toyota Corolla price Pakistan 2026']);
    expect(result.text).toContain('[1]');
    expect(result.sources).toHaveLength(1);
    const second = JSON.parse(bodies[1]!);
    expect(second.messages.at(-1)).toMatchObject({
      role: 'tool',
      content: expect.stringContaining('SOURCES'),
    });
    expect(
      JSON.parse(bodies[0]!).tools.map((t: { function: { name: string } }) => t.function.name),
    ).toContain('web_search');
  });

  it('does not search when the user declines', async () => {
    const { agent, searches, bodies } = await setup([
      sse({ call: { name: 'web_search', args: '{"query":"x price"}' } }),
      sse({ content: 'Maaf kijiye, taaza qeemat maloom nahi.' }),
    ]);
    const result = await agent.run(base('decline'));
    expect(searches).toEqual([]);
    expect(result.notice).toBe('search_declined');
    expect(JSON.parse(bodies[1]!).messages.at(-1).content).toContain('declined');
  });

  it('reports CLOUD_UNAVAILABLE when Groq fails, so the app can use the on-device model', async () => {
    const { agent } = await setup([], 503);
    await expect(agent.run(base())).rejects.toMatchObject({ code: 'CLOUD_UNAVAILABLE' });
  });

  it('is unavailable when the user turned cloud off', async () => {
    const { agent, settings } = await setup([]);
    await settings.update({ cloudEnabled: false });
    expect(agent.available()).toBe(false);
  });
});

describe('chat with cloud and on-device fallback', () => {
  async function chatWith(status: number) {
    const d = await db();
    const settings = new SettingsService(new SqliteSettingsRepository(d));
    await settings.init();
    const pool = new GroqKeyPool(d, new MemorySecrets(), async () => ({ ok: true, models: [] }));
    await pool.init();
    await pool.addKey('A', `gsk_${'b'.repeat(30)}`);
    const text = `data: ${JSON.stringify({
      choices: [{ delta: { content: 'Groq says hi.' }, finish_reason: 'stop' }],
    })}\n\ndata: [DONE]\n\n`;
    const http: HttpTransport = {
      post: async () => ({
        status,
        headers: {},
        text: status === 200 ? text : '{"error":{"message":"down"}}',
      }),
      get: async () => ({ status: 200, headers: {}, text: '{}' }),
    };
    const engine = new FakeEngine({ tokens: ['Local says hi.'] });
    const cloud = new CloudAgent({
      client: new GroqClient(pool, http),
      pool,
      settings,
      isOnline: () => true,
    });
    const chat = new ChatService({
      conversations: new repos.SqliteConversationRepository(d),
      messages: new repos.SqliteMessageRepository(d),
      summaries: new repos.SqliteSummaryRepository(d),
      settings,
      engine,
      models: new FakeModelPort(),
      cloud,
      uiThrottleMs: 0,
      persistThrottleMs: 0,
    });
    return { chat, engine };
  }

  it('answers with Groq and labels the message', async () => {
    const { chat, engine } = await chatWith(200);
    await chat.send('hello');
    const reply = chat.state.getSnapshot().messages.at(-1)!;
    expect(reply.content).toBe('Groq says hi.');
    expect(reply.modelId).toMatch(/^groq:/);
    expect(engine.calls).toHaveLength(0);
  });

  it('falls back to the on-device model when Groq fails', async () => {
    const { chat, engine } = await chatWith(503);
    await chat.send('hello');
    const msgs = chat.state.getSnapshot().messages;
    expect(msgs.filter(m => m.role === 'assistant')).toHaveLength(1);
    expect(msgs.at(-1)!.content).toBe('Local says hi.');
    expect(engine.calls).toHaveLength(1);
  });
});
