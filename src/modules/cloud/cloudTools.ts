/**
 * Tools for the cloud model (Groq), in the OpenAI function-calling format.
 *
 * A larger, faster model can use more tools than the on-device one. Every tool
 * is read-only and talks only to a public API with the arguments shown here;
 * nothing touches files, contacts or device settings. Web tools follow the
 * user's consent setting (approval card). Arguments are validated with zod and
 * results are plain text, size-limited, and labelled as untrusted data.
 */
import { z } from 'zod';
import { calculate, runLocalTool } from '../chat/agent/tools';
import type { CloudToolDefinition } from './GroqClient';

type FetchLike = typeof fetch;

export const CLOUD_TOOL_NAMES = [
  'web_search',
  'read_webpage',
  'get_current_datetime',
  'calculator',
  'get_weather',
  'convert_units',
  'decode_vin',
  'fuel_cost',
  'car_loan',
] as const;
export type CloudToolName = (typeof CLOUD_TOOL_NAMES)[number];

export const CloudArgs = {
  web_search: z.object({ query: z.string().trim().min(2).max(300) }),
  read_webpage: z.object({ url: z.string().trim().url().max(2048) }),
  get_current_datetime: z.object({}).passthrough(),
  calculator: z.object({ expression: z.string().trim().min(1).max(200) }),
  get_weather: z.object({
    city: z.string().trim().min(2).max(80),
    days: z.number().int().min(1).max(7).optional(),
  }),
  convert_units: z.object({
    value: z.number().finite(),
    from: z.string().trim().min(1).max(20),
    to: z.string().trim().min(1).max(20),
  }),
  decode_vin: z.object({
    vin: z
      .string()
      .trim()
      .regex(/^[A-HJ-NPR-Z0-9]{11,17}$/i),
  }),
  fuel_cost: z.object({
    distance_km: z.number().positive().max(100_000),
    km_per_litre: z.number().positive().max(200),
    price_per_litre: z.number().positive().max(100_000),
  }),
  car_loan: z.object({
    price: z.number().positive().max(1e11),
    down_payment: z.number().min(0).max(1e11),
    annual_rate_percent: z.number().min(0).max(100),
    months: z.number().int().min(1).max(120),
  }),
} as const;

const fn = (name: CloudToolName, description: string, properties: object, required: string[]) =>
  ({
    type: 'function',
    function: { name, description, parameters: { type: 'object', properties, required } },
  } as const satisfies CloudToolDefinition);

export const WEB_TOOLS: readonly CloudToolDefinition[] = [
  fn(
    'web_search',
    'Search the web for current, recent or specific information: news, prices (for example car prices in Pakistan), scores, releases, people, places, laws. Returns numbered sources to cite as [1], [2].',
    {
      query: {
        type: 'string',
        description: 'A focused search query in English, with the country (Pakistan) when relevant',
      },
    },
    ['query'],
  ),
  fn(
    'read_webpage',
    'Read the main text of a web page (for example a source URL from web_search) when its snippet is not enough.',
    { url: { type: 'string', description: 'Full https URL' } },
    ['url'],
  ),
];

export const GENERAL_TOOLS: readonly CloudToolDefinition[] = [
  fn('get_current_datetime', "Today's date, the current time and the user's time zone.", {}, []),
  fn(
    'calculator',
    'Evaluate an arithmetic expression exactly (+ - * / % ^ and parentheses).',
    { expression: { type: 'string' } },
    ['expression'],
  ),
  fn(
    'get_weather',
    'Current weather and a short forecast for a city (Open-Meteo).',
    {
      city: { type: 'string', description: 'City name, for example Lahore' },
      days: { type: 'integer', description: 'Forecast days, 1-7' },
    },
    ['city'],
  ),
  fn(
    'convert_units',
    'Convert between units: km, mi, m, ft, in, cm, kg, lb, g, l, gal, ml, c, f, kmh, mph, kmpl, mpg, l100km.',
    { value: { type: 'number' }, from: { type: 'string' }, to: { type: 'string' } },
    ['value', 'from', 'to'],
  ),
];

export const VEHICLE_TOOLS: readonly CloudToolDefinition[] = [
  fn(
    'decode_vin',
    'Decode a vehicle identification number (VIN) into make, model, year, engine and body (US NHTSA database; best for vehicles sold in North America, partial for others).',
    { vin: { type: 'string', description: '17-character VIN' } },
    ['vin'],
  ),
  fn(
    'fuel_cost',
    'Fuel needed and cost for a trip.',
    {
      distance_km: { type: 'number' },
      km_per_litre: { type: 'number', description: 'Vehicle average, km per litre' },
      price_per_litre: { type: 'number', description: 'Fuel price per litre (PKR in Pakistan)' },
    },
    ['distance_km', 'km_per_litre', 'price_per_litre'],
  ),
  fn(
    'car_loan',
    'Monthly instalment (EMI), total interest and total cost of a car loan or lease.',
    {
      price: { type: 'number' },
      down_payment: { type: 'number' },
      annual_rate_percent: { type: 'number' },
      months: { type: 'integer' },
    },
    ['price', 'down_payment', 'annual_rate_percent', 'months'],
  ),
];

export function cloudToolsFor(options: { web: boolean; vehicle: boolean }): CloudToolDefinition[] {
  return [
    ...(options.web ? WEB_TOOLS : []),
    ...GENERAL_TOOLS,
    // Vehicle tools are always offered (cheap, local maths); vehicle mode adds guidance.
    ...VEHICLE_TOOLS,
  ];
}

// ---- Implementations -------------------------------------------------------

const UNITS: Record<string, { kind: string; factor: number }> = {
  km: { kind: 'length', factor: 1000 },
  mi: { kind: 'length', factor: 1609.344 },
  m: { kind: 'length', factor: 1 },
  ft: { kind: 'length', factor: 0.3048 },
  in: { kind: 'length', factor: 0.0254 },
  cm: { kind: 'length', factor: 0.01 },
  kg: { kind: 'mass', factor: 1 },
  lb: { kind: 'mass', factor: 0.45359237 },
  g: { kind: 'mass', factor: 0.001 },
  l: { kind: 'volume', factor: 1 },
  gal: { kind: 'volume', factor: 3.785411784 },
  ml: { kind: 'volume', factor: 0.001 },
  kmh: { kind: 'speed', factor: 1 },
  mph: { kind: 'speed', factor: 1.609344 },
};

export function convertUnits(value: number, fromRaw: string, toRaw: string): number {
  const from = fromRaw.toLowerCase().replace(/[^a-z0-9]/g, '');
  const to = toRaw.toLowerCase().replace(/[^a-z0-9]/g, '');
  const temp = (v: number, f: string, t: string) => {
    const c = f === 'c' ? v : (v - 32) * (5 / 9);
    return t === 'c' ? c : c * (9 / 5) + 32;
  };
  if (['c', 'f'].includes(from) && ['c', 'f'].includes(to)) {
    return temp(value, from, to);
  }
  // Fuel economy: convert through km per litre.
  const economy = ['kmpl', 'mpg', 'l100km'];
  if (economy.includes(from) && economy.includes(to)) {
    const kmpl = from === 'kmpl' ? value : from === 'mpg' ? value * 0.425143707 : 100 / value;
    return to === 'kmpl' ? kmpl : to === 'mpg' ? kmpl / 0.425143707 : 100 / kmpl;
  }
  const a = UNITS[from];
  const b = UNITS[to];
  if (!a || !b || a.kind !== b.kind) {
    throw new Error(`cannot convert ${fromRaw} to ${toRaw}`);
  }
  return (value * a.factor) / b.factor;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function carLoan(args: z.infer<(typeof CloudArgs)['car_loan']>) {
  const principal = Math.max(0, args.price - args.down_payment);
  const r = args.annual_rate_percent / 100 / 12;
  const emi = r === 0 ? principal / args.months : (principal * r) / (1 - (1 + r) ** -args.months);
  const total = emi * args.months;
  return {
    financed: round(principal),
    monthly_instalment: round(emi),
    total_interest: round(total - principal),
    total_paid_including_down_payment: round(total + args.down_payment),
  };
}

const WeatherCodes: Record<number, string> = {
  0: 'clear',
  1: 'mainly clear',
  2: 'partly cloudy',
  3: 'overcast',
  45: 'fog',
  48: 'fog',
  51: 'light drizzle',
  53: 'drizzle',
  55: 'heavy drizzle',
  61: 'light rain',
  63: 'rain',
  65: 'heavy rain',
  71: 'light snow',
  73: 'snow',
  75: 'heavy snow',
  80: 'rain showers',
  81: 'rain showers',
  82: 'violent rain showers',
  95: 'thunderstorm',
  96: 'thunderstorm with hail',
  99: 'thunderstorm with hail',
};

async function getJson(fetchImpl: FetchLike, url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      credentials: 'omit',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function weather(fetchImpl: FetchLike, city: string, days: number): Promise<object> {
  const geo = z
    .object({
      results: z
        .array(
          z.object({
            name: z.string(),
            latitude: z.number(),
            longitude: z.number(),
            country: z.string().optional(),
            admin1: z.string().optional(),
          }),
        )
        .optional(),
    })
    .parse(
      await getJson(
        fetchImpl,
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
          city,
        )}&count=1&language=en&format=json`,
      ),
    );
  const place = geo.results?.[0];
  if (!place) {
    return { error: `No place called ${city} was found.` };
  }
  const data = z
    .object({
      current: z
        .object({
          temperature_2m: z.number(),
          relative_humidity_2m: z.number(),
          weather_code: z.number(),
          wind_speed_10m: z.number(),
        })
        .optional(),
      daily: z
        .object({
          time: z.array(z.string()),
          temperature_2m_max: z.array(z.number()),
          temperature_2m_min: z.array(z.number()),
          precipitation_probability_max: z.array(z.number().nullable()),
          weather_code: z.array(z.number()),
        })
        .optional(),
    })
    .parse(
      await getJson(
        fetchImpl,
        `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
          '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m' +
          '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code' +
          `&timezone=auto&forecast_days=${days}`,
      ),
    );
  return {
    place: [place.name, place.admin1, place.country].filter(Boolean).join(', '),
    now: data.current
      ? {
          temperature_c: data.current.temperature_2m,
          humidity_percent: data.current.relative_humidity_2m,
          wind_kmh: data.current.wind_speed_10m,
          sky: WeatherCodes[data.current.weather_code] ?? 'unknown',
        }
      : null,
    forecast: (data.daily?.time ?? []).map((day, i) => ({
      date: day,
      min_c: data.daily!.temperature_2m_min[i],
      max_c: data.daily!.temperature_2m_max[i],
      rain_chance_percent: data.daily!.precipitation_probability_max[i],
      sky: WeatherCodes[data.daily!.weather_code[i]!] ?? 'unknown',
    })),
    source: 'Open-Meteo',
  };
}

async function decodeVin(fetchImpl: FetchLike, vin: string): Promise<object> {
  const parsed = z
    .object({ Results: z.array(z.record(z.string(), z.unknown())).max(5) })
    .parse(
      await getJson(
        fetchImpl,
        `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${encodeURIComponent(
          vin,
        )}?format=json`,
      ),
    );
  const r = parsed.Results[0] ?? {};
  const pick = (k: string) =>
    typeof r[k] === 'string' && r[k] ? (r[k] as string).slice(0, 100) : undefined;
  return {
    make: pick('Make'),
    model: pick('Model'),
    year: pick('ModelYear'),
    trim: pick('Trim'),
    body: pick('BodyClass'),
    engine_litres: pick('DisplacementL'),
    cylinders: pick('EngineCylinders'),
    fuel: pick('FuelTypePrimary'),
    drive: pick('DriveType'),
    transmission: pick('TransmissionStyle'),
    plant_country: pick('PlantCountry'),
    note: pick('ErrorText'),
    source: 'NHTSA vPIC',
  };
}

export interface CloudToolContext {
  readonly fetchImpl?: FetchLike;
  readonly now: Date;
  /** Runs a web search through the research pipeline; returns numbered evidence. */
  readonly webSearch: (query: string) => Promise<string>;
  readonly readWebpage: (url: string) => Promise<string>;
}

/** Runs one tool call; always returns text for the model (errors included). */
export async function runCloudTool(
  name: string,
  rawArgs: string,
  ctx: CloudToolContext,
): Promise<string> {
  const fetchImpl = ctx.fetchImpl ?? fetch;
  if (!(CLOUD_TOOL_NAMES as readonly string[]).includes(name)) {
    return JSON.stringify({ error: `Unknown tool ${name}` });
  }
  let json: unknown;
  try {
    json = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return JSON.stringify({ error: 'Arguments were not valid JSON' });
  }
  const tool = name as CloudToolName;
  const parsed = CloudArgs[tool].safeParse(json);
  if (!parsed.success) {
    return JSON.stringify({ error: `Invalid arguments: ${parsed.error.issues[0]?.message ?? ''}` });
  }
  try {
    switch (tool) {
      case 'web_search':
        return await ctx.webSearch((parsed.data as { query: string }).query);
      case 'read_webpage':
        return await ctx.readWebpage((parsed.data as { url: string }).url);
      case 'get_current_datetime':
        return runLocalTool({ name: 'get_current_datetime', args: {} }, ctx.now);
      case 'calculator': {
        const value = calculate((parsed.data as { expression: string }).expression);
        return JSON.stringify({ result: value });
      }
      case 'get_weather': {
        const a = parsed.data as { city: string; days?: number };
        return JSON.stringify(await weather(fetchImpl, a.city, a.days ?? 3));
      }
      case 'convert_units': {
        const a = parsed.data as { value: number; from: string; to: string };
        return JSON.stringify({
          result: round(convertUnits(a.value, a.from, a.to), 4),
          unit: a.to,
        });
      }
      case 'decode_vin':
        return JSON.stringify(await decodeVin(fetchImpl, (parsed.data as { vin: string }).vin));
      case 'fuel_cost': {
        const a = parsed.data as z.infer<(typeof CloudArgs)['fuel_cost']>;
        const litres = a.distance_km / a.km_per_litre;
        return JSON.stringify({ litres: round(litres), cost: round(litres * a.price_per_litre) });
      }
      case 'car_loan':
        return JSON.stringify(carLoan(parsed.data as z.infer<(typeof CloudArgs)['car_loan']>));
    }
  } catch (e) {
    return JSON.stringify({ error: e instanceof Error ? e.message.slice(0, 200) : 'Tool failed' });
  }
}
