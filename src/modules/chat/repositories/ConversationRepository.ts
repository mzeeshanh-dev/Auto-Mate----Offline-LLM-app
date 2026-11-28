import {
  readNullableNumber,
  readNullableString,
  readNumber,
  readString,
  type SqlDatabase,
  type SqlRow,
} from '../../../core/database/SqlDatabase';
import { AppError } from '../../../core/errors/AppError';
import { createId } from '../../../core/ids';
import {
  MAX_MESSAGE_LENGTH,
  MAX_TITLE_LENGTH,
  type Conversation,
  type ConversationSummary,
  type Grounding,
  type Message,
  type MessageNotice,
  type MessageRole,
  type MessageStatus,
} from '../types';

export interface ConversationRepository {
  create(title: string, now?: number): Promise<Conversation>;
  get(id: string): Promise<Conversation | null>;
  list(search?: string): Promise<Conversation[]>;
  rename(id: string, title: string): Promise<void>;
  delete(id: string): Promise<void>;
  setModel(id: string, modelId: string): Promise<void>;
}

export interface NewMessage {
  readonly conversationId: string;
  readonly role: MessageRole;
  readonly content: string;
  readonly status: MessageStatus;
  readonly grounding: Grounding;
  readonly modelId?: string | null;
}

export interface MessagePatch {
  readonly content?: string;
  readonly status?: MessageStatus;
  readonly errorCode?: string | null;
  readonly tokenCount?: number | null;
  readonly grounding?: Grounding;
  readonly notice?: MessageNotice | null;
}

export interface MessageRepository {
  append(message: NewMessage, now?: number): Promise<Message>;
  update(id: string, patch: MessagePatch, now?: number): Promise<void>;
  list(conversationId: string): Promise<Message[]>;
  get(id: string): Promise<Message | null>;
  delete(id: string): Promise<void>;
  /** Called on startup: generations that were streaming when the process died. */
  recoverInterrupted(now?: number): Promise<number>;
}

export interface SummaryRepository {
  latest(conversationId: string): Promise<ConversationSummary | null>;
  save(
    conversationId: string,
    coversUntilSeq: number,
    content: string,
    now?: number,
  ): Promise<ConversationSummary>;
}

function toConversation(row: SqlRow): Conversation {
  return {
    id: readString(row, 'id'),
    title: readString(row, 'title'),
    createdAt: readNumber(row, 'created_at'),
    updatedAt: readNumber(row, 'updated_at'),
    modelId: readNullableString(row, 'model_id'),
  };
}

function toMessage(row: SqlRow): Message {
  return {
    id: readString(row, 'id'),
    conversationId: readString(row, 'conversation_id'),
    seq: readNumber(row, 'seq'),
    role: readString(row, 'role') as MessageRole,
    content: readString(row, 'content'),
    status: readString(row, 'status') as MessageStatus,
    modelId: readNullableString(row, 'model_id'),
    grounding: readString(row, 'grounding') as Grounding,
    tokenCount: readNullableNumber(row, 'token_count'),
    errorCode: readNullableString(row, 'error_code'),
    notice: readNullableString(row, 'notice') as MessageNotice | null,
    createdAt: readNumber(row, 'created_at'),
    updatedAt: readNumber(row, 'updated_at'),
  };
}

function cleanTitle(title: string): string {
  const t = title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_LENGTH);
  if (!t) {
    throw new AppError('VALIDATION_FAILED', 'Conversation title cannot be empty');
  }
  return t;
}

/** Escapes LIKE wildcards so user search text is matched literally. */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, ch => `\\${ch}`);
}

export class SqliteConversationRepository implements ConversationRepository {
  constructor(private readonly db: SqlDatabase) {}

  async create(title: string, now = Date.now()): Promise<Conversation> {
    const conversation: Conversation = {
      id: createId(now),
      title: cleanTitle(title),
      createdAt: now,
      updatedAt: now,
      modelId: null,
    };
    await this.db.execute(
      'INSERT INTO conversation (id, title, created_at, updated_at, model_id, archived) VALUES (?, ?, ?, ?, NULL, 0)',
      [conversation.id, conversation.title, now, now],
    );
    return conversation;
  }

  async get(id: string): Promise<Conversation | null> {
    const r = await this.db.execute('SELECT * FROM conversation WHERE id = ?', [id]);
    const row = r.rows[0];
    return row ? toConversation(row) : null;
  }

  async list(search?: string): Promise<Conversation[]> {
    const term = search?.trim();
    if (!term) {
      const r = await this.db.execute(
        'SELECT * FROM conversation WHERE archived = 0 ORDER BY updated_at DESC, id DESC',
      );
      return r.rows.map(toConversation);
    }
    const like = `%${escapeLike(term)}%`;
    const r = await this.db.execute(
      `SELECT c.* FROM conversation c
       WHERE c.archived = 0 AND (
         c.title LIKE ? ESCAPE '\\'
         OR EXISTS (SELECT 1 FROM message m WHERE m.conversation_id = c.id AND m.content LIKE ? ESCAPE '\\')
       )
       ORDER BY c.updated_at DESC, c.id DESC`,
      [like, like],
    );
    return r.rows.map(toConversation);
  }

  async rename(id: string, title: string): Promise<void> {
    const r = await this.db.execute('UPDATE conversation SET title = ? WHERE id = ?', [
      cleanTitle(title),
      id,
    ]);
    if (r.rowsAffected === 0) {
      throw new AppError('NOT_FOUND', 'Conversation not found');
    }
  }

  async delete(id: string): Promise<void> {
    // ON DELETE CASCADE removes messages, summaries, search sessions and citations.
    await this.db.execute('DELETE FROM conversation WHERE id = ?', [id]);
  }

  async setModel(id: string, modelId: string): Promise<void> {
    await this.db.execute('UPDATE conversation SET model_id = ? WHERE id = ?', [modelId, id]);
  }
}

export class SqliteMessageRepository implements MessageRepository {
  constructor(private readonly db: SqlDatabase) {}

  async append(input: NewMessage, now = Date.now()): Promise<Message> {
    if (input.content.length > MAX_MESSAGE_LENGTH * 4) {
      throw new AppError('VALIDATION_FAILED', 'Message too long');
    }
    return this.db.transaction(async tx => {
      const conv = await tx.execute('SELECT id FROM conversation WHERE id = ?', [
        input.conversationId,
      ]);
      if (conv.rows.length === 0) {
        throw new AppError('NOT_FOUND', 'Conversation not found');
      }
      const seqRow = await tx.execute(
        'SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM message WHERE conversation_id = ?',
        [input.conversationId],
      );
      const seq = seqRow.rows[0] ? readNumber(seqRow.rows[0], 'next') : 1;
      const message: Message = {
        id: createId(now),
        conversationId: input.conversationId,
        seq,
        role: input.role,
        content: input.content,
        status: input.status,
        modelId: input.modelId ?? null,
        grounding: input.grounding,
        tokenCount: null,
        errorCode: null,
        notice: null,
        createdAt: now,
        updatedAt: now,
      };
      await tx.execute(
        `INSERT INTO message (id, conversation_id, seq, role, content, status, model_id, grounding, token_count, error_code, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
        [
          message.id,
          message.conversationId,
          seq,
          message.role,
          message.content,
          message.status,
          message.modelId,
          message.grounding,
          now,
          now,
        ],
      );
      await tx.execute('UPDATE conversation SET updated_at = ? WHERE id = ?', [
        now,
        input.conversationId,
      ]);
      return message;
    });
  }

  async update(id: string, patch: MessagePatch, now = Date.now()): Promise<void> {
    const sets: string[] = [];
    const params: (string | number | null)[] = [];
    if (patch.content !== undefined) {
      sets.push('content = ?');
      params.push(patch.content);
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.errorCode !== undefined) {
      sets.push('error_code = ?');
      params.push(patch.errorCode);
    }
    if (patch.tokenCount !== undefined) {
      sets.push('token_count = ?');
      params.push(patch.tokenCount);
    }
    if (patch.notice !== undefined) {
      sets.push('notice = ?');
      params.push(patch.notice);
    }
    if (patch.grounding !== undefined) {
      sets.push('grounding = ?');
      params.push(patch.grounding);
    }
    if (sets.length === 0) {
      return;
    }
    sets.push('updated_at = ?');
    params.push(now, id);
    await this.db.execute(`UPDATE message SET ${sets.join(', ')} WHERE id = ?`, params);
  }

  async list(conversationId: string): Promise<Message[]> {
    const r = await this.db.execute(
      'SELECT * FROM message WHERE conversation_id = ? ORDER BY seq ASC',
      [conversationId],
    );
    return r.rows.map(toMessage);
  }

  async get(id: string): Promise<Message | null> {
    const r = await this.db.execute('SELECT * FROM message WHERE id = ?', [id]);
    const row = r.rows[0];
    return row ? toMessage(row) : null;
  }

  async delete(id: string): Promise<void> {
    await this.db.execute('DELETE FROM message WHERE id = ?', [id]);
  }

  async recoverInterrupted(now = Date.now()): Promise<number> {
    const r = await this.db.execute(
      "UPDATE message SET status = 'interrupted', updated_at = ? WHERE status = 'streaming'",
      [now],
    );
    return r.rowsAffected;
  }
}

export class SqliteSummaryRepository implements SummaryRepository {
  constructor(private readonly db: SqlDatabase) {}

  async latest(conversationId: string): Promise<ConversationSummary | null> {
    const r = await this.db.execute(
      'SELECT * FROM conversation_summary WHERE conversation_id = ? ORDER BY covers_until_seq DESC LIMIT 1',
      [conversationId],
    );
    const row = r.rows[0];
    if (!row) {
      return null;
    }
    return {
      id: readString(row, 'id'),
      conversationId: readString(row, 'conversation_id'),
      coversUntilSeq: readNumber(row, 'covers_until_seq'),
      content: readString(row, 'content'),
      createdAt: readNumber(row, 'created_at'),
    };
  }

  async save(
    conversationId: string,
    coversUntilSeq: number,
    content: string,
    now = Date.now(),
  ): Promise<ConversationSummary> {
    const summary: ConversationSummary = {
      id: createId(now),
      conversationId,
      coversUntilSeq,
      content,
      createdAt: now,
    };
    await this.db.execute(
      'INSERT INTO conversation_summary (id, conversation_id, covers_until_seq, content, created_at) VALUES (?, ?, ?, ?, ?)',
      [summary.id, conversationId, coversUntilSeq, content, now],
    );
    return summary;
  }
}
