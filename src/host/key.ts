/**
 * The user's own API settings (web build only): address + key + model, either one set for the
 * whole deck or separate sets for the outline and the slides.
 * Default: sessionStorage, gone when the tab closes. "Remember" moves it to localStorage.
 * A key is only ever sent to the address it was entered for.
 */
const NAME = 'paperdeck:openrouter-key';

export interface ModelInfo {
  /** The model cannot answer without reasoning first. */
  thinks?: boolean;
  /** USD per token: input, output. */
  price?: [number, number];
}
export interface Api extends ModelInfo {
  key: string;
  /** Base URL of an OpenAI-compatible API; empty = OpenRouter. */
  url?: string;
  /** Model id. */
  model: string;
}
export interface ApiConfig {
  split: boolean;
  /** Used for everything, unless `split`. */
  body: Api;
  /** Used for the outline when `split`. */
  outline: Api;
}
export type Part = 'outline' | 'body';
export const partOf = (step: string): Part => (step === 'outline' ? 'outline' : 'body');

let memory: ApiConfig | null = null; // storage can be blocked (private mode, strict settings)

const each = (fn: (s: Storage) => void) => {
  for (const get of [() => sessionStorage, () => localStorage]) {
    try {
      fn(get());
    } catch {
      /* storage blocked, or not our JSON */
    }
  }
};

export function getConfig(): ApiConfig | null {
  if (!memory) {
    each((s) => {
      const c = JSON.parse(s.getItem(NAME) ?? 'null');
      if (!memory && c?.body?.model && c.outline?.model) memory = c;
    });
  }
  return memory;
}

/** The key and model to use for one part of the deck. */
export function getApi(part: Part): Api | null {
  const c = getConfig();
  return c && (part === 'outline' && c.split ? c.outline : c.body);
}

export function isRemembered(): boolean {
  try {
    return localStorage.getItem(NAME) != null;
  } catch {
    return false;
  }
}

export function setConfig(config: ApiConfig, remember: boolean) {
  clearConfig();
  memory = config;
  try {
    (remember ? localStorage : sessionStorage).setItem(NAME, JSON.stringify(config));
  } catch {
    /* kept in memory for this page */
  }
}

export function clearConfig() {
  memory = null;
  each((s) => s.removeItem(NAME));
}

export const maskKey = (k: string) => '…' + k.slice(-4);

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** Cleans up a typed API address; '' means OpenRouter. Throws with a message meant for the user. */
export function apiUrl(input: string): string {
  const typed = input.trim();
  if (!typed) return '';
  let u: URL | null = null;
  try {
    u = new URL(typed.includes('://') ? typed : (/^(localhost|127\.)/.test(typed) ? 'http://' : 'https://') + typed);
  } catch {
    /* reported below */
  }
  if (!u || !/^https?:$/.test(u.protocol) || u.username) throw new Error('API 地址不对，应该类似 https://api.example.com/v1。');
  if (u.hostname === 'openrouter.ai') return '';
  if (u.protocol === 'http:' && globalThis.location?.protocol === 'https:' && !LOCAL.test(u.hostname)) throw new Error('浏览器不允许 https 网页访问 http 地址，请改用 https 地址。');
  return u.origin + u.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

async function ask(path: string, what: string, headers?: Record<string, string>): Promise<Response> {
  let res: Response;
  try {
    res = await fetch('https://openrouter.ai/api/v1/' + path, { headers });
  } catch {
    throw new Error('连不上 OpenRouter，请检查网络后重试。');
  }
  if (!res.ok && res.status !== 401 && res.status !== 403) throw new Error(`OpenRouter 暂时无法验证${what}（${res.status}），请稍后再试。`);
  return res;
}

/** Asks OpenRouter whether the key works. Throws with a message meant for the user. */
export async function verifyKey(key: string): Promise<void> {
  const res = await ask('key', ' Key', { Authorization: `Bearer ${key}` });
  if (!res.ok) throw new Error('OpenRouter 不认这个 Key，请检查是否复制完整、有没有被停用。');
}

/** Looks the model up in OpenRouter's public list. Throws with a message meant for the user. */
export async function verifyModel(id: string): Promise<ModelInfo> {
  const res = await ask('models', '模型');
  if (!res.ok) throw new Error('OpenRouter 暂时无法验证模型，请稍后再试。');
  const list = (await res.json().catch(() => null))?.data;
  const m = Array.isArray(list) ? list.find((x) => x.id === id) : null;
  if (!m) throw new Error(`OpenRouter 上没有模型 ${id}，可以点「获取模型列表」挑一个。`);
  const price = priceOf(m);
  return { thinks: !!m.reasoning?.mandatory, ...(price ? { price } : {}) };
}

function priceOf(m: { pricing?: { prompt?: string; completion?: string } }): [number, number] | undefined {
  const price: [number, number] = [Number(m.pricing?.prompt), Number(m.pricing?.completion)];
  return price.every((p) => p >= 0) ? price : undefined;
}

export interface ModelOption {
  id: string;
  price?: [number, number];
}

/** Names of models that do not write text, on platforms that do not say so. */
const NOT_TEXT = /embed|whisper|\btts\b|dall-e|moderation|rerank|transcribe/i;

/** The text models a platform offers ('' = OpenRouter). Throws with a message meant for the user. */
export async function listModels(url: string, key: string): Promise<ModelOption[]> {
  const none = new Error('没有获取到模型列表，请直接填写模型 ID。');
  let res: Response;
  try {
    // OpenRouter's list is public, so the key stays out of it.
    res = await fetch(`${url || 'https://openrouter.ai/api/v1'}/models`, { headers: url && key ? { Authorization: `Bearer ${key}` } : {} });
  } catch {
    throw none;
  }
  if (res.status === 401 || res.status === 403) throw new Error('这个平台要先填对 API Key 才能获取模型列表。');
  const j = res.ok ? await res.json().catch(() => null) : null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw: any[] = [j?.data, j?.models, j].find(Array.isArray) ?? [];
  const list = raw
    .map((m) => ({ ...m, id: typeof m === 'string' ? m : (m?.id ?? m?.name) }))
    .filter((m) => typeof m.id === 'string' && !m.id.endsWith(':batch'))
    .filter((m) => (m.architecture?.output_modalities ? m.architecture.output_modalities.includes('text') : !NOT_TEXT.test(m.id)))
    .map((m) => ({ id: m.id as string, price: url ? undefined : priceOf(m) }))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!list.length) throw none;
  return list;
}
