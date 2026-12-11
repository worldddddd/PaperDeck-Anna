/**
 * Thin wrapper over the Anna App runtime SDK.
 *
 * - Inside Anna the SDK is imported at runtime from the host origin (never bundled).
 * - The web build (__WEB__) talks to OpenRouter, or an API of the visitor's choice, with their own key (see web.ts).
 * - Opened standalone (vite dev / plain browser) we fall back to an in-page mock host
 *   so the whole UI can be developed and demoed without spending CU.
 * Every LLM call goes through `complete` / `stream` here so usage is recorded in one place.
 */

import { getApi, getConfig, partOf } from './key';

export interface LlmMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LlmRequest {
  messages: LlmMessage[];
  systemPrompt?: string;
  maxTokens: number;
  temperature?: number;
  modelPreferences?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface LlmResult {
  text: string;
  cu: number;
  model?: string;
  stopReason?: string;
  inTok?: number;
  outTok?: number;
}

export interface CatalogModel {
  modelName: string;
  displayName?: string;
  serviceTypes?: string[];
  isUserPreferred?: boolean;
  isPlatformDefault?: boolean;
  pricing?: Record<string, unknown>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Rt = any;

export class HostError extends Error {
  code?: string;
  details?: any;
  constructor(message: string, code?: string, details?: any) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export interface Host {
  mode: 'anna' | 'mock' | 'web';
  rt: Rt;
  entryPayload: Record<string, unknown>;
  runtimeState: Record<string, unknown>;
  locale: string;
  theme: 'light' | 'dark';
}

let host: Host | null = null;

const SDK_LATEST = '/static/anna-apps/_sdk/latest/index.js';
const SDK_PINNED = /^\/static\/anna-apps\/_sdk\/[\w.-]+\/index\.js(\?v=[0-9a-f]+)?$/;

export async function connectHost(): Promise<Host> {
  if (host) return host;
  if (__WEB__) {
    const { createWebRuntime } = await import('./web');
    host = { mode: 'web', rt: createWebRuntime(), entryPayload: {}, runtimeState: {}, locale: navigator.language, theme: 'light' };
    return host;
  }
  const params = new URLSearchParams(location.search);
  const embedded = window.parent !== window && params.has('wid');
  if (embedded) {
    try {
      const named = params.get('sdk');
      const url = named && SDK_PINNED.test(named) ? named : SDK_LATEST;
      const mod = await import(/* @vite-ignore */ url);
      const rt = await mod.AnnaAppRuntime.connect();
      host = {
        mode: 'anna',
        rt,
        entryPayload: rt.entryPayload || {},
        runtimeState: rt.runtimeState || {},
        locale: rt.locale || navigator.language,
        theme: rt.theme === 'dark' ? 'dark' : 'light',
      };
      return host;
    } catch (e) {
      console.warn('[paperdeck] SDK connect failed, using mock host', e);
    }
  }
  const { createMockRuntime } = await import('./mock');
  const rt = createMockRuntime();
  host = { mode: 'mock', rt, entryPayload: {}, runtimeState: {}, locale: navigator.language, theme: 'light' };
  return host;
}

export function getHost(): Host {
  if (!host) throw new Error('host not connected');
  return host;
}

function wrapErr(e: any): HostError {
  if (e instanceof HostError) return e;
  return new HostError(e?.message || String(e), e?.code, e?.details ?? e?.data);
}

/* ------------------------------ llm ------------------------------- */

/**
 * Model choice. The platform default is not guaranteed to be routable (on staging the
 * default once pointed at a model its upstream had retired), and it is also far more
 * expensive than this task needs. We pick the first available model from a short list
 * of cheap, JSON-reliable, bilingual models and fall back down the list on provider errors.
 * Measured on staging: qwen3.8-flash ≈ 129 CU / M input tokens, 405 CU / M output tokens.
 */
export const MODEL_PREFERENCE = ['qwen3.8-flash', 'openai/gpt-5-mini', 'xiaomi/mimo-v2.5-pro', 'minimax/minimax-m3'];
let models: string[] = [...MODEL_PREFERENCE];
/**
 * The outline decides the talk's argument (which claim each slide makes and in
 * what order) and is a single call, so it goes to a stronger model; the per-slide
 * calls that fill in content stay on the cheap one. Measured on staging: a stronger
 * planner costs ~2.3 CU more per deck; using it for every call costs ~6× as much.
 */
export const PLANNER_MODEL = 'google/gemini-3-flash-preview';
const PLANNER_STEPS = new Set(['outline']);
let plannerOk = true;

/** Web build: the model the visitor picked for this step. Never swapped for another one. */
const chosenModel = (step: string) => (__WEB__ && getApi(partOf(step))?.model) || undefined;

function modelFor(step: string): string | undefined {
  const chosen = chosenModel(step);
  if (chosen) return chosen;
  return PLANNER_STEPS.has(step) && plannerOk ? PLANNER_MODEL : models[0];
}

/** Test hook: use one model for every step (used for model comparisons). */
export function preferModel(name: string) {
  models = [name, ...MODEL_PREFERENCE.filter((m) => m !== name)];
  plannerOk = false;
}
export function currentModel(): string | undefined {
  return models[0];
}

export async function chooseModels(): Promise<void> {
  try {
    const res = await getHost().rt.llm.catalog({});
    const names = new Set<string>((res?.models ?? []).filter((m: CatalogModel) => (m.serviceTypes ?? []).includes('text')).map((m: CatalogModel) => m.modelName));
    if (names.size) {
      const avail = MODEL_PREFERENCE.filter((m) => names.has(m));
      models = avail.length ? avail : [];
    }
  } catch {
    /* keep defaults */
  }
}

function withModel(req: LlmRequest, step: string) {
  const m = modelFor(step);
  return {
    ...req,
    thinking: false,
    ...(m ? { modelPreferences: { hints: [{ name: m }] } } : {}),
    metadata: { app: 'paperdeck', step, ...(req.metadata || {}) },
  };
}

function isProviderError(e: HostError) {
  return /PROVIDER|MODEL_UNAVAILABLE|-32003|-32110/i.test(String(e.code)) || /upstream LLM call failed|no longer available|model not found/i.test(e.message);
}

/** Notes which step failed, and stops the model fallback when the visitor picked the model. */
function stepError(e: unknown, step: string): HostError {
  const err = wrapErr(e);
  if (!__WEB__) return err;
  const chosen = chosenModel(step);
  const code = chosen && isProviderError(err) ? 'CHOSEN_MODEL' : err.code;
  return new HostError(err.message, code, { ...err.details, step, model: chosen });
}

export type UsageSink = (step: string, r: LlmResult) => void;
let usageSink: UsageSink = () => {};
export function onUsage(fn: UsageSink) {
  usageSink = fn;
}

function plannerDown() {
  plannerOk = false;
}

function toResult(res: any): LlmResult {
  const meta = res?._meta || {};
  const content = res?.content;
  const text = typeof content === 'string' ? content : content?.text ?? '';
  return {
    text,
    cu: Number(meta.quotaConsumed ?? 0) || 0,
    model: res?.model,
    stopReason: res?.stopReason,
    inTok: res?.usage?.inputTokens,
    outTok: res?.usage?.outputTokens,
  };
}

export async function complete(step: string, req: LlmRequest, attempt = 0): Promise<LlmResult> {
  const h = getHost();
  try {
    const res = await h.rt.llm.complete(withModel(req, step), { timeoutMs: 120000 });
    const r = toResult(res);
    usageSink(step, r);
    return r;
  } catch (e) {
    const err = stepError(e, step);
    if (isProviderError(err) && PLANNER_STEPS.has(step) && plannerOk) {
      plannerDown();
      return complete(step, req, attempt);
    }
    if (isProviderError(err) && attempt < 2 && models.length > 1) {
      models.shift();
      return complete(step, req, attempt + 1);
    }
    throw err;
  }
}

/** Streams tokens to `onText`; falls back to complete() on hosts without llm.stream. */
export async function stream(step: string, req: LlmRequest, onText: (delta: string, full: string) => void, attempt = 0): Promise<LlmResult> {
  const h = getHost();
  const args = withModel(req, step);
  let full = '';
  try {
    const s = h.rt.llm.stream(args);
    for await (const ev of s) {
      if (!ev || typeof ev !== 'object') continue;
      if (ev.event === 'model_token' && ev.text) {
        full += ev.text;
        onText(ev.text, full);
      } else if (ev.event === 'complete') {
        const r = toResult(ev);
        if (!r.text || (ev._meta && ev._meta.textOmitted)) r.text = full;
        usageSink(step, r);
        return r;
      } else if (ev.event === 'error') {
        throw new HostError(ev.message || 'llm.stream failed', ev.code, ev);
      }
    }
    throw new HostError('stream ended without a complete frame', 'stream_closed');
  } catch (e: any) {
    const err = stepError(e, step);
    if (isProviderError(err) && !full && PLANNER_STEPS.has(step) && plannerOk) {
      plannerDown();
      return stream(step, req, onText, attempt);
    }
    if (isProviderError(err) && !full && attempt < 2 && models.length > 1) {
      models.shift();
      return stream(step, req, onText, attempt + 1);
    }
    if ((err.code === '-32601' || /method not found/i.test(err.message)) && !full) {
      const r = await complete(step, req);
      onText(r.text, r.text);
      return r;
    }
    throw err;
  }
}

export async function catalog(): Promise<{ models: CatalogModel[]; remainingCU?: number }> {
  try {
    const res = await getHost().rt.llm.catalog({});
    return { models: res?.models ?? [], remainingCU: res?.quota?.remainingCU ?? res?.quota?.remaining_cu };
  } catch {
    return { models: [] };
  }
}

/** Human-readable message for quota / grant errors. */
export function describeError(e: unknown): string {
  const err = wrapErr(e);
  const d = err.details || {};
  const code = String(err.code || '');
  if (__WEB__) {
    if (code === 'KEY_MISSING') return '还没有填写 API Key，请点右上角设置。';
    const whose = getConfig()?.split && d.step ? (partOf(d.step) === 'outline' ? '大纲的' : '正文的') : '';
    if (code === 'CHOSEN_MODEL') return `${whose}模型 ${d.model} 暂时不可用（可能是地区限制），请点右上角换一个。`;
    if (code === 'KEY_INVALID') return whose + 'API Key 无效或已停用，请点右上角重新填写。';
    if (code === 'CREDITS') return whose + 'API 额度不足：请充值，或调高这个 Key 的消费上限后重试。';
    if (code === 'RATE_LIMIT') return '请求太频繁，被 API 平台限流了，请稍等再试。';
    if (code === 'NETWORK') return '连不上 API，请检查网络后重试。';
  }
  if (/QUOTA|quota_exceeded|-32102/i.test(code) || /quota/i.test(err.message)) {
    const need = d.requiredCu ?? d.required_cu;
    const left = d.remainingCu ?? d.remaining_cu;
    return `额度不足${need != null ? `：本次需要约 ${need} CU` : ''}${left != null ? `，剩余 ${left} CU` : ''}。可以减少页数或稍后再试。`;
  }
  if (/NOT_GRANTED|not_granted/i.test(code)) return '还没有授权 PaperDeck 使用 AI 能力，请在弹出的授权提示中允许后重试。';
  if (/timed out/i.test(err.message)) return '模型响应超时，请重试。';
  return err.message || '未知错误';
}

/* ---------------------------- storage ----------------------------- */

export async function storageGet<T>(key: string): Promise<T | undefined> {
  try {
    const res = await getHost().rt.storage.get({ key });
    if (res && res.exists === false) return undefined;
    return (res?.value ?? undefined) as T | undefined;
  } catch (e: any) {
    if (e?.code === 'not_found') return undefined;
    throw wrapErr(e);
  }
}

export async function storageSet(key: string, value: unknown): Promise<void> {
  try {
    await getHost().rt.storage.set({ key, value });
  } catch (e) {
    throw wrapErr(e);
  }
}

export async function storageDelete(key: string): Promise<void> {
  try {
    await getHost().rt.storage.delete({ key });
  } catch {
    /* ignore */
  }
}

/* ----------------------------- files ------------------------------ */

/**
 * Hand a generated file to the user. Preferred path: files.* two-phase upload then
 * host-mediated download (the host page shows the save dialog). Fallbacks cover hosts
 * where the presigned PUT is blocked by the iframe CSP.
 */
export async function saveFile(path: string, filename: string, bytes: Uint8Array, contentType: string): Promise<'host' | 'link' | 'blob'> {
  const h = getHost();
  if (h.mode === 'anna') {
    try {
      const init = await h.rt.files.upload_init({ path, content_type: contentType, size: bytes.byteLength });
      const headers: Record<string, string> = { 'Content-Type': contentType, ...(init.headers || {}) };
      const put = await fetch(init.put_url, { method: 'PUT', headers, body: bytes as unknown as BodyInit });
      if (!put.ok) throw new Error(`PUT ${put.status}`);
      const etag = put.headers.get('ETag')?.replace(/"/g, '') || undefined;
      await h.rt.files.upload_finalize({ path, ...(etag ? { etag } : {}), size_bytes: bytes.byteLength });
      await h.rt.files.download({ path, filename });
      return 'host';
    } catch (e) {
      console.warn('[paperdeck] files.* path failed, trying upload.inline', e);
    }
    try {
      const b64 = bytesToB64(bytes);
      const up = await h.rt.upload.inline({ filename, mime_type: contentType, content_b64: b64, purpose: 'user_artifact' });
      if (up?.download_url) {
        const a = document.createElement('a');
        a.href = up.download_url;
        a.target = '_blank';
        a.rel = 'noopener';
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return 'link';
      }
    } catch (e) {
      console.warn('[paperdeck] upload.inline failed, falling back to blob link', e);
    }
  }
  const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: contentType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return 'blob';
}

function bytesToB64(bytes: Uint8Array): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

/* ----------------------------- window ----------------------------- */

export function setWindowTitle(title: string) {
  const h = host;
  if (h?.mode === 'anna') h.rt.window?.set_title?.({ title }).catch?.(() => {});
}

export function onEntryPayload(fn: (p: Record<string, unknown>) => void) {
  const h = host;
  if (h?.mode === 'anna') h.rt.on?.('entry_payload', (p: any) => fn(p || {}));
}
