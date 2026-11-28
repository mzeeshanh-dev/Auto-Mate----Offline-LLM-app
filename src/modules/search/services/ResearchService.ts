import { isAppError } from '../../../core/errors/AppError';
import { logger } from '../../../core/logging/logger';
import type { NetworkStatusPort } from '../../../infrastructure/networking/NetworkMonitor';
import type { ResearchPort } from '../../chat/services/ports';
import type { MessageNotice } from '../../chat/types';
import type { SettingsService } from '../../settings/SettingsService';
import { buildEvidence, finalizeCitations } from '../citations/evidence';
import type { SourceRepository } from '../repositories/SourceRepository';
import type { ResearchDecision, ResearchOutcome, ResearchPhase, SourceRecord } from '../types';
import { classifyIntent } from './intent';
import type { SearchClient } from './SearchClient';

export interface ResearchServiceDeps {
  readonly settings: SettingsService;
  readonly network: NetworkStatusPort;
  readonly sources: SourceRepository;
  /** Builds a client for the configured proxy URL; null when not configured. */
  readonly clientFor: (proxyUrl: string) => SearchClient | null;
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

  private client(): SearchClient | null {
    const url = this.deps.settings.current.searchProxyUrl;
    return url ? this.deps.clientFor(url) : null;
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
    if (!settings.webResearchEnabled) {
      return { kind: 'unavailable', notice: 'search_disabled_unverified' };
    }
    if (!this.client()) {
      return { kind: 'unavailable', notice: 'search_not_configured' };
    }
    if (!(await this.deps.network.isOnline())) {
      return { kind: 'unavailable', notice: 'offline_unverified' };
    }
    return { kind: 'web', query: intent.query, explicit: intent.explicit };
  }

  async research(
    query: string,
    assistantMessageId: string,
    onPhase: (p: ResearchPhase) => void,
  ): Promise<ResearchOutcome> {
    const client = this.client();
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
