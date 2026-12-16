import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { AppSettings, MangaPage, ReadingLayout, TextBlock, ViewMode } from '../types/manga';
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

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const dragRef = useRef<{
    blockId: string;
    startClientX: number;
    startClientY: number;
    origDx: number;
    origDy: number;
  } | null>(null);

  // Lazy mount/unmount ảnh cho chế độ Cuộn dọc 1000+ trang không tốn RAM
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

  // Nạp dữ liệu ảnh gốc chỉ khi trang nằm trong vùng nhìn thấy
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

  // Kéo thả thẻ dịch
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
      settings.cardFontSize
    );
  }, [inRenderZone, page.blocks, displayWidth, displayHeight, cardWidth, marginGap, viewMode, settings.cardFontSize]);

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1200);
  };

  const shortName = page.name.split('/').pop() || page.name;

  return (
    <div
      ref={slotRef}
      data-page-index={page.index}
      className="flex flex-col items-center mb-8"
    >
      {/* Thanh tiêu đề nhỏ gọn ngay trên mỗi trang */}
      <div
        className="mb-2 flex items-center justify-between gap-2 text-xs px-1"
        style={{ width: `${displayWidth}px` }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300 font-bold text-[11px]">
            Trang #{page.index + 1}
          </span>
          <span className="text-[11px] text-zinc-500 truncate">{shortName}</span>
          {page.status === 'done' && page.fromCache && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
              ⚡ Đã lưu ({page.blocks.length} ô)
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {page.status === 'processing' ? (
            <span className="px-2.5 py-1 rounded-full bg-sky-500/20 text-sky-300 flex items-center gap-1 text-[11px]">
              <Loader2 className="w-3 h-3 animate-spin" /> Đang dịch...
            </span>
          ) : (
            <button
              onClick={() => onTranslatePage(page)}
              disabled={isBusy}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1 transition disabled:opacity-40 ${
                page.blocks.length > 0
                  ? 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                  : 'bg-sky-600 hover:bg-sky-500 text-white shadow'
              }`}
            >
              <Wand2 className="w-3 h-3" />
              {page.blocks.length > 0 ? 'Dịch lại' : 'Dịch trang này'}
            </button>
          )}
        </div>
      </div>

      {/* Hiển thị chi tiết nguyên nhân nếu trang bị lỗi chấm than đỏ */}
      {page.status === 'error' && page.errorMessage && (
        <div
          style={{ width: `${displayWidth}px` }}
          className="mb-2 px-3 py-2 rounded-lg bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200 flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{page.errorMessage}</span>
          </div>
          <button
            onClick={() => onTranslatePage(page)}
            disabled={isBusy}
            className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold shrink-0"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Khung trang truyện gốc + SVG dây nối + Thẻ dịch nổi 2 bên */}
      <div
        className="relative shadow-2xl ring-1 ring-zinc-800 bg-zinc-900 select-none"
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

        {/* Lớp SVG vẽ khung thoại & dây nối */}
        {inRenderZone && callouts.length > 0 && (
          <svg
            className="absolute inset-0 pointer-events-none"
            width={displayWidth}
            height={displayHeight}
            style={{ overflow: 'visible', zIndex: 10 }}
          >
            {callouts.map((c) => {
              const isActive = hoveredId === c.block.id || selectedBlockId === c.block.id;
              const showCardAndLine = viewMode !== 'hover' || isActive;

              const strokeColor = isActive
                ? 'rgba(56, 189, 248, 0.95)'
                : viewMode === 'hover'
                  ? 'rgba(148, 163, 184, 0.38)'
                  : 'rgba(148, 163, 184, 0.55)';

              const midX = (c.bubbleAnchor.x + c.cardAnchor.x) / 2;
              const pathD = `M ${c.bubbleAnchor.x} ${c.bubbleAnchor.y} C ${midX} ${c.bubbleAnchor.y}, ${midX} ${c.cardAnchor.y}, ${c.cardAnchor.x} ${c.cardAnchor.y}`;

              return (
                <g key={`svg-${c.block.id}`}>
                  <rect
                    x={c.bubbleRect.x}
                    y={c.bubbleRect.y}
                    width={c.bubbleRect.w}
                    height={c.bubbleRect.h}
                    rx={6}
                    fill={isActive ? 'rgba(56, 189, 248, 0.12)' : 'transparent'}
                    stroke={strokeColor}
                    strokeWidth={isActive ? 2 : 1.2}
                    strokeDasharray={viewMode === 'hover' && !isActive ? '4 3' : undefined}
                  />
                  {showCardAndLine && (
                    <>
                      <path
                        d={pathD}
                        fill="none"
                        stroke={isActive ? 'rgba(56, 189, 248, 0.95)' : 'rgba(148, 163, 184, 0.65)'}
                        strokeWidth={isActive ? 2 : 1.3}
                      />
                      <circle
                        cx={c.bubbleAnchor.x}
                        cy={c.bubbleAnchor.y}
                        r={isActive ? 4 : 3}
                        fill={isActive ? '#38bdf8' : '#94a3b8'}
                      />
                    </>
                  )}
                </g>
              );
            })}
          </svg>
        )}

        {/* Vùng bắt chuột trên ô thoại gốc */}
        {inRenderZone &&
          callouts.map((c) => (
            <div
              key={`hit-${c.block.id}`}
              onMouseEnter={() => setHoveredId(c.block.id)}
              onMouseLeave={() => setHoveredId((cur) => (cur === c.block.id ? null : cur))}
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
              className="cursor-pointer rounded"
            />
          ))}

        {/* Thẻ dịch nổi 2 bên lề */}
        {inRenderZone &&
          callouts.map((c, idx) => {
            const isActive = hoveredId === c.block.id || selectedBlockId === c.block.id;
            const visible = viewMode !== 'hover' || isActive;
            if (!visible) return null;

            const showOriginalBlock =
              viewMode === 'bilingual' || Boolean(expandedCardIds[c.block.id]);

            return (
              <div
                key={`card-${c.block.id}`}
                onMouseEnter={() => setHoveredId(c.block.id)}
                onMouseLeave={() => setHoveredId((cur) => (cur === c.block.id ? null : cur))}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectBlock(page.id, c.block.id);
                }}
                style={{
                  position: 'absolute',
                  left: `${c.cardX}px`,
                  top: `${c.cardY}px`,
                  width: `${c.cardWidth}px`,
                  zIndex: isActive ? 40 : 25 + idx,
                  backgroundColor: `rgba(15, 23, 42, ${settings.cardOpacity})`,
                  fontSize: `${settings.cardFontSize}px`,
                }}
                className={`rounded-lg backdrop-blur-md border transition-shadow select-text ${
                  isActive
                    ? 'border-sky-400 shadow-[0_0_20px_rgba(56,189,248,0.28)]'
                    : 'border-slate-500/45 shadow-xl'
                }`}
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
                    <span className="text-sky-400/90">#{idx + 1}</span>
                  </div>

                  <div
                    className="flex items-center gap-0.5"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    {viewMode !== 'bilingual' && (
                      <button
                        onClick={() =>
                          setExpandedCardIds((prev) => ({ ...prev, [c.block.id]: !prev[c.block.id] }))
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

  useEffect(() => {
    setScrollRootEl(scrollContainerRef.current);
  }, []);

  // Khi người dùng bấm chọn 1 trang ở Sidebar trái -> tự cuộn mượt tới đúng trang đó
  useEffect(() => {
    if (readingLayout !== 'scroll' || !scrollContainerRef.current || scrollRequestToken === 0) return;
    const target = scrollContainerRef.current.querySelector(
      `[data-page-index="${activeIndex}"]`
    ) as HTMLElement | null;
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [scrollRequestToken, activeIndex, readingLayout]);

  const cardWidth = viewMode === 'bilingual' ? 275 : 245;
  const marginGap = 24;
  const sidePadding = cardWidth + marginGap + 24;
  const displayWidth = Math.max(260, Math.round(660 * zoom));

  if (pages.length === 0) {
    return (
      <div className="flex-1 bg-zinc-950 flex items-center justify-center p-6">
        <div className="text-center max-w-md space-y-3">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-3xl">
            📖
          </div>
          <h2 className="text-xl font-bold text-zinc-100">MangaAI Callout Reader</h2>
          <p className="text-sm text-zinc-400 leading-relaxed">
            Mở file <b>.CBZ</b>, <b>.PDF</b> hoặc <b>ảnh truyện</b> để lăn chuột đọc liên tục như Webtoon kèm
            thẻ dịch song ngữ 2 bên lề &amp; Quét ngữ cảnh nhân vật tự động gán xưng hô chuẩn truyện Nhật!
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
      className="flex-1 bg-zinc-950 overflow-auto relative"
      onClick={(e) => {
        if (e.target === e.currentTarget && pages[activeIndex]) {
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
            viewMode={viewMode}
            zoom={zoom}
            settings={settings}
            selectedBlockId={selectedBlockId}
            isBusy={isBusy}
            scrollRoot={scrollRootEl}
            onBecomeVisibleInViewport={readingLayout === 'scroll' ? onActiveIndexChange : undefined}
            onSelectBlock={onSelectBlock}
            onUpdateBlock={onUpdateBlock}
            onTranslatePage={onTranslatePage}
          />
        ))}
      </div>
    </div>
  );
};
