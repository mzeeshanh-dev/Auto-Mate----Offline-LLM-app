import {
  readNullableNumber,
  readNullableString,
  readNumber,
  readString,
  type SqlDatabase,
} from '../../core/database/SqlDatabase';
import { AppError } from '../../core/errors/AppError';
import { createId } from '../../core/ids';
import { Store, type ReadableStore } from '../../core/state/Store';
import type { MemoryPort } from '../chat/services/ports';

export interface MemoryRecord {
  readonly id: string;
  readonly content: string;
  readonly sourceConversationId: string | null;
  readonly createdAt: number;
  readonly lastUsedAt: number | null;
}

export const MAX_MEMORY_LENGTH = 300;
export const MAX_MEMORIES = 200;

const STOPWORDS = new Set(
  'a an and are as at be but by do does for from has have how i if in is it its me my of on or our so that the their them they this to was we what when where which who why will with you your'.split(
    ' ',
  ),
);

export function keywords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .normalize('NFKC')
      .split(/[^\p{L}\p{N}]+/u)
      .filter(w => w.length > 2 && !STOPWORDS.has(w)),
  );
}

/** Lexical relevance: fraction of the memory's keywords present in the query. */
export function relevance(query: string, memory: string): number {
  const q = keywords(query);
  const m = keywords(memory);
  if (q.size === 0 || m.size === 0) {
    return 0;
  }
  let hits = 0;
  m.forEach(w => {
    if (q.has(w)) {
      hits++;
    }
  });
  return hits / m.size;
}

/**
 * Explicit, user-controlled memory. Records are only created by a deliberate
 * user action ("Remember this"), are separate from conversation history, can be
 * inspected and deleted, and are injected only when lexically relevant.
 */
export class MemoryService implements MemoryPort {
  private readonly store = new Store<readonly MemoryRecord[]>([]);

  constructor(private readonly db: SqlDatabase, private readonly now: () => number = Date.now) {}

  get state(): ReadableStore<readonly MemoryRecord[]> {
    return this.store;
  }

  async refresh(): Promise<void> {
    const r = await this.db.execute('SELECT * FROM user_memory ORDER BY created_at DESC');
    this.store.set(
      r.rows.map(row => ({
        id: readString(row, 'id'),
        content: readString(row, 'content'),
        sourceConversationId: readNullableString(row, 'source_conversation_id'),
        createdAt: readNumber(row, 'created_at'),
        lastUsedAt: readNullableNumber(row, 'last_used_at'),
      })),
    );
  }

  async add(content: string, sourceConversationId: string | null = null): Promise<MemoryRecord> {
    const text = content.replace(/\s+/g, ' ').trim();
    if (!text) {
      throw new AppError('VALIDATION_FAILED', 'Memory cannot be empty');
    }
    if (text.length > MAX_MEMORY_LENGTH) {
      throw new AppError(
        'VALIDATION_FAILED',
        `Memories are limited to ${MAX_MEMORY_LENGTH} characters`,
      );
    }
    if (this.store.getSnapshot().length >= MAX_MEMORIES) {
      throw new AppError('VALIDATION_FAILED', `You can keep up to ${MAX_MEMORIES} memories`);
    }
    const t = this.now();
    const record: MemoryRecord = {
      id: createId(t),
      content: text,
      sourceConversationId,
      createdAt: t,
      lastUsedAt: null,
    };
    await this.db.execute(
      'INSERT INTO user_memory (id, content, source_conversation_id, created_at, last_used_at) VALUES (?, ?, ?, ?, NULL)',
      [record.id, record.content, sourceConversationId, t],
    );
    await this.refresh();
    return record;
  }

  async remove(id: string): Promise<void> {
    await this.db.execute('DELETE FROM user_memory WHERE id = ?', [id]);
    await this.refresh();
  }

  async clear(): Promise<void> {
    await this.db.execute('DELETE FROM user_memory');
    await this.refresh();
  }

  async relevantMemories(query: string, limit: number): Promise<string[]> {
    if (this.store.getSnapshot().length === 0) {
      await this.refresh();
    }
    const scored = this.store
      .getSnapshot()
      .map(m => ({ m, score: relevance(query, m.content) }))
      .filter(x => x.score >= 0.34)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    if (scored.length > 0) {
      const t = this.now();
      for (const { m } of scored) {
        await this.db.execute('UPDATE user_memory SET last_used_at = ? WHERE id = ?', [t, m.id]);
      }
    }
    return scored.map(x => x.m.content);
  }
}
