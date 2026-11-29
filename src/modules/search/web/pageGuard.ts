import { isSafeHttpsUrl, parseHttpUrl } from '../../../shared/utils/url';

/**
 * Device-side checks for URLs the app fetches during web research.
 *
 * The phone sits on the user's home/office network, so a search result must
 * never make the app request a local address (router admin pages, printers,
 * NAS). Only https on a public-looking DNS name is allowed: no IP literals,
 * no single-label hosts, no local/private suffixes, no numeric/hex host tricks,
 * no credentials, default port only. The final URL after redirects is checked
 * again by the caller (React Native follows redirects internally).
 */
const LOCAL_SUFFIX =
  /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|home\.arpa|in-addr\.arpa|ip6\.arpa|test|invalid|example)$/;
const NUMERIC_LABEL = /^(0x[0-9a-f]+|\d+)$/i;

export function isPublicWebUrl(raw: string): boolean {
  if (!isSafeHttpsUrl(raw)) {
    return false;
  }
  const u = parseHttpUrl(raw);
  if (!u) {
    return false;
  }
  const labels = u.hostname.split('.');
  if (labels.length < 2 || LOCAL_SUFFIX.test(u.hostname)) {
    return false;
  }
  // "0x7f.1", "2130706433.com"-style tricks: reject when every label is numeric/hex,
  // and when the top-level label is numeric (no real TLD is).
  if (labels.every(l => NUMERIC_LABEL.test(l)) || NUMERIC_LABEL.test(labels[labels.length - 1]!)) {
    return false;
  }
  return true;
}

export const MAX_PAGE_BYTES = 1_500_000;
export const PAGE_TIMEOUT_MS = 9_000;
