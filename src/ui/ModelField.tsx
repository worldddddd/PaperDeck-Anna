import { useState } from 'preact/hooks';
import type { ModelOption } from '../host/key';

const MAX_SHOWN = 60;
const perMillion = (p: number) => '$' + Number((p * 1e6).toPrecision(2));

interface Props {
  value: string;
  onChange: (id: string) => void;
  /** Fetches the models on offer. */
  load: () => Promise<ModelOption[]>;
  /** Identifies the platform: a list is dropped when this changes. */
  source: string | null;
}

/** Model id: typed freely, or picked from the list the platform offers. */
export function ModelField({ value, onChange, load, source }: Props) {
  const [list, setList] = useState<{ source: string | null; items: ModelOption[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const items = list && list.source === source ? list.items : null;
  const words = value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // A complete id means a choice was made already: offer everything again instead of just that one.
  const exact = items?.some((m) => m.id === value.trim());
  const found = items?.filter((m) => exact || words.every((w) => m.id.toLowerCase().includes(w))) ?? [];
  const shown = found.slice(0, MAX_SHOWN);
  const visible = open && !!items;

  const fetchList = async () => {
    setBusy(true);
    setError('');
    try {
      setList({ source, items: await load() });
      setActive(-1);
      setOpen(true);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
    setError('');
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && visible) {
      e.stopPropagation(); // close the list, not the dialog
      setOpen(false);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items) {
      e.preventDefault();
      setOpen(true);
      const next = Math.max(0, Math.min(shown.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
      setActive(next);
      document.getElementById(`model-option-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && visible && shown[active]) {
      e.preventDefault();
      pick(shown[active].id);
    }
  };

  return (
    <div>
      <label>
        <span class="small muted">模型</span>
        <input
          class="full model-id"
          type="text"
          role="combobox"
          aria-expanded={visible}
          autocomplete="off"
          spellcheck={false}
          placeholder={items ? '输入关键词筛选，或直接填模型 ID' : '模型 ID'}
          value={value}
          onInput={(e) => {
            onChange((e.target as HTMLInputElement).value);
            setActive(-1);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
      </label>
      {visible && (
        // preventDefault keeps the focus in the input, so that clicking does not close the list first
        <div class="model-list" role="listbox" onMouseDown={(e) => e.preventDefault()}>
          {shown.map((m, i) => (
            <div id={`model-option-${i}`} role="option" aria-selected={m.id === value.trim()} class={`model-option${i === active ? ' active' : ''}`} onClick={() => pick(m.id)}>
              <span>{m.id}</span>
              {m.price && <span class="muted num" title="每百万 tokens 的价格：输入 / 输出">{`${perMillion(m.price[0])} / ${perMillion(m.price[1])}`}</span>}
            </div>
          ))}
          {found.length > shown.length && <p class="muted small">还有 {found.length - shown.length} 个，继续输入来筛选</p>}
          {!found.length && <p class="muted small">列表里没有匹配的模型</p>}
        </div>
      )}
      <button type="button" class="btn ghost small model-fetch" disabled={busy || source == null} onClick={fetchList}>
        {busy ? '正在获取' : items ? '刷新模型列表' : '获取模型列表'}
      </button>
      {error && (
        <p class="small model-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
