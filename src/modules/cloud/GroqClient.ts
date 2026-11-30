/**
 * Groq chat completions (OpenAI-compatible API) with streaming and tool calls.
 *
 * Each request leases a key from the pool (round robin, 97% cutoff), reports
 * usage and rate-limit headers back, and on a 429/401/5xx retries once with
 * the next key. When no key is usable it throws CLOUD_UNAVAILABLE so the
 * caller can fall back to the on-device model.
 */
import { z } from 'zod';
import { AppError } from '../../core/errors/AppError';
import { logger } from '../../core/logging/logger';
import type { GroqKeyPool, RateHeaders } from './GroqKeyPool';

export const GROQ_BASE = 'https://api.groq.com/openai/v1';

export interface HttpResponse {
  readonly status: number;
  readonly headers: RateHeaders;
  readonly text: string;
}

/** Streaming-capable HTTP POST (XMLHttpRequest in the app, a fake in tests). */
export interface HttpTransport {
  post(
    url: string,
    headers: Record<string, string>,
    body: string,
    onText?: (textSoFar: string) => void,
    signal?: { aborted: boolean; onAbort?: () => void },
  ): Promise<HttpResponse>;
  get(url: string, headers: Record<string, string>): Promise<HttpResponse>;
}

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface CloudToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
}

export interface CloudMessage {
  readonly role: ChatRole;
  readonly content: string | null;
  readonly tool_calls?: readonly {
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }[];
  readonly tool_call_id?: string;
  readonly name?: string;
}

export interface CloudToolDefinition {
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: object;
  };
}

export interface CloudCompletion {
  readonly content: string;
  readonly toolCalls: readonly CloudToolCall[];
  readonly finishReason: string;
  readonly tokens: number;
  readonly model: string;
}

const RATE_HEADERS = [
  'retry-after',
  'x-ratelimit-limit-requests',
  'x-ratelimit-remaining-requests',
  'x-ratelimit-reset-requests',
  'x-ratelimit-limit-tokens',
  'x-ratelimit-remaining-tokens',
  'x-ratelimit-reset-tokens',
];
export { RATE_HEADERS };

const ChunkSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        delta: z
          .object({
            content: z.string().nullable().optional(),
            tool_calls: z
              .array(
                z.object({
                  index: z.number(),
                  id: z.string().optional(),
                  function: z
                    .object({ name: z.string().optional(), arguments: z.string().optional() })
                    .optional(),
                }),
              )
              .optional(),
          })
          .optional(),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .default([]),
  x_groq: z.object({ usage: z.object({ total_tokens: z.number() }).optional() }).optional(),
  usage: z.object({ total_tokens: z.number() }).nullable().optional(),
});

/** Parses an SSE stream body ("data: {...}\n\n" ... "data: [DONE]"). */
export function parseSse(text: string): {
  content: string;
  toolCalls: CloudToolCall[];
  finishReason: string;
  tokens: number;
  model: string;
} {
  let content = '';
  let finishReason = '';
  let tokens = 0;
  let model = '';
  const calls = new Map<number, { id: string; name: string; arguments: string }>();
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) {
      continue;
    }
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') {
      continue;
    }
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      continue; // partial line while streaming
    }
    const parsed = ChunkSchema.safeParse(json);
    if (!parsed.success) {
      continue;
    }
    const chunk = parsed.data;
    model = chunk.model ?? model;
    tokens = chunk.x_groq?.usage?.total_tokens ?? chunk.usage?.total_tokens ?? tokens;
    for (const choice of chunk.choices) {
      content += choice.delta?.content ?? '';
      for (const tc of choice.delta?.tool_calls ?? []) {
        const prev = calls.get(tc.index) ?? { id: '', name: '', arguments: '' };
        calls.set(tc.index, {
          id: tc.id ?? prev.id,
          name: prev.name + (tc.function?.name ?? ''),
          arguments: prev.arguments + (tc.function?.arguments ?? ''),
        });
      }
      if (choice.finish_reason) {
        finishReason = choice.finish_reason;
      }
    }
  }
  return {
    content,
    toolCalls: [...calls.values()].filter(c => c.name),
    finishReason,
    tokens,
    model,
  };
}

const ErrorSchema = z.object({ error: z.object({ message: z.string().max(500) }) });

export interface CompletionRequest {
  readonly model: string;
  readonly messages: readonly CloudMessage[];
  readonly tools?: readonly CloudToolDefinition[];
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly onText?: (text: string) => void;
  readonly signal?: { aborted: boolean; onAbort?: () => void };
}

export class GroqClient {
  constructor(private readonly pool: GroqKeyPool, private readonly http: HttpTransport) {}

  /** Lists models a key can use (also validates the key). */
  static async validateKey(
    http: HttpTransport,
    apiKey: string,
  ): Promise<{ ok: boolean; models: string[]; error?: string }> {
    try {
      const res = await http.get(`${GROQ_BASE}/models`, { Authorization: `Bearer ${apiKey}` });
      if (res.status === 200) {
        const parsed = z
          .object({ data: z.array(z.object({ id: z.string().max(100) })).max(500) })
          .safeParse(JSON.parse(res.text));
        return { ok: true, models: parsed.success ? parsed.data.data.map(m => m.id).sort() : [] };
      }
      const err = ErrorSchema.safeParse(safeJson(res.text));
      return {
        ok: false,
        models: [],
        error:
          res.status === 401
            ? 'Groq says this key is invalid or revoked.'
            : err.success
            ? err.data.error.message
            : `Groq returned ${res.status}`,
      };
    } catch {
      return {
        ok: false,
        models: [],
        error: 'Could not reach Groq. Check the internet connection.',
      };
    }
  }

  async complete(req: CompletionRequest): Promise<CloudCompletion> {
    let lastError = 'No Groq key is available';
    for (let attempt = 0; attempt < 3; attempt++) {
      const lease = await this.pool.lease();
      if (!lease) {
        break;
      }
      const body = JSON.stringify({
        model: req.model,
        messages: req.messages,
        temperature: req.temperature ?? 0.3,
        max_completion_tokens: req.maxTokens ?? 1024,
        stream: true,
        ...(req.tools && req.tools.length > 0 ? { tools: req.tools, tool_choice: 'auto' } : {}),
      });
      let res: HttpResponse;
      try {
        res = await this.http.post(
          `${GROQ_BASE}/chat/completions`,
          {
            Authorization: `Bearer ${lease.apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body,
          req.onText ? text => req.onText!(parseSse(text).content) : undefined,
          req.signal,
        );
      } catch (e) {
        if (req.signal?.aborted) {
          throw new AppError('GENERATION_FAILED', 'Cancelled', { cause: e });
        }
        lastError = 'Could not reach Groq';
        logger.warn('groq.unreachable');
        throw new AppError('CLOUD_UNAVAILABLE', lastError, { cause: e });
      }
      const parsed = res.status === 200 ? parseSse(res.text) : null;
      await this.pool.report(lease.id, {
        status: res.status,
        tokens: parsed?.tokens ?? 0,
        headers: res.headers,
      });
      if (parsed) {
        return { ...parsed, model: parsed.model || req.model };
      }
      const err = ErrorSchema.safeParse(safeJson(res.text));
      lastError = err.success ? err.data.error.message : `HTTP ${res.status}`;
      logger.warn('groq.request_failed', { status: res.status });
      // Bad request (for example an invalid tool call) will not improve with another key.
      if (res.status === 400 || res.status === 404 || res.status === 413) {
        throw new AppError('CLOUD_UNAVAILABLE', lastError);
      }
    }
    throw new AppError('CLOUD_UNAVAILABLE', lastError);
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
