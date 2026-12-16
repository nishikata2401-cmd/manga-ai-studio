import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Languages,
  Layers,
  Loader2,
  PanelLeft,
  PanelRight,
  Play,
  Settings,
  Square,
  Trash2,
  Upload,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AppSettings, DEFAULT_SETTINGS, MangaPage, TextBlock, ViewMode } from './types/manga';
import { loadMangaFiles } from './services/fileLoader';
import { translateMangaPageWithGemini } from './services/geminiService';
import {
  clearBookCache,
  computeBookIdentity,
  exportTranslationJson,
  loadBookCache,
  parseTranslationJson,
  saveAllPagesToCache,
  savePageToCache,
} from './services/cacheService';
import { SidebarPages } from './components/SidebarPages';
import { CalloutReader } from './components/CalloutReader';
import { StudyPanel } from './components/StudyPanel';
import { SettingsModal } from './components/SettingsModal';

const SETTINGS_STORAGE_KEY = 'manga_ai_callout_settings_v2';

function loadSavedSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
      if (parsed.geminiModel?.startsWith('gemini-2')) {
        parsed.geminiModel = 'gemini-4-hydrogen';
      }
      return parsed;
    }
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(loadSavedSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [bookInfo, setBookInfo] = useState<{ bookKey: string; bookTitle: string }>({
    bookKey: '',
    bookTitle: '',
  });
  const [pages, setPages] = useState<MangaPage[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [activeOriginalUrl, setActiveOriginalUrl] = useState('');

  const [viewMode, setViewMode] = useState<ViewMode>('vi');
  const [zoom, setZoom] = useState(1);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);

  const [showSidebar, setShowSidebar] = useState(true);
  const [showStudyPanel, setShowStudyPanel] = useState(false);

  const [isBusy, setIsBusy] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const batchStopRef = useRef(false);
  const prefetchingIdsRef = useRef<Set<string>>(new Set());
  const [statusMsg, setStatusMsg] = useState('Sẵn sàng. Mở file CBZ, PDF hoặc ảnh truyện để đọc.');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const importJsonRef = useRef<HTMLInputElement>(null);

  const activePage = pages[activeIndex] || null;
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  // Lưu cài đặt vào localStorage
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  // Lazy load ảnh trang hiện tại
  useEffect(() => {
    if (!activePage) {
      setActiveOriginalUrl('');
      return;
    }
    let cancelled = false;
    setSelectedBlockId(null);

    activePage
      .getOriginalDataUrl()
      .then((url) => {
        if (!cancelled) setActiveOriginalUrl(url);
      })
      .catch((err) => {
        if (!cancelled) setStatusMsg(`Lỗi nạp ảnh trang: ${String(err)}`);
      });

    return () => {
      cancelled = true;
    };
  }, [activePage?.id]);

  const updatePageById = useCallback((pageId: string, updater: (p: MangaPage) => MangaPage) => {
    setPages((prev) => prev.map((p) => (p.id === pageId ? updater(p) : p)));
  }, []);

  // Dịch 1 trang + tự động lưu vào IndexedDB
  const translatePage = useCallback(
    async (page: MangaPage, silent = false) => {
      if (!settings.geminiApiKey.trim()) {
        if (!silent) setSettingsOpen(true);
        throw new Error('Vui lòng nhập Gemini API Key.');
      }

      updatePageById(page.id, (p) => ({ ...p, status: 'processing', errorMessage: undefined }));
      if (!silent) {
        setStatusMsg(`Đang dịch song ngữ trang #${page.index + 1} (${settings.geminiModel})...`);
      }

      try {
        const origUrl = await page.getOriginalDataUrl();

        // Lấy ngữ cảnh 5 câu thoại cuối từ trang trước đó (nếu đã dịch) để giữ xưng hô tự nhiên
        const prevPage = pagesRef.current[page.index - 1];
        const prevContext =
          prevPage?.blocks.map((b) => `${b.originalText} -> ${b.translatedText}`) || [];

        const blocks = await translateMangaPageWithGemini(origUrl, settings, prevContext);

        updatePageById(page.id, (p) => ({
          ...p,
          blocks,
          status: 'done',
          fromCache: false,
        }));

        // Lưu vĩnh viễn vào IndexedDB ngay lập tức
        if (bookInfo.bookKey) {
          await savePageToCache(bookInfo.bookKey, bookInfo.bookTitle, page.name, blocks);
        }

        if (!silent) {
          setStatusMsg(
            `Đã dịch & lưu tự động trang #${page.index + 1}: ${blocks.length} khung thoại.`
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        updatePageById(page.id, (p) => ({ ...p, status: 'error', errorMessage: msg }));
        if (!silent) setStatusMsg(`Lỗi trang #${page.index + 1}: ${msg}`);
        throw err;
      }
    },
    [settings, bookInfo, updatePageById]
  );

  // Tự động dịch ngầm trang kế tiếp nếu người dùng bật tính năng Auto-Prefetch
  useEffect(() => {
    if (!settings.autoPrefetchNext || !settings.geminiApiKey.trim() || batchRunning) return;
    const nextPage = pages[activeIndex + 1];
    if (!nextPage || nextPage.status !== 'idle' || nextPage.blocks.length > 0) return;
    if (prefetchingIdsRef.current.has(nextPage.id)) return;

    prefetchingIdsRef.current.add(nextPage.id);
    translatePage(nextPage, true)
      .catch(() => {})
      .finally(() => {
        prefetchingIdsRef.current.delete(nextPage.id);
      });
  }, [activeIndex, pages, settings.autoPrefetchNext, settings.geminiApiKey, batchRunning, translatePage]);

  // Phím tắt tiện dụng khi đọc truyện
  useEffect(() => {
    const isTyping = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if (e.code === 'ArrowRight' && pages.length > 0) {
        setActiveIndex((i) => Math.min(pages.length - 1, i + 1));
      } else if (e.code === 'ArrowLeft' && pages.length > 0) {
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === '1') {
        setViewMode('vi');
      } else if (e.key === '2') {
        setViewMode('bilingual');
      } else if (e.key === '3') {
        setViewMode('hover');
      } else if ((e.key === 't' || e.key === 'T') && activePage && !isBusy) {
        setIsBusy(true);
        translatePage(activePage)
          .catch(() => {})
          .finally(() => setIsBusy(false));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pages.length, activePage, isBusy, translatePage]);

  // Mở truyện + Tự động khôi phục mọi trang đã dịch từ IndexedDB
  const handleOpenFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsBusy(true);
    setStatusMsg('Đang mở truyện & kiểm tra bộ nhớ bản dịch đã lưu...');

    try {
      const identity = computeBookIdentity(files);
      const loadedPages = await loadMangaFiles(files);
      const cached = await loadBookCache(identity.bookKey);

      let restoredCount = 0;
      const mergedPages = loadedPages.map((p) => {
        const entry = cached?.pages[p.name];
        if (entry && Array.isArray(entry.blocks)) {
          restoredCount += 1;
          return {
            ...p,
            blocks: entry.blocks,
            status: 'done' as const,
            fromCache: true,
          };
        }
        return p;
      });

      setBookInfo(identity);
      setPages(mergedPages);
      setActiveIndex(0);
      setSelectedBlockId(null);

      if (restoredCount > 0) {
        setStatusMsg(
          `Đã mở ${mergedPages.length} trang — tự động khôi phục ${restoredCount} trang đã dịch từ bộ nhớ (0 tốn API)!`
        );
      } else {
        setStatusMsg(`Đã mở "${identity.bookTitle}" (${mergedPages.length} trang).`);
      }
    } catch (err) {
      setStatusMsg(`Lỗi mở file: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsBusy(false);
      e.target.value = '';
    }
  };

  const handleTranslateCurrent = async () => {
    if (!activePage || isBusy) return;
    setIsBusy(true);
    try {
      await translatePage(activePage);
    } catch {
      // handled
    } finally {
      setIsBusy(false);
    }
  };

  // Dịch hàng loạt thông minh: tự động bỏ qua các trang đã dịch/đã lưu cache!
  const handleBatchTranslate = async () => {
    if (!pages.length || isBusy) return;
    if (!settings.geminiApiKey.trim()) {
      setSettingsOpen(true);
      return;
    }

    const input = window.prompt(
      `Dịch tự động bao nhiêu trang kể từ trang #${activeIndex + 1}? (Sẽ tự bỏ qua các trang đã có sẵn bản dịch lưu trong bộ nhớ)`,
      String(Math.min(15, pages.length - activeIndex))
    );
    const count = parseInt(input || '', 10);
    if (Number.isNaN(count) || count <= 0) return;

    const endIdx = Math.min(pages.length - 1, activeIndex + count - 1);
    batchStopRef.current = false;
    setBatchRunning(true);
    setIsBusy(true);

    try {
      for (let i = activeIndex; i <= endIdx; i++) {
        if (batchStopRef.current) {
          setStatusMsg(`Đã dừng dịch hàng loạt tại trang #${i + 1}.`);
          break;
        }
        const target = pagesRef.current[i];
        if (!target) continue;

        if (target.status === 'done' && target.blocks.length > 0) {
          setStatusMsg(`Bỏ qua trang #${i + 1} (đã có bản dịch lưu sẵn).`);
          continue;
        }

        setActiveIndex(i);
        await translatePage(target);
        await new Promise((r) => setTimeout(r, 500));
      }
    } catch {
      // Dừng nếu lỗi API
    } finally {
      setBatchRunning(false);
      setIsBusy(false);
    }
  };

  // Cập nhật nội dung hoặc vị trí kéo thả thẻ + tự lưu ngay vào IndexedDB
  const handleUpdateBlock = useCallback(
    (blockId: string, patch: Partial<TextBlock>) => {
      if (!activePage) return;
      let nextBlocks: TextBlock[] = [];

      setPages((prev) =>
        prev.map((p) => {
          if (p.id !== activePage.id) return p;
          nextBlocks = p.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b));
          return { ...p, blocks: nextBlocks };
        })
      );

      if (bookInfo.bookKey && nextBlocks.length > 0) {
        void savePageToCache(bookInfo.bookKey, bookInfo.bookTitle, activePage.name, nextBlocks);
      }
    },
    [activePage, bookInfo]
  );

  const handleDeleteBlock = (blockId: string) => {
    if (!activePage) return;
    const nextBlocks = activePage.blocks.filter((b) => b.id !== blockId);
    updatePageById(activePage.id, (p) => ({ ...p, blocks: nextBlocks }));
    if (selectedBlockId === blockId) setSelectedBlockId(null);
    if (bookInfo.bookKey) {
      void savePageToCache(bookInfo.bookKey, bookInfo.bookTitle, activePage.name, nextBlocks);
    }
  };

  const handleResetAllPositions = () => {
    if (!activePage) return;
    const nextBlocks = activePage.blocks.map((b) => ({ ...b, customOffset: undefined }));
    updatePageById(activePage.id, (p) => ({ ...p, blocks: nextBlocks }));
    if (bookInfo.bookKey) {
      void savePageToCache(bookInfo.bookKey, bookInfo.bookTitle, activePage.name, nextBlocks);
    }
  };

  // Nhập file bản dịch .manga-trans.json
  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || pages.length === 0) return;
    try {
      const record = await parseTranslationJson(file);
      let matched = 0;
      const updatedPages = pages.map((p) => {
        const entry = record.pages[p.name];
        if (entry && Array.isArray(entry.blocks)) {
          matched += 1;
          return { ...p, blocks: entry.blocks, status: 'done' as const, fromCache: true };
        }
        return p;
      });
      setPages(updatedPages);
      if (bookInfo.bookKey) {
        await saveAllPagesToCache(bookInfo.bookKey, bookInfo.bookTitle, updatedPages);
      }
      setStatusMsg(`Đã nhập và lưu vĩnh viễn bản dịch cho ${matched} trang.`);
    } catch (err) {
      setStatusMsg(`Lỗi nhập file dịch: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleClearBookCache = async () => {
    if (!bookInfo.bookKey) return;
    const ok = window.confirm('Xóa toàn bộ bản dịch đã lưu của bộ truyện hiện tại?');
    if (!ok) return;
    await clearBookCache(bookInfo.bookKey);
    setPages((prev) => prev.map((p) => ({ ...p, blocks: [], status: 'idle', fromCache: false })));
    setStatusMsg('Đã xóa bộ nhớ bản dịch của bộ truyện này.');
  };

  const translatedCount = pages.filter((p) => p.status === 'done' || p.blocks.length > 0).length;

  return (
    <div className="h-screen w-screen flex flex-col bg-zinc-950 text-zinc-100 overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".cbz,.zip,.pdf,image/*"
        onChange={handleOpenFiles}
        className="hidden"
      />
      <input
        ref={importJsonRef}
        type="file"
        accept=".json"
        onChange={handleImportJson}
        className="hidden"
      />

      {/* Thanh công cụ trên cùng */}
      <header className="h-13 py-2 bg-zinc-900 border-b border-zinc-800 px-3 flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
        {/* Trái: Mở truyện + Dịch */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setShowSidebar((s) => !s)}
            className={`p-1.5 rounded-lg border ${
              showSidebar
                ? 'bg-zinc-800 border-zinc-700 text-zinc-100'
                : 'bg-zinc-950 border-zinc-800 text-zinc-500 hover:text-zinc-200'
            }`}
            title="Ẩn/hiện thanh danh sách trang"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1.5 pr-2 border-r border-zinc-800">
            <Layers className="w-5 h-5 text-sky-400" />
            <span className="font-bold text-sm hidden sm:inline">MangaAI Reader</span>
          </div>

          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isBusy}
            className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-xs font-medium flex items-center gap-1.5"
          >
            <FolderOpen className="w-4 h-4 text-sky-400" /> Mở truyện
          </button>

          <button
            onClick={handleTranslateCurrent}
            disabled={!activePage || isBusy}
            className="px-3 py-1.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-40 rounded-lg text-xs font-semibold flex items-center gap-1.5 text-white shadow"
            title="Dịch trang hiện tại (Phím tắt: T)"
          >
            {isBusy && !batchRunning ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Wand2 className="w-4 h-4" />
            )}
            {activePage?.blocks.length ? 'Dịch lại trang' : 'Dịch trang này'}
          </button>

          {!batchRunning ? (
            <button
              onClick={handleBatchTranslate}
              disabled={!activePage || isBusy}
              className="px-2.5 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 disabled:opacity-40 rounded-lg text-xs font-medium text-emerald-300 flex items-center gap-1"
            >
              <Play className="w-3.5 h-3.5" /> Hàng loạt
            </button>
          ) : (
            <button
              onClick={() => {
                batchStopRef.current = true;
              }}
              className="px-2.5 py-1.5 bg-rose-600 hover:bg-rose-500 rounded-lg text-xs font-semibold text-white flex items-center gap-1"
            >
              <Square className="w-3.5 h-3.5" /> Dừng
            </button>
          )}
        </div>

        {/* Giữa: 3 chế độ xem Tiếng Việt / Song ngữ / Luyện đọc Hover */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex bg-zinc-950 rounded-lg p-0.5 border border-zinc-800 text-xs">
            <button
              onClick={() => setViewMode('vi')}
              className={`px-2.5 py-1 rounded-md flex items-center gap-1 transition ${
                viewMode === 'vi' ? 'bg-sky-600 text-white font-semibold' : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Chỉ hiện thẻ tiếng Việt gọn gàng (Phím 1)"
            >
              <Eye className="w-3.5 h-3.5" /> Tiếng Việt
            </button>
            <button
              onClick={() => setViewMode('bilingual')}
              className={`px-2.5 py-1 rounded-md flex items-center gap-1 transition ${
                viewMode === 'bilingual'
                  ? 'bg-amber-500 text-zinc-950 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Hiện cả bản gốc Nhật/Anh + phiên âm + tiếng Việt (Phím 2)"
            >
              <Languages className="w-3.5 h-3.5" /> Song ngữ
            </button>
            <button
              onClick={() => setViewMode('hover')}
              className={`px-2.5 py-1 rounded-md flex items-center gap-1 transition ${
                viewMode === 'hover'
                  ? 'bg-emerald-600 text-white font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Ẩn thẻ dịch — rê chuột vào ô thoại mới hiện để luyện đọc (Phím 3)"
            >
              <EyeOff className="w-3.5 h-3.5" /> Luyện đọc
            </button>
          </div>

          <div className="flex items-center gap-0.5 bg-zinc-950 rounded-lg px-1 py-0.5 border border-zinc-800">
            <button
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))}
              className="p-1 text-zinc-400 hover:text-white"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] w-10 text-center text-zinc-300">{Math.round(zoom * 100)}%</span>
            <button
              onClick={() => setZoom((z) => Math.min(2.0, Number((z + 0.1).toFixed(2))))}
              className="p-1 text-zinc-400 hover:text-white"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Phải: Lưu/Xuất bản dịch, Bảng học tập, Cài đặt */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => exportTranslationJson(bookInfo.bookKey, bookInfo.bookTitle, pages)}
            disabled={translatedCount === 0}
            className="px-2 py-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 rounded-lg text-xs flex items-center gap-1"
            title="Xuất file sao lưu bản dịch (.manga-trans.json) nhẹ để mang sang máy khác"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" /> Xuất dịch
          </button>
          <button
            onClick={() => importJsonRef.current?.click()}
            disabled={pages.length === 0}
            className="px-2 py-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 rounded-lg text-xs flex items-center gap-1"
            title="Nạp file bản dịch (.manga-trans.json)"
          >
            <Upload className="w-3.5 h-3.5 text-sky-400" /> Nạp dịch
          </button>
          <button
            onClick={handleClearBookCache}
            disabled={translatedCount === 0}
            className="p-1.5 bg-zinc-800 hover:bg-rose-600/30 disabled:opacity-30 rounded-lg text-zinc-400 hover:text-rose-300"
            title="Xóa bản dịch đã lưu của truyện này"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setShowStudyPanel((s) => !s)}
            className={`p-1.5 rounded-lg border ${
              showStudyPanel
                ? 'bg-sky-600 border-sky-500 text-white'
                : 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:text-white'
            }`}
            title="Bật/tắt Bảng hội thoại song ngữ & Chỉnh sửa"
          >
            <PanelRight className="w-4 h-4" />
          </button>

          <button
            onClick={() => setSettingsOpen(true)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 ${
              settings.geminiApiKey
                ? 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                : 'bg-amber-500 text-zinc-950 animate-pulse'
            }`}
          >
            <Settings className="w-4 h-4" /> API
          </button>
        </div>
      </header>

      {/* Khu vực đọc chính */}
      <div className="flex-1 flex min-h-0">
        {showSidebar && (
          <SidebarPages pages={pages} activeIndex={activeIndex} onSelectPage={setActiveIndex} />
        )}

        <CalloutReader
          page={activePage}
          originalUrl={activeOriginalUrl}
          viewMode={viewMode}
          zoom={zoom}
          settings={settings}
          selectedBlockId={selectedBlockId}
          isBusy={isBusy}
          onSelectBlock={setSelectedBlockId}
          onUpdateBlock={handleUpdateBlock}
          onTranslateCurrentPage={handleTranslateCurrent}
        />

        {showStudyPanel && (
          <StudyPanel
            page={activePage}
            selectedBlockId={selectedBlockId}
            onSelectBlock={setSelectedBlockId}
            onUpdateBlock={handleUpdateBlock}
            onDeleteBlock={handleDeleteBlock}
            onResetAllPositions={handleResetAllPositions}
          />
        )}
      </div>

      {/* Thanh trạng thái dưới cùng */}
      <footer className="h-8 bg-zinc-900 border-t border-zinc-800 px-3 flex items-center justify-between text-xs text-zinc-400 shrink-0">
        <div className="flex items-center gap-2 truncate max-w-[60%]">
          <Database className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="truncate">{statusMsg}</span>
        </div>

        <div className="flex items-center gap-3">
          {pages.length > 0 && (
            <div className="flex items-center gap-1">
              <button
                onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                disabled={activeIndex <= 0}
                className="p-0.5 hover:text-white disabled:opacity-30"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-zinc-200 font-medium">
                Trang {activeIndex + 1} / {pages.length}
              </span>
              <button
                onClick={() => setActiveIndex((i) => Math.min(pages.length - 1, i + 1))}
                disabled={activeIndex >= pages.length - 1}
                className="p-0.5 hover:text-white disabled:opacity-30"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
          <span className="hidden lg:inline text-[11px] text-zinc-500">
            Phím <b>T</b>: Dịch | <b>1/2/3</b>: Việt / Song ngữ / Luyện đọc | <b>←/→</b>: Chuyển trang
          </span>
        </div>
      </footer>

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onChange={setSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
