import { z } from 'zod';
import { AppError } from '../../../core/errors/AppError';
import { isSafeHttpsUrl, parseHttpUrl } from '../../../shared/utils/url';

/**
 * Trusted model manifest, bundled in the APK (never fetched remotely in v1).
 *
 * Provenance of every value is documented in docs/decisions/0004-model-artifact.md.
 * Sizes and SHA-256 values come from the Hugging Face API for the pinned
 * revision `v0.11.0` of software-mansion/Qwen3-ExecuTorch (LFS oid for .pte and
 * tokenizer.json; tokenizer_config.json hashed locally after confirming its git
 * blob id matches the one Hugging Face reports).
 */

/** Identifiers used to build filesystem paths: no separators, no dots-only, short. */
export const SAFE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const SAFE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const SHA256_HEX = /^[0-9a-f]{64}$/;
export const ALLOWED_DOWNLOAD_HOSTS = ['huggingface.co'] as const;
export const ALLOWED_EXTENSIONS = ['.pte', '.json'] as const;

export function isSafeId(value: string): boolean {
  return SAFE_ID.test(value) && !value.includes('..');
}

export function isSafeFileName(value: string): boolean {
  return (
    SAFE_FILE_NAME.test(value) &&
    !value.includes('..') &&
    ALLOWED_EXTENSIONS.some(ext => value.endsWith(ext))
  );
}

const FileSchema = z.object({
  role: z.enum(['model', 'tokenizer', 'tokenizer_config']),
  fileName: z.string().refine(isSafeFileName, 'unsafe file name'),
  url: z.string().refine(u => {
    const parsed = parseHttpUrl(u);
    return (
      parsed !== null &&
      isSafeHttpsUrl(u) &&
      (ALLOWED_DOWNLOAD_HOSTS as readonly string[]).includes(parsed.hostname)
    );
  }, 'url must be https on an allowed host'),
  sizeBytes: z
    .number()
    .int()
    .positive()
    .max(8 * 1024 ** 3),
  sha256: z.string().regex(SHA256_HEX, 'sha256 must be 64 lowercase hex chars'),
});

export const ModelEntrySchema = z
  .object({
    id: z.string().refine(isSafeId, 'unsafe id'),
    version: z.string().refine(isSafeId, 'unsafe version'),
    displayName: z.string().min(1).max(80),
    family: z.string().min(1),
    description: z.string().min(1),
    parameters: z.string().min(1),
    quantization: z.string().min(1),
    backend: z.enum(['xnnpack']),
    contextLength: z.number().int().positive(),
    languages: z.string().min(1),
    license: z.string().min(1),
    runtime: z.string().min(1),
    supportsThinking: z.boolean(),
    requirements: z.object({
      minApiLevel: z.number().int().min(26),
      supportedApiLevel: z.number().int().min(26),
      minRamBytes: z.number().int().positive(),
      recommendedRamBytes: z.number().int().positive(),
      abis: z.array(z.enum(['arm64-v8a', 'x86_64'])).min(1),
    }),
    files: z.array(FileSchema).min(1),
  })
  .superRefine((entry, ctx) => {
    const roles = entry.files.map(f => f.role);
    for (const role of ['model', 'tokenizer', 'tokenizer_config'] as const) {
      if (roles.filter(r => r === role).length !== 1) {
        ctx.addIssue({ code: 'custom', message: `exactly one ${role} file required` });
      }
    }
    const names = entry.files.map(f => f.fileName);
    if (new Set(names).size !== names.length) {
      ctx.addIssue({ code: 'custom', message: 'duplicate file names' });
    }
    const model = entry.files.find(f => f.role === 'model');
    if (model && !model.fileName.endsWith('.pte')) {
      ctx.addIssue({ code: 'custom', message: 'model file must be .pte' });
    }
  });

export const ManifestSchema = z.object({
  schemaVersion: z.literal(1),
  models: z.array(ModelEntrySchema).min(1),
});

export type ModelEntry = z.infer<typeof ModelEntrySchema>;
export type ModelFile = ModelEntry['files'][number];
export type Manifest = z.infer<typeof ManifestSchema>;

export function totalSize(entry: ModelEntry): number {
  return entry.files.reduce((s, f) => s + f.sizeBytes, 0);
}

const GiB = 1024 ** 3;
const QWEN3_REVISION_BASE =
  'https://huggingface.co/software-mansion/Qwen3-ExecuTorch/resolve/v0.11.0';

export const BUNDLED_MANIFEST: unknown = {
  schemaVersion: 1,
  models: [
    {
      id: 'qwen3-0.6b',
      version: 'rne-v0.11.0',
      displayName: 'Qwen3 0.6B',
      family: 'Qwen3 (Alibaba)',
      description:
        'Compact open-weight model for everyday chat, rewriting and short answers. Small models make mistakes and have limited knowledge; verify important facts.',
      parameters: '0.6 billion',
      quantization: '8da4w (8-bit dynamic activations, 4-bit weights)',
      backend: 'xnnpack',
      contextLength: 8192,
      languages: 'Multilingual (best quality in English and Chinese; see the Qwen3 model card)',
      license: 'Apache-2.0',
      runtime: 'react-native-executorch 0.11.1 (ExecuTorch runtime, XNNPACK CPU backend)',
      supportsThinking: true,
      requirements: {
        minApiLevel: 26,
        supportedApiLevel: 33,
        minRamBytes: 3 * GiB,
        recommendedRamBytes: 4 * GiB,
        abis: ['arm64-v8a', 'x86_64'],
      },
      files: [
        {
          role: 'model',
          fileName: 'qwen_3_0_6b_xnnpack_8da4w.pte',
          url: `${QWEN3_REVISION_BASE}/0_6b/xnnpack/qwen_3_0_6b_xnnpack_8da4w.pte`,
          sizeBytes: 518271616,
          sha256: 'b2d89784a861ecf3e42a682bdfaa7b6d336fb73898907a4fc99cf2cb341d8118',
        },
        {
          role: 'tokenizer',
          fileName: 'tokenizer.json',
          url: `${QWEN3_REVISION_BASE}/tokenizer.json`,
          sizeBytes: 11422654,
          sha256: 'aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4',
        },
        {
          role: 'tokenizer_config',
          fileName: 'tokenizer_config.json',
          url: `${QWEN3_REVISION_BASE}/tokenizer_config.json`,
          sizeBytes: 8426,
          sha256: '40baaad5ff41e28668add0a761c0e004fc7d79ff4b3c37e83762363f1cabae03',
        },
      ],
    },
  ],
};

/** Validates a manifest; any problem rejects the whole manifest. */
export function parseManifest(raw: unknown): Manifest {
  const result = ManifestSchema.safeParse(raw);
  if (!result.success) {
    throw new AppError('INVALID_MANIFEST', 'Model manifest failed validation', {
      details: { issues: result.error.issues.length, first: result.error.issues[0]?.message ?? '' },
    });
  }
  const ids = result.data.models.map(m => `${m.id}@${m.version}`);
  if (new Set(ids).size !== ids.length) {
    throw new AppError('INVALID_MANIFEST', 'Duplicate model entries');
  }
  return result.data;
}
