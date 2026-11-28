import { buildContext } from '../../../src/modules/memory/context/ContextBuilder';
import { computeBudget, estimateTokens } from '../../../src/modules/memory/context/tokenBudget';
import type { Message } from '../../../src/modules/chat/types';

let seq = 0;
function msg(role: Message['role'], content: string, extra: Partial<Message> = {}): Message {
  seq++;
  return {
    id: `m${seq}`,
    conversationId: 'c',
    seq,
    role,
    content,
    status: 'complete',
    modelId: null,
    grounding: role === 'user' ? 'none' : 'local',
    tokenCount: null,
    errorCode: null,
    notice: null,
    createdAt: seq,
    updatedAt: seq,
    ...extra,
  };
}

const count = (t: string) => t.length; // deterministic: 1 token per char

beforeEach(() => {
  seq = 0;
});

describe('token budget', () => {
  it('estimates conservatively and treats CJK as one token per char', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcdef')).toBe(2);
    expect(estimateTokens('你好世界')).toBe(4);
  });

  it('reserves generation tokens and a safety margin', () => {
    const b = computeBudget(2048, 512);
    expect(b.reservedForGeneration).toBe(512);
    expect(b.promptTokens).toBeLessThan(2048 - 512);
    expect(computeBudget(1024, 4000).reservedForGeneration).toBe(512);
  });
});

describe('buildContext', () => {
  it('always includes system prompt and the new user message', () => {
    const ctx = buildContext({
      systemPrompt: 'SYS',
      history: [],
      userMessage: 'hi',
      promptBudgetTokens: 100,
      countTokens: count,
    });
    expect(ctx.messages).toEqual([
      { role: 'system', content: 'SYS' },
      { role: 'user', content: 'hi' },
    ]);
  });

  it('throws a typed error instead of truncating an oversized user message', () => {
    expect(() =>
      buildContext({
        systemPrompt: 'SYS',
        history: [],
        userMessage: 'x'.repeat(200),
        promptBudgetTokens: 100,
        countTokens: count,
      }),
    ).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
  });

  it('keeps most recent whole messages and reports dropped ones', () => {
    const history = [
      msg('user', 'aaaa'),
      msg('assistant', 'bbbb'),
      msg('user', 'cccc'),
      msg('assistant', 'dddd'),
    ];
    const ctx = buildContext({
      systemPrompt: 'S',
      history,
      userMessage: 'q',
      promptBudgetTokens: 10,
      countTokens: count,
    });
    expect(ctx.messages.map(m => m.content)).toEqual(['S', 'cccc', 'dddd', 'q']);
    expect(ctx.droppedCount).toBe(2);
    expect(ctx.droppedUntilSeq).toBe(2);
  });

  it('never includes an assistant reply without its question', () => {
    const history = [msg('user', 'question-long'), msg('assistant', 'ok')];
    const ctx = buildContext({
      systemPrompt: 'S',
      history,
      userMessage: 'q',
      promptBudgetTokens: 6,
      countTokens: count,
    });
    expect(ctx.messages.map(m => m.content)).toEqual(['S', 'q']);
  });

  it('skips errored, streaming, empty and system messages', () => {
    const history = [
      msg('user', 'u1'),
      msg('assistant', '', { status: 'error' }),
      msg('assistant', 'partial', { status: 'streaming' }),
      msg('system', 'injected'),
      msg('assistant', 'kept'),
    ];
    const ctx = buildContext({
      systemPrompt: 'S',
      history,
      userMessage: 'q',
      promptBudgetTokens: 100,
      countTokens: count,
    });
    expect(ctx.messages.map(m => m.content)).toEqual(['S', 'u1', 'kept', 'q']);
  });

  it('includes interrupted (partial) assistant messages', () => {
    const history = [msg('user', 'u'), msg('assistant', 'half', { status: 'interrupted' })];
    const ctx = buildContext({
      systemPrompt: 'S',
      history,
      userMessage: 'q',
      promptBudgetTokens: 100,
      countTokens: count,
    });
    expect(ctx.messages.map(m => m.content)).toContain('half');
  });

  it('uses a summary only when it covers all dropped messages', () => {
    const history = [
      msg('user', 'aaaa'),
      msg('assistant', 'bbbb'),
      msg('user', 'cc'),
      msg('assistant', 'dd'),
    ];
    const covering = buildContext({
      systemPrompt: 'S',
      history,
      userMessage: 'q',
      promptBudgetTokens: 80,
      summary: { content: 'sum', coversUntilSeq: 2 },
      countTokens: t => (t.startsWith('\n\nSummary') ? 5 : t.length),
    });
    // all history fits -> summary not needed
    expect(covering.usedSummary).toBe(false);

    const tight = buildContext({
      systemPrompt: 'S',
      history,
      userMessage: 'q',
      promptBudgetTokens: 12,
      summary: { content: 'sum', coversUntilSeq: 2 },
      countTokens: t => (t.startsWith('\n\nSummary') ? 3 : t.length),
    });
    expect(tight.usedSummary).toBe(true);
    expect(tight.messages[0]?.content).toContain('sum');

    const stale = buildContext({
      systemPrompt: 'S',
      history,
      userMessage: 'q',
      promptBudgetTokens: 7,
      summary: { content: 'sum', coversUntilSeq: 1 },
      countTokens: t => (t.startsWith('\n\nSummary') ? 1 : t.length),
    });
    expect(stale.usedSummary).toBe(false);
  });

  it('adds memories to the system prompt and evidence to the user turn', () => {
    const ctx = buildContext({
      systemPrompt: 'S',
      history: [],
      userMessage: 'q',
      promptBudgetTokens: 1000,
      memories: ['likes tea'],
      evidence: 'SOURCES:\n[1] x',
      countTokens: count,
    });
    expect(ctx.messages[0]?.content).toContain('likes tea');
    expect(ctx.messages[1]?.content).toBe('SOURCES:\n[1] x\n\nUser question: q');
  });
});
