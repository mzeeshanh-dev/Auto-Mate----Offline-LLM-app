# ADR-0008: Security boundaries for retrieved content

- Status: Accepted

1. **The model has no tools in v1.** Retrieved content cannot cause actions.
2. Retrieved text is untrusted. It is sanitised on the proxy (HTML stripping, hidden content removal, control tokens)
   **and** in the app (template tokens, delimiters, invisible characters) before entering a delimited evidence block.
3. Citations are validated deterministically after generation, and source metadata comes from the database only.
4. Research failure never crashes chat. It degrades to a local answer with an explicit "not verified" notice, or
   abstains when research ran and found nothing.
5. On-device URL decisions use a strict parser (`src/shared/utils/url.ts`), because React Native's global `URL`
   polyfill does not validate input.
