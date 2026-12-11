/**
 * OpenRouter (or another OpenAI-compatible API the user points to) behind the same `llm` surface the Anna runtime exposes, so the pipeline does
 * not know which host it runs on. Called straight from the browser with the user's own key.
 */
import { getApi, partOf, type Api } from './key';

/* eslint-disable @typescript-eslint/no-explicit-any */

const OPENROUTER = 'https://openrouter.ai/api/v1';
const IDLE_MS = 300_000; // a reasoning model can be silent for minutes
/** Extra output room for models that must reason first, so the answer itself is not cut off. */
const THINK_TOKENS = 14_000;

class LlmError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
  }
}

/** Maps an OpenRouter error to the codes host/anna.ts understands. PROVIDER_* means "try the next model". */
export function classifyError(status: number, message: string): LlmError {
  const m = message || `HTTP ${status}`;
  if (status === 401) return new LlmError(m, 'KEY_INVALID');
  if (status === 402 || (status === 403 && /limit|credit/i.test(m))) return new LlmError(m, 'CREDITS');
  if (status === 400 && /not a valid model/i.test(m)) return new LlmError(m, 'PROVIDER_ERROR');
  if (status === 429) return new LlmError(m, 'RATE_LIMIT');
  if (status === 408) return new LlmError('request timed out', 'TIMEOUT');
  // 403 also covers models closed to the caller's region; 404 a retired id; 5xx an upstream outage.
  if (status === 403 || status === 404 || status >= 500) return new LlmError(m, 'PROVIDER_ERROR');
  return new LlmError(m, 'BAD_REQUEST');
}

const apiFor = (args: any) => getApi(partOf(args?.metadata?.step ?? ''));

export function buildBody(args: any, stream: boolean, api: Api | null = apiFor(args)) {
  const custom = !!api?.url;
  const thinks = !!api?.thinks;
  return {
    model: api?.model,
    messages: [...(args.systemPrompt ? [{ role: 'system', content: args.systemPrompt }] : []), ...args.messages],
    // Elsewhere we cannot tell whether the model reasons, so leave room (it is only a cap).
    max_tokens: args.maxTokens + (thinks || custom ? THINK_TOKENS : 0),
    ...(args.temperature != null ? { temperature: args.temperature } : {}),
    ...(stream ? { stream: true } : {}),
    ...(custom
      ? stream && { stream_options: { include_usage: true } }
      : {
          // Reasoning is billed as output and can eat the whole max_tokens budget.
          reasoning: thinks ? { effort: 'low' } : { enabled: false },
          usage: { include: true },
        }),
  };
}

function frame(text: string, model: string | undefined, finish: string | undefined, usage: any) {
  return {
    role: 'assistant',
    content: { type: 'text', text },
    model,
    stopReason: finish === 'length' ? 'maxTokens' : 'endTurn',
    usage: { inputTokens: usage?.prompt_tokens, outputTokens: usage?.completion_tokens },
    _meta: { quotaConsumed: usage?.cost ?? 0 }, // USD
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Aborts when nothing has arrived for IDLE_MS. */
function watchdog() {
  const ctl = new AbortController();
  let t: ReturnType<typeof setTimeout>;
  const touch = () => {
    clearTimeout(t);
    t = setTimeout(() => ctl.abort(), IDLE_MS);
  };
  touch();
  return { signal: ctl.signal, touch, done: () => clearTimeout(t), abort: () => ctl.abort() };
}

function asLlmError(e: any): Error {
  if (e instanceof LlmError) return e;
  if (e?.name === 'AbortError') return new LlmError('request timed out', 'TIMEOUT');
  return new LlmError(String(e?.message ?? e), 'NETWORK');
}

/** "OpenAI-compatible" APIs differ in the parameters they take; drops or renames the one complained about. */
export function adaptBody(body: any, complaint: string, maxTokens: number): boolean {
  if (/max_completion_tokens/.test(complaint) && 'max_tokens' in body) {
    body.max_completion_tokens = body.max_tokens;
    delete body.max_tokens;
    return true;
  }
  if (/max_tokens/.test(complaint) && body.max_tokens > maxTokens) {
    body.max_tokens = body.max_tokens > 8192 ? 8192 : maxTokens;
    return true;
  }
  for (const p of ['temperature', 'stream_options']) {
    if (complaint.includes(p) && p in body) {
      delete body[p];
      return true;
    }
  }
  return false;
}

async function post(args: any, stream: boolean, signal: AbortSignal, api = apiFor(args)): Promise<Response> {
  const body: any = buildBody(args, stream, api);
  if (!api?.key && !api?.url) throw new LlmError('no API key', 'KEY_MISSING');
  for (let attempt = 0; ; attempt++) {
    const res = await fetch((api.url || OPENROUTER) + '/chat/completions', {
      method: 'POST',
      headers: { ...(api.key ? { Authorization: `Bearer ${api.key}` } : {}), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (res.ok) return res;
    if (res.status === 429 && attempt < 2) {
      const after = Number(res.headers.get('Retry-After'));
      await sleep(Math.min(15_000, after > 0 ? after * 1000 : 2000 * (attempt + 1)));
      continue;
    }
    const j: any = await res.json().catch(() => null);
    const err = j?.error ?? j;
    const message = String((typeof err === 'string' ? err : (err?.message ?? err?.detail)) ?? '');
    if (api.url && res.status >= 400 && res.status < 500 && adaptBody(body, message, args.maxTokens)) continue;
    throw classifyError(res.status, message);
  }
}

/** Makes one tiny request to a user-entered API. Throws with a message meant for the user. */
export async function testApi(api: Api): Promise<void> {
  let j: any;
  try {
    const args = { messages: [{ role: 'user', content: 'Reply with OK' }], maxTokens: 16 };
    const res = await post(args, false, AbortSignal.timeout(60_000), api);
    j = await res.json().catch(() => null);
    throwIfError(j);
  } catch (e) {
    const err = asLlmError(e) as LlmError;
    if (err.code === 'KEY_INVALID') throw new Error('这个 API 不认填写的 Key，请检查是否复制完整。');
    if (err.code === 'NETWORK') throw new Error('连不上这个 API。请检查地址；如果地址没错，可能是该平台不允许网页直接调用（CORS）。');
    throw new Error(`API 返回错误：${err.message}。请检查地址（通常以 /v1 结尾）和模型 ID。`);
  }
  if (!Array.isArray(j?.choices)) throw new Error('这个地址返回的不是 OpenAI 兼容格式，请检查地址（通常以 /v1 结尾）。');
}

/** Errors can also arrive inside a 200 response or mid-stream. */
function throwIfError(j: any) {
  if (j?.error) throw classifyError(Number(j.error.code) || 500, j.error.message ?? '');
}

function parseReply(j: any) {
  throwIfError(j);
  const c = j?.choices?.[0];
  throwIfError(c);
  return frame(c?.message?.content ?? '', j?.model, c?.finish_reason, j?.usage);
}

export async function complete(args: any) {
  const w = watchdog();
  try {
    const res = await post(args, false, w.signal);
    return parseReply(await res.json());
  } catch (e) {
    throw asLlmError(e);
  } finally {
    w.done();
  }
}

/** Yields the JSON payloads of a server-sent-event body. */
export async function* sse(body: ReadableStream<Uint8Array>, onChunk?: () => void): AsyncGenerator<any> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    onChunk?.();
    buf += done ? dec.decode() + '\n' : dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop()!;
    for (const l of lines) {
      if (!l.startsWith('data:')) continue; // ": OPENROUTER PROCESSING" keep-alives
      const d = l.slice(5).trim();
      if (d === '[DONE]') return;
      if (d) yield JSON.parse(d);
    }
    if (done) return;
  }
}

export async function* stream(args: any) {
  const w = watchdog();
  try {
    const res = await post(args, true, w.signal);
    // Some platforms ignore `stream` and answer in one piece.
    if (/application\/json/i.test(res.headers.get('Content-Type') ?? '')) {
      const f = parseReply(await res.json());
      yield { event: 'model_token', text: f.content.text };
      yield { event: 'complete', ...f };
      return;
    }
    let full = '';
    let model: string | undefined;
    let finish: string | undefined;
    let usage: any;
    for await (const j of sse(res.body!, w.touch)) {
      throwIfError(j);
      model = j.model ?? model;
      usage = j.usage ?? usage;
      const c = j.choices?.[0];
      throwIfError(c);
      finish = c?.finish_reason ?? finish;
      const text = c?.delta?.content;
      if (text) {
        full += text;
        yield { event: 'model_token', text };
      }
    }
    // A dropped connection ends the body early without a finish reason; but not every platform sends one.
    if (!finish && !(full && apiFor(args)?.url)) throw new LlmError('connection closed early', 'NETWORK');
    yield { event: 'complete', ...frame(full, model, finish, usage) };
  } catch (e) {
    throw asLlmError(e);
  } finally {
    w.done();
    w.abort(); // releases the connection if the consumer stopped early
  }
}
