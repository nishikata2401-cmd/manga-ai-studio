import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Loader2, FileImage } from 'lucide-react';
import { MangaPage } from '../types/manga';

interface SidebarPagesProps {
  pages: MangaPage[];
  activeIndex: number;
  onSelectPage: (index: number) => void;
}

const ITEM_HEIGHT = 276;
const OVERSCAN = 3;

const PageThumbItem: React.FC<{
  page: MangaPage;
  isActive: boolean;
  onClick: () => void;
}> = ({ page, isActive, onClick }) => {
  const [thumb, setThumb] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    page
      .getThumbnailDataUrl()
      .then((url) => {
        if (!cancelled) setThumb(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [page]);

  const shortFileName = page.name.split('/').pop() || page.name;

  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full h-[264px] p-2 rounded-lg border text-left transition flex flex-col items-center gap-1.5 ${
        isActive
          ? 'bg-sky-600/20 border-sky-500 ring-1 ring-sky-500'
          : 'bg-zinc-900/70 border-zinc-800 hover:border-zinc-600'
      }`}
    >
      <div className="relative w-full flex-1 bg-zinc-950 rounded overflow-hidden flex items-center justify-center">
        {thumb ? (
          <img
            src={thumb}
            alt={shortFileName}
            className="h-full w-full object-contain"
            loading="lazy"
          />
        ) : (
          <FileImage className="w-6 h-6 text-zinc-700 animate-pulse" />
        )}

        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[10px] font-bold bg-black/80 rounded text-zinc-100">
          #{page.index + 1}
        </span>

        <span
          className="absolute top-1.5 right-1.5"
          title={page.status === 'error' ? page.errorMessage || 'Lỗi dịch trang này' : undefined}
        >
          {page.status === 'processing' && <Loader2 className="w-4 h-4 text-amber-400 animate-spin" />}
          {page.status === 'done' && <CheckCircle2 className="w-4 h-4 text-emerald-400 fill-zinc-950" />}
          {page.status === 'error' && <AlertCircle className="w-4 h-4 text-rose-500 fill-zinc-950" />}
        </span>

        {page.chapterName && page.chapterName !== 'Mặc định' && page.chapterName !== 'Ảnh rời' && (
          <span className="absolute bottom-1 left-1 right-1 px-1.5 py-0.5 text-[9px] truncate bg-black/75 rounded text-sky-300 text-center">
            {page.chapterName}
          </span>
        )}
      </div>

      <div className="w-full flex items-center justify-between text-[11px] text-zinc-400 px-0.5 shrink-0">
        <span className="truncate max-w-[105px]" title={page.name}>
          {shortFileName}
        </span>
        {page.blocks.length > 0 && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-medium">
            {page.blocks.length} ô
          </span>
        )}
      </div>
    </button>
  );
};

export const SidebarPages: React.FC<SidebarPagesProps> = ({ pages, activeIndex, onSelectPage }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const isHoveringSidebarRef = useRef(false);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(600);
  const [jumpInput, setJumpInput] = useState('');

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateHeight = () => setViewportH(el.clientHeight || 600);
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Chỉ tự cuộn thanh bên trái khi người dùng KHÔNG đang rê chuột kéo tìm trang bên trái
  useEffect(() => {
    const el = containerRef.current;
    if (!el || pages.length === 0 || isHoveringSidebarRef.current) return;
    const targetTop = activeIndex * ITEM_HEIGHT;
    const targetBottom = targetTop + ITEM_HEIGHT;
    if (targetTop < el.scrollTop || targetBottom > el.scrollTop + el.clientHeight) {
      el.scrollTo({ top: Math.max(0, targetTop - el.clientHeight / 4), behavior: 'auto' });
    }
  }, [activeIndex, pages.length]);

  const totalHeight = pages.length * ITEM_HEIGHT;
  const startIdx = Math.max(0, Math.floor(scrollTop / ITEM_HEIGHT) - OVERSCAN);
  const endIdx = Math.min(pages.length - 1, Math.ceil((scrollTop + viewportH) / ITEM_HEIGHT) + OVERSCAN);

  const visibleItems: MangaPage[] = [];
  for (let i = startIdx; i <= endIdx; i++) {
    if (pages[i]) visibleItems.push(pages[i]);
  }

  const translatedCount = pages.filter((p) => p.status === 'done' || p.blocks.length > 0).length;

  const executeJump = () => {
    const n = parseInt(jumpInput.trim(), 10);
    if (!Number.isNaN(n) && pages.length > 0) {
      const clamped = Math.max(1, Math.min(pages.length, n));
      const idx = clamped - 1;
      onSelectPage(idx);
      setJumpInput('');
      // Cuộn luôn cột trái tới đúng thumbnail trang vừa nhảy tới
      if (containerRef.current) {
        containerRef.current.scrollTo({
          top: Math.max(0, idx * ITEM_HEIGHT - 20),
          behavior: 'auto',
        });
      }
    }
  };

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    executeJump();
  };

  return (
    <aside
      onMouseEnter={() => {
        isHoveringSidebarRef.current = true;
      }}
      onMouseLeave={() => {
        isHoveringSidebarRef.current = false;
      }}
      className="w-48 bg-zinc-900/90 border-r border-zinc-800 flex flex-col shrink-0"
    >
      <div className="p-2.5 border-b border-zinc-800 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-zinc-200">Trang ({pages.length})</span>
          <span className="text-emerald-400 font-medium">Đã dịch: {translatedCount}</span>
        </div>
        {pages.length > 1 && (
          <form onSubmit={handleJumpSubmit} className="flex gap-1">
            <input
              type="number"
              min={1}
              max={pages.length}
              value={jumpInput}
              onChange={(e) => setJumpInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  executeJump();
                }
              }}
              placeholder={`1 - ${pages.length}`}
              className="flex-1 min-w-0 px-2 py-1 text-xs bg-zinc-950 border border-zinc-700 rounded focus:outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              className="px-2 py-1 text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white rounded shrink-0"
            >
              Đi
            </button>
          </form>
        )}
      </div>

      <div
        ref={containerRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="flex-1 overflow-y-auto px-2 py-2 relative"
      >
        {pages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-zinc-500 text-xs px-3">
            Mở file CBZ, PDF hoặc Ảnh để bắt đầu
          </div>
        ) : (
          <div style={{ height: `${totalHeight}px`, position: 'relative' }}>
            {visibleItems.map((page) => (
              <div
                key={page.id}
                style={{
                  position: 'absolute',
                  top: `${page.index * ITEM_HEIGHT}px`,
                  left: 0,
                  right: 0,
                  height: `${ITEM_HEIGHT}px`,
                }}
              >
                <PageThumbItem
                  page={page}
                  isActive={page.index === activeIndex}
                  onClick={() => onSelectPage(page.index)}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};
