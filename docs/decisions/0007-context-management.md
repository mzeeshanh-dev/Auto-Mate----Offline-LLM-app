# ADR-0007: Context management

- Status: Accepted

- **Budget:** context = min(user setting, model limit). Generation reserves min(maxNewTokens, ctx/2), plus an 8 % safety
  margin (at least 32 tokens).
- **Token estimate:** a conservative estimator (CJK and other wide scripts count 1 token per character; other text
  1 per 3 characters, plus per-message template overhead). We do not load a second tokenizer instance, to save RAM on
  low-end devices. Overestimating only drops slightly more history.
- **Selection:**
  - History is kept newest-first as whole messages. An assistant reply is grouped with its question.
  - Errored and streaming messages are skipped. Interrupted (partial) messages are kept.
  - An oversized user message is rejected with a typed error, never truncated.
- **Summaries:** dropped history is summarised by the local model in the background and stored per conversation.
  A summary is used only if it covers *all* dropped messages.
- **Memory:** user-approved entries only, injected when lexically relevant (keyword-overlap threshold).
  Memory is separate from history and nothing is extracted automatically.
- **KV-cache prefix reuse** in the engine (see ARCHITECTURE.md).
- **Semantic caching:** not implemented. The brief says to add it only with demonstrated benefit.
