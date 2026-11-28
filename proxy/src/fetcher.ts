/**
 * WebPageFetcher: retrieves a page with strict limits.
 * - HTTPS only; each redirect hop is re-validated (max 3 hops).
 * - Custom DNS lookup rejects private/loopback/link-local/metadata addresses at
 *   connect time, which also defeats DNS rebinding.
 * - Timeouts, a hard cap on (decompressed) bytes, and a content-type allowlist.
 * - Never executes scripts; returns raw text for the extractor.
 */
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import zlib from 'node:zlib';
import { assertSafeUrl, BlockedUrlError, isBlockedIp } from './netguard.ts';

export interface FetchedPage {
  readonly finalUrl: string;
  readonly contentType: string;
  readonly body: string;
}

export interface WebPageFetcher {
  fetch(url: string): Promise<FetchedPage>;
}

export type LookupFn = (
  hostname: string,
  options: { all: true },
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

export interface FetcherOptions {
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly maxRedirects: number;
  readonly lookup?: LookupFn;
  readonly userAgent: string;
}

const ALLOWED_TYPES = ['text/html', 'application/xhtml+xml', 'text/plain'];

/** Wraps a DNS lookup so that any blocked address fails the connection. */
export function guardedLookup(base: LookupFn) {
  return (
    hostname: string,
    options: unknown,
    callback: (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number,
    ) => void,
  ): void => {
    const wantAll =
      typeof options === 'object' &&
      options !== null &&
      (options as { all?: boolean }).all === true;
    base(hostname, { all: true }, (err, addresses) => {
      if (err) {
        callback(err, wantAll ? [] : '', 0);
        return;
      }
      if (addresses.length === 0 || addresses.some(a => isBlockedIp(a.address))) {
        const e: NodeJS.ErrnoException = new BlockedUrlError('private_address');
        e.code = 'EBLOCKED';
        callback(e, wantAll ? [] : '', 0);
        return;
      }
      if (wantAll) {
        callback(null, addresses);
      } else {
        callback(null, addresses[0]!.address, addresses[0]!.family);
      }
    });
  };
}

function request(url: URL, opts: FetcherOptions): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      url.toString(),
      {
        method: 'GET',
        lookup: guardedLookup(opts.lookup ?? (dnsLookup as unknown as LookupFn)) as never,
        timeout: opts.timeoutMs,
        headers: {
          'user-agent': opts.userAgent,
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.8',
          'accept-encoding': 'gzip, deflate, br',
          'accept-language': 'en;q=0.9,*;q=0.5',
        },
      },
      resolve,
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

function readLimited(res: IncomingMessage, maxBytes: number, timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
    let stream: NodeJS.ReadableStream = res;
    if (enc === 'gzip' || enc === 'x-gzip') {
      stream = res.pipe(zlib.createGunzip());
    } else if (enc === 'deflate') {
      stream = res.pipe(zlib.createInflate());
    } else if (enc === 'br') {
      stream = res.pipe(zlib.createBrotliDecompress());
    } else if (enc && enc !== 'identity') {
      res.destroy();
      reject(new Error('unsupported_encoding'));
      return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const timer = setTimeout(() => {
      res.destroy();
      reject(new Error('timeout'));
    }, timeoutMs);
    stream.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        // Decompressed-size cap also protects against compression bombs.
        clearTimeout(timer);
        res.destroy();
        resolve(Buffer.concat(chunks)); // keep what we have (truncated page)
        return;
      }
      chunks.push(chunk);
    });
    stream.on('end', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    });
    stream.on('error', (e: Error) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

export function createFetcher(opts: FetcherOptions): WebPageFetcher {
  return {
    async fetch(raw: string): Promise<FetchedPage> {
      let url = assertSafeUrl(raw);
      for (let hop = 0; hop <= opts.maxRedirects; hop++) {
        const res = await request(url, opts);
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          url = assertSafeUrl(new URL(res.headers.location, url).toString());
          continue;
        }
        if (status !== 200) {
          res.resume();
          throw new Error(`http_${status}`);
        }
        const contentType = String(res.headers['content-type'] ?? '').toLowerCase();
        if (!ALLOWED_TYPES.some(t => contentType.startsWith(t))) {
          res.destroy();
          throw new Error('content_type');
        }
        const body = await readLimited(res, opts.maxBytes, opts.timeoutMs);
        const charset = /charset=([\w-]+)/.exec(contentType)?.[1]?.toLowerCase();
        const decoder = new TextDecoder(charset && charset !== 'utf8' ? charset : 'utf-8', {
          fatal: false,
        });
        return { finalUrl: url.toString(), contentType, body: decoder.decode(body) };
      }
      throw new BlockedUrlError('too_many_redirects');
    },
  };
}
