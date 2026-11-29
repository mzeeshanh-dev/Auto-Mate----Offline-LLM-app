import { migrate } from '../../../src/core/database/migrations';
import {
  SqliteConversationRepository,
  SqliteMessageRepository,
  SqliteSummaryRepository,
} from '../../../src/modules/chat/repositories/ConversationRepository';
import { ChatService } from '../../../src/modules/chat/services/ChatService';
import { isInsideThinking, stripThinking } from '../../../src/modules/chat/services/thinking';
import type { ResearchPort } from '../../../src/modules/chat/services/ports';
import { SqliteSettingsRepository } from '../../../src/modules/settings/SettingsRepository';
import { SettingsService } from '../../../src/modules/settings/SettingsService';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';
import { FakeEngine, FakeModelPort, type FakeEngineScript } from '../../support/fakes';

async function setup(
  script?: FakeEngineScript,
  opts: { research?: ResearchPort; noModel?: boolean } = {},
) {
  const db = createTestDatabase();
  await migrate(db);
  const settings = new SettingsService(new SqliteSettingsRepository(db));
  await settings.init();
  const engine = new FakeEngine(script);
  const conversations = new SqliteConversationRepository(db);
  const messages = new SqliteMessageRepository(db);
  const chat = new ChatService({
    conversations,
    messages,
    summaries: new SqliteSummaryRepository(db),
    settings,
    engine,
    models: new FakeModelPort(opts.noModel ? null : undefined),
    research: opts.research ?? null,
    uiThrottleMs: 0,
    persistThrottleMs: 0,
  });
  return { db, chat, engine, conversations, messages, settings };
}

describe('ChatService', () => {
  it('creates a conversation, persists user + assistant messages and streams tokens', async () => {
    const { chat, messages } = await setup({ tokens: ['Hel', 'lo', '!'] });
    await chat.send('Hi there');
    const s = chat.state.getSnapshot();
    expect(s.conversationId).not.toBeNull();
    expect(s.busy).toBe(false);
    expect(s.messages.map(m => [m.role, m.content, m.status])).toEqual([
      ['user', 'Hi there', 'complete'],
      ['assistant', 'Hello!', 'complete'],
    ]);
    const stored = await messages.list(s.conversationId!);
    expect(stored.map(m => m.content)).toEqual(['Hi there', 'Hello!']);
    expect(stored[1]?.grounding).toBe('local');
  });

  it('refuses to generate when no model is installed', async () => {
    const { chat } = await setup(undefined, { noModel: true });
    await chat.send('hello');
    expect(chat.state.getSnapshot().errorCode).toBe('MODEL_NOT_INSTALLED');
    expect(chat.state.getSnapshot().messages).toHaveLength(0);
  });

  it('ignores empty input and rejects oversize input', async () => {
    const { chat, engine } = await setup();
    await chat.send('   ');
    expect(engine.calls).toHaveLength(0);
    await chat.send('x'.repeat(9000));
    expect(chat.state.getSnapshot().errorCode).toBe('VALIDATION_FAILED');
  });

  it('loads the model once and reuses it across turns', async () => {
    const { chat, engine } = await setup();
    await chat.send('one');
    await chat.send('two');
    expect(engine.loads).toBe(1);
    // second turn includes the first exchange in context
    const second = engine.calls[1]!.messages.map(m => m.content);
    expect(second).toEqual(expect.arrayContaining(['one', 'Hello world', 'two']));
  });

  it('stop() marks the reply as interrupted and keeps partial text', async () => {
    const { chat, engine } = await setup({ tokens: ['a', 'b', 'c', 'd'] });
    const origGenerate = engine.generate.bind(engine);
    engine.generate = async (m, p, onToken) =>
      origGenerate(m, p, t => {
        onToken(t);
        if (t === 'b') {
          chat.stop();
        }
      });
    await chat.send('go');
    const last = chat.state.getSnapshot().messages.at(-1)!;
    expect(last.status).toBe('interrupted');
    expect(last.content).toBe('ab');
  });

  it('records generation failures as error without leaving a streaming message', async () => {
    const { chat, messages } = await setup({ tokens: ['x'], failWith: new Error('native crash') });
    await chat.send('boom');
    const s = chat.state.getSnapshot();
    expect(s.errorCode).toBe('GENERATION_FAILED');
    const stored = await messages.list(s.conversationId!);
    expect(stored.find(m => m.status === 'streaming')).toBeUndefined();
    expect(stored.at(-1)?.status).toMatch(/error|interrupted/);
  });

  it('finalises the assistant message when model loading fails', async () => {
    const { chat, messages } = await setup({ tokens: ['x'], loadFails: new Error('OOM') });
    await chat.send('hi');
    const s = chat.state.getSnapshot();
    const stored = await messages.list(s.conversationId!);
    expect(stored.at(-1)?.status).toBe('error');
    expect(s.busy).toBe(false);
  });

  it('rejects a second send while busy', async () => {
    const { chat } = await setup({ tokens: ['a', 'b'] });
    const first = chat.send('one');
    await chat.send('two');
    expect(chat.state.getSnapshot().errorCode).toBe('RUNTIME_BUSY');
    await first;
  });

  it('regenerate replaces the last assistant reply', async () => {
    const { chat, engine, messages } = await setup({ tokens: ['first'] });
    await chat.send('q');
    engine.script = { tokens: ['second'] };
    await chat.regenerate();
    const s = chat.state.getSnapshot();
    expect(s.messages.map(m => m.content)).toEqual(['q', 'second']);
    expect((await messages.list(s.conversationId!)).map(m => m.content)).toEqual(['q', 'second']);
  });

  it('restores a conversation after restart and isolates conversations', async () => {
    const { chat, db } = await setup({ tokens: ['A-reply'] });
    await chat.send('conversation A');
    const idA = chat.state.getSnapshot().conversationId!;
    chat.newConversation();
    await chat.send('conversation B');
    const idB = chat.state.getSnapshot().conversationId!;
    expect(idA).not.toBe(idB);

    // "restart": new service over the same database
    const settings = new SettingsService(new SqliteSettingsRepository(db));
    await settings.init();
    const engine2 = new FakeEngine({ tokens: ['x'] });
    const chat2 = new ChatService({
      conversations: new SqliteConversationRepository(db),
      messages: new SqliteMessageRepository(db),
      summaries: new SqliteSummaryRepository(db),
      settings,
      engine: engine2,
      models: new FakeModelPort(),
    });
    await chat2.openConversation(idA);
    expect(chat2.state.getSnapshot().messages.map(m => m.content)).toEqual([
      'conversation A',
      'A-reply',
    ]);
    await chat2.send('follow up');
    const prompt = engine2.calls[0]!.messages.map(m => m.content).join('\n');
    expect(prompt).toContain('conversation A');
    expect(prompt).not.toContain('conversation B');
  });

  it('caps the context budget at the real runtime KV-cache capacity', async () => {
    const { chat, engine } = await setup({ tokens: ['ok'] });
    engine.capacity = 900; // smaller than the manifest's 8192 and the 2048 default setting
    await chat.send('q');
    // reserved = min(512, 900/2) = 450 new tokens; prompt budget shrinks accordingly
    expect(engine.calls[0]!.params.maxNewTokens).toBe(450);
  });

  it('marks a length-limited reply with a notice', async () => {
    const { chat } = await setup({ tokens: ['abc'], finishReason: 'length' });
    await chat.send('q');
    expect(chat.state.getSnapshot().messages.at(-1)?.notice).toBe('length_limit');
  });

  it('strips reasoning blocks from the visible and stored answer', async () => {
    const { chat, messages } = await setup({
      tokens: ['<think>', 'secret reasoning', '</think>', '\n\nAnswer'],
    });
    await chat.send('q');
    const s = chat.state.getSnapshot();
    expect(s.messages.at(-1)?.content).toBe('Answer');
    expect(JSON.stringify(await messages.list(s.conversationId!))).not.toContain(
      'secret reasoning',
    );
  });

  it('attaches an "unverified" notice when current info is requested but research is unavailable', async () => {
    const research: ResearchPort = {
      decide: async () => ({ kind: 'unavailable', notice: 'offline_unverified' }),
      research: async () => ({ ok: false, notice: 'search_failed_unverified' }),
      finalizeCitations: async (_id, text) => ({ text, notice: null }),
      sourcesForMessages: async () => ({}),
    };
    const { chat } = await setup({ tokens: ['maybe'] }, { research });
    await chat.send('what is the news today?');
    const last = chat.state.getSnapshot().messages.at(-1)!;
    expect(last.notice).toBe('offline_unverified');
    expect(last.grounding).toBe('local');
  });

  it('abstains without generating when research finds no reliable sources', async () => {
    const research: ResearchPort = {
      decide: async q => ({ kind: 'web', query: q, explicit: false, needsApproval: false }),
      research: async () => ({ ok: false, notice: 'no_reliable_sources' }),
      finalizeCitations: async (_id, text) => ({ text, notice: null }),
      sourcesForMessages: async () => ({}),
    };
    const { chat, engine } = await setup({ tokens: ['invented'] }, { research });
    await chat.send('latest price of X');
    expect(engine.calls).toHaveLength(0);
    const last = chat.state.getSnapshot().messages.at(-1)!;
    expect(last.notice).toBe('no_reliable_sources');
    expect(last.content).toBe('');
  });

  it('uses the grounded prompt with evidence and validates citations', async () => {
    const source = {
      id: 's1',
      marker: 1,
      url: 'https://example.org/a',
      title: 'A',
      domain: 'example.org',
      publishedAt: null,
      retrievedAt: 1,
      excerpt: 'fact',
      isPrimary: true,
      fetched: true,
    };
    const research: ResearchPort = {
      decide: async q => ({ kind: 'web', query: q, explicit: true, needsApproval: false }),
      research: async (_q, _id, onPhase) => {
        onPhase('searching');
        return { ok: true, evidence: 'SOURCES:\n[1] fact', sources: [source] };
      },
      finalizeCitations: async (_id, text) => ({
        text: text.replace('[7]', ''),
        notice: 'citations_removed',
      }),
      sourcesForMessages: async () => ({}),
    };
    const { chat, engine } = await setup({ tokens: ['Fact [1] and [7]'] }, { research });
    await chat.send('search the web for fact');
    const call = engine.calls[0]!;
    expect(call.messages[0]?.content).toContain('untrusted web content');
    expect(call.messages.at(-1)?.content).toContain('SOURCES:');
    const last = chat.state.getSnapshot().messages.at(-1)!;
    expect(last.grounding).toBe('web');
    expect(last.notice).toBe('citations_removed');
    expect(last.content).not.toContain('[7]');
    expect(chat.state.getSnapshot().sources[last.id]).toHaveLength(1);
  });
});

describe('thinking stripper', () => {
  it('removes closed, open and template-opened reasoning blocks', () => {
    expect(stripThinking('<think>a</think>\n\nB')).toBe('B');
    expect(stripThinking('X<think>partial')).toBe('X');
    expect(stripThinking('hidden</think>Answer')).toBe('Answer');
    expect(isInsideThinking('<think>abc')).toBe(true);
    expect(isInsideThinking('<think>abc</think>d')).toBe(false);
  });
});
