import {
  readNullableString,
  readNumber,
  readString,
  type SqlDatabase,
  type SqlRow,
} from '../../../core/database/SqlDatabase';
import { createId } from '../../../core/ids';
import type { SourceRecord } from '../types';

export interface StoredSource extends SourceRecord {
  readonly messageId: string;
  readonly conversationId: string;
  readonly query: string;
  readonly saved: boolean;
}

function toSource(row: SqlRow): SourceRecord {
  return {
    id: readString(row, 'id'),
    marker: readNumber(row, 'marker'),
    url: readString(row, 'url'),
    title: readString(row, 'title'),
    domain: readString(row, 'domain'),
    publishedAt: readNullableString(row, 'published_at'),
    retrievedAt: readNumber(row, 'retrieved_at'),
    excerpt: readString(row, 'excerpt'),
    isPrimary: readNumber(row, 'is_primary') === 1,
    fetched: readNumber(row, 'fetched') === 1,
  };
}

export class SourceRepository {
  constructor(private readonly db: SqlDatabase) {}

  /** Persists a search session and its sources (markers 1..n) atomically. */
  async saveSession(
    messageId: string,
    query: string,
    provider: string,
    sources: ReadonlyArray<Omit<SourceRecord, 'id' | 'marker'>>,
    now = Date.now(),
  ): Promise<SourceRecord[]> {
    return this.db.transaction(async tx => {
      const sessionId = createId(now);
      await tx.execute(
        'INSERT INTO search_session (id, message_id, query, provider, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [sessionId, messageId, query, provider, sources.length > 0 ? 'ok' : 'empty', now],
      );
      const saved: SourceRecord[] = [];
      let marker = 1;
      for (const s of sources) {
        const record: SourceRecord = { ...s, id: createId(now), marker: marker++ };
        await tx.execute(
          `INSERT INTO search_source (id, search_session_id, marker, url, title, domain, published_at, retrieved_at, excerpt, is_primary, fetched)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            record.id,
            sessionId,
            record.marker,
            record.url,
            record.title,
            record.domain,
            record.publishedAt,
            record.retrievedAt,
            record.excerpt,
            record.isPrimary ? 1 : 0,
            record.fetched ? 1 : 0,
          ],
        );
        saved.push(record);
      }
      return saved;
    });
  }

  async saveCitations(
    messageId: string,
    sources: readonly SourceRecord[],
    markers: readonly number[],
    now = Date.now(),
  ): Promise<void> {
    await this.db.transaction(async tx => {
      await tx.execute('DELETE FROM citation WHERE message_id = ?', [messageId]);
      for (const m of markers) {
        const source = sources.find(s => s.marker === m);
        if (source) {
          await tx.execute(
            'INSERT INTO citation (id, message_id, source_id, marker) VALUES (?, ?, ?, ?)',
            [createId(now), messageId, source.id, m],
          );
        }
      }
    });
  }

  async forMessages(messageIds: readonly string[]): Promise<Record<string, SourceRecord[]>> {
    const out: Record<string, SourceRecord[]> = {};
    if (messageIds.length === 0) {
      return out;
    }
    const placeholders = messageIds.map(() => '?').join(',');
    const r = await this.db.execute(
      `SELECT s.*, ss.message_id FROM search_source s
       JOIN search_session ss ON ss.id = s.search_session_id
       WHERE ss.message_id IN (${placeholders})
       ORDER BY s.marker ASC`,
      [...messageIds],
    );
    for (const row of r.rows) {
      const mid = readString(row, 'message_id');
      (out[mid] ??= []).push(toSource(row));
    }
    return out;
  }

  /** Recent sources across all conversations (Sources tab), newest first. */
  async recent(limit = 100, search?: string): Promise<StoredSource[]> {
    const like = search?.trim() ? `%${search.trim().replace(/[\\%_]/g, c => `\\${c}`)}%` : null;
    const r = await this.db.execute(
      `SELECT s.*, ss.message_id, ss.query, m.conversation_id,
              EXISTS (SELECT 1 FROM saved_source sv WHERE sv.source_id = s.id) AS saved
       FROM search_source s
       JOIN search_session ss ON ss.id = s.search_session_id
       JOIN message m ON m.id = ss.message_id
       ${
         like
           ? "WHERE s.title LIKE ? ESCAPE '\\' OR s.domain LIKE ? ESCAPE '\\' OR ss.query LIKE ? ESCAPE '\\'"
           : ''
       }
       ORDER BY s.retrieved_at DESC, s.marker ASC LIMIT ?`,
      like ? [like, like, like, limit] : [limit],
    );
    return r.rows.map(row => ({
      ...toSource(row),
      messageId: readString(row, 'message_id'),
      conversationId: readString(row, 'conversation_id'),
      query: readString(row, 'query'),
      saved: readNumber(row, 'saved') === 1,
    }));
  }

  async setSaved(sourceId: string, saved: boolean, now = Date.now()): Promise<void> {
    if (saved) {
      await this.db.execute(
        'INSERT OR IGNORE INTO saved_source (id, source_id, created_at) VALUES (?, ?, ?)',
        [createId(now), sourceId, now],
      );
    } else {
      await this.db.execute('DELETE FROM saved_source WHERE source_id = ?', [sourceId]);
    }
  }
}
