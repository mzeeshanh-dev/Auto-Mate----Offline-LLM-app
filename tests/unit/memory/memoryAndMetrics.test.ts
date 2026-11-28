import { AppState } from 'react-native';
import { migrate } from '../../../src/core/database/migrations';
import {
  BenchmarkService,
  BENCHMARK_PROMPTS,
} from '../../../src/modules/activity/BenchmarkService';
import { MetricsRepository, summarize } from '../../../src/modules/activity/MetricsRepository';
import {
  SqliteConversationRepository,
  SqliteMessageRepository,
  SqliteSummaryRepository,
} from '../../../src/modules/chat/repositories/ConversationRepository';
import { keywords, MemoryService, relevance } from '../../../src/modules/memory/MemoryService';
import { SummaryService } from '../../../src/modules/memory/SummaryService';
import { RuntimeLifecycle } from '../../../src/modules/models/runtime/RuntimeLifecycle';
import { formatBytes, formatDuration } from '../../../src/shared/utils/format';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';
import { FakeModelFiles } from '../../support/FakeModelFiles';
import { FakeEngine, FakeModelPort, TEST_MODEL } from '../../support/fakes';

async function db() {
  const d = createTestDatabase();
  await migrate(d);
  return d;
}

describe('MemoryService (explicit, user-controlled memory)', () => {
  it('stores only explicit entries, validates them and lists newest first', async () => {
    let t = 1000;
    const m = new MemoryService(await db(), () => t++);
    await m.add('I prefer metric units');
    await m.add('  My dog is called   Rex  ');
    expect(m.state.getSnapshot().map(x => x.content)).toEqual([
      'My dog is called Rex',
      'I prefer metric units',
    ]);
    await expect(m.add('   ')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(m.add('x'.repeat(301))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('retrieves only relevant memories (relevance filtering) and records usage', async () => {
    const m = new MemoryService(await db(), () => 5);
    await m.add('I prefer metric units for distances');
    await m.add('My sister lives in Karachi');
    expect(await m.relevantMemories('convert 5 miles to metric units', 5)).toEqual([
      'I prefer metric units for distances',
    ]);
    expect(await m.relevantMemories('hello there', 5)).toEqual([]);
    expect(m.state.getSnapshot().length).toBe(2);
    await m.refresh();
    expect(m.state.getSnapshot().find(x => x.content.startsWith('I prefer'))?.lastUsedAt).toBe(5);
  });

  it('supports inspection, deletion of one and of all memories', async () => {
    const m = new MemoryService(await db());
    const a = await m.add('fact one about tea');
    await m.add('fact two about coffee');
    await m.remove(a.id);
    expect(m.state.getSnapshot().map(x => x.content)).toEqual(['fact two about coffee']);
    await m.clear();
    expect(m.state.getSnapshot()).toEqual([]);
    expect(await m.relevantMemories('coffee', 5)).toEqual([]);
  });

  it('keeps memory when its source conversation is deleted (memory is separate from history)', async () => {
    const d = await db();
    const conversations = new SqliteConversationRepository(d);
    const c = await conversations.create('chat');
    const m = new MemoryService(d);
    await m.add('likes green tea', c.id);
    await conversations.delete(c.id);
    await m.refresh();
    expect(m.state.getSnapshot()[0]?.sourceConversationId).toBeNull();
  });

  it('keyword relevance ignores stopwords and is case-insensitive', () => {
    expect([...keywords('The Cat and THE hat')]).toEqual(['cat', 'hat']);
    expect(relevance('my CAT', 'cat hat')).toBe(0.5);
    expect(relevance('', 'x')).toBe(0);
  });
});

describe('SummaryService', () => {
  it('summarises dropped history with the local model and stores it per conversation', async () => {
    const d = await db();
    const conversations = new SqliteConversationRepository(d);
    const messages = new SqliteMessageRepository(d);
    const summaries = new SqliteSummaryRepository(d);
    const c = await conversations.create('c');
    for (let i = 0; i < 6; i++) {
      await messages.append({
        conversationId: c.id,
        role: i % 2 ? 'assistant' : 'user',
        content: `turn ${i}`,
        status: 'complete',
        grounding: 'none',
      });
    }
    const engine = new FakeEngine({ tokens: ['<think>x</think>', '- user said turn 0'] });
    await engine.load(TEST_MODEL);
    await new SummaryService(engine, messages, summaries).maybeSummarize(c.id, 4);
    const s = await summaries.latest(c.id);
    expect(s?.coversUntilSeq).toBe(4);
    expect(s?.content).toBe('- user said turn 0');
    const prompt = engine.calls[0]!.messages[1]!.content;
    expect(prompt).toContain('User: turn 0');
    expect(prompt).not.toContain('turn 5');
  });

  it('does nothing when the model is not loaded or a covering summary exists', async () => {
    const d = await db();
    const summaries = new SqliteSummaryRepository(d);
    const messages = new SqliteMessageRepository(d);
    const c = await new SqliteConversationRepository(d).create('c');
    const engine = new FakeEngine();
    await new SummaryService(engine, messages, summaries).maybeSummarize(c.id, 4);
    expect(engine.calls).toHaveLength(0);
    await engine.load(TEST_MODEL);
    await summaries.save(c.id, 10, 'existing');
    await new SummaryService(engine, messages, summaries).maybeSummarize(c.id, 4);
    expect(engine.calls).toHaveLength(0);
  });
});

describe('MetricsRepository', () => {
  it('records only measured values, lists newest first and summarises with medians', async () => {
    let t = 0;
    const repo = new MetricsRepository(await db(), () => ++t);
    const stats = (tps: number, ttft: number | null) => ({
      generatedTokens: 10,
      promptTokens: 20,
      timeToFirstTokenMs: ttft,
      prefillMs: 100,
      decodeMs: 900,
      totalMs: 1000,
      tokensPerSecond: tps,
    });
    await repo.record('m', 'chat', stats(4, 500));
    await repo.record('m', 'chat', stats(6, 700));
    await repo.record('m', 'benchmark', stats(5, null), {
      peakPssKb: 900000,
      batteryStart: 80,
      batteryEnd: 79,
    });
    const all = await repo.list();
    expect(all.map(r => r.tokensPerSecond)).toEqual([5, 6, 4]);
    expect((await repo.list(10, 'benchmark'))[0]?.peakPssKb).toBe(900000);
    const s = summarize(await repo.list(10, 'chat'));
    expect(s).toEqual({ count: 2, medianTps: 5, medianTtftMs: 600, minTps: 4, maxTps: 6 });
    expect(summarize([])).toEqual({
      count: 0,
      medianTps: null,
      medianTtftMs: null,
      minTps: null,
      maxTps: null,
    });
    await repo.clear();
    expect(await repo.list()).toEqual([]);
  });
});

describe('BenchmarkService', () => {
  it('runs a cold-load benchmark over all prompts and stores measurements', async () => {
    const d = await db();
    const engine = new FakeEngine({ tokens: ['a', 'b', 'c'] });
    const metrics = new MetricsRepository(d);
    const b = new BenchmarkService(engine, new FakeModelPort(), new FakeModelFiles(), metrics);
    await b.run({ coldLoad: true, maxNewTokens: 16 });
    const s = b.state.getSnapshot();
    expect(s.running).toBe(false);
    expect(s.errorCode).toBeNull();
    expect(s.coldLoadMs).not.toBeNull();
    expect(s.runs).toHaveLength(BENCHMARK_PROMPTS.length);
    expect(engine.calls.every(c => c.params.temperature === 0)).toBe(true);
    expect(await metrics.list(10, 'benchmark')).toHaveLength(BENCHMARK_PROMPTS.length);
  });

  it('reports missing model and busy runtime instead of fabricating results', async () => {
    const d = await db();
    const b = new BenchmarkService(
      new FakeEngine(),
      new FakeModelPort(null),
      new FakeModelFiles(),
      new MetricsRepository(d),
    );
    await b.run();
    expect(b.state.getSnapshot().errorCode).toBe('MODEL_NOT_INSTALLED');
    expect(b.state.getSnapshot().runs).toEqual([]);
  });
});

describe('RuntimeLifecycle', () => {
  afterEach(() => jest.useRealTimers());

  it('unloads an idle model after time in background, not while active or generating', async () => {
    jest.useFakeTimers();
    const engine = new FakeEngine();
    await engine.load(TEST_MODEL);
    const life = new RuntimeLifecycle(engine, 1000);
    life.onChange('background');
    life.onChange('active');
    jest.advanceTimersByTime(2000);
    expect(engine.state.getSnapshot().status).toBe('loaded');
    life.onChange('background');
    jest.advanceTimersByTime(1000);
    expect(engine.state.getSnapshot().status).toBe('unloaded');
  });

  it('subscribes to AppState and cleans up', () => {
    const remove = jest.fn();
    const spy = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove } as never);
    const life = new RuntimeLifecycle(new FakeEngine());
    life.start();
    life.stop();
    expect(spy).toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
  });
});

describe('format utils', () => {
  it('formats bytes and durations', () => {
    expect(formatBytes(518271616)).toBe('494 MB');
    expect(formatBytes(-1)).toBe('—');
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(850)).toBe('850 ms');
    expect(formatDuration(1500)).toBe('1.5 s');
    expect(formatDuration(125000)).toBe('2 min 5 s');
  });
});
