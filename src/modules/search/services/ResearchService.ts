import { isAppError } from '../../../core/errors/AppError';
import { logger } from '../../../core/logging/logger';
import type { NetworkStatusPort } from '../../../infrastructure/networking/NetworkMonitor';
import type { ResearchPort } from '../../chat/services/ports';
import type { MessageNotice } from '../../chat/types';
import type { SettingsService } from '../../settings/SettingsService';
import type { AppSettings } from '../../settings/types';
import { buildEvidence, finalizeCitations } from '../citations/evidence';
import type { SourceRepository } from '../repositories/SourceRepository';
import type { ResearchDecision, ResearchOutcome, ResearchPhase, SourceRecord } from '../types';
import { classifyIntent } from './intent';
import type { SearchClient } from './SearchClient';

export interface ResearchServiceDeps {
  readonly settings: SettingsService;
  readonly network: NetworkStatusPort;
  readonly sources: SourceRepository;
  /** Builds a client for the configured provider; null when it is not usable (e.g. no API key). */
  readonly clientFor: (settings: AppSettings) => SearchClient | null | Promise<SearchClient | null>;
  readonly maxSources?: number;
  readonly maxCharsPerSource?: number;
  readonly now?: () => number;
}

/**
 * Orchestrates grounded web research. The LLM never runs here or on the
 * server: this service only retrieves evidence, and the on-device model
 * generates the answer.
 */
export class ResearchService implements ResearchPort {
  constructor(private readonly deps: ResearchServiceDeps) {}

  private async client(): Promise<SearchClient | null> {
    try {
      return await this.deps.clientFor(this.deps.settings.current);
    } catch {
      return null;
    }
  }

  /**
   * Records the user's answer to a search request. "always" turns on consent and
   * stops asking; "once" allows this search only. Declining changes nothing.
   */
  async rememberApproval(choice: 'once' | 'always'): Promise<void> {
    if (choice === 'always') {
      await this.deps.settings.update({
        webResearchEnabled: true,
        autoResearch: true,
        askBeforeSearch: false,
      });
    }
  }

  /** Runs one real search with the configured provider (Settings → Test search). */
  async probe(
    query = 'Pakistan',
  ): Promise<
    | { ok: true; provider: string; count: number; ms: number }
    | { ok: false; reason: 'not_configured' | 'offline' | 'failed'; message: string }
  > {
    const client = await this.client();
    if (!client) {
      return {
        ok: false,
        reason: 'not_configured',
        message: 'The selected provider is not set up.',
      };
    }
    if (!(await this.deps.network.isOnline())) {
      return { ok: false, reason: 'offline', message: 'This phone is offline.' };
    }
    const now = this.deps.now ?? Date.now;
    const started = now();
    try {
      const res = await client.research(query);
      return { ok: true, provider: res.provider, count: res.sources.length, ms: now() - started };
    } catch (e) {
      return {
        ok: false,
        reason: 'failed',
        message: isAppError(e) ? e.message : 'The search request failed.',
      };
    }
  }

  /** Whether a model-requested search may run, and whether it needs the user's approval first. */
  async availability(): Promise<
    { ok: true; needsApproval: boolean } | { ok: false; notice: MessageNotice }
  > {
    const settings = this.deps.settings.current;
    if (!(await this.client())) {
      return { ok: false, notice: 'search_not_configured' };
    }
    if (!(await this.deps.network.isOnline())) {
      return { ok: false, notice: 'offline_unverified' };
    }
    return { ok: true, needsApproval: !settings.webResearchEnabled || settings.askBeforeSearch };
  }

  async decide(userText: string): Promise<ResearchDecision> {
    const intent = classifyIntent(userText);
    if (!intent.needsWeb) {
      return { kind: 'local' };
    }
    const settings = this.deps.settings.current;
    if (!intent.explicit && !settings.autoResearch) {
      return { kind: 'local' };
    }
    // Without consent the search is offered to the user instead of being refused.
    const available = await this.availability();
    if (!available.ok) {
      return { kind: 'unavailable', notice: available.notice };
    }
    return {
      kind: 'web',
      query: intent.query,
      explicit: intent.explicit,
      needsApproval: available.needsApproval,
    };
  }

  async research(
    query: string,
    assistantMessageId: string,
    onPhase: (p: ResearchPhase) => void,
  ): Promise<ResearchOutcome> {
    const client = await this.client();
    if (!client) {
      return { ok: false, notice: 'search_not_configured' };
    }
    const now = this.deps.now ?? Date.now;
    try {
      onPhase('searching');
      const response = await client.research(query);
      onPhase('reviewing');
      // Client-side checks too: https only, dedupe, cap count.
      const seen = new Set<string>();
      const usable = response.sources.filter(s => {
        if (!s.url.startsWith('https://') || seen.has(s.url) || s.excerpt.trim().length < 40) {
          return false;
        }
        seen.add(s.url);
        return true;
      });
      // Prefer pages that were actually read; snippets only if nothing was fetched.
      const fetched = usable.filter(s => s.fetched);
      const chosen = (fetched.length > 0 ? fetched : usable).slice(0, this.deps.maxSources ?? 3);
      onPhase('reading');
      const saved = await this.deps.sources.saveSession(
        assistantMessageId,
        query,
        response.provider,
        chosen.map(s => ({
          url: s.url,
          title: s.title,
          domain: s.domain,
          publishedAt: s.publishedAt,
          retrievedAt: s.retrievedAt || now(),
          excerpt: s.excerpt,
          isPrimary: s.isPrimary,
          fetched: s.fetched,
        })),
        now(),
      );
      logger.info('search.completed', { results: response.sources.length, used: saved.length });
      if (saved.length === 0) {
        return { ok: false, notice: 'no_reliable_sources' };
      }
      onPhase('preparing');
      return {
        ok: true,
        evidence: buildEvidence(saved, this.deps.maxCharsPerSource ?? 700),
        sources: saved,
      };
    } catch (e) {
      logger.warn('search.failed', { code: isAppError(e) ? e.code : 'UNKNOWN' });
      return { ok: false, notice: 'search_failed_unverified' };
    }
  }

  async finalizeCitations(
    assistantMessageId: string,
    text: string,
    sources: readonly SourceRecord[],
  ): Promise<{ text: string; notice: MessageNotice | null }> {
    const result = finalizeCitations(text, sources);
    await this.deps.sources.saveCitations(assistantMessageId, sources, result.usedMarkers);
    return { text: result.text, notice: result.notice };
  }

  async sourcesForMessages(messageIds: readonly string[]): Promise<Record<string, SourceRecord[]>> {
    return this.deps.sources.forMessages(messageIds);
  }
}
