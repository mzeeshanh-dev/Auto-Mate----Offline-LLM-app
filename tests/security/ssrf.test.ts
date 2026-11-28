import { assertSafeUrl, BlockedUrlError, isBlockedIp } from '../../proxy/src/netguard';
import { createFetcher, guardedLookup, type LookupFn } from '../../proxy/src/fetcher';

describe('SSRF: IP classification', () => {
  it.each([
    '127.0.0.1',
    '127.255.255.254',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254', // cloud metadata
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:7f00:1',
    '64:ff9b::a00:1', // NAT64 -> 10.0.0.1
    '2002:0a00:0001::1', // 6to4 -> 10.0.0.1
    'ff02::1',
    '2001:db8::1',
    'not-an-ip',
  ])('blocks %s', ip => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
    '172.32.0.1',
  ])('allows public %s', ip => {
    expect(isBlockedIp(ip)).toBe(false);
  });
});

describe('SSRF: URL validation', () => {
  it.each([
    ['http://example.com/', 'non_https'],
    ['ftp://example.com/', 'non_https'],
    ['file:///etc/passwd', 'non_https'],
    ['https://user:pass@example.com/', 'credentials'],
    ['https://example.com:8443/', 'port'],
    ['https://localhost/', 'host'],
    ['https://foo.localhost/', 'host'],
    ['https://printer.local/', 'host'],
    ['https://metadata.google.internal/', 'host'],
    ['https://127.0.0.1/', 'ip_literal'],
    ['https://[::1]/', 'ip_literal'],
    ['https://2130706433/', 'ip_literal'], // decimal 127.0.0.1 (WHATWG URL normalises to IP)
    ['https://0x7f.0.0.1/', 'ip_literal'],
    ['https://intranet/', 'single_label_host'],
    ['not a url', 'invalid_url'],
  ])('blocks %s (%s)', (url, reason) => {
    try {
      assertSafeUrl(url);
      throw new Error('expected block');
    } catch (e) {
      expect(e).toBeInstanceOf(BlockedUrlError);
      expect((e as BlockedUrlError).reason).toBe(reason);
    }
  });

  it('allows normal https URLs', () => {
    expect(assertSafeUrl('https://en.wikipedia.org/wiki/Android').hostname).toBe(
      'en.wikipedia.org',
    );
  });
});

describe('SSRF: connect-time DNS validation (rebinding defence)', () => {
  const fakeLookup =
    (addresses: Array<{ address: string; family: number }>): LookupFn =>
    (_host, _opts, cb) =>
      cb(null, addresses);

  it('fails the lookup if any resolved address is private', done => {
    const lookup = guardedLookup(
      fakeLookup([
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ]),
    );
    lookup('evil.example', {}, err => {
      expect(err).toBeTruthy();
      expect((err as NodeJS.ErrnoException).code).toBe('EBLOCKED');
      done();
    });
  });

  it('passes public addresses through', done => {
    const lookup = guardedLookup(fakeLookup([{ address: '93.184.216.34', family: 4 }]));
    lookup('ok.example', {}, (err, address) => {
      expect(err).toBeNull();
      expect(address).toBe('93.184.216.34');
      done();
    });
  });

  it('the fetcher refuses a host that resolves to the metadata service', async () => {
    const fetcher = createFetcher({
      timeoutMs: 2000,
      maxBytes: 10_000,
      maxRedirects: 3,
      userAgent: 'test',
      lookup: fakeLookup([{ address: '169.254.169.254', family: 4 }]),
    });
    await expect(
      fetcher.fetch('https://rebind.attacker.example/latest/meta-data'),
    ).rejects.toThrow();
  });

  it('the fetcher refuses non-https before any network activity', async () => {
    const fetcher = createFetcher({
      timeoutMs: 2000,
      maxBytes: 10_000,
      maxRedirects: 3,
      userAgent: 'test',
    });
    await expect(fetcher.fetch('http://example.com/')).rejects.toBeInstanceOf(BlockedUrlError);
  });
});
