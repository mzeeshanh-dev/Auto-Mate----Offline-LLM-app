import { migrate } from '../../../src/core/database/migrations';
import {
  escapeLike,
  SqliteConversationRepository,
  SqliteMessageRepository,
  SqliteSummaryRepository,
} from '../../../src/modules/chat/repositories/ConversationRepository';
import { deriveTitle } from '../../../src/modules/chat/types';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';

async function setup() {
  const db = createTestDatabase();
  await migrate(db);
  return {
    db,
    conversations: new SqliteConversationRepository(db),
    messages: new SqliteMessageRepository(db),
    summaries: new SqliteSummaryRepository(db),
  };
}

describe('conversation repository', () => {
  it('creates, lists newest-first, renames and deletes', async () => {
    const { conversations } = await setup();
    const a = await conversations.create('First', 1000);
    const b = await conversations.create('Second', 2000);
    expect((await conversations.list()).map(c => c.id)).toEqual([b.id, a.id]);
    await conversations.rename(a.id, '  Renamed   title ');
    expect((await conversations.get(a.id))?.title).toBe('Renamed title');
    await conversations.delete(a.id);
    expect(await conversations.get(a.id)).toBeNull();
  });

  it('rejects empty titles and renaming missing conversations', async () => {
    const { conversations } = await setup();
    await expect(conversations.create('   ')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(conversations.rename('nope', 'x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('caps title length', async () => {
    const { conversations } = await setup();
    const c = await conversations.create('x'.repeat(500));
    expect(c.title.length).toBeLessThanOrEqual(60);
  });

  it('searches titles and message content, treating wildcards literally', async () => {
    const { conversations, messages } = await setup();
    const a = await conversations.create('Trip planning', 1);
    const b = await conversations.create('Recipes', 2);
    const c = await conversations.create('Discount 100%', 3);
    await messages.append({
      conversationId: b.id,
      role: 'user',
      content: 'How to cook pasta?',
      status: 'complete',
      grounding: 'none',
    });
    expect((await conversations.list('trip')).map(x => x.id)).toEqual([a.id]);
    expect((await conversations.list('PASTA')).map(x => x.id)).toEqual([b.id]);
    expect((await conversations.list('100%')).map(x => x.id)).toEqual([c.id]);
    expect(await conversations.list('%')).toHaveLength(1);
    expect(escapeLike('a_b%c\\')).toBe('a\\_b\\%c\\\\');
  });

  it('moves a conversation to the top when a message is added', async () => {
    const { conversations, messages } = await setup();
    const a = await conversations.create('A', 1);
    const b = await conversations.create('B', 2);
    await messages.append(
      { conversationId: a.id, role: 'user', content: 'hi', status: 'complete', grounding: 'none' },
      3,
    );
    expect((await conversations.list())[0]?.id).toBe(a.id);
    expect(b).toBeDefined();
  });
});

describe('message repository', () => {
  it('assigns strictly increasing sequence numbers per conversation', async () => {
    const { conversations, messages } = await setup();
    const a = await conversations.create('A');
    const b = await conversations.create('B');
    const m1 = await messages.append({
      conversationId: a.id,
      role: 'user',
      content: '1',
      status: 'complete',
      grounding: 'none',
    });
    const m2 = await messages.append({
      conversationId: a.id,
      role: 'assistant',
      content: '2',
      status: 'complete',
      grounding: 'local',
    });
    const n1 = await messages.append({
      conversationId: b.id,
      role: 'user',
      content: 'x',
      status: 'complete',
      grounding: 'none',
    });
    expect([m1.seq, m2.seq, n1.seq]).toEqual([1, 2, 1]);
  });

  it('keeps ordering under concurrent appends', async () => {
    const { conversations, messages } = await setup();
    const a = await conversations.create('A');
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        messages.append({
          conversationId: a.id,
          role: 'user',
          content: String(i),
          status: 'complete',
          grounding: 'none',
        }),
      ),
    );
    const list = await messages.list(a.id);
    expect(list.map(m => m.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('never mixes messages between conversations', async () => {
    const { conversations, messages } = await setup();
    const a = await conversations.create('A');
    const b = await conversations.create('B');
    await messages.append({
      conversationId: a.id,
      role: 'user',
      content: 'secret-a',
      status: 'complete',
      grounding: 'none',
    });
    await messages.append({
      conversationId: b.id,
      role: 'user',
      content: 'secret-b',
      status: 'complete',
      grounding: 'none',
    });
    expect((await messages.list(a.id)).map(m => m.content)).toEqual(['secret-a']);
    expect((await messages.list(b.id)).map(m => m.content)).toEqual(['secret-b']);
  });

  it('rejects messages for unknown conversations', async () => {
    const { messages } = await setup();
    await expect(
      messages.append({
        conversationId: 'missing',
        role: 'user',
        content: 'x',
        status: 'complete',
        grounding: 'none',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('updates content/status/notice and recovers interrupted streams after restart', async () => {
    const { conversations, messages } = await setup();
    const a = await conversations.create('A');
    const m = await messages.append({
      conversationId: a.id,
      role: 'assistant',
      content: '',
      status: 'streaming',
      grounding: 'local',
    });
    await messages.update(m.id, { content: 'partial' });
    expect(await messages.recoverInterrupted()).toBe(1);
    const after = await messages.get(m.id);
    expect(after?.status).toBe('interrupted');
    expect(after?.content).toBe('partial');
    await messages.update(m.id, { notice: 'length_limit' });
    expect((await messages.get(m.id))?.notice).toBe('length_limit');
  });

  it('cascades message deletion when the conversation is deleted', async () => {
    const { conversations, messages, summaries } = await setup();
    const a = await conversations.create('A');
    const m = await messages.append({
      conversationId: a.id,
      role: 'user',
      content: 'x',
      status: 'complete',
      grounding: 'none',
    });
    await summaries.save(a.id, 1, 'sum');
    await conversations.delete(a.id);
    expect(await messages.get(m.id)).toBeNull();
    expect(await summaries.latest(a.id)).toBeNull();
  });
});

describe('summary repository', () => {
  it('returns the summary covering the most messages', async () => {
    const { conversations, summaries } = await setup();
    const a = await conversations.create('A');
    await summaries.save(a.id, 4, 'old', 1);
    await summaries.save(a.id, 10, 'new', 2);
    expect((await summaries.latest(a.id))?.content).toBe('new');
  });
});

describe('deriveTitle', () => {
  it('uses the first line of the first message, truncated', () => {
    expect(deriveTitle('  hello\n world ')).toBe('hello world');
    expect(deriveTitle('')).toBe('New conversation');
    expect(deriveTitle('a'.repeat(100)).length).toBeLessThanOrEqual(41);
  });
});
