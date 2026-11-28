import { z } from 'zod';
import { AppError } from '../../../core/errors/AppError';
import { isHttpsBaseUrl } from '../../settings/types';
import { joinUrl } from '../../../shared/utils/url';

/** Response schema of the search proxy (proxy/src/research.ts). Everything is re-validated. */
export const ProxySourceSchema = z.object({
  url: z.string().max(2048),
  title: z.string().max(400),
  domain: z.string().max(253),
  publishedAt: z.string().max(40).nullable(),
  retrievedAt: z.number(),
  excerpt: z.string().max(5000),
  fetched: z.boolean(),
  isPrimary: z.boolean(),
});
export const ProxyResponseSchema = z.object({
  query: z.string().max(400),
  provider: z.string().max(40),
  sources: z.array(ProxySourceSchema).max(10),
});
export type ProxyResponse = z.infer<typeof ProxyResponseSchema>;
export type ProxySource = z.infer<typeof ProxySourceSchema>;

export interface SearchClient {
  research(query: string, signal?: AbortSignal): Promise<ProxyResponse>;
}

/** HTTP client for the Auto Mate search proxy. Sends only the search query. */
export class HttpSearchClient implements SearchClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs = 20_000,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!isHttpsBaseUrl(baseUrl)) {
      throw new AppError('SEARCH_NOT_CONFIGURED', 'Search proxy URL must be https');
    }
  }

  async research(query: string, signal?: AbortSignal): Promise<ProxyResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort);
    try {
      const res = await this.fetchImpl(joinUrl(this.baseUrl, '/v1/research'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ query }),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new AppError('SEARCH_FAILED', `Search proxy returned ${res.status}`, {
          details: { status: res.status },
        });
      }
      const parsed = ProxyResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        throw new AppError('SEARCH_FAILED', 'Search proxy returned an invalid response');
      }
      return parsed.data;
    } catch (e) {
      if (e instanceof AppError) {
        throw e;
      }
      throw new AppError('SEARCH_FAILED', 'Search request failed', { cause: e });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
}
