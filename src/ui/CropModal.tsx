import { useEffect, useRef, useState } from 'preact/hooks';
import { renderPage } from '../pdf/browser';
import { Icon } from './icons';
import { getPdf, getState, recrop, toast } from '../store/app';

/** Manual fallback when automatic figure detection is off: drag a box on the PDF page. */
export function CropModal({ figId, onClose }: { figId: string; onClose: () => void }) {
  const fig = getState().deck?.figures.find((f) => f.id === figId);
  const pdf = getPdf();
  const [page, setPage] = useState(fig?.page ?? 1);
  const [img, setImg] = useState<{ src: string; w: number; h: number; scale: number } | null>(null);
  const [box, setBox] = useState<[number, number, number, number] | null>(fig && fig.page === page && fig.bbox ? fig.bbox : null);
  const [saving, setSaving] = useState(false);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pdf) return;
    let alive = true;
    renderPage(pdf, page, 1.5).then((c) => alive && setImg({ src: c.toDataURL('image/png'), w: c.width, h: c.height, scale: 1.5 }));
    return () => {
      alive = false;
    };
  }, [page]);

  if (!fig || !pdf) return null;
  const n = pdf.numPages;
  const toPt = (e: MouseEvent): [number, number] => {
    const r = wrap.current!.getBoundingClientRect();
    const k = img ? img.w / img.scale / r.width : 1; // displayed px → PDF pt
    return [Math.max(0, (e.clientX - r.left) * k), Math.max(0, (e.clientY - r.top) * k)];
  };
  const pct = (b: [number, number, number, number]) => {
    const W = img ? img.w / img.scale : 1;
    const H = img ? img.h / img.scale : 1;
    return { left: `${(b[0] / W) * 100}%`, top: `${(b[1] / H) * 100}%`, width: `${((b[2] - b[0]) / W) * 100}%`, height: `${((b[3] - b[1]) / H) * 100}%` };
  };
  return (
    <div class="modal-bg" onClick={onClose}>
      <div class="modal" onClick={(e) => e.stopPropagation()}>
        <div class="row gap">
          <b>框选 {fig.label}</b>
          <span class="muted small">在页面上拖动鼠标画出图的范围</span>
          <div class="grow" />
          <button class="icon-btn" aria-label="上一页" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <Icon name="left" />
          </button>
          <span class="small">
            第 {page} / {n} 页
          </span>
          <button class="icon-btn" aria-label="下一页" disabled={page >= n} onClick={() => setPage(page + 1)}>
            <Icon name="right" />
          </button>
        </div>
        <div class="crop-scroll">
          {img ? (
            <div
              class="crop-wrap"
              ref={wrap}
              onMouseDown={(e) => {
                const [x, y] = toPt(e);
                drag.current = { x, y };
                setBox([x, y, x, y]);
              }}
              onMouseMove={(e) => {
                if (!drag.current) return;
                const [x, y] = toPt(e);
                const d = drag.current;
                setBox([Math.min(d.x, x), Math.min(d.y, y), Math.max(d.x, x), Math.max(d.y, y)]);
              }}
              onMouseUp={() => (drag.current = null)}
            >
              <img src={img.src} draggable={false} />
              {box && <div class="crop-box" style={pct(box)} />}
            </div>
          ) : (
            <div class="muted">正在渲染页面</div>
          )}
        </div>
        <div class="row gap">
          <div class="grow" />
          <button class="btn ghost" onClick={onClose}>
            取消
          </button>
          <button
            class="btn primary"
            disabled={!box || box[2] - box[0] < 10 || box[3] - box[1] < 10 || saving}
            onClick={async () => {
              setSaving(true);
              await recrop(figId, page, box!);
              setSaving(false);
              toast('已更新配图', 'ok');
              onClose();
            }}
          >
            使用这个区域
          </button>
        </div>
      </div>
    </div>
  );
}
