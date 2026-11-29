/**
 * Repository hygiene checks:
 * - no API keys / secrets in app sources, Android resources or config,
 * - no literal invisible/bidi characters in source (they make security code unreviewable;
 *   such characters must be written as explicit escapes),
 * - the app never references the server-side search key.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..');
const SCAN_DIRS = ['src', 'proxy/src', 'android/app/src/main', 'tests'];
const EXT = /\.(ts|tsx|js|json|xml|kt|java|gradle|properties)$/;

function files(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) {
    return [];
  }
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) {
        if (!['node_modules', 'build', '.cxx', 'generated'].includes(name)) {
          walk(p);
        }
      } else if (EXT.test(name)) {
        out.push(p);
      }
    }
  };
  walk(abs);
  return out;
}

const all = SCAN_DIRS.flatMap(files);
const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ['Brave API key', /\bBSA[A-Za-z0-9_-]{20,}\b/],
  ['OpenAI-style key', /\bsk-[A-Za-z0-9]{20,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Hugging Face token', /\bhf_[A-Za-z0-9]{30,}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['Private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Hardcoded subscription token', /x-subscription-token['"]?\s*[:=]\s*['"][A-Za-z0-9_-]{8,}['"]/i],
];

describe('source hygiene', () => {
  it('scans a meaningful number of files', () => {
    expect(all.length).toBeGreaterThan(50);
  });

  it.each(SECRET_PATTERNS)('contains no %s', (_name, pattern) => {
    const hits = all.filter(
      f => !f.endsWith('sourceHygiene.test.ts') && pattern.test(fs.readFileSync(f, 'utf8')),
    );
    expect(hits.map(h => path.relative(ROOT, h))).toEqual([]);
  });

  it('app code never reads a build-time or server-side search key', () => {
    const appFiles = files('src').concat(files('android/app/src/main'));
    const hits = appFiles.filter(f =>
      /BRAVE_API_KEY|process\.env|BuildConfig\.\w*KEY/.test(fs.readFileSync(f, 'utf8')),
    );
    expect(hits.map(h => path.relative(ROOT, h))).toEqual([]);
  });

  it('sends the user-provided Brave key only from the Brave client', () => {
    const appFiles = files('src').concat(files('android/app/src/main'));
    const hits = appFiles.filter(f => /subscription-token/i.test(fs.readFileSync(f, 'utf8')));
    expect(hits.map(h => path.relative(ROOT, h).split(path.sep).join('/'))).toEqual([
      'src/modules/search/web/clients.ts',
    ]);
  });

  it('contains no literal invisible or bidirectional control characters', () => {
    const invisible = new RegExp('[\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2064\\ufeff]');
    const hits = all.filter(f => invisible.test(fs.readFileSync(f, 'utf8')));
    expect(hits.map(h => path.relative(ROOT, h))).toEqual([]);
  });

  it('contains no literal C0 control characters (a stray backspace once broke a regex silently)', () => {
    // eslint-disable-next-line no-control-regex -- detecting control characters is the point
    const control = new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f]');
    const hits = all.filter(f => control.test(fs.readFileSync(f, 'utf8')));
    expect(hits.map(h => path.relative(ROOT, h))).toEqual([]);
  });
});
