import {
  BUNDLED_MANIFEST,
  isSafeFileName,
  isSafeId,
  parseManifest,
  totalSize,
} from '../../../src/modules/models/catalog/manifest';

type Mutable = {
  schemaVersion: number;
  models: Array<Record<string, unknown> & { files: Array<Record<string, unknown>> }>;
};

function clone(): Mutable {
  return JSON.parse(JSON.stringify(BUNDLED_MANIFEST)) as Mutable;
}

describe('bundled manifest', () => {
  it('is valid and pins the verified Qwen3-0.6B artifacts', () => {
    const m = parseManifest(BUNDLED_MANIFEST);
    const qwen = m.models[0]!;
    expect(qwen.id).toBe('qwen3-0.6b');
    const model = qwen.files.find(f => f.role === 'model')!;
    expect(model.sizeBytes).toBe(518271616);
    expect(model.sha256).toBe('b2d89784a861ecf3e42a682bdfaa7b6d336fb73898907a4fc99cf2cb341d8118');
    expect(model.url).toContain('/resolve/v0.11.0/');
    expect(totalSize(qwen)).toBe(518271616 + 11422654 + 8426);
  });
});

describe('manifest security validation', () => {
  const cases: Array<[string, (m: Mutable) => void]> = [
    ['http (non-TLS) URL', m => (m.models[0]!.files[0]!.url = 'http://huggingface.co/x.pte')],
    ['untrusted host', m => (m.models[0]!.files[0]!.url = 'https://evil.example.com/x.pte')],
    [
      'look-alike host',
      m => (m.models[0]!.files[0]!.url = 'https://huggingface.co.evil.com/x.pte'),
    ],
    [
      'credentials in URL',
      m => (m.models[0]!.files[0]!.url = 'https://user:pw@huggingface.co/x.pte'),
    ],
    ['custom port', m => (m.models[0]!.files[0]!.url = 'https://huggingface.co:8443/x.pte')],
    [
      'path traversal in file name',
      m => (m.models[0]!.files[0]!.fileName = '../../databases/automate.db'),
    ],
    ['slash in file name', m => (m.models[0]!.files[0]!.fileName = 'a/b.pte')],
    ['unexpected file type', m => (m.models[0]!.files[0]!.fileName = 'payload.so')],
    ['traversal in model id', m => (m.models[0]!.id = '../x')],
    ['uppercase/invalid id', m => (m.models[0]!.id = 'Qwen/../')],
    ['traversal in version', m => (m.models[0]!.version = '..')],
    ['non-hex sha256', m => (m.models[0]!.files[0]!.sha256 = 'z'.repeat(64))],
    ['short sha256', m => (m.models[0]!.files[0]!.sha256 = 'abc')],
    ['negative size', m => (m.models[0]!.files[0]!.sizeBytes = -1)],
    ['absurd size', m => (m.models[0]!.files[0]!.sizeBytes = 1e13)],
    [
      'missing model file',
      m => (m.models[0]!.files = m.models[0]!.files.filter(f => f.role !== 'model')),
    ],
    ['duplicate files', m => m.models[0]!.files.push({ ...m.models[0]!.files[1]! })],
    ['model not .pte', m => (m.models[0]!.files[0]!.fileName = 'model.json')],
    ['wrong schema version', m => (m.schemaVersion = 2)],
    ['duplicate model entries', m => m.models.push(JSON.parse(JSON.stringify(m.models[0])))],
    ['javascript: URL', m => (m.models[0]!.files[0]!.url = 'javascript:alert(1)')],
  ];

  it.each(cases)('rejects %s', (_name, mutate) => {
    const m = clone();
    mutate(m);
    expect(() => parseManifest(m)).toThrow(expect.objectContaining({ code: 'INVALID_MANIFEST' }));
  });

  it('rejects non-object input', () => {
    expect(() => parseManifest(null)).toThrow();
    expect(() => parseManifest('{"schemaVersion":1}')).toThrow();
  });

  it('id and file-name guards', () => {
    expect(isSafeId('qwen3-0.6b')).toBe(true);
    expect(isSafeId('..')).toBe(false);
    expect(isSafeId('a..b')).toBe(false);
    expect(isSafeFileName('tokenizer.json')).toBe(true);
    expect(isSafeFileName('.hidden.json')).toBe(false);
    expect(isSafeFileName('x.pte\u0000.json')).toBe(false);
  });
});
