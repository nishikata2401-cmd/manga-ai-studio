import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  Eye,
  GripHorizontal,
  Languages,
  Loader2,
  MousePointer2,
  PenTool,
  RotateCcw,
  Search,
  Square,
  Undo2,
  Volume2,
  Wand2,
} from 'lucide-react';
import { READER_THEMES, resolveReaderBgColor } from '../data/mangaGenres';
import { redrawCustomRegion } from '../services/mangaCleanService';
import {
  AppSettings,
  BubbleShape,
  MangaPage,
  ReadingLayout,
  TextBlock,
  ViewMode,
} from '../types/manga';
import { computeCalloutLayout, ComputedCallout } from '../utils/calloutLayout';

type CalloutRedrawTool = 'none' | 'rect' | 'lasso';

interface CalloutReaderProps {
  pages: MangaPage[];
  activeIndex: number;
  scrollRequestToken: number;
  readingLayout: ReadingLayout;
  viewMode: ViewMode;
  zoom: number;
  settings: AppSettings;
  selectedBlockId: string | null;
  isBusy: boolean;
  onBusyChange: (busy: boolean) => void;
  onStatusMsg: (msg: string) => void;
  onKeySwitched: (newIdx: number, total: number, masked: string) => void;
  onActiveIndexChange: (index: number) => void;
  onSelectBlock: (pageId: string, blockId: string | null) => void;
  onUpdateBlock: (pageId: string, blockId: string, patch: Partial<TextBlock>) => void;
  onUpdateCleanedImage: (pageId: string, cleanedDataUrl: string | undefined) => void;
  onTranslatePage: (page: MangaPage) => void;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(56, 189, 248, ${alpha})`;
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
}

function buildCloudPath(x: number, y: number, w: number, h: number): string {
  const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2, bumps = 14;
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < bumps; i++) {
    const a = (i / bumps) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(a) * rx * 0.96, y: cy + Math.sin(a) * ry * 0.96 });
  }
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < bumps; i++) {
    const next = pts[(i + 1) % bumps], mid = ((i + 0.5) / bumps) * Math.PI * 2;
    d += ` Q ${(cx + Math.cos(mid) * rx * 1.12).toFixed(1)} ${(cy + Math.sin(mid) * ry * 1.12).toFixed(1)} ${next.x.toFixed(1)} ${next.y.toFixed(1)}`;
  }
  return `${d} Z`;
}

function buildSpikyPath(x: number, y: number, w: number, h: number): string {
  const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2, spikes = 16;
  const parts: string[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i / (spikes * 2)) * Math.PI * 2, m = i % 2 === 0 ? 1.08 : 0.88;
    parts.push(`${i === 0 ? 'M' : 'L'} ${(cx + Math.cos(a) * rx * m).toFixed(1)} ${(cy + Math.sin(a) * ry * m).toFixed(1)}`);
  }
  return `${parts.join(' ')} Z`;
}

function renderBubbleShapeHighlight(
  shape: BubbleShape | undefined,
  rect: { x: number; y: number; w: number; h: number },
  borderColor: string,
  borderWidth: number,
  fillRgba: string
) {
  const { x, y, w, h } = rect;
  const kind: BubbleShape = shape || 'oval';
  const commonProps = {
    fill: fillRgba,
    stroke: borderColor,
    strokeWidth: borderWidth,
    style: { filter: `drop-shadow(0 0 8px ${hexToRgba(borderColor, 0.75)})` },
  };
  if (kind === 'oval') return <ellipse cx={x + w / 2} cy={y + h / 2} rx={Math.max(8, w / 2 + 2)} ry={Math.max(8, h / 2 + 2)} {...commonProps} />;
  if (kind === 'cloud') return <path d={buildCloudPath(x, y, w, h)} {...commonProps} />;
  if (kind === 'spiky') return <path d={buildSpikyPath(x, y, w, h)} strokeLinejoin="round" {...commonProps} />;
  if (kind === 'bg') return <rect x={x - 3} y={y - 3} width={w + 6} height={h + 6} rx={8} strokeDasharray="6 3" {...commonProps} />;
  return <rect x={x - 2} y={y - 2} width={w + 4} height={h + 4} rx={4} {...commonProps} />;
}

function speakText(text: string) {
  if (!text.trim() || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = /[\u3040-\u30ff\u4e00-\u9faf]/.test(text) ? 'ja-JP' : /[\uac00-\ud7af]/.test(text) ? 'ko-KR' : 'en-US';
  u.rate = 0.95;
  window.speechSynthesis.speak(u);
}

function openDictionary(text: string) {
  const q = encodeURIComponent(text.trim());
  if (!q) return;
  window.open(
    /[\u3040-\u30ff\u4e00-\u9faf]/.test(text)
      ? `https://jisho.org/search/${q}`
      : `https://translate.google.com/?sl=auto&tl=vi&text=${q}&op=translate`,
    '_blank',
    'noopener,noreferrer'
  );
}

interface SinglePageStageProps {
  page: MangaPage;
  forceMountImage: boolean;
  isLightTheme: boolean;
  viewMode: ViewMode;
  zoom: number;
  settings: AppSettings;
  selectedBlockId: string | null;
  isBusy: boolean;
  redrawTool: CalloutRedrawTool;
  redrawInstruction: string;
  showOriginal: boolean;
  scrollRoot: HTMLDivElement | null;
  onBusyChange: (busy: boolean) => void;
  onStatusMsg: (msg: string) => void;
  onKeySwitched: (newIdx: number, total: number, masked: string) => void;
  onBecomeVisibleInViewport?: (index: number) => void;
  onSelectBlock: (pageId: string, blockId: string | null) => void;
  onUpdateBlock: (pageId: string, blockId: string, patch: Partial<TextBlock>) => void;
  onUpdateCleanedImage: (pageId: string, cleanedDataUrl: string | undefined) => void;
  onTranslatePage: (page: MangaPage) => void;
}

const MangaPageCalloutItem: React.FC<SinglePageStageProps> = ({
  page,
  forceMountImage,
  isLightTheme,
  viewMode,
  zoom,
  settings,
  selectedBlockId,
  isBusy,
  redrawTool,
  redrawInstruction,
  showOriginal,
  scrollRoot,
  onBusyChange,
  onStatusMsg,
  onKeySwitched,
  onBecomeVisibleInViewport,
  onSelectBlock,
  onUpdateBlock,
  onUpdateCleanedImage,
  onTranslatePage,
}) => {
  const slotRef = useRef<HTMLDivElement>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);

  const [inRenderZone, setInRenderZone] = useState(forceMountImage);
  const [imgUrl, setImgUrl] = useState('');
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 800, h: 1150 });
  const [hoveredBubbleId, setHoveredBubbleId] = useState<string | null>(null);
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({});
  const [undoStack, setUndoStack] = useState<Array<string | undefined>>([]);
  const [isRedrawingThisPage, setIsRedrawingThisPage] = useState(false);

  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragRef = useRef<{ blockId: string; startClientX: number; startClientY: number; origDx: number; origDy: number } | null>(null);
  const drawSessRef = useRef<{
    kind: 'rect' | 'lasso';
    sx: number;
    sy: number;
    cx: number;
    cy: number;
    pts: Array<{ x: number; y: number }>;
  } | null>(null);

  useEffect(() => {
    if (forceMountImage) { setInRenderZone(true); return; }
    const el = slotRef.current;
    if (!el) return;

    const loadObs = new IntersectionObserver(
      (entries) => { if (entries[0]) setInRenderZone(entries[0].isIntersecting); },
      { root: scrollRoot, rootMargin: '1400px 0px 1400px 0px', threshold: 0 }
    );
    loadObs.observe(el);

    const activeObs = new IntersectionObserver(
      (entries) => { if (entries[0]?.isIntersecting) onBecomeVisibleInViewport?.(page.index); },
      { root: scrollRoot, rootMargin: '-40% 0px -45% 0px', threshold: 0 }
    );
    activeObs.observe(el);

    return () => { loadObs.disconnect(); activeObs.disconnect(); };
  }, [forceMountImage, scrollRoot, page.index, onBecomeVisibleInViewport]);

  useEffect(() => {
    if (!inRenderZone) { setImgUrl(''); return; }
    let cancelled = false;
    page.getOriginalDataUrl().then((u) => { if (!cancelled) setImgUrl(u); }).catch(() => {});
    return () => { cancelled = true; };
  }, [inRenderZone, page]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      onUpdateBlock(page.id, d.blockId, {
        customOffset: {
          dx: Math.round(d.origDx + (e.clientX - d.startClientX)),
          dy: Math.round(d.origDy + (e.clientY - d.startClientY)),
        },
      });
    };
    const onUp = () => { dragRef.current = null; };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [page.id, onUpdateBlock]);

  const cardWidth = viewMode === 'bilingual' ? 275 : 245;
  const marginGap = 24;
  const displayWidth = Math.max(260, Math.round(660 * zoom));
  const scale = displayWidth / Math.max(1, naturalSize.w);
  const displayHeight = Math.max(260, Math.round(naturalSize.h * scale));

  const callouts: ComputedCallout[] = useMemo(() => {
    if (!inRenderZone || page.blocks.length === 0) return [];
    return computeCalloutLayout(
      page.blocks,
      displayWidth,
      displayHeight,
      cardWidth,
      marginGap,
      viewMode,
      settings.cardFontSize,
      measuredHeights
    );
  }, [inRenderZone, page.blocks, displayWidth, displayHeight, cardWidth, marginGap, viewMode, settings.cardFontSize, measuredHeights]);

  useLayoutEffect(() => {
    if (!inRenderZone || page.blocks.length === 0) return;
    let changed = false;
    const next: Record<string, number> = { ...measuredHeights };
    for (const [id, el] of cardRefs.current.entries()) {
      const h = Math.ceil(el.offsetHeight);
      if (h > 0 && Math.abs((next[id] || 0) - h) > 2) {
        next[id] = h;
        changed = true;
      }
    }
    if (changed) setMeasuredHeights(next);
  }, [inRenderZone, page.blocks, viewMode, settings.cardFontSize, expandedCardIds, displayWidth]);

  const extraBottomMargin = useMemo(() => {
    let maxBottom = displayHeight;
    for (const c of callouts) {
      const h = measuredHeights[c.block.id] || c.estimatedHeight || 70;
      if (c.cardY + h > maxBottom) maxBottom = c.cardY + h;
    }
    return Math.max(0, Math.ceil(maxBottom - displayHeight));
  }, [callouts, measuredHeights, displayHeight]);

  /* ================= Kéo hình chữ nhật / Vẽ vòng tròn Redraw trực tiếp trên trang ================= */
  const handleDrawDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || redrawTool === 'none' || isBusy || showOriginal) return;
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    e.stopPropagation();
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    canvas.setPointerCapture(e.pointerId);
    drawSessRef.current = { kind: redrawTool, sx: x, sy: y, cx: x, cy: y, pts: [{ x, y }] };
  };

  const handleDrawMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sess = drawSessRef.current;
    const canvas = drawCanvasRef.current;
    if (!sess || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(canvas.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(canvas.height, e.clientY - rect.top));
    sess.cx = x;
    sess.cy = y;
    if (sess.kind === 'lasso') {
      const last = sess.pts[sess.pts.length - 1];
      if (Math.hypot(x - last.x, y - last.y) >= 3) sess.pts.push({ x, y });
    }

    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.lineWidth = 2.2;
    ctx.setLineDash([6, 4]);
    if (sess.kind === 'rect') {
      ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
      ctx.strokeStyle = '#f59e0b';
      const rx = Math.min(sess.sx, sess.cx), ry = Math.min(sess.sy, sess.cy);
      const rw = Math.abs(sess.cx - sess.sx), rh = Math.abs(sess.cy - sess.sy);
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
    } else if (sess.pts.length >= 2) {
      ctx.fillStyle = 'rgba(192, 132, 252, 0.22)';
      ctx.strokeStyle = '#c084fc';
      ctx.beginPath();
      sess.pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  };

  const handleDrawUp = async (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sess = drawSessRef.current;
    const canvas = drawCanvasRef.current;
    if (!sess || !canvas) return;
    drawSessRef.current = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch {}
    canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);

    const selection =
      sess.kind === 'rect'
        ? {
            mode: 'rect' as const,
            rect: {
              x: Math.min(sess.sx, sess.cx) / scale,
              y: Math.min(sess.sy, sess.cy) / scale,
              w: Math.abs(sess.cx - sess.sx) / scale,
              h: Math.abs(sess.cy - sess.sy) / scale,
            },
          }
        : {
            mode: 'lasso' as const,
            points: sess.pts.map((p) => ({ x: p.x / scale, y: p.y / scale })),
          };

    if (selection.mode === 'rect' && (selection.rect.w < 12 || selection.rect.h < 12)) return;
    if (selection.mode === 'lasso' && selection.points.length < 4) return;

    const baseSrc = page.cleanedDataUrl || imgUrl;
    if (!baseSrc) return;

    setIsRedrawingThisPage(true);
    onBusyChange(true);
    onStatusMsg(`🎨 Trang #${page.index + 1}: Đang dùng ${settings.redrawModel} vẽ lại vùng bạn chọn khớp vùng xung quanh...`);
    try {
      setUndoStack((prev) => [...prev.slice(-10), page.cleanedDataUrl]);
      const nextCleaned = await redrawCustomRegion(
        baseSrc,
        selection,
        settings,
        onKeySwitched,
        redrawInstruction
      );
      onUpdateCleanedImage(page.id, nextCleaned);
      onStatusMsg(`✓ Đã Redraw xong vùng chọn trên trang #${page.index + 1}! (Giữ Space để so sánh ảnh gốc)`);
    } catch (err) {
      onStatusMsg(`Lỗi Redraw trang #${page.index + 1}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsRedrawingThisPage(false);
      onBusyChange(false);
    }
  };

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1200);
  };

  const shortName = page.name.split('/').pop() || page.name;
  const fillRgba = hexToRgba(settings.highlightFillColor, settings.highlightFillOpacity);
  const shownImageSrc = showOriginal ? imgUrl : page.cleanedDataUrl || imgUrl;

  return (
    <div
      ref={slotRef}
      data-page-index={page.index}
      className="flex flex-col items-center"
      style={{ marginBottom: `${32 + extraBottomMargin}px` }}
    >
      {/* Thanh tiêu đề từng trang */}
      <div
        className="mb-2 flex items-center justify-between gap-2 text-xs px-1"
        style={{ width: `${displayWidth}px` }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`px-2 py-0.5 rounded border font-bold text-[11px] ${
              isLightTheme ? 'bg-white/90 border-zinc-300 text-zinc-800' : 'bg-zinc-900/90 border-zinc-800 text-zinc-300'
            }`}
          >
            Trang #{page.index + 1}
          </span>
          <span className={`text-[11px] truncate ${isLightTheme ? 'text-zinc-600' : 'text-zinc-500'}`}>
            {shortName}
          </span>
          {page.cleanedDataUrl && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/35 shrink-0">
              🎨 Đã Redraw
            </span>
          )}
          {page.status === 'done' && page.fromCache && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shrink-0">
              ⚡ Đã lưu ({page.blocks.length} ô)
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          {undoStack.length > 0 && (
            <button
              onClick={() => {
                const prev = undoStack[undoStack.length - 1];
                setUndoStack((s) => s.slice(0, -1));
                onUpdateCleanedImage(page.id, prev);
                onStatusMsg(`↩ Đã hoàn tác Redraw trang #${page.index + 1}.`);
              }}
              disabled={isBusy}
              className="px-2 py-1 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] flex items-center gap-1"
              title="Hoàn tác 1 bước Redraw của trang này"
            >
              <Undo2 className="w-3 h-3" /> Hoàn tác
            </button>
          )}
          {page.cleanedDataUrl && (
            <button
              onClick={() => {
                setUndoStack((prev) => [...prev.slice(-10), page.cleanedDataUrl]);
                onUpdateCleanedImage(page.id, undefined);
              }}
              disabled={isBusy}
              className="p-1 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white"
              title="Khôi phục ảnh gốc của trang này"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}

          {page.status === 'processing' || isRedrawingThisPage ? (
            <span className="px-2.5 py-1 rounded-full bg-sky-500/20 text-sky-400 flex items-center gap-1 text-[11px]">
              <Loader2 className="w-3 h-3 animate-spin" /> {isRedrawingThisPage ? 'Đang Redraw...' : 'Đang dịch...'}
            </span>
          ) : (
            <button
              onClick={() => onTranslatePage(page)}
              disabled={isBusy}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1 transition disabled:opacity-40 ${
                page.blocks.length > 0
                  ? 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                  : 'bg-sky-600 hover:bg-sky-500 text-white shadow'
              }`}
            >
              <Wand2 className="w-3 h-3" />
              {page.blocks.length > 0 ? 'Dịch lại' : 'Dịch trang này'}
            </button>
          )}
        </div>
      </div>

      {page.status === 'error' && page.errorMessage && (
        <div
          style={{ width: `${displayWidth}px` }}
          className="mb-2 px-3 py-2 rounded-lg bg-rose-950/85 border border-rose-500/50 text-xs text-rose-200 flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{page.errorMessage}</span>
          </div>
          <button
            onClick={(e) => { e.stopPropagation(); onTranslatePage(page); }}
            disabled={isBusy}
            className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold shrink-0"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Khung trang truyện */}
      <div
        onClick={() => { if (redrawTool === 'none') onSelectBlock(page.id, null); }}
        className="relative shadow-2xl ring-1 ring-black/30 bg-zinc-900 select-none"
        style={{ width: `${displayWidth}px`, height: `${displayHeight}px` }}
      >
        {showOriginal && page.cleanedDataUrl && (
          <div className="absolute top-3 left-3 z-40 px-2.5 py-1 rounded-full bg-amber-500 text-zinc-950 text-[11px] font-bold shadow pointer-events-none">
            ẢNH GỐC (Thả Space để xem bản đã Redraw)
          </div>
        )}

        {inRenderZone && shownImageSrc ? (
          <img
            src={shownImageSrc}
            alt={shortName}
            draggable={false}
            onLoad={(e) => {
              const im = e.currentTarget;
              if (im.naturalWidth && im.naturalHeight) setNaturalSize({ w: im.naturalWidth, h: im.naturalHeight });
            }}
            className="w-full h-full object-contain block pointer-events-none"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-zinc-600 text-xs">
            Trang #{page.index + 1}
          </div>
        )}

        {/* Khung sáng đúng hình dạng bóng thoại khi bấm chọn thẻ dịch */}
        {inRenderZone && callouts.length > 0 && (
          <svg
            className="absolute inset-0 pointer-events-none"
            width={displayWidth}
            height={displayHeight}
            style={{ overflow: 'visible', zIndex: 10 }}
          >
            {callouts.map((c) => {
              const isSelected = selectedBlockId === c.block.id;
              const isHoverReveal = viewMode === 'hover' && hoveredBubbleId === c.block.id;
              if (!isSelected && !isHoverReveal) return null;
              return (
                <g key={`hl-${c.block.id}`}>
                  {renderBubbleShapeHighlight(
                    c.block.shape,
                    c.bubbleRect,
                    settings.highlightBorderColor,
                    settings.highlightBorderWidth,
                    fillRgba
                  )}
                </g>
              );
            })}
          </svg>
        )}

        {/* Vùng tương tác bóng thoại (tự tạm ẩn khi đang bật cọ Redraw) */}
        {inRenderZone &&
          redrawTool === 'none' &&
          callouts.map((c) => (
            <div
              key={`hit-${c.block.id}`}
              onMouseEnter={() => { if (viewMode === 'hover') setHoveredBubbleId(c.block.id); }}
              onMouseLeave={() => { if (viewMode === 'hover') setHoveredBubbleId((cur) => (cur === c.block.id ? null : cur)); }}
              onClick={(e) => {
                e.stopPropagation();
                onSelectBlock(page.id, selectedBlockId === c.block.id ? null : c.block.id);
              }}
              style={{
                position: 'absolute',
                left: `${c.bubbleRect.x}px`,
                top: `${c.bubbleRect.y}px`,
                width: `${c.bubbleRect.w}px`,
                height: `${c.bubbleRect.h}px`,
                zIndex: 15,
              }}
              className="cursor-pointer rounded-full"
            />
          ))}

        {/* Lớp Canvas vẽ hình chữ nhật / khoanh vòng tròn Redraw trực tiếp lên trang truyện */}
        {inRenderZone && (
          <canvas
            ref={drawCanvasRef}
            width={displayWidth}
            height={displayHeight}
            onPointerDown={handleDrawDown}
            onPointerMove={handleDrawMove}
            onPointerUp={(e) => void handleDrawUp(e)}
            style={{
              pointerEvents: redrawTool !== 'none' && !showOriginal ? 'auto' : 'none',
              cursor: 'crosshair',
              zIndex: 35,
            }}
            className="absolute inset-0"
          />
        )}

        {/* Các thẻ dịch 2 bên lề */}
        {inRenderZone &&
          callouts.map((c, idx) => {
            const isSelected = selectedBlockId === c.block.id;
            const visible = viewMode !== 'hover' || isSelected || hoveredBubbleId === c.block.id;
            if (!visible) return null;

            const showOriginalBlock = viewMode === 'bilingual' || Boolean(expandedCardIds[c.block.id]);

            return (
              <div
                key={`card-${c.block.id}`}
                ref={(el) => {
                  if (el) cardRefs.current.set(c.block.id, el);
                  else cardRefs.current.delete(c.block.id);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectBlock(page.id, isSelected ? null : c.block.id);
                }}
                style={{
                  position: 'absolute',
                  left: `${c.cardX}px`,
                  top: `${c.cardY}px`,
                  width: `${c.cardWidth}px`,
                  zIndex: isSelected ? 40 : 25 + idx,
                  backgroundColor: `rgba(15, 23, 42, ${settings.cardOpacity})`,
                  fontSize: `${settings.cardFontSize}px`,
                  borderColor: isSelected ? settings.highlightBorderColor : 'rgba(148, 163, 184, 0.35)',
                  boxShadow: isSelected
                    ? `0 0 18px ${hexToRgba(settings.highlightBorderColor, 0.4)}`
                    : '0 8px 24px rgba(0, 0, 0, 0.4)',
                }}
                className="rounded-lg backdrop-blur-md border transition-shadow select-text cursor-pointer"
              >
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    dragRef.current = {
                      blockId: c.block.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origDx: c.block.customOffset?.dx ?? 0,
                      origDy: c.block.customOffset?.dy ?? 0,
                    };
                  }}
                  className="flex items-center justify-between px-2 py-1 border-b border-slate-700/50 cursor-grab active:cursor-grabbing text-slate-400"
                >
                  <div className="flex items-center gap-1 text-[10px] font-semibold">
                    <GripHorizontal className="w-3.5 h-3.5 text-slate-500" />
                    <span style={{ color: isSelected ? settings.highlightBorderColor : '#38bdf8' }}>#{idx + 1}</span>
                    {c.block.shape === 'bg' && <span className="text-[9px] px-1 rounded bg-slate-800 text-slate-400">nền</span>}
                  </div>

                  <div className="flex items-center gap-0.5" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
                    {viewMode !== 'bilingual' && (
                      <button
                        onClick={() => setExpandedCardIds((prev) => ({ ...prev, [c.block.id]: !prev[c.block.id] }))}
                        className={`p-1 rounded hover:bg-slate-700/70 ${showOriginalBlock ? 'text-amber-300' : 'text-slate-400 hover:text-white'}`}
                        title="Bật/tắt bản gốc trên thẻ này"
                      >
                        <Languages className="w-3 h-3" />
                      </button>
                    )}
                    {c.block.originalText && (
                      <>
                        <button onClick={() => speakText(c.block.originalText)} className="p-1 rounded hover:bg-slate-700/70 text-slate-400 hover:text-sky-300" title="Nghe phát âm">
                          <Volume2 className="w-3 h-3" />
                        </button>
                        <button onClick={() => openDictionary(c.block.originalText)} className="p-1 rounded hover:bg-slate-700/70 text-slate-400 hover:text-emerald-300" title="Tra từ điển">
                          <Search className="w-3 h-3" />
                        </button>
                        <button onClick={() => handleCopy(c.block.id, c.block.originalText)} className="p-1 rounded hover:bg-slate-700/70 text-slate-400 hover:text-white" title="Copy câu gốc">
                          {copiedId === c.block.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        </button>
                      </>
                    )}
                    {c.block.customOffset && (
                      <button onClick={() => onUpdateBlock(page.id, c.block.id, { customOffset: undefined })} className="p-1 rounded hover:bg-slate-700/70 text-slate-400 hover:text-amber-300" title="Về vị trí tự động">
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="px-2.5 py-2 space-y-1.5 leading-snug">
                  {showOriginalBlock && c.block.originalText && (
                    <div className="pb-1.5 border-b border-slate-700/60 space-y-0.5">
                      <p className="text-amber-200/95 font-medium break-words">{c.block.originalText}</p>
                      {c.block.reading && <p className="text-[11px] text-sky-300/85 break-words">{c.block.reading}</p>}
                    </div>
                  )}
                  <p className="text-slate-50 font-normal break-words whitespace-pre-wrap">{c.block.translatedText}</p>
                  {showOriginalBlock && c.block.notes && (
                    <p className="text-[11px] text-emerald-300/90 bg-emerald-950/50 border border-emerald-500/20 rounded px-1.5 py-1 flex items-start gap-1">
                      <BookOpen className="w-3 h-3 shrink-0 mt-0.5" />
                      <span>{c.block.notes}</span>
                    </p>
                  )}
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
};

export const CalloutReader: React.FC<CalloutReaderProps> = ({
  pages,
  activeIndex,
  scrollRequestToken,
  readingLayout,
  viewMode,
  zoom,
  settings,
  selectedBlockId,
  isBusy,
  onBusyChange,
  onStatusMsg,
  onKeySwitched,
  onActiveIndexChange,
  onSelectBlock,
  onUpdateBlock,
  onUpdateCleanedImage,
  onTranslatePage,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [scrollRootEl, setScrollRootEl] = useState<HTMLDivElement | null>(null);
  const [redrawTool, setRedrawTool] = useState<CalloutRedrawTool>('none');
  const [redrawInstruction, setRedrawInstruction] = useState('');
  const [showOriginal, setShowOriginal] = useState(false);

  const latestActiveIndexRef = useRef(activeIndex);
  latestActiveIndexRef.current = activeIndex;
  const ignoreObserverUntilRef = useRef(0);

  useEffect(() => {
    setScrollRootEl(scrollContainerRef.current);
  }, [pages.length]);

  // Giữ Space xem ảnh gốc (khi không đang gõ vào ô ghi chú)
  useEffect(() => {
    const isTyping = (t: EventTarget | null) =>
      Boolean(t && ['INPUT', 'TEXTAREA', 'SELECT'].includes((t as HTMLElement).tagName));
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && !isTyping(e.target)) {
        e.preventDefault();
        setShowOriginal(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setShowOriginal(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const handleViewportVisible = useCallback(
    (idx: number) => {
      if (performance.now() < ignoreObserverUntilRef.current) return;
      onActiveIndexChange(idx);
    },
    [onActiveIndexChange]
  );

  useEffect(() => {
    if (readingLayout !== 'scroll' || scrollRequestToken === 0) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const targetIndex = latestActiveIndexRef.current;
    ignoreObserverUntilRef.current = performance.now() + 500;

    const performJump = () => {
      const target = container.querySelector(`[data-page-index="${targetIndex}"]`) as HTMLElement | null;
      if (!target) return;
      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const nextTop = container.scrollTop + (targetRect.top - containerRect.top) - 56;
      container.scrollTo({ top: Math.max(0, nextTop), behavior: 'auto' });
    };

    performJump();
    const raf = requestAnimationFrame(performJump);
    return () => cancelAnimationFrame(raf);
  }, [scrollRequestToken, readingLayout]);

  const bgColor = resolveReaderBgColor(settings.readerThemeId, settings.customBgColor);
  const isLightTheme = Boolean(READER_THEMES.find((t) => t.id === settings.readerThemeId)?.isLight);

  const cardWidth = viewMode === 'bilingual' ? 275 : 245;
  const marginGap = 24;
  const sidePadding = cardWidth + marginGap + 24;
  const displayWidth = Math.max(260, Math.round(660 * zoom));

  if (pages.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 transition-colors" style={{ backgroundColor: bgColor }}>
        <div className="text-center max-w-md space-y-3">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-3xl">
            📖
          </div>
          <h2 className={`text-xl font-bold ${isLightTheme ? 'text-zinc-900' : 'text-zinc-100'}`}>
            MangaAI Callout Reader
          </h2>
          <p className={`text-sm leading-relaxed ${isLightTheme ? 'text-zinc-600' : 'text-zinc-400'}`}>
            Mở file <b>.CBZ</b>, <b>.PDF</b> hoặc <b>ảnh truyện</b> để đọc kèm thẻ dịch 2 bên lề &amp; dùng AI Redraw vẽ lại bất kỳ vùng nào trên trang!
          </p>
        </div>
      </div>
    );
  }

  const pagesToRender =
    readingLayout === 'scroll' ? pages : pages[activeIndex] ? [pages[activeIndex]] : [];

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden" style={{ backgroundColor: bgColor }}>
      {/* Thanh công cụ Redraw vùng đa năng gắn gọn ngay đầu chế độ Thẻ 2 lề */}
      <div className="px-3 py-1.5 bg-zinc-900/90 border-b border-zinc-800 flex flex-wrap items-center justify-center gap-2 text-xs shrink-0 z-20">
        <div className="flex bg-zinc-950 rounded-lg p-0.5 border border-zinc-800">
          <button
            onClick={() => setRedrawTool('none')}
            className={`px-2 py-1 rounded flex items-center gap-1 ${
              redrawTool === 'none' ? 'bg-zinc-700 text-white font-semibold' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <MousePointer2 className="w-3.5 h-3.5" /> Đọc truyện
          </button>
          <button
            onClick={() => setRedrawTool((t) => (t === 'rect' ? 'none' : 'rect'))}
            className={`px-2 py-1 rounded flex items-center gap-1 ${
              redrawTool === 'rect' ? 'bg-amber-500 text-zinc-950 font-semibold' : 'text-amber-300 hover:bg-zinc-800'
            }`}
            title="Kéo thả hình chữ nhật vùng bất kỳ để AI vẽ lại khớp vùng xung quanh"
          >
            <Square className="w-3.5 h-3.5" /> Redraw chữ nhật
          </button>
          <button
            onClick={() => setRedrawTool((t) => (t === 'lasso' ? 'none' : 'lasso'))}
            className={`px-2 py-1 rounded flex items-center gap-1 ${
              redrawTool === 'lasso' ? 'bg-purple-600 text-white font-semibold' : 'text-purple-300 hover:bg-zinc-800'
            }`}
            title="Di chuột vẽ vòng tròn / khoanh tự do vùng bất kỳ để AI vẽ lại khớp vùng xung quanh"
          >
            <PenTool className="w-3.5 h-3.5" /> Redraw khoanh vùng
          </button>
        </div>

        {redrawTool !== 'none' && (
          <input
            type="text"
            value={redrawInstruction}
            onChange={(e) => setRedrawInstruction(e.target.value)}
            placeholder="Yêu cầu vẽ lại (bỏ trống = tự vẽ khớp nền xung quanh)..."
            className="w-64 sm:w-80 px-2.5 py-1 bg-zinc-950 border border-zinc-700 rounded-lg text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
          />
        )}

        <button
          onClick={() => setShowOriginal((s) => !s)}
          className={`px-2 py-1 rounded-lg border flex items-center gap-1 ${
            showOriginal
              ? 'bg-amber-500 text-zinc-950 border-amber-400 font-semibold'
              : 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:bg-zinc-700'
          }`}
          title="Giữ phím Space để xem lại ảnh gốc trước khi Redraw"
        >
          <Eye className="w-3.5 h-3.5" /> {showOriginal ? 'Đang xem Gốc' : 'Xem Gốc'}
        </button>
      </div>

      {/* Khu vực cuộn đọc trang */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-auto relative"
        onClick={() => {
          if (redrawTool === 'none' && pages[activeIndex]) {
            onSelectBlock(pages[activeIndex].id, null);
          }
        }}
      >
        <div
          className="min-h-full flex flex-col items-center py-6 mx-auto"
          style={{
            minWidth: `${displayWidth + sidePadding * 2}px`,
            paddingLeft: `${sidePadding}px`,
            paddingRight: `${sidePadding}px`,
          }}
        >
          {pagesToRender.map((page) => (
            <MangaPageCalloutItem
              key={page.id}
              page={page}
              forceMountImage={readingLayout === 'single'}
              isLightTheme={isLightTheme}
              viewMode={viewMode}
              zoom={zoom}
              settings={settings}
              selectedBlockId={selectedBlockId}
              isBusy={isBusy}
              redrawTool={redrawTool}
              redrawInstruction={redrawInstruction}
              showOriginal={showOriginal}
              scrollRoot={scrollRootEl}
              onBusyChange={onBusyChange}
              onStatusMsg={onStatusMsg}
              onKeySwitched={onKeySwitched}
              onBecomeVisibleInViewport={readingLayout === 'scroll' ? handleViewportVisible : undefined}
              onSelectBlock={onSelectBlock}
              onUpdateBlock={onUpdateBlock}
              onUpdateCleanedImage={onUpdateCleanedImage}
              onTranslatePage={onTranslatePage}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
