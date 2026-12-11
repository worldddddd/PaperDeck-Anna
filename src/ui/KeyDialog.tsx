import { useEffect, useRef, useState } from 'preact/hooks';
import { testApi } from '../host/openrouter';
import { apiUrl, clearConfig, getConfig, isRemembered, listModels, maskKey, setConfig, verifyKey, verifyModel, type Api, type Part } from '../host/key';
import { ModelField } from './ModelField';
import { closeKeyDialog, toast } from '../store/app';

interface Draft {
  url: string; // empty for OpenRouter
  savedUrl: string;
  key: string; // newly typed; empty keeps `saved`
  saved: string;
  model: string;
}

const urlOf = (d: Draft): string | null => {
  try {
    return apiUrl(d.url);
  } catch {
    return null; // not a valid address (yet)
  }
};
/** A saved key is only reused for the address it was saved for. */
const savedKey = (d: Draft) => (urlOf(d) === d.savedUrl ? d.saved : '');

function draftOf(api: Api | undefined): Draft {
  const url = api?.url ?? '';
  return { url, savedUrl: url, key: '', saved: api?.key ?? '', model: api?.model ?? '' };
}

function ApiFields({ kind, draft, onChange, autoFocus }: { kind: Part | 'all'; draft: Draft; onChange: (d: Draft) => void; autoFocus?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, []);
  const set = (p: Partial<Draft>) => onChange({ ...draft, ...p });
  const custom = urlOf(draft) !== '';
  const saved = savedKey(draft);
  return (
    <fieldset class="api-fields">
      {kind !== 'all' && <legend>{kind === 'outline' ? '大纲' : '正文'}</legend>}
      <label>
        <span class="small muted">API 地址</span>
        <input class="full" type="text" inputmode="url" autocomplete="off" spellcheck={false} placeholder="https://openrouter.ai/api/v1" value={draft.url} onInput={(e) => set({ url: (e.target as HTMLInputElement).value })} />
      </label>
      {custom && <p class="muted small">需要兼容 OpenAI 格式，并允许网页直接调用。</p>}
      <label>
        <span class="small muted">API Key</span>
        <input ref={input} class="full" type="password" autocomplete="off" spellcheck={false} placeholder={saved ? `已保存 ${maskKey(saved)}` : custom ? 'sk-…' : 'sk-or-…'} value={draft.key} onInput={(e) => set({ key: (e.target as HTMLInputElement).value })} />
      </label>
      <ModelField value={draft.model} onChange={(model) => set({ model })} source={urlOf(draft)} load={() => listModels(urlOf(draft) ?? '', draft.key.trim() || saved)} />
    </fieldset>
  );
}

/** Web build: the visitor's own API address(es), key(s) and models. */
export function KeyDialog() {
  const current = getConfig();
  const [split, setSplit] = useState(!!current?.split);
  const [drafts, setDrafts] = useState({ outline: draftOf(current?.outline), body: draftOf(current?.body) });
  const [remember, setRemember] = useState(isRemembered());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeKeyDialog(false);
    window.addEventListener('keydown', onKey);
    return () => {
      alive.current = false;
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const read = async (part: Part): Promise<Api> => {
    const d = drafts[part];
    const at = !split ? '' : part === 'outline' ? '大纲：' : '正文：';
    try {
      const url = apiUrl(d.url);
      const key = d.key.trim() || savedKey(d);
      if (!key && !url) throw new Error('请先粘贴 API Key。');
      const model = d.model.trim();
      if (!model) throw new Error('请填写模型 ID。');
      if (url) {
        const api = { url, key, model };
        await testApi(api);
        return api;
      }
      await verifyKey(key);
      return { key, model, ...(await verifyModel(model)) };
    } catch (e) {
      throw new Error(at + (e as Error).message);
    }
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const body = await read('body');
      const outline = split ? await read('outline') : body;
      if (!alive.current) return; // dismissed while checking
      setConfig({ split, body, outline }, remember);
      closeKeyDialog(true);
      toast('API 设置可用，已保存', 'ok');
    } catch (e) {
      if (!alive.current) return;
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const toggle = (on: boolean) => {
    if (on === split) return;
    // Start the outline from what is already filled in, so only the differences need typing.
    if (on) setDrafts({ ...drafts, outline: { ...drafts.body } });
    setSplit(on);
    setError('');
  };

  return (
    <div class="modal-bg">
      <div class="modal key-dialog" role="dialog" aria-modal="true" aria-labelledby="key-title">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) save();
          }}
        >
          <h2 id="key-title">设置 API</h2>
          <p class="muted">
            生成内容要调用模型。
          </p>
          <div class="seg" role="group" aria-label="大纲和正文的 API">
            <button type="button" class={split ? '' : 'on'} aria-pressed={!split} onClick={() => toggle(false)}>
              大纲和正文用同一个
            </button>
            <button type="button" class={split ? 'on' : ''} aria-pressed={split} onClick={() => toggle(true)}>
              分开填
            </button>
          </div>
          {split && <ApiFields key="outline" kind="outline" draft={drafts.outline} onChange={(outline) => setDrafts({ ...drafts, outline })} />}
          <ApiFields key="body" kind={split ? 'body' : 'all'} draft={drafts.body} onChange={(body) => setDrafts({ ...drafts, body })} autoFocus />
          <label class="check">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember((e.target as HTMLInputElement).checked)} />
            在这台电脑上记住（公用电脑请不要勾选）
          </label>
          <p class="muted small">不勾选：关闭标签页后api记录就会清除。</p>
          <div class="key-foot">
          {error && (
            <div class="alert error" role="alert">
              {error}
            </div>
          )}
          <div class="row gap">
            {current && (
              <button
                type="button"
                class="btn ghost"
                onClick={() => {
                  clearConfig();
                  closeKeyDialog(false);
                  toast('API Key 已从这台电脑清除');
                }}
              >
                清除 Key
              </button>
            )}
            <div class="grow" />
            <button type="button" class="btn ghost" onClick={() => closeKeyDialog(false)}>
              取消
            </button>
            <button class="btn primary" disabled={busy}>
              {busy ? '正在验证' : '验证并保存'}
            </button>
          </div>
          </div>
        </form>
      </div>
    </div>
  );
}
