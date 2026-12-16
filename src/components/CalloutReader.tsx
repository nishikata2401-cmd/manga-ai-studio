import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  GripHorizontal,
  Languages,
  Loader2,
  RotateCcw,
  Search,
  Volume2,
  Wand2,
} from 'lucide-react';
import { READER_THEMES, resolveReaderBgColor } from '../data/mangaGenres';
import {
  AppSettings,
  BubbleShape,
  MangaPage,
  ReadingLayout,
  TextBlock,
  ViewMode,
} from '../types/manga';
import { computeCalloutLayout, ComputedCallout } from '../utils/calloutLayout';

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
  onActiveIndexChange: (index: number) => void;
  onSelectBlock: (pageId: string, blockId: string | null) => void;
  onUpdateBlock: (pageId: string, blockId: string, patch: Partial<TextBlock>) => void;
  onTranslatePage: (page: MangaPage) => void;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(56, 189, 248, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function buildCloudPath(x: number, y: number, w: number, h: number): string {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const bumps = 14;
  const pts: Array<{ x: number; y: number }> = [];

  for (let i = 0; i < bumps; i++) {
    const angle = (i / bumps) * Math.PI * 2;
    pts.push({
      x: cx + Math.cos(angle) * rx * 0.96,
      y: cy + Math.sin(angle) * ry * 0.96,
    });
  }

  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < bumps; i++) {
    const next = pts[(i + 1) % bumps];
    const midAngle = ((i + 0.5) / bumps) * Math.PI * 2;
    const ctrlX = cx + Math.cos(midAngle) * rx * 1.12;
    const ctrlY = cy + Math.sin(midAngle) * ry * 1.12;
    d += ` Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${next.x.toFixed(1)} ${next.y.toFixed(1)}`;
  }
  return `${d} Z`;
}

function buildSpikyPath(x: number, y: number, w: number, h: number): string {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const spikes = 16;
  const parts: string[] = [];

  for (let i = 0; i < spikes * 2; i++) {
    const angle = (i / (spikes * 2)) * Math.PI * 2;
    const mult = i % 2 === 0 ? 1.08 : 0.88;
    const px = cx + Math.cos(angle) * rx * mult;
    const py = cy + Math.sin(angle) * ry * mult;
    parts.push(`${i === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)}`);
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
    style: {
      filter: `drop-shadow(0 0 8px ${hexToRgba(borderColor, 0.75)})`,
    },
  };

  if (kind === 'oval') {
    return (
      <ellipse
        cx={x + w / 2}
        cy={y + h / 2}
        rx={Math.max(8, w / 2 + 2)}
        ry={Math.max(8, h / 2 + 2)}
        {...commonProps}
      />
    );
  }
  if (kind === 'cloud') {
    return <path d={buildCloudPath(x, y, w, h)} {...commonProps} />;
  }
  if (kind === 'spiky') {
    return <path d={buildSpikyPath(x, y, w, h)} strokeLinejoin="round" {...commonProps} />;
  }
  if (kind === 'bg') {
    return (
      <rect
        x={x - 3}
        y={y - 3}
        width={w + 6}
        height={h + 6}
        rx={8}
        strokeDasharray="6 3"
        {...commonProps}
      />
    );
  }
  return <rect x={x - 2} y={y - 2} width={w + 4} height={h + 4} rx={4} {...commonProps} />;
}

function speakText(text: string) {
  if (!text.trim() || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  if (/[\u3040-\u30ff\u4e00-\u9faf]/.test(text)) {
    utter.lang = 'ja-JP';
  } else if (/[\uac00-\ud7af]/.test(text)) {
    utter.lang = 'ko-KR';
  } else {
    utter.lang = 'en-US';
  }
  utter.rate = 0.95;
  window.speechSynthesis.speak(utter);
}

function openDictionary(text: string) {
  const q = encodeURIComponent(text.trim());
  if (!q) return;
  const isJapanese = /[\u3040-\u30ff\u4e00-\u9faf]/.test(text);
  const url = isJapanese
    ? `https://jisho.org/search/${q}`
    : `https://translate.google.com/?sl=auto&tl=vi&text=${q}&op=translate`;
  window.open(url, '_blank', 'noopener,noreferrer');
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
  scrollRoot: HTMLDivElement | null;
  onBecomeVisibleInViewport?: (index: number) => void;
  onSelectBlock: (pageId: string, blockId: string | null) => void;
  onUpdateBlock: (pageId: string, blockId: string, patch: Partial<TextBlock>) => void;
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
  scrollRoot,
  onBecomeVisibleInViewport,
  onSelectBlock,
  onUpdateBlock,
  onTranslatePage,
}) => {
  const slotRef = useRef<HTMLDivElement>(null);
  const [inRenderZone, setInRenderZone] = useState(forceMountImage);
  const [imgUrl, setImgUrl] = useState('');
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 800, h: 1150 });

  const [hoveredBubbleId, setHoveredBubbleId] = useState<string | null>(null);
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({});
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const dragRef = useRef<{
    blockId: string;
    startClientX: number;
    startClientY: number;
    origDx: number;
    origDy: number;
  } | null>(null);

  useEffect(() => {
    if (forceMountImage) {
      setInRenderZone(true);
      return;
    }
    const el = slotRef.current;
    if (!el) return;

    const loadObs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInRenderZone(entry.isIntersecting);
      },
      { root: scrollRoot, rootMargin: '1400px 0px 1400px 0px', threshold: 0 }
    );
    loadObs.observe(el);

    const activeObs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry?.isIntersecting) {
          onBecomeVisibleInViewport?.(page.index);
        }
      },
      { root: scrollRoot, rootMargin: '-40% 0px -45% 0px', threshold: 0 }
    );
    activeObs.observe(el);

    return () => {
      loadObs.disconnect();
      activeObs.disconnect();
    };
  }, [forceMountImage, scrollRoot, page.index, onBecomeVisibleInViewport]);

  useEffect(() => {
    if (!inRenderZone) {
      setImgUrl('');
      return;
    }
    let cancelled = false;
    page
      .getOriginalDataUrl()
      .then((url) => {
        if (!cancelled) setImgUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [inRenderZone, page]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = Math.round(drag.origDx + (e.clientX - drag.startClientX));
      const dy = Math.round(drag.origDy + (e.clientY - drag.startClientY));
      onUpdateBlock(page.id, drag.blockId, { customOffset: { dx, dy } });
    };
    const onPointerUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [page.id, onUpdateBlock]);

  const cardWidth = viewMode === 'bilingual' ? 275 : 245;
  const marginGap = 24;
  const displayWidth = Math.max(260, Math.round(660 * zoom));
  const displayHeight = Math.max(
    260,
    Math.round(displayWidth * (naturalSize.h / Math.max(1, naturalSize.w)))
  );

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
  }, [
    inRenderZone,
    page.blocks,
    displayWidth,
    displayHeight,
    cardWidth,
    marginGap,
    viewMode,
    settings.cardFontSize,
    measuredHeights,
  ]);

  // Đo chính xác chiều cao DOM thật của từng thẻ dịch sau khi render để không bao giờ chồng đè nhau!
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

  // Nếu trang cực kỳ dày đặc thoại làm thẻ tràn xuống dưới mép ảnh -> tự động thêm khoảng trống đáy để không đè sang trang sau!
  const extraBottomMargin = useMemo(() => {
    let maxBottom = displayHeight;
    for (const c of callouts) {
      const h = measuredHeights[c.block.id] || c.estimatedHeight || 70;
      const bottom = c.cardY + h;
      if (bottom > maxBottom) maxBottom = bottom;
    }
    return Math.max(0, Math.ceil(maxBottom - displayHeight));
  }, [callouts, measuredHeights, displayHeight]); => {
    if (!inRenderZone || page.blocks.length === 0) return [];
    return computeCalloutLayout(
      page.blocks,
      displayWidth,
      displayHeight,
      cardWidth,
      marginGap,
      viewMode,
      settings.cardFontSize
    );
  }, [
    inRenderZone,
    page.blocks,
    displayWidth,
    displayHeight,
    cardWidth,
    marginGap,
    viewMode,
    settings.cardFontSize,
  ]);

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1200);
  };

  const shortName = page.name.split('/').pop() || page.name;
  const fillRgba = hexToRgba(settings.highlightFillColor, settings.highlightFillOpacity);

  return (
    <div ref={slotRef} data-page-index={page.index} className="flex flex-col items-center mb-8">
      <div
        className="mb-2 flex items-center justify-between gap-2 text-xs px-1"
        style={{ width: `${displayWidth}px` }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`px-2 py-0.5 rounded border font-bold text-[11px] ${
              isLightTheme
                ? 'bg-white/90 border-zinc-300 text-zinc-800'
                : 'bg-zinc-900/90 border-zinc-800 text-zinc-300'
            }`}
          >
            Trang #{page.index + 1}
          </span>
          <span
            className={`text-[11px] truncate ${isLightTheme ? 'text-zinc-600' : 'text-zinc-500'}`}
          >
            {shortName}
          </span>
          {page.status === 'done' && page.fromCache && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shrink-0">
              ⚡ Đã lưu ({page.blocks.length} ô)
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {page.status === 'processing' ? (
            <span className="px-2.5 py-1 rounded-full bg-sky-500/20 text-sky-400 flex items-center gap-1 text-[11px]">
              <Loader2 className="w-3 h-3 animate-spin" /> Đang dịch...
            </span>
          ) : (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onTranslatePage(page);
              }}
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
            onClick={(e) => {
              e.stopPropagation();
              onTranslatePage(page);
            }}
            disabled={isBusy}
            className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold shrink-0"
          >
            Thử lại
          </button>
        </div>
      )}

      <div
        onClick={() => onSelectBlock(page.id, null)}
        className="relative shadow-2xl ring-1 ring-black/30 bg-zinc-900 select-none"
        style={{ width: `${displayWidth}px`, height: `${displayHeight}px` }}
      >
        {inRenderZone && imgUrl ? (
          <img
            src={imgUrl}
            alt={shortName}
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth && img.naturalHeight) {
                setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
              }
            }}
            className="w-full h-full object-contain block pointer-events-none"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-zinc-600 text-xs">
            Trang #{page.index + 1}
          </div>
        )}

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

        {inRenderZone &&
          callouts.map((c) => (
            <div
              key={`hit-${c.block.id}`}
              onMouseEnter={() => {
                if (viewMode === 'hover') setHoveredBubbleId(c.block.id);
              }}
              onMouseLeave={() => {
                if (viewMode === 'hover') {
                  setHoveredBubbleId((cur) => (cur === c.block.id ? null : cur));
                }
              }}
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

        {inRenderZone &&
          callouts.map((c, idx) => {
            const isSelected = selectedBlockId === c.block.id;
            const visible =
              viewMode !== 'hover' || isSelected || hoveredBubbleId === c.block.id;
            if (!visible) return null;

            const showOriginalBlock =
              viewMode === 'bilingual' || Boolean(expandedCardIds[c.block.id]);

            return (
              <div
                key={`card-${c.block.id}`}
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
                  borderColor: isSelected
                    ? settings.highlightBorderColor
                    : 'rgba(148, 163, 184, 0.35)',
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
                    <span style={{ color: isSelected ? settings.highlightBorderColor : '#38bdf8' }}>
                      #{idx + 1}
                    </span>
                    {c.block.shape === 'bg' && (
                      <span className="text-[9px] px-1 rounded bg-slate-800 text-slate-400">nền</span>
                    )}
                  </div>

                  <div
                    className="flex items-center gap-0.5"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {viewMode !== 'bilingual' && (
                      <button
                        onClick={() =>
                          setExpandedCardIds((prev) => ({
                            ...prev,
                            [c.block.id]: !prev[c.block.id],
                          }))
                        }
                        className={`p-1 rounded hover:bg-slate-700/70 ${
                          showOriginalBlock ? 'text-amber-300' : 'text-slate-400 hover:text-white'
                        }`}
                        title="Bật/tắt bản gốc trên thẻ này"
                      >
                        <Languages className="w-3 h-3" />
                      </button>
                    )}
                    {c.block.originalText && (
                      <>
                        <button
                          onClick={() => speakText(c.block.originalText)}
                          className="p-1 rounded hover:bg-slate-700/70 text-slate-400 hover:text-sky-300"
                          title="Nghe phát âm"
                        >
                          <Volume2 className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => openDictionary(c.block.originalText)}
                          className="p-1 rounded hover:bg-slate-700/70 text-slate-400 hover:text-emerald-300"
                          title="Tra từ điển"
                        >
                          <Search className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => handleCopy(c.block.id, c.block.originalText)}
                          className="p-1 rounded hover:bg-slate-700/70 text-slate-400 hover:text-white"
                          title="Copy câu gốc"
                        >
                          {copiedId === c.block.id ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </>
                    )}
                    {c.block.customOffset && (
                      <button
                        onClick={() => onUpdateBlock(page.id, c.block.id, { customOffset: undefined })}
                        className="p-1 rounded hover:bg-slate-700/70 text-slate-400 hover:text-amber-300"
                        title="Đưa thẻ về vị trí tự động"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="px-2.5 py-2 space-y-1.5 leading-snug">
                  {showOriginalBlock && c.block.originalText && (
                    <div className="pb-1.5 border-b border-slate-700/60 space-y-0.5">
                      <p className="text-amber-200/95 font-medium break-words">
                        {c.block.originalText}
                      </p>
                      {c.block.reading && (
                        <p className="text-[11px] text-sky-300/85 break-words">{c.block.reading}</p>
                      )}
                    </div>
                  )}

                  <p className="text-slate-50 font-normal break-words whitespace-pre-wrap">
                    {c.block.translatedText}
                  </p>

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
  onActiveIndexChange,
  onSelectBlock,
  onUpdateBlock,
  onTranslatePage,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [scrollRootEl, setScrollRootEl] = useState<HTMLDivElement | null>(null);

  // Giữ chỉ số trang mục tiêu & khóa IntersectionObserver tạm thời khi nhảy trang chủ động
  const latestActiveIndexRef = useRef(activeIndex);
  latestActiveIndexRef.current = activeIndex;
  const ignoreObserverUntilRef = useRef(0);

  useEffect(() => {
    setScrollRootEl(scrollContainerRef.current);
  }, [pages.length]);

  const handleViewportVisible = useCallback(
    (idx: number) => {
      if (performance.now() < ignoreObserverUntilRef.current) return;
      onActiveIndexChange(idx);
    },
    [onActiveIndexChange]
  );

  // CHỈ chạy khi người dùng chủ động chọn trang / nhập số trang (scrollRequestToken đổi)
  useEffect(() => {
    if (readingLayout !== 'scroll' || scrollRequestToken === 0) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const targetIndex = latestActiveIndexRef.current;
    ignoreObserverUntilRef.current = performance.now() + 500;

    const performJump = () => {
      const target = container.querySelector(
        `[data-page-index="${targetIndex}"]`
      ) as HTMLElement | null;
      if (!target) return;

      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const nextTop = container.scrollTop + (targetRect.top - containerRect.top) - 16;
      container.scrollTo({ top: Math.max(0, nextTop), behavior: 'auto' });
    };

    performJump();
    const raf = requestAnimationFrame(performJump);
    return () => cancelAnimationFrame(raf);
  }, [scrollRequestToken, readingLayout]);

  const bgColor = resolveReaderBgColor(settings.readerThemeId, settings.customBgColor);
  const isLightTheme = Boolean(
    READER_THEMES.find((t) => t.id === settings.readerThemeId)?.isLight
  );

  const cardWidth = viewMode === 'bilingual' ? 275 : 245;
  const marginGap = 24;
  const sidePadding = cardWidth + marginGap + 24;
  const displayWidth = Math.max(260, Math.round(660 * zoom));

  if (pages.length === 0) {
    return (
      <div
        className="flex-1 flex items-center justify-center p-6 transition-colors"
        style={{ backgroundColor: bgColor }}
      >
        <div className="text-center max-w-md space-y-3">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-3xl">
            📖
          </div>
          <h2 className={`text-xl font-bold ${isLightTheme ? 'text-zinc-900' : 'text-zinc-100'}`}>
            MangaAI Callout Reader
          </h2>
          <p className={`text-sm leading-relaxed ${isLightTheme ? 'text-zinc-600' : 'text-zinc-400'}`}>
            Mở file <b>.CBZ</b>, <b>.PDF</b> hoặc <b>ảnh truyện</b> để đọc liên tục như Webtoon kèm thẻ dịch
            2 bên lề. Bấm vào thẻ dịch để làm sáng đúng bóng thoại gốc, bấm ra ngoài để trang truyện sạch tinh!
          </p>
        </div>
      </div>
    );
  }

  const pagesToRender =
    readingLayout === 'scroll' ? pages : pages[activeIndex] ? [pages[activeIndex]] : [];

  return (
    <div
      ref={scrollContainerRef}
      style={{ backgroundColor: bgColor }}
      className="flex-1 overflow-auto relative transition-colors"
      onClick={() => {
        if (pages[activeIndex]) {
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
            scrollRoot={scrollRootEl}
            onBecomeVisibleInViewport={readingLayout === 'scroll' ? handleViewportVisible : undefined}
            onSelectBlock={onSelectBlock}
            onUpdateBlock={onUpdateBlock}
            onTranslatePage={onTranslatePage}
          />
        ))}
      </div>
    </div>
  );
};
