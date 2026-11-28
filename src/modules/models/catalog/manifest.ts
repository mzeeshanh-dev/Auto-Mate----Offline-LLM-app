import { z } from 'zod';
import { AppError } from '../../../core/errors/AppError';
import { isSafeHttpsUrl, parseHttpUrl } from '../../../shared/utils/url';

/**
 * Trusted model manifest, bundled in the APK (never fetched remotely in v1).
 *
 * Provenance of every value is documented in docs/decisions/0004-model-artifact.md
 * and docs/decisions/0011-model-catalog-and-voice.md. Sizes and SHA-256 values
 * come from the Hugging Face API for pinned revisions (LFS oid for .pte and
 * large files; small non-LFS files hashed locally after confirming their git
 * blob id matches the one Hugging Face reports). Architecture numbers come from
 * the upstream config.json and the ExecuTorch export config.json.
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
  role: z.enum(['model', 'tokenizer', 'tokenizer_config', 'vad']),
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

/** Transformer shape used by the memory estimator (see compatibility/resourceModel.ts). */
const ArchitectureSchema = z.object({
  layers: z.number().int().positive(),
  kvHeads: z.number().int().positive(),
  headDim: z.number().int().positive(),
  hiddenSize: z.number().int().positive(),
  /** Static KV-cache length baked into the ExecuTorch export (get_max_seq_len). */
  maxSeqLen: z.number().int().positive(),
  /** Bytes per KV-cache element in the export (fp32 = 4). */
  kvBytesPerValue: z.number().int().positive(),
});

export const ModelKindSchema = z.enum(['llm', 'stt']);
export type ModelKind = z.infer<typeof ModelKindSchema>;

type FileRole = 'model' | 'tokenizer' | 'tokenizer_config' | 'vad';
const REQUIRED_ROLES: Record<ModelKind, readonly FileRole[]> = {
  llm: ['model', 'tokenizer', 'tokenizer_config'],
  stt: ['model', 'tokenizer', 'vad'],
};

export const ModelEntrySchema = z
  .object({
    id: z.string().refine(isSafeId, 'unsafe id'),
    kind: ModelKindSchema.default('llm'),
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
    architecture: ArchitectureSchema.optional(),
    /** Max history messages per turn; smaller models copy earlier replies less with less history. */
    historyLimit: z.number().int().positive().optional(),
    /** Catalog order and the default pick (lower first). */
    rank: z.number().int().min(0).default(0),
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
    const required = REQUIRED_ROLES[entry.kind];
    for (const role of required) {
      if (roles.filter(r => r === role).length !== 1) {
        ctx.addIssue({ code: 'custom', message: `exactly one ${role} file required` });
      }
    }
    for (const role of roles) {
      if (!required.includes(role)) {
        ctx.addIssue({ code: 'custom', message: `${role} file not allowed for ${entry.kind}` });
      }
    }
    if (entry.kind === 'llm' && !entry.architecture) {
      ctx.addIssue({ code: 'custom', message: 'llm entries need architecture' });
    }
    const names = entry.files.map(f => f.fileName);
    if (new Set(names).size !== names.length) {
      ctx.addIssue({ code: 'custom', message: 'duplicate file names' });
    }
    for (const f of entry.files) {
      if ((f.role === 'model' || f.role === 'vad') && !f.fileName.endsWith('.pte')) {
        ctx.addIssue({ code: 'custom', message: `${f.role} file must be .pte` });
      }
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
const WHISPER_BASE_REVISION =
  'https://huggingface.co/software-mansion/react-native-executorch-whisper-base/resolve/v0.11.0';
const WHISPER_TINY_REVISION =
  'https://huggingface.co/software-mansion/react-native-executorch-whisper-tiny/resolve/v0.11.0';
const FSMN_VAD_REVISION =
  'https://huggingface.co/software-mansion/react-native-executorch-fsmn-vad/resolve/v0.10.0';

const QWEN3_TOKENIZER_FILES = [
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
] as const;

/** Shared by both Whisper variants (identical git blob 1e95340f… in both repos). */
const WHISPER_SHARED_FILES = (revision: string) =>
  [
    {
      role: 'tokenizer',
      fileName: 'tokenizer.json',
      url: `${revision}/tokenizer.json`,
      sizeBytes: 2480466,
      sha256: '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
    },
    {
      role: 'vad',
      fileName: 'fsmn_vad_xnnpack_fp32.pte',
      url: `${FSMN_VAD_REVISION}/xnnpack/fsmn_vad_xnnpack_fp32.pte`,
      sizeBytes: 1827808,
      sha256: '9158ab9c3e4986cd213983cae8124e4493d2db54771dec37511a8105251fe2c8',
    },
  ] as const;

const QWEN3_COMMON = {
  kind: 'llm',
  version: 'rne-v0.11.0',
  family: 'Qwen3 (Alibaba)',
  quantization: '8da4w (8-bit dynamic activations, 4-bit weights)',
  backend: 'xnnpack',
  languages:
    'Multilingual (119 languages per the Qwen3 model card); English is strongest. Roman Urdu works best on 1.7B and larger.',
  license: 'Apache-2.0',
  runtime: 'react-native-executorch 0.11.1 (ExecuTorch runtime, XNNPACK CPU backend)',
  supportsThinking: true,
} as const;

const WHISPER_COMMON = {
  kind: 'stt',
  version: 'rne-v0.11.0',
  family: 'Whisper (OpenAI) + FSMN voice activity detection',
  quantization: 'int8',
  backend: 'xnnpack',
  contextLength: 448,
  languages: 'Multilingual speech recognition (99 languages, including English, Hindi and Urdu)',
  license: 'Apache-2.0 (export) / MIT (Whisper weights)',
  runtime: 'react-native-executorch 0.11.1 (ExecuTorch runtime, XNNPACK CPU backend)',
  supportsThinking: false,
} as const;

export const BUNDLED_MANIFEST: unknown = {
  schemaVersion: 1,
  models: [
    {
      ...QWEN3_COMMON,
      id: 'qwen3-0.6b',
      rank: 0,
      displayName: 'Qwen3 0.6B',
      description:
        'Fastest option. Good for quick everyday chat and short answers. Small models make mistakes and have limited knowledge; verify important facts.',
      parameters: '0.6 billion',
      contextLength: 8192,
      historyLimit: 8,
      // Qwen/Qwen3-0.6B config.json; export config: get_max_seq_len 2048.
      architecture: {
        layers: 28,
        kvHeads: 8,
        headDim: 128,
        hiddenSize: 1024,
        maxSeqLen: 2048,
        kvBytesPerValue: 4,
      },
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
        ...QWEN3_TOKENIZER_FILES,
      ],
    },
    {
      ...QWEN3_COMMON,
      id: 'qwen3-1.7b',
      rank: 1,
      displayName: 'Qwen3 1.7B',
      description:
        'Balanced option. Noticeably better reasoning and Roman Urdu than 0.6B. Slower: it reads about 2.5 times more data per word generated.',
      parameters: '1.7 billion',
      contextLength: 4096,
      historyLimit: 16,
      // Qwen/Qwen3-1.7B config.json; export config: get_max_seq_len 2048.
      architecture: {
        layers: 28,
        kvHeads: 8,
        headDim: 128,
        hiddenSize: 2048,
        maxSeqLen: 2048,
        kvBytesPerValue: 4,
      },
      requirements: {
        minApiLevel: 26,
        supportedApiLevel: 33,
        minRamBytes: 4 * GiB,
        recommendedRamBytes: 6 * GiB,
        abis: ['arm64-v8a', 'x86_64'],
      },
      files: [
        {
          role: 'model',
          fileName: 'qwen_3_1_7b_xnnpack_8da4w.pte',
          url: `${QWEN3_REVISION_BASE}/1_7b/xnnpack/qwen_3_1_7b_xnnpack_8da4w.pte`,
          sizeBytes: 1307933568,
          sha256: 'c2ae1a4ec67602badb0cfd4156177d7c4a619abd73b398a8e6653b041e1a314b',
        },
        ...QWEN3_TOKENIZER_FILES,
      ],
    },
    {
      ...QWEN3_COMMON,
      id: 'qwen3-4b',
      rank: 2,
      displayName: 'Qwen3 4B',
      description:
        'Most capable option. Best answers and language quality, but slow on mid-range phones and needs a lot of free memory.',
      parameters: '4 billion',
      contextLength: 4096,
      historyLimit: 24,
      // Qwen/Qwen3-4B config.json; export config: get_max_seq_len 2048.
      architecture: {
        layers: 36,
        kvHeads: 8,
        headDim: 128,
        hiddenSize: 2560,
        maxSeqLen: 2048,
        kvBytesPerValue: 4,
      },
      requirements: {
        minApiLevel: 26,
        supportedApiLevel: 33,
        minRamBytes: 6 * GiB,
        recommendedRamBytes: 8 * GiB,
        abis: ['arm64-v8a', 'x86_64'],
      },
      files: [
        {
          role: 'model',
          fileName: 'qwen_3_4b_xnnpack_8da4w.pte',
          url: `${QWEN3_REVISION_BASE}/4b/xnnpack/qwen_3_4b_xnnpack_8da4w.pte`,
          sizeBytes: 2685842048,
          sha256: '3fd584d8e444493e4fd822f8c63fe72a5df94250967916f237d849c7d02ee672',
        },
        ...QWEN3_TOKENIZER_FILES,
      ],
    },
    {
      ...WHISPER_COMMON,
      id: 'whisper-base',
      rank: 10,
      displayName: 'Whisper Base (voice)',
      description:
        'Recommended voice model. Offline speech recognition for English and Roman Urdu, with voice activity detection to ignore background noise.',
      parameters: '74 million',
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
          fileName: 'whisper_base_xnnpack_int8.pte',
          url: `${WHISPER_BASE_REVISION}/xnnpack/whisper_base_xnnpack_int8.pte`,
          sizeBytes: 266797312,
          sha256: '12b8c41377902805374eed13c73259b1b44bbc9a472eccb45cc6d7d5c8686831',
        },
        ...WHISPER_SHARED_FILES(WHISPER_BASE_REVISION),
      ],
    },
    {
      ...WHISPER_COMMON,
      id: 'whisper-tiny',
      rank: 11,
      displayName: 'Whisper Tiny (voice)',
      description:
        'Smaller, faster voice model. Fine for clear English; less accurate for Roman Urdu and in noisy places.',
      parameters: '39 million',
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
          fileName: 'whisper_tiny_xnnpack_int8.pte',
          url: `${WHISPER_TINY_REVISION}/xnnpack/whisper_tiny_xnnpack_int8.pte`,
          sizeBytes: 183197568,
          sha256: '79d34a265ce2287ab62d3b21caada62d478d1e93173c6602506dcaa9022f2a3c',
        },
        ...WHISPER_SHARED_FILES(WHISPER_TINY_REVISION),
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
