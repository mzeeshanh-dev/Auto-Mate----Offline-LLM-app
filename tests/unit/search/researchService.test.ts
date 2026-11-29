import { migrate } from '../../../src/core/database/migrations';
import { AppError } from '../../../src/core/errors/AppError';
import { Store } from '../../../src/core/state/Store';
import type {
  NetworkState,
  NetworkStatusPort,
} from '../../../src/infrastructure/networking/NetworkMonitor';
import {
  SqliteConversationRepository,
  SqliteMessageRepository,
} from '../../../src/modules/chat/repositories/ConversationRepository';
import { SourceRepository } from '../../../src/modules/search/repositories/SourceRepository';
import { ResearchService } from '../../../src/modules/search/services/ResearchService';
import {
  HttpSearchClient,
  type ProxyResponse,
  type SearchClient,
} from '../../../src/modules/search/services/SearchClient';
import { SqliteSettingsRepository } from '../../../src/modules/settings/SettingsRepository';
import { SettingsService } from '../../../src/modules/settings/SettingsService';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';

class FakeNetwork implements NetworkStatusPort {
  online = true;
  readonly state = new Store<NetworkState>({ online: true, metered: false, type: 'wifi' });
  async isOnline() {
    return this.online;
  }
}

const RESPONSE: ProxyResponse = {
  query: 'q',
  provider: 'brave',
  sources: [
    {
      url: 'https://a.org/1',
      title: 'A',
      domain: 'a.org',
      publishedAt: '2026-01-02',
      retrievedAt: 5,
      excerpt: 'x'.repeat(100),
      fetched: true,
      isPrimary: false,
    },
    {
      url: 'https://a.org/1',
      title: 'A dup',
      domain: 'a.org',
      publishedAt: null,
      retrievedAt: 5,
      excerpt: 'y'.repeat(100),
      fetched: true,
      isPrimary: false,
    },
    {
      url: 'http://insecure.org/',
      title: 'B',
      domain: 'insecure.org',
      publishedAt: null,
      retrievedAt: 5,
      excerpt: 'z'.repeat(100),
      fetched: true,
      isPrimary: false,
    },
    {
      url: 'https://c.gov/2',
      title: 'C',
      domain: 'c.gov',
      publishedAt: null,
      retrievedAt: 5,
      excerpt: 'w'.repeat(100),
      fetched: true,
      isPrimary: true,
    },
    {
      url: 'https://d.org/s',
      title: 'Snippet',
      domain: 'd.org',
      publishedAt: null,
      retrievedAt: 5,
      excerpt: 's'.repeat(100),
      fetched: false,
      isPrimary: false,
    },
  ],
};

async function setup(
  client: SearchClient | null,
  opts: { enabled?: boolean; url?: string; auto?: boolean } = {},
) {
  const db = createTestDatabase();
  await migrate(db);
  const settings = new SettingsService(new SqliteSettingsRepository(db));
  await settings.init();
  await settings.update({
    webResearchEnabled: opts.enabled ?? true,
    searchProxyUrl: opts.url ?? 'https://proxy.example.com',
    autoResearch: opts.auto ?? true,
  });
  const network = new FakeNetwork();
  const sources = new SourceRepository(db);
  const service = new ResearchService({ settings, network, sources, clientFor: () => client });
  const conversations = new SqliteConversationRepository(db);
  const messages = new SqliteMessageRepository(db);
  const conv = await conversations.create('c');
  const msg = await messages.append({
    conversationId: conv.id,
    role: 'assistant',
    content: '',
    status: 'streaming',
    grounding: 'web',
  });
  return { db, service, network, sources, settings, msg, conversations, messages, conv };
}

const okClient: SearchClient = { research: async () => RESPONSE };

describe('ResearchService.decide', () => {
  it('stays local for normal chat', async () => {
    const { service } = await setup(okClient);
    expect(await service.decide('hello')).toEqual({ kind: 'local' });
  });

  it('asks for approval instead of searching when consent was not given', async () => {
    const { service } = await setup(okClient, { enabled: false });
    expect(await service.decide('latest news')).toEqual({
      kind: 'web',
      query: 'latest news',
      explicit: false,
      needsApproval: true,
    });
  });

  it('reports not configured when no proxy URL', async () => {
    const { service } = await setup(null, { url: '' });
    expect(await service.decide('latest news')).toEqual({
      kind: 'unavailable',
      notice: 'search_not_configured',
    });
  });

  it('reports offline instead of inventing current facts', async () => {
    const { service, network } = await setup(okClient);
    network.online = false;
    expect(await service.decide('bitcoin price today')).toEqual({
      kind: 'unavailable',
      notice: 'offline_unverified',
    });
  });

  it('respects auto-research off but honours explicit requests', async () => {
    const { service } = await setup(okClient, { auto: false });
    expect((await service.decide('latest news')).kind).toBe('local');
    expect((await service.decide('search the web for latest news')).kind).toBe('web');
  });
});

describe('ResearchService.research', () => {
  it('dedupes, rejects non-https, prefers fetched pages, persists sources with markers', async () => {
    const { service, msg, sources } = await setup(okClient);
    const phases: string[] = [];
    const r = await service.research('q', msg.id, p => phases.push(p));
    expect(r.ok).toBe(true);
    if (!r.ok) {
      return;
    }
    expect(r.sources.map(s => s.url)).toEqual(['https://a.org/1', 'https://c.gov/2']);
    expect(r.sources.map(s => s.marker)).toEqual([1, 2]);
    expect(r.evidence).toContain('<<<SOURCE 2>>>');
    expect(phases).toEqual(['searching', 'reviewing', 'reading', 'preparing']);
    const stored = await sources.forMessages([msg.id]);
    expect(stored[msg.id]).toHaveLength(2);
    expect(stored[msg.id]![0]!.publishedAt).toBe('2026-01-02');
  });

  it('falls back to clearly-flagged snippets only when nothing was fetched', async () => {
    const client: SearchClient = {
      research: async () => ({ ...RESPONSE, sources: RESPONSE.sources.filter(s => !s.fetched) }),
    };
    const { service, msg } = await setup(client);
    const r = await service.research('q', msg.id, () => undefined);
    expect(r.ok && r.sources.every(s => !s.fetched)).toBe(true);
  });

  it('returns no_reliable_sources when nothing usable comes back', async () => {
    const { service, msg } = await setup({ research: async () => ({ ...RESPONSE, sources: [] }) });
    expect(await service.research('q', msg.id, () => undefined)).toEqual({
      ok: false,
      notice: 'no_reliable_sources',
    });
  });

  it('turns network/proxy failures into an unverified notice, never a crash', async () => {
    const { service, msg } = await setup({
      research: async () => {
        throw new AppError('SEARCH_FAILED', 'boom');
      },
    });
    expect(await service.research('q', msg.id, () => undefined)).toEqual({
      ok: false,
      notice: 'search_failed_unverified',
    });
  });

  it('persists only valid citations', async () => {
    const { service, msg, db } = await setup(okClient);
    const r = await service.research('q', msg.id, () => undefined);
    if (!r.ok) {
      throw new Error('expected ok');
    }
    const fin = await service.finalizeCitations(msg.id, 'X [1]. Y [5].', r.sources);
    expect(fin.text).toBe('X [1]. Y.');
    const rows = await db.execute('SELECT marker FROM citation WHERE message_id = ?', [msg.id]);
    expect(rows.rows.map(x => x.marker)).toEqual([1]);
  });

  it('isolates sources per message and deletes them with the conversation', async () => {
    const { service, msg, sources, conversations, conv } = await setup(okClient);
    await service.research('q', msg.id, () => undefined);
    expect((await sources.recent()).length).toBe(2);
    await conversations.delete(conv.id);
    expect((await sources.recent()).length).toBe(0);
  });
});

describe('HttpSearchClient', () => {
  it('rejects non-https proxy URLs', () => {
    expect(() => new HttpSearchClient('http://proxy.example.com')).toThrow();
  });

  it('sends only the query and validates the response shape', async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const fetchImpl = (async (url: string, init: { body: string }) => {
      calls.push({ url, body: init.body });
      return {
        ok: true,
        status: 200,
        json: async () => ({ query: 'q', provider: 'brave', sources: 'not-an-array' }),
      };
    }) as unknown as typeof fetch;
    const client = new HttpSearchClient('https://proxy.example.com', 1000, fetchImpl);
    await expect(client.research('my query')).rejects.toMatchObject({ code: 'SEARCH_FAILED' });
    expect(calls[0]!.url).toBe('https://proxy.example.com/v1/research');
    expect(JSON.parse(calls[0]!.body)).toEqual({ query: 'my query' });
  });

  it('maps HTTP errors to SEARCH_FAILED', async () => {
    const fetchImpl = (async () => ({
      ok: false,
      status: 429,
      json: async () => ({}),
    })) as unknown as typeof fetch;
    const client = new HttpSearchClient('https://proxy.example.com', 1000, fetchImpl);
    await expect(client.research('q')).rejects.toMatchObject({ code: 'SEARCH_FAILED' });
  });
});

describe('ResearchService phase 3 (providers and approval)', () => {
  it('needs approval while "ask before each search" is on, not after "always allow"', async () => {
    const { service, settings } = await setup(okClient);
    expect(await service.availability()).toEqual({ ok: true, needsApproval: true });
    await service.rememberApproval('always');
    expect(settings.current).toMatchObject({
      webResearchEnabled: true,
      autoResearch: true,
      askBeforeSearch: false,
    });
    expect(await service.availability()).toEqual({ ok: true, needsApproval: false });
  });

  it('"once" changes no settings', async () => {
    const { service, settings } = await setup(okClient, { enabled: false });
    await service.rememberApproval('once');
    expect(settings.current.webResearchEnabled).toBe(false);
  });

  it('reports unavailable when the provider is not set up or the phone is offline', async () => {
    const none = await setup(null);
    expect(await none.service.availability()).toEqual({
      ok: false,
      notice: 'search_not_configured',
    });
    const offline = await setup(okClient);
    offline.network.online = false;
    expect(await offline.service.availability()).toEqual({
      ok: false,
      notice: 'offline_unverified',
    });
  });

  it('a client factory that throws counts as not configured', async () => {
    const { settings, network, sources } = await setup(okClient);
    const service = new ResearchService({
      settings,
      network,
      sources,
      clientFor: () => {
        throw new Error('keystore unavailable');
      },
    });
    expect(await service.availability()).toEqual({ ok: false, notice: 'search_not_configured' });
  });

  it('probe runs one real search and reports provider, count and time', async () => {
    const { service } = await setup(okClient);
    const r = await service.probe();
    expect(r).toMatchObject({
      ok: true,
      provider: RESPONSE.provider,
      count: RESPONSE.sources.length,
    });
    const failing = await setup({
      research: async () => {
        throw new Error('boom');
      },
    });
    expect(await failing.service.probe()).toMatchObject({ ok: false, reason: 'failed' });
  });
});
