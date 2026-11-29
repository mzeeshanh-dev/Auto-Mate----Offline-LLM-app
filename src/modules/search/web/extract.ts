import { parseHttpUrl } from '../../../shared/utils/url';

/**
 * On-device copy of proxy/src/extract.ts (same behaviour; a test compares both
 * on the same fixtures). URL helpers use the strict parser because React
 * Native's URL polyfill does not validate input.
 *
 * ContentExtractor + SourceNormalizer.
 *
 * Converts untrusted HTML into plain text without executing anything:
 * - drops script/style/template/iframe/svg/form/nav/footer/aside content,
 * - drops elements hidden from readers (hidden attribute, aria-hidden,
 *   display:none, visibility:hidden, zero font-size/opacity) which are a common
 *   carrier for hidden prompt injection,
 * - prefers <article>/<main> content,
 * - strips chat-template control tokens.
 * Output is text only; no markup survives.
 */

const DROP_BLOCKS = [
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'svg',
  'canvas',
  'object',
  'embed',
  'form',
  'select',
  'button',
  'nav',
  'footer',
  'aside',
  'header',
  'dialog',
];

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  copy: '©',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n =
        code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) {
        return '';
      }
      return String.fromCodePoint(n);
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

const HIDDEN_ATTR =
  /\s(?:hidden(?:\s|=|>)|aria-hidden\s*=\s*["']?true|style\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d])|opacity\s*:\s*0(?![.\d]))[^"']*["'])/i;

/** Removes an element (tag + content) when its opening tag matches `predicate`. Handles nesting of the same tag. */
function removeElements(
  html: string,
  predicate: (tagName: string, openTag: string) => boolean,
): string {
  let out = html;
  const openRe = /<([a-z][a-z0-9-]*)\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  let guard = 0;
  while ((match = openRe.exec(out)) && guard++ < 20000) {
    const tag = match[1]!.toLowerCase();
    if (!predicate(tag, match[0])) {
      continue;
    }
    if (/\/>$/.test(match[0]) || ['br', 'img', 'hr', 'input', 'meta', 'link'].includes(tag)) {
      out = out.slice(0, match.index) + out.slice(match.index + match[0].length);
      openRe.lastIndex = match.index;
      continue;
    }
    const scan = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
    scan.lastIndex = match.index + match[0].length;
    let depth = 1;
    let end = out.length;
    let m2: RegExpExecArray | null;
    while ((m2 = scan.exec(out))) {
      depth += m2[1] === '/' ? -1 : 1;
      if (depth === 0) {
        end = m2.index + m2[0].length;
        break;
      }
    }
    out = out.slice(0, match.index) + ' ' + out.slice(end);
    openRe.lastIndex = match.index;
  }
  return out;
}

/** Strips special tokens used by chat templates so page text cannot forge message boundaries. */
export function neutralizeControlTokens(text: string): string {
  return text
    .replace(/<\|[^|<>]{0,40}\|>/g, ' ')
    .replace(/<\/?\s*think\s*>/gi, ' ')
    .replace(/<{2,}|>{2,}/g, ' ')
    .replace(/\[\/?(?:INST|SYS)\]/gi, ' ');
}

export function htmlToText(html: string): string {
  let s = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ' ');
  // Raw-text elements first (their content may contain '<').
  s = s.replace(/<(script|style|noscript|template|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  s = removeElements(s, tag => DROP_BLOCKS.includes(tag));
  s = removeElements(s, (_tag, open) => HIDDEN_ATTR.test(open));

  const main = /<(article|main)\b[^>]*>([\s\S]*?)<\/\1\s*>/i.exec(s);
  if (main && main[2] && main[2].replace(/<[^>]+>/g, '').trim().length > 200) {
    s = main[2];
  } else {
    const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(s);
    if (body) {
      s = body[1]!;
    }
  }
  s = s
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/blockquote)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<[^>]*>/g, ' ');
  s = decodeEntities(s);
  s = neutralizeControlTokens(s);
  // Remove control characters and zero-width/bidi characters used to hide text.
  s = s.replace(
    // eslint-disable-next-line no-control-regex -- intentionally stripping control characters
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g,
    '',
  );
  return s
    .split('\n')
    .map(line => line.replace(/[ \t ]+/g, ' ').trim())
    .filter(line => line.length > 0)
    .join('\n');
}

export function extractTitle(html: string): string | null {
  const og = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']{1,300})["']/i.exec(html);
  const t = og?.[1] ?? /<title\b[^>]*>([\s\S]{1,300}?)<\/title>/i.exec(html)?.[1];
  return t ? neutralizeControlTokens(decodeEntities(t)).replace(/\s+/g, ' ').trim() || null : null;
}

/** Publication date only if the page states it; never guessed. Returns YYYY-MM-DD. */
export function extractPublishedDate(html: string): string | null {
  const patterns = [
    /<meta[^>]+(?:property|name)=["'](?:article:published_time|og:published_time|datePublished|pubdate|publish-date|date)["'][^>]*content=["']([^"']{4,40})["']/i,
    /<meta[^>]+content=["']([^"']{4,40})["'][^>]*(?:property|name)=["'](?:article:published_time|datePublished)["']/i,
    /"datePublished"\s*:\s*"([^"]{4,40})"/i,
    /<time[^>]+datetime=["']([^"']{4,40})["']/i,
  ];
  for (const p of patterns) {
    const m = p.exec(html);
    if (m?.[1]) {
      const d = new Date(m[1]);
      if (
        !Number.isNaN(d.getTime()) &&
        d.getUTCFullYear() > 1990 &&
        d.getTime() < Date.now() + 86_400_000
      ) {
        return d.toISOString().slice(0, 10);
      }
    }
  }
  return null;
}

const TRACKING_PARAMS = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src|igshid|si)$/i;

/** Drops tracking parameters and the fragment. Throws on a URL the strict parser rejects. */
export function canonicalUrl(raw: string): string {
  const u = parseHttpUrl(raw);
  if (!u) {
    throw new Error('invalid url');
  }
  const beforeHash = u.rest.split('#')[0] ?? '';
  const [path, query = ''] = beforeHash.split('?');
  const kept = query
    .split('&')
    .filter(pair => pair.length > 0 && !TRACKING_PARAMS.test(pair.split('=')[0] ?? ''));
  const port = u.port && u.port !== '443' && u.port !== '80' ? `:${u.port}` : '';
  return `${u.protocol}://${u.hostname}${port}${path || '/'}${
    kept.length ? `?${kept.join('&')}` : ''
  }`;
}

export function domainOf(raw: string): string {
  const u = parseHttpUrl(raw);
  if (!u) {
    throw new Error('invalid url');
  }
  return u.hostname.replace(/^www\./, '');
}

/**
 * Heuristic, documented in docs/architecture/web-research.md: institutional and
 * official documentation domains are labelled "primary". This is a label to help
 * the user, not a guarantee of correctness.
 */
export function isLikelyPrimary(domain: string): boolean {
  return (
    /(^|\.)(gov|mil|edu|int)(\.[a-z]{2})?$/.test(domain) ||
    /(^|\.)(ac|gob|go|govt)\.[a-z]{2}$/.test(domain) ||
    /^(who\.int|un\.org|europa\.eu|w3\.org|ietf\.org|rfc-editor\.org|iso\.org|nih\.gov|nasa\.gov)$/.test(
      domain,
    ) ||
    /^(docs|developer|developers|learn|support)\./.test(domain)
  );
}

function terms(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(w => w.length > 2),
  );
}

/** Selects the paragraphs most relevant to the query, in document order, within `maxChars`. */
export function relevantExcerpt(text: string, query: string, maxChars: number): string {
  const q = terms(query);
  const paras = text.split('\n').filter(p => p.length >= 40);
  const scored = paras.map((p, i) => {
    const t = terms(p);
    let hits = 0;
    q.forEach(w => {
      if (t.has(w)) {
        hits++;
      }
    });
    return { i, p, score: hits / Math.max(1, q.size) };
  });
  const chosen = [...scored].sort((a, b) => b.score - a.score || a.i - b.i);
  const picked: typeof scored = [];
  let used = 0;
  for (const c of chosen) {
    if (used + c.p.length > maxChars) {
      if (picked.length === 0) {
        picked.push({ ...c, p: c.p.slice(0, maxChars) });
        used = maxChars;
      }
      continue;
    }
    picked.push(c);
    used += c.p.length + 1;
  }
  return picked
    .sort((a, b) => a.i - b.i)
    .map(c => c.p)
    .join('\n');
}
