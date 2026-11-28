import { isSafeHttpsUrl, joinUrl, parseHttpUrl } from '../../src/shared/utils/url';

describe('strict URL parser (used instead of the React Native URL polyfill)', () => {
  it('parses normal URLs', () => {
    expect(parseHttpUrl('https://huggingface.co/a/b.pte?x=1#y')).toEqual({
      protocol: 'https',
      hostname: 'huggingface.co',
      port: '',
      hasCredentials: false,
      rest: '/a/b.pte?x=1#y',
    });
  });

  it.each([
    'not a url',
    'javascript:alert(1)',
    'data:text/html,<script>',
    'file:///etc/passwd',
    'https://',
    'https://exa mple.com/',
    'https://example.com\\@evil.com/',
    'https://exa\u0000mple.com/',
    'https://-bad-.com/',
    `https://${'a'.repeat(3000)}.com/`,
    'https://example.com:99999/',
  ])('rejects %s', raw => {
    expect(parseHttpUrl(raw)).toBeNull();
  });

  it('detects credentials and uses the real host after "@"', () => {
    const p = parseHttpUrl('https://huggingface.co@evil.com/x');
    expect(p?.hostname).toBe('evil.com');
    expect(p?.hasCredentials).toBe(true);
    expect(isSafeHttpsUrl('https://huggingface.co@evil.com/x')).toBe(false);
  });

  it('isSafeHttpsUrl requires https, dotted host, default port, no IP literal', () => {
    expect(isSafeHttpsUrl('https://proxy.example.com')).toBe(true);
    expect(isSafeHttpsUrl('https://proxy.example.com:443/v1')).toBe(true);
    expect(isSafeHttpsUrl('http://proxy.example.com')).toBe(false);
    expect(isSafeHttpsUrl('https://localhost')).toBe(false);
    expect(isSafeHttpsUrl('https://10.0.0.1')).toBe(false);
    expect(isSafeHttpsUrl('https://proxy.example.com:8443')).toBe(false);
  });

  it('joins paths without URL resolution quirks', () => {
    expect(joinUrl('https://p.example.com/', '/v1/research')).toBe(
      'https://p.example.com/v1/research',
    );
    expect(joinUrl('https://p.example.com/base', 'v1/research')).toBe(
      'https://p.example.com/base/v1/research',
    );
  });
});
