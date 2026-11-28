# Database schema

SQLite via op-sqlite. Foreign keys are on and WAL mode is enabled. Migrations live in `src/core/database/migrations.ts`
(append-only, `PRAGMA user_version`, one transaction each). IDs are 26-character time-ordered ULID-style strings.

## Migration 1 — initial schema

| Table | Purpose | Key constraints |
|---|---|---|
| `conversation` | id, title (≤ 60 chars), created_at, updated_at, model_id, archived | index `updated_at DESC` |
| `message` | id, conversation_id, seq, role, content, status, model_id, grounding, token_count, error_code, notice, created/updated_at | FK → conversation **ON DELETE CASCADE**; `UNIQUE(conversation_id, seq)`; CHECK role ∈ {system,user,assistant}; CHECK status ∈ {complete,streaming,interrupted,error}; CHECK grounding ∈ {local,web,memory,none} |
| `conversation_summary` | rolling summaries of dropped history | FK CASCADE; index (conversation_id, covers_until_seq) |
| `user_memory` | explicit user-approved notes | FK source_conversation_id **ON DELETE SET NULL** (memory outlives the chat) |
| `model_metadata` | installed model records (manifest snapshot, install path) | PK (model_id, version) |
| `model_download` | persisted download lifecycle state and progress | `UNIQUE(model_id, version)` (no duplicate downloads) |
| `search_session` | one research run, attached to the assistant message | FK → message CASCADE |
| `search_source` | retrieved sources: marker, url, title, domain, published_at (only if stated), retrieved_at, excerpt, is_primary, fetched | FK → search_session CASCADE |
| `citation` | which source markers an answer actually cited | FK → message and source, CASCADE |
| `saved_source` | user bookmarks of sources | `UNIQUE(source_id)`, FK CASCADE |
| `app_settings` | JSON settings validated with zod on load | PK key |

## Migration 2 — inference metrics

`inference_metric`: model_id, source (chat|benchmark), prompt/generated tokens, ttft, prefill, decode, total, tokens/s,
load_ms, peak_pss_kb, thermal status, battery start/end, device label, created_at. Retention keeps the newest 500 rows.
Only measured values are stored.

## Ordering and integrity

- `seq` is assigned as `MAX(seq)+1` inside the same transaction as the insert. `UNIQUE(conversation_id, seq)` makes a
  duplicate impossible, and it is tested with 20 concurrent appends.
- Streaming text is flushed at most every 1.5 s. On restart, rows still `streaming` become `interrupted`, so the
  partial text is kept and labelled.
- A failed migration rolls back completely. A database written by a newer app version is refused instead of being
  corrupted.

## Deletion and retention

- Deleting a conversation cascades to its messages, summaries, search sessions, sources, citations and saved sources.
- Memories survive; their source link is set to NULL.
- "Delete all conversations" in Settings does this for every conversation.
- Memories have their own delete and delete-all actions.
- Metrics keep the latest 500 rows.
