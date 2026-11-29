import { z } from 'zod';

/**
 * Tools the assistant may call (agent loop, ADR 0012).
 *
 * The set is deliberately small and safe: no file, contact, device-control or
 * network access other than the user-approved web search. Calls are parsed
 * from Qwen3's native `<tool_call>{json}</tool_call>` format, validated with a
 * schema, and anything unknown or malformed is ignored (never executed).
 */

export const TOOL_NAMES = ['web_search', 'get_current_datetime', 'calculator'] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

const ArgsSchemas = {
  web_search: z.object({ query: z.string().trim().min(2).max(200) }).strict(),
  get_current_datetime: z.object({}).passthrough(),
  calculator: z.object({ expression: z.string().trim().min(1).max(200) }).strict(),
} as const;

export type ToolCall =
  | { readonly name: 'web_search'; readonly args: { readonly query: string } }
  | { readonly name: 'get_current_datetime'; readonly args: Record<string, never> }
  | { readonly name: 'calculator'; readonly args: { readonly expression: string } };

const DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Search the web for current or specific information you do not reliably know: news, recent events, prices, scores, releases, facts about people, places or organisations. The user is asked for permission first.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'A short search query in English' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_current_datetime',
      description: "Get today's date, the current time and the user's time zone.",
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculator',
      description: 'Evaluate an arithmetic expression exactly (+ - * / % ^ and parentheses).',
      parameters: {
        type: 'object',
        properties: { expression: { type: 'string', description: 'For example (12.5*4)/3' } },
        required: ['expression'],
      },
    },
  },
] as const;

/** Tool section in Qwen3's native chat-template wording (what the model was trained on). */
export const TOOLS_SYSTEM_SECTION = [
  '# Tools',
  '',
  'You may call one or more functions to assist with the user query. Only call a function when it is really needed; otherwise answer directly.',
  '',
  'You are provided with function signatures within <tools></tools> XML tags:',
  '<tools>',
  ...DEFINITIONS.map(d => JSON.stringify(d)),
  '</tools>',
  '',
  'For each function call, return a json object with function name and arguments within <tool_call></tool_call> XML tags:',
  '<tool_call>',
  '{"name": <function-name>, "arguments": <args-json-object>}',
  '</tool_call>',
].join('\n');

const CALL_RE = /<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|$)/;

/** Text before the first tool call (what the user should see while streaming). */
export function visibleBeforeToolCall(text: string): string {
  const i = text.indexOf('<tool_call>');
  if (i >= 0) {
    return text.slice(0, i);
  }
  // Hide a partially streamed opening tag.
  const partial = text.lastIndexOf('<');
  if (partial >= 0 && '<tool_call>'.startsWith(text.slice(partial))) {
    return text.slice(0, partial);
  }
  return text;
}

/** Parses the first tool call; null when there is none or it is invalid/unknown. */
export function parseToolCall(text: string): ToolCall | null {
  const m = CALL_RE.exec(text);
  if (!m?.[1] || m[1].length > 2000) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(m[1]);
  } catch {
    return null;
  }
  const outer = z
    .object({ name: z.enum(TOOL_NAMES), arguments: z.unknown().optional() })
    .safeParse(raw);
  if (!outer.success) {
    return null;
  }
  const name = outer.data.name;
  const args = outer.data.arguments ?? {};
  const parsed = ArgsSchemas[name].safeParse(typeof args === 'string' ? safeJson(args) : args);
  if (!parsed.success) {
    return null;
  }
  if (name === 'get_current_datetime') {
    return { name, args: {} };
  }
  return { name, args: parsed.data } as ToolCall;
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/** Serialises a call the way the template expects in the assistant turn. */
export function formatToolCall(call: ToolCall): string {
  return `<tool_call>\n${JSON.stringify({ name: call.name, arguments: call.args })}\n</tool_call>`;
}

// ---------------------------------------------------------------------------
// Local tools

export function currentDateTime(now: Date = new Date()): string {
  let zone = 'local time';
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || zone;
  } catch {
    // Intl not available: keep the generic label.
  }
  const date = now.toLocaleDateString('en-GB', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const time = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return JSON.stringify({ date, time, timeZone: zone, iso: now.toISOString() });
}

/**
 * Exact arithmetic without eval: recursive-descent over + - * / % ^ ( ),
 * unary minus and decimal numbers. Anything else is rejected.
 */
export function calculate(expression: string): number {
  const src = expression.replace(/\s+/g, '').replace(/[×x]/g, '*').replace(/÷/g, '/');
  if (!/^[0-9+\-*/%^().]+$/.test(src) || src.length > 200) {
    throw new Error('unsupported expression');
  }
  let pos = 0;
  let depth = 0;
  const peek = () => src[pos];
  const number = (): number => {
    const m = /^\d+(\.\d+)?|^\.\d+/.exec(src.slice(pos));
    if (!m) {
      throw new Error('number expected');
    }
    pos += m[0].length;
    return Number(m[0]);
  };
  const primary = (): number => {
    if (peek() === '(') {
      pos++;
      if (++depth > 20) {
        throw new Error('too deeply nested');
      }
      const v = sum();
      depth--;
      if (peek() !== ')') {
        throw new Error('missing )');
      }
      pos++;
      return v;
    }
    if (peek() === '-') {
      pos++;
      return -primary();
    }
    if (peek() === '+') {
      pos++;
      return primary();
    }
    return number();
  };
  const power = (): number => {
    const base = primary();
    if (peek() === '^') {
      pos++;
      return base ** power();
    }
    return base;
  };
  const product = (): number => {
    let v = power();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = src[pos++];
      const r = power();
      if ((op === '/' || op === '%') && r === 0) {
        throw new Error('division by zero');
      }
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  };
  function sum(): number {
    let v = product();
    while (peek() === '+' || peek() === '-') {
      const op = src[pos++];
      const r = product();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  const result = sum();
  if (pos !== src.length || !Number.isFinite(result)) {
    throw new Error('invalid expression');
  }
  return Math.round(result * 1e12) / 1e12;
}

/** Runs a local (no-network) tool and returns the text for the tool response. */
export function runLocalTool(call: ToolCall, now: Date = new Date()): string {
  switch (call.name) {
    case 'get_current_datetime':
      return currentDateTime(now);
    case 'calculator':
      try {
        return JSON.stringify({
          expression: call.args.expression,
          result: calculate(call.args.expression),
        });
      } catch (e) {
        return JSON.stringify({ error: (e as Error).message });
      }
    case 'web_search':
      throw new Error('web_search is not a local tool');
  }
}
