# Context management

Implementation: `src/modules/memory/context/ContextBuilder.ts`, `tokenBudget.ts`, `SummaryService.ts`,
`MemoryService.ts`, plus KV-cache reuse in `ExecuTorchEngine.ts`. Rationale: ADR-0007.

## Per turn

1. `contextTokens = min(settings.contextTokens, model.contextLength)` (default 2048; the Models screen recommends a
   value per device tier).
2. `computeBudget` → `promptTokens = ctx − reserved − safety`, where `reserved = min(maxNewTokens, ctx/2)` and
   `safety = max(32, 8 % of ctx)`.
3. The **fixed part** (system prompt + relevant memories + the new user message + evidence) must fit, or the user sees
   "message too long" (`VALIDATION_FAILED`). The message is never silently truncated.
4. The **history** is filled newest-first with whole messages; assistant replies are grouped with their question.
5. If messages were dropped and a stored summary covers all of them, the summary is appended to the system prompt.
6. After the reply, if messages were dropped and no summary covered them, `SummaryService` summarises them in the
   background with the same local model (temperature 0.2, at most 200 tokens). Chat preempts this if the user sends
   a new message.

## What is never included

- Messages from other conversations (selection reads one conversation only; covered by tests).
- Errored or still-streaming messages, system rows, and raw `<think>` reasoning (stripped before storage).
- Memories that are not relevant, or any memory when memory is disabled.

## Thinking mode

Qwen3 supports `enable_thinking`. It is off by default; Settings exposes it only for models with `supportsThinking`.
Reasoning text is stripped from display and storage. The UI shows a factual "Thinking…" phase only while the model is
inside a reasoning block.

## Cache

- **System prompt prefix / KV cache:** the engine reuses the KV cache when the new message list strictly extends the
  previous one. This is the common multi-turn case and avoids re-prefilling the whole history on slow CPUs.
- **Semantic answer caching:** not implemented, by design (brief §8).
