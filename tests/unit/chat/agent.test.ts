import { migrate } from '../../../src/core/database/migrations';
import {
  SqliteConversationRepository,
  SqliteMessageRepository,
  SqliteSummaryRepository,
} from '../../../src/modules/chat/repositories/ConversationRepository';
import { ChatService } from '../../../src/modules/chat/services/ChatService';
import type { ResearchPort } from '../../../src/modules/chat/services/ports';
import {
  TOOLS_SYSTEM_SECTION,
  calculate,
  currentDateTime,
  parseToolCall,
  runLocalTool,
  visibleBeforeToolCall,
} from '../../../src/modules/chat/agent/tools';
import {
  followUpSuggestions,
  isRomanUrdu,
  topicOf,
} from '../../../src/modules/chat/agent/suggestions';
import type { SourceRecord } from '../../../src/modules/search/types';
import { SqliteSettingsRepository } from '../../../src/modules/settings/SettingsRepository';
import { SettingsService } from '../../../src/modules/settings/SettingsService';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';
import { FakeEngine, FakeModelPort, type FakeEngineScript } from '../../support/fakes';

const SOURCE: SourceRecord = {
  id: 's1',
  marker: 1,
  url: 'https://en.wikipedia.org/wiki/Example',
  title: 'Example',
  domain: 'en.wikipedia.org',
  publishedAt: '2026-11-28',
  retrievedAt: 1,
  excerpt: 'Example facts.',
  isPrimary: false,
  fetched: true,
};

class FakeResearch implements ResearchPort {
  searches: string[] = [];
  remembered: string[] = [];
  needsApproval = true;
  webIntent = false;
  async decide(userText: string) {
    return this.webIntent
      ? ({
          kind: 'web',
          query: userText,
          explicit: false,
          needsApproval: this.needsApproval,
        } as const)
      : ({ kind: 'local' } as const);
  }
  async availability() {
    return { ok: true as const, needsApproval: this.needsApproval };
  }
  async rememberApproval(choice: 'once' | 'always') {
    this.remembered.push(choice);
  }
  async research(query: string) {
    this.searches.push(query);
    return {
      ok: true as const,
      evidence: 'SOURCES\n[1] Example facts.',
      sources: [SOURCE],
    };
  }
  async finalizeCitations(_id: string, text: string) {
    return { text, notice: null };
  }
  async sourcesForMessages() {
    return {};
  }
}

async function setup(script: FakeEngineScript, research = new FakeResearch()) {
  const db = createTestDatabase();
  await migrate(db);
  const settings = new SettingsService(new SqliteSettingsRepository(db));
  await settings.init();
  const engine = new FakeEngine(script);
  const chat = new ChatService({
    conversations: new SqliteConversationRepository(db),
    messages: new SqliteMessageRepository(db),
    summaries: new SqliteSummaryRepository(db),
    settings,
    engine,
    models: new FakeModelPort(),
    research,
    uiThrottleMs: 0,
    persistThrottleMs: 0,
    now: () => Date.UTC(2026, 10, 29, 10, 30),
  });
  return { chat, engine, research };
}

/** Answers the pending action as soon as it appears. */
function autoAnswer(chat: ChatService, choice: 'once' | 'always' | 'decline') {
  const seen: string[] = [];
  const unsubscribe = chat.state.subscribe(() => {
    const p = chat.state.getSnapshot().pendingAction;
    if (p && !seen.includes(p.id)) {
      seen.push(p.id);
      setTimeout(() => chat.respondToAction(p.id, choice), 0);
    }
  });
  return { seen, unsubscribe };
}

const CALC =
  '<tool_call>\n{"name": "calculator", "arguments": {"expression": "12*7"}}\n</tool_call>';
const SEARCH =
  '<tool_call>\n{"name": "web_search", "arguments": {"query": "Pakistan prime minister"}}\n</tool_call>';

describe('tool call parsing', () => {
  it('parses valid calls in Qwen3 format', () => {
    expect(parseToolCall(CALC)).toEqual({ name: 'calculator', args: { expression: '12*7' } });
    expect(parseToolCall(SEARCH)).toEqual({
      name: 'web_search',
      args: { query: 'Pakistan prime minister' },
    });
    expect(parseToolCall('<tool_call>{"name":"get_current_datetime","arguments":{}}')).toEqual({
      name: 'get_current_datetime',
      args: {},
    });
  });

  it('accepts arguments encoded as a JSON string', () => {
    expect(
      parseToolCall(
        '<tool_call>{"name":"calculator","arguments":"{\\"expression\\":\\"2+2\\"}"}</tool_call>',
      ),
    ).toEqual({ name: 'calculator', args: { expression: '2+2' } });
  });

  it.each([
    ['no call', 'Just an answer.'],
    ['unknown tool', '<tool_call>{"name":"delete_files","arguments":{}}</tool_call>'],
    ['bad json', '<tool_call>{name: calculator}</tool_call>'],
    ['missing argument', '<tool_call>{"name":"web_search","arguments":{}}</tool_call>'],
    [
      'extra argument',
      '<tool_call>{"name":"calculator","arguments":{"expression":"1","x":1}}</tool_call>',
    ],
    [
      'oversized',
      `<tool_call>{"name":"web_search","arguments":{"query":"${'a'.repeat(3000)}"}}</tool_call>`,
    ],
  ])('rejects %s', (_label, text) => {
    expect(parseToolCall(text)).toBeNull();
  });

  it('hides tool-call markup (also half-streamed) from the visible text', () => {
    expect(visibleBeforeToolCall(`Let me check. ${CALC}`)).toBe('Let me check. ');
    expect(visibleBeforeToolCall('Let me check. <tool_')).toBe('Let me check. ');
    expect(visibleBeforeToolCall('a < b is true')).toBe('a < b is true');
  });

  it('describes tools in the native Qwen3 template wording', () => {
    expect(TOOLS_SYSTEM_SECTION).toContain('<tools>');
    expect(TOOLS_SYSTEM_SECTION).toContain('"name":"web_search"');
    expect(TOOLS_SYSTEM_SECTION).toContain('<tool_call>');
  });
});

describe('local tools', () => {
  it.each([
    ['2+3*4', 14],
    ['(2+3)*4', 20],
    ['2^3^2', 512],
    ['-5+2', -3],
    ['10/4', 2.5],
    ['10 % 3', 1],
    ['0.1+0.2', 0.3],
    ['12×3', 36],
  ])('calculates %s = %d', (expr, expected) => {
    expect(calculate(expr)).toBe(expected);
  });

  it.each(['1/0', 'abc', 'constructor', '2**', '(1+2', 'Math.PI', '1;2'])(
    'rejects %s without evaluating code',
    expr => {
      expect(() => calculate(expr)).toThrow();
    },
  );

  it('reports date, time and time zone', () => {
    const out = JSON.parse(currentDateTime(new Date(Date.UTC(2026, 10, 29, 10, 30))));
    expect(out.iso).toBe('2026-11-29T10:30:00.000Z');
    expect(out.date).toMatch(/2026/);
    expect(typeof out.timeZone).toBe('string');
  });

  it('returns errors as data, not exceptions', () => {
    expect(JSON.parse(runLocalTool({ name: 'calculator', args: { expression: '1/0' } }))).toEqual({
      error: 'division by zero',
    });
  });
});

describe('agent loop', () => {
  it('runs a local tool and answers with its result', async () => {
    const { chat, engine } = await setup({ tokens: [], responses: [[CALC], ['12 × 7 = 84.']] });
    await chat.send('what is 12 times 7?');
    expect(engine.calls).toHaveLength(2);
    const second = engine.calls[1]!.messages;
    expect(second.at(-2)).toEqual({
      role: 'assistant',
      content: expect.stringContaining('calculator'),
    });
    expect(second.at(-1)).toEqual({ role: 'tool', content: '{"expression":"12*7","result":84}' });
    const reply = chat.state.getSnapshot().messages.at(-1)!;
    expect(reply.content).toBe('12 × 7 = 84.');
    expect(reply.content).not.toContain('tool_call');
  });

  it('offers tools in the system prompt of ordinary turns', async () => {
    const { chat, engine } = await setup({ tokens: ['Hi!'] });
    await chat.send('hello');
    expect(engine.calls[0]!.messages[0]!.content).toContain('# Tools');
  });

  it('asks before a model-requested web search, then answers grounded with sources', async () => {
    const { chat, engine, research } = await setup({
      tokens: [],
      responses: [[SEARCH], ['The prime minister is in the sources [1].']],
    });
    const answer = autoAnswer(chat, 'once');
    await chat.send('who is the prime minister of pakistan');
    answer.unsubscribe();
    expect(answer.seen).toHaveLength(1);
    expect(research.searches).toEqual(['Pakistan prime minister']);
    expect(research.remembered).toEqual(['once']);
    // Second generation is grounded: evidence in the prompt, no tool section.
    const grounded = engine.calls[1]!.messages;
    expect(grounded[0]!.content).not.toContain('# Tools');
    expect(grounded.at(-1)!.content).toContain('SOURCES');
    const s = chat.state.getSnapshot();
    expect(s.messages.at(-1)!.grounding).toBe('web');
    expect(Object.values(s.sources)[0]).toEqual([SOURCE]);
  });

  it('respects "answer without searching"', async () => {
    const { chat, engine, research } = await setup({
      tokens: [],
      responses: [[SEARCH], ['From what I know, …']],
    });
    const answer = autoAnswer(chat, 'decline');
    await chat.send('who is the prime minister of pakistan');
    answer.unsubscribe();
    expect(research.searches).toEqual([]);
    expect(engine.calls[1]!.messages.at(-1)).toEqual({
      role: 'tool',
      content: expect.stringContaining('declined'),
    });
    expect(chat.state.getSnapshot().messages.at(-1)!.notice).toBe('search_declined');
  });

  it('asks before an intent-detected search and remembers "always"', async () => {
    const research = new FakeResearch();
    research.webIntent = true;
    const { chat } = await setup({ tokens: ['Answer [1].'] }, research);
    const answer = autoAnswer(chat, 'always');
    await chat.send('latest cricket news');
    answer.unsubscribe();
    expect(research.remembered).toEqual(['always']);
    expect(research.searches).toEqual(['latest cricket news']);
  });

  it('searches without asking when approval is not required', async () => {
    const research = new FakeResearch();
    research.webIntent = true;
    research.needsApproval = false;
    const { chat } = await setup({ tokens: ['Answer [1].'] }, research);
    const answer = autoAnswer(chat, 'decline');
    await chat.send('latest cricket news');
    answer.unsubscribe();
    expect(answer.seen).toHaveLength(0);
    expect(research.searches).toHaveLength(1);
  });

  it('stop while waiting for approval ends the turn cleanly', async () => {
    const research = new FakeResearch();
    research.webIntent = true;
    const { chat } = await setup({ tokens: ['x'] }, research);
    const unsubscribe = chat.state.subscribe(() => {
      if (chat.state.getSnapshot().pendingAction) {
        setTimeout(() => chat.stop(), 0);
      }
    });
    await chat.send('latest cricket news');
    unsubscribe();
    const s = chat.state.getSnapshot();
    expect(s.pendingAction).toBeNull();
    expect(s.busy).toBe(false);
    expect(s.messages.at(-1)!.status).toBe('interrupted');
    expect(research.searches).toHaveLength(0);
  });

  it('caps tool rounds and never executes invalid or unknown calls', async () => {
    const bad = '<tool_call>{"name":"read_contacts","arguments":{}}</tool_call>';
    const { chat, engine } = await setup({
      tokens: [],
      responses: [[CALC], [CALC], [CALC], ['done']],
    });
    await chat.send('compute');
    expect(engine.calls).toHaveLength(3); // 2 tool rounds, then the answer is taken as is
    const { chat: chat2, engine: engine2 } = await setup({ tokens: [], responses: [[bad]] });
    await chat2.send('do it');
    expect(engine2.calls).toHaveLength(1);
  });

  it('adds follow-up suggestions to the final reply', async () => {
    const { chat } = await setup({ tokens: ['Compound interest grows on interest.'] });
    await chat.send('explain compound interest');
    const s = chat.state.getSnapshot();
    const id = s.messages.at(-1)!.id;
    expect(s.suggestions[id]).toEqual([
      'Tell me more about compound interest',
      'Explain it with an example',
      'Search the web for the latest on this',
    ]);
  });
});

describe('suggestions', () => {
  it('detects Roman Urdu and replies with Roman Urdu suggestions', () => {
    expect(isRomanUrdu('mujhe batao ye kaise karte hain')).toBe(true);
    expect(isRomanUrdu('how does this work')).toBe(false);
    expect(
      followUpSuggestions({
        userText: 'mujhe cricket ke baare mein batao',
        usedWeb: false,
        answerLength: 50,
      }),
    ).toEqual([
      'cricket ke baare mein aur batao',
      'Asaan alfaaz mein samjhao',
      'Is ki taaza maloomat web se dhoondo',
    ]);
  });

  it('extracts a short topic', () => {
    expect(topicOf('What is the latest news about electric cars in Pakistan?')).toBe(
      'electric cars pakistan',
    );
  });
});

describe('Roman Urdu replies', () => {
  it('romanises a Devanagari reply when the user wrote Roman Urdu', async () => {
    const { chat } = await setup({ tokens: ['चाय बनाना बहुत आसान है।'] });
    await chat.send('chai kaise banate hain batao');
    expect(chat.state.getSnapshot().messages.at(-1)!.content).toBe(
      'chaay banaana bohat aasaan hai.',
    );
  });

  it('never shows Urdu/Hindi script, whatever the question language', async () => {
    const { chat } = await setup({ tokens: ['नमस्ते'] });
    await chat.send('Say hello in Hindi');
    expect(chat.state.getSnapshot().messages.at(-1)!.content).toBe('namaste');
  });

  it('adds no per-turn language reminder to the prompt', async () => {
    const { chat, engine } = await setup({ tokens: ['Theek hai.'] });
    await chat.send('chai kaise banate hain batao');
    expect(engine.calls[0]!.messages[0]!.content).not.toContain('The user wrote in Roman Urdu');
  });
});
