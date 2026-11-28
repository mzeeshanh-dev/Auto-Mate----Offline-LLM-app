/**
 * Strict http(s) URL parser for security decisions on device.
 *
 * React Native's global URL is a lightweight regex polyfill that does not
 * validate input (e.g. `new URL('not a url')` does not throw), so manifest,
 * link and proxy checks use this parser instead.
 */
export interface ParsedHttpUrl {
  readonly protocol: 'http' | 'https';
  readonly hostname: string;
  readonly port: string;
  readonly hasCredentials: boolean;
  /** Path + query + fragment, always starting with "/" (or empty string). */
  readonly rest: string;
}

const URL_RE = /^(https?):\/\/([^/?#]*)([/?#].*)?$/i;
const HOST_PORT_RE =
  /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)(?::(\d{1,5}))?$/i;

export function parseHttpUrl(raw: string): ParsedHttpUrl | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) {
    return null;
  }
  // No whitespace, control characters or backslashes (parser-confusion vectors).
  // eslint-disable-next-line no-control-regex -- intentionally rejecting control characters
  if (/[\u0000-\u0020\u007f\\]/.test(raw)) {
    return null;
  }
  const m = URL_RE.exec(raw);
  if (!m) {
    return null;
  }
  const authority = m[2]!;
  const at = authority.lastIndexOf('@');
  const hostPort = authority.slice(at + 1);
  const hp = HOST_PORT_RE.exec(hostPort);
  if (!hp) {
    return null;
  }
  const port = hp[2] ?? '';
  if (port && (Number(port) < 1 || Number(port) > 65535)) {
    return null;
  }
  return {
    protocol: m[1]!.toLowerCase() as 'http' | 'https',
    hostname: hp[1]!.toLowerCase(),
    port,
    hasCredentials: at !== -1,
    rest: m[3] ?? '',
  };
}

/** True for https URLs on a dotted hostname, default port, no credentials. */
export function isSafeHttpsUrl(raw: string): boolean {
  const u = parseHttpUrl(raw);
  return (
    u !== null &&
    u.protocol === 'https' &&
    !u.hasCredentials &&
    (u.port === '' || u.port === '443') &&
    u.hostname.includes('.') &&
    !/^\d+(\.\d+){3}$/.test(u.hostname)
  );
}

/** Joins a base URL and an absolute path without relying on URL resolution. */
export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}
