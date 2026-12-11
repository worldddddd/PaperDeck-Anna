import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { testApi, adaptBody, buildBody, classifyError, complete, sse, stream } from '../src/host/openrouter';
import { renderSlide } from '../src/layouts';
import { apiUrl, clearConfig, listModels, getApi, setConfig, verifyModel } from '../src/host/key';
import type { Deck } from '../src/schema/deck';

const args = { systemPrompt: 'sys', messages: [{ role: 'user', content: 'hi' }], maxTokens: 50, temperature: 0.3 };

const useKey = (key: string) => setConfig({ split: false, body: { key, model: 'a/b' }, outline: { key, model: 'a/b' } }, false);

function bodyOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      chunks.forEach((x) => c.enqueue(enc.encode(x)));
      c.close();
    },
  });
}

async function collect(it: AsyncIterable<any>) {
  const out: any[] = [];
  for await (const x of it) out.push(x);
  return out;
}

afterEach(() => {
  clearConfig();
  vi.unstubAllGlobals();
});

describe('OpenRouter adapter', () => {
  it('translates a pipeline request, with reasoning off', () => {
    const api = { key: 'k', model: 'a/b' };
    expect(buildBody(args, false, api)).toMatchObject({ model: 'a/b', max_tokens: 50, temperature: 0.3, reasoning: { enabled: false }, messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }] });
    expect(buildBody(args, true, api)).toMatchObject({ model: 'a/b', stream: true });
  });

  it('separates account problems from model outages', () => {
    expect(classifyError(401, '').code).toBe('KEY_INVALID');
    expect(classifyError(402, '').code).toBe('CREDITS');
    expect(classifyError(403, 'Key limit exceeded').code).toBe('CREDITS');
    expect(classifyError(403, 'This model is not available in your region').code).toBe('PROVIDER_ERROR');
    expect(classifyError(503, '').code).toBe('PROVIDER_ERROR');
    expect(classifyError(400, 'bad').code).toBe('BAD_REQUEST');
  });

  it('reads SSE across chunk boundaries, inside multi-byte characters, past comments', async () => {
    const raw = new TextEncoder().encode(': OPENROUTER PROCESSING\n\ndata: {"a":"论文"}\r\n\r\ndata: {"a":2}\n\ndata: [DONE]\n\n');
    for (let cut = 1; cut < raw.length; cut++) {
      const s = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(raw.slice(0, cut));
          c.enqueue(raw.slice(cut));
          c.close();
        },
      });
      expect(await collect(sse(s))).toEqual([{ a: '论文' }, { a: 2 }]);
    }
  });

  it('sends the outline and the slides to their own key and model when split', async () => {
    const outline = { key: 'sk-outline', model: 'google/gemini-3.8-flash', thinks: true };
    const body = { key: 'sk-body', model: 'a/b' };
    const sent: any[] = [];
    vi.stubGlobal('fetch', async (_: string, o: any) => {
      sent.push([o.headers.Authorization, JSON.parse(o.body)]);
      return Response.json({ choices: [{ message: { content: 'x' }, finish_reason: 'stop' }] });
    });
    const steps = ['outline', 'slide', 'wrapup', 'repair'];
    setConfig({ split: true, body, outline }, false);
    for (const step of steps) await complete({ ...args, metadata: { step } });
    expect(sent.map((s) => s[0])).toEqual(['Bearer sk-outline', 'Bearer sk-body', 'Bearer sk-body', 'Bearer sk-body']);
    // a model that must reason gets room for it, at low effort
    expect(sent[0][1]).toMatchObject({ max_tokens: 14050, reasoning: { effort: 'low' } });
    expect(sent[1][1]).toMatchObject({ max_tokens: 50, reasoning: { enabled: false } });
    setConfig({ split: false, body, outline }, false);
    expect(getApi('outline')).toEqual(body);
  });

  it('looks models up before saving', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ data: [{ id: 'a/b', pricing: { prompt: '0.1', completion: '0.2' }, reasoning: { mandatory: true } }] }));
    expect(await verifyModel('a/b')).toEqual({ thinks: true, price: [0.1, 0.2] });
    await expect(verifyModel('a/c')).rejects.toThrow('没有模型 a/c');
  });

  it('lists the text models a platform offers', async () => {
    const auth: any[] = [];
    const reply = (body: unknown, status = 200) =>
      vi.stubGlobal('fetch', async (url: string, o: any) => {
        auth.push([url, o.headers.Authorization]);
        return Response.json(body, { status });
      });
    reply({ data: [{ id: 'b/text', pricing: { prompt: '0.1', completion: '0.2' }, architecture: { output_modalities: ['text'] } }, { id: 'a/pic', architecture: { output_modalities: ['image'] } }, { id: 'b/text:batch' }] });
    expect(await listModels('', 'sk')).toEqual([{ id: 'b/text', price: [0.1, 0.2] }]);
    reply({ data: [{ id: 'z' }, { id: 'a' }, { id: 'text-embedding-3' }] });
    expect((await listModels('https://x.y/v1', 'sk')).map((m) => m.id)).toEqual(['a', 'z']);
    expect(auth).toEqual([['https://openrouter.ai/api/v1/models', undefined], ['https://x.y/v1/models', 'Bearer sk']]);
    reply({}, 404);
    await expect(listModels('https://x.y/v1', '')).rejects.toThrow('直接填写');
    reply({}, 401);
    await expect(listModels('https://x.y/v1', '')).rejects.toThrow('API Key');
  });

  it('cleans up a typed API address', () => {
    expect(apiUrl(' ')).toBe('');
    expect(apiUrl('https://openrouter.ai/api/v1')).toBe('');
    expect(apiUrl('api.example.com/v1/chat/completions/')).toBe('https://api.example.com/v1');
    expect(apiUrl('localhost:11434/v1/')).toBe('http://localhost:11434/v1');
    for (const bad of ['ftp://x.com', 'not a url', 'https://u:p@x.com', 'javascript://x']) expect(() => apiUrl(bad)).toThrow('地址不对');
  });

  it('talks plain OpenAI to a custom address', async () => {
    const sent: any[] = [];
    vi.stubGlobal('fetch', async (url: string, o: any) => {
      const body = JSON.parse(o.body);
      sent.push({ url, auth: o.headers.Authorization, body });
      if (body.max_tokens) return Response.json({ error: { message: "Use 'max_completion_tokens' instead." } }, { status: 400 });
      return Response.json({ choices: [{ message: { content: 'x' }, finish_reason: 'stop' }] });
    });
    const api = { url: 'http://localhost:1/v1', key: '', model: 'my-model' };
    await testApi(api);
    expect(sent[1]).toMatchObject({ url: 'http://localhost:1/v1/chat/completions', auth: undefined, body: { model: 'my-model', max_completion_tokens: 14016 } });
    for (const k of ['reasoning', 'usage', 'max_tokens']) expect(sent[1].body).not.toHaveProperty(k);
    expect(buildBody(args, true, api)).toMatchObject({ stream_options: { include_usage: true } });
    expect(adaptBody({ max_tokens: 5 }, 'nope', 5)).toBe(false);
  });

  it('reads custom platforms that send no finish reason, or no stream at all', async () => {
    const api = { url: 'https://a.b/v1', key: 'k', model: 'm' };
    setConfig({ split: false, body: api, outline: api }, false);
    vi.stubGlobal('fetch', async () => new Response(bodyOf('data: {"choices":[{"delta":{"content":"a"}}]}\n\ndata: [DONE]\n\n')));
    expect((await collect(stream(args))).at(-1)).toMatchObject({ event: 'complete', content: { text: 'a' } });
    vi.stubGlobal('fetch', async () => Response.json({ choices: [{ message: { content: 'b' }, finish_reason: 'stop' }] }));
    expect((await collect(stream(args))).map((e) => e.event)).toEqual(['model_token', 'complete']);
  });

  it('explains what is wrong with a custom address', async () => {
    const api = { url: 'https://a.b/v1', key: 'k', model: 'm' };
    const reply = (r: () => Response) => vi.stubGlobal('fetch', async () => r());
    reply(() => Response.json({}, { status: 401 }));
    await expect(testApi(api)).rejects.toThrow('不认填写的 Key');
    reply(() => new Response('<html>'));
    await expect(testApi(api)).rejects.toThrow('不是 OpenAI 兼容格式');
    reply(() => { throw new TypeError('Failed to fetch'); });
    await expect(testApi(api)).rejects.toThrow('CORS');
  });

  it('refuses to call without a key', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    await expect(complete(args)).rejects.toMatchObject({ code: 'KEY_MISSING' });
    expect(f).not.toHaveBeenCalled();
  });

  it('returns text, token counts and cost, and flags truncation', async () => {
    useKey('sk-test');
    vi.stubGlobal('fetch', async () => Response.json({ model: 'm', choices: [{ message: { content: 'x' }, finish_reason: 'length' }], usage: { prompt_tokens: 3, completion_tokens: 4, cost: 0.002 } }));
    expect(await complete(args)).toMatchObject({ content: { text: 'x' }, stopReason: 'maxTokens', usage: { inputTokens: 3, outputTokens: 4 }, _meta: { quotaConsumed: 0.002 } });
  });

  it('streams tokens, then a complete frame', async () => {
    useKey('sk-test');
    vi.stubGlobal('fetch', async () => new Response(bodyOf('data: {"choices":[{"delta":{"content":"a"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"b"},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"cost":0.1}}\n\ndata: [DONE]\n\n')));
    const ev = await collect(stream(args));
    expect(ev.map((e) => e.event)).toEqual(['model_token', 'model_token', 'complete']);
    expect(ev[2]).toMatchObject({ content: { text: 'ab' }, _meta: { quotaConsumed: 0.1 } });
  });

  it('reports errors sent inside a 200 and connections cut short', async () => {
    useKey('sk-test');
    vi.stubGlobal('fetch', async () => new Response(bodyOf('data: {"error":{"code":502,"message":"upstream"}}\n\n')));
    await expect(collect(stream(args))).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    vi.stubGlobal('fetch', async () => new Response(bodyOf('data: {"choices":[{"delta":{"content":"a"}}]}\n\n')));
    await expect(collect(stream(args))).rejects.toMatchObject({ code: 'NETWORK' });
  });
});

describe('web example deck', () => {
  const deck = JSON.parse(readFileSync('src/example/llama-zh.json', 'utf8')) as Deck;
  it('is complete and every slide fits', () => {
    deck.slides.forEach((s, i) => {
      expect(s.status).toBe('ready');
      expect(s.content).toBeTruthy();
      expect(renderSlide(deck, s, i + 1).overflow, `slide ${i + 1}`).toBe(false);
    });
  });
});
