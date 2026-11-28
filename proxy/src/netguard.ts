/**
 * SSRF protection: URL and IP validation used by the page fetcher.
 * Every DNS answer is validated at connection time (see fetcher.ts), so DNS
 * rebinding between "check" and "connect" is not possible.
 */
import { isIP } from 'node:net';

export class BlockedUrlError extends Error {
  constructor(readonly reason: string) {
    super(`blocked: ${reason}`);
    this.name = 'BlockedUrlError';
  }
}

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function inV4(ip: string, cidr: string): boolean {
  const [base, bitsStr] = cidr.split('/');
  const bits = Number(bitsStr);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base!) & mask);
}

const BLOCKED_V4 = [
  '0.0.0.0/8', // "this" network
  '10.0.0.0/8', // private
  '100.64.0.0/10', // carrier-grade NAT
  '127.0.0.0/8', // loopback
  '169.254.0.0/16', // link-local (cloud metadata 169.254.169.254)
  '172.16.0.0/12', // private
  '192.0.0.0/24', // IETF protocol assignments
  '192.0.2.0/24', // TEST-NET-1
  '192.88.99.0/24', // 6to4 relay
  '192.168.0.0/16', // private
  '198.18.0.0/15', // benchmarking
  '198.51.100.0/24', // TEST-NET-2
  '203.0.113.0/24', // TEST-NET-3
  '224.0.0.0/4', // multicast
  '240.0.0.0/4', // reserved + broadcast
];

function expandV6(ip: string): number[] | null {
  let addr = ip.toLowerCase();
  const zone = addr.indexOf('%');
  if (zone !== -1) {
    addr = addr.slice(0, zone);
  }
  // Embedded IPv4 (e.g. ::ffff:10.0.0.1)
  const v4 = addr.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const n = ipv4ToInt(v4[1]!);
    addr = addr.replace(
      v4[1]!,
      `${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`,
    );
  }
  const halves = addr.split('::');
  if (halves.length > 2) {
    return null;
  }
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const groups = [...head, ...Array(Math.max(0, fill)).fill('0'), ...tail];
  if (groups.length !== 8) {
    return null;
  }
  return groups.map(g => parseInt(g || '0', 16));
}

export function isBlockedIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    return BLOCKED_V4.some(c => inV4(ip, c));
  }
  if (kind === 6) {
    const g = expandV6(ip);
    if (!g) {
      return true;
    }
    const allZeroPrefix = g.slice(0, 5).every(x => x === 0);
    // ::ffff:a.b.c.d (IPv4-mapped) and ::a.b.c.d (IPv4-compatible): judge the embedded IPv4.
    if (allZeroPrefix && (g[5] === 0xffff || g[5] === 0)) {
      const v4 = `${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`;
      if (g[5] === 0xffff || g[6] !== 0 || g[7]! > 1) {
        return isBlockedIp(v4);
      }
    }
    if (g.every(x => x === 0)) {
      return true; // ::
    }
    if (g.slice(0, 7).every(x => x === 0) && g[7] === 1) {
      return true; // ::1
    }
    const first = g[0]!;
    if ((first & 0xfe00) === 0xfc00) {
      return true; // fc00::/7 unique local
    }
    if ((first & 0xffc0) === 0xfe80) {
      return true; // fe80::/10 link-local
    }
    if ((first & 0xff00) === 0xff00) {
      return true; // multicast
    }
    if (first === 0x2001 && g[1] === 0x0db8) {
      return true; // documentation
    }
    if (first === 0x0064 && g[1] === 0xff9b) {
      // NAT64: judge embedded IPv4
      return isBlockedIp(`${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`);
    }
    if (first === 0x2002) {
      // 6to4: embedded IPv4 in groups 1-2
      return isBlockedIp(`${g[1]! >> 8}.${g[1]! & 255}.${g[2]! >> 8}.${g[2]! & 255}`);
    }
    return false;
  }
  return true; // not an IP at all
}

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home',
  '.corp',
  '.intranet',
  '.onion',
];
const BLOCKED_HOSTS = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

/** Static URL checks (before any network activity). */
export function assertSafeUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError('invalid_url');
  }
  if (url.protocol !== 'https:') {
    throw new BlockedUrlError('non_https');
  }
  if (url.username || url.password) {
    throw new BlockedUrlError('credentials');
  }
  if (url.port && url.port !== '443') {
    throw new BlockedUrlError('port');
  }
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (!host || BLOCKED_HOSTS.has(host) || BLOCKED_HOST_SUFFIXES.some(s => host.endsWith(s))) {
    throw new BlockedUrlError('host');
  }
  if (isIP(host)) {
    // Literal IPs are never needed for normal web pages.
    throw new BlockedUrlError('ip_literal');
  }
  if (!host.includes('.')) {
    throw new BlockedUrlError('single_label_host');
  }
  return url;
}
