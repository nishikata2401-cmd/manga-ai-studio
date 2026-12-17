import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookMarked,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  Languages,
  Layers,
  Loader2,
  Paintbrush,
  Palette,
  PanelLeft,
  PanelRight,
  Play,
  Rows3,
  Save,
  Settings,
  Square,
  Trash2,
  Upload,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { MANGA_GENRES, MangaGenreId, READER_THEMES } from './data/mangaGenres';
import {
  AppSettings,
  AppWorkspaceMode,
  DEFAULT_SETTINGS,
  MangaPage,
  ReadingLayout,
  StoryContext,
  TextBlock,
  ViewMode,
} from './types/manga';
import { loadMangaFiles } from './services/fileLoader';
import { getAllApiKeys, translateMangaPageWithGemini } from './services/geminiService';
import { cleanAndPrepareTypesetPage, redrawSingleBlock } from './services/mangaCleanService';
import {
  clearBookCache,
  computeBookIdentity,
  deleteBookContextFromCache,
  loadBookCache,
  parseTranslationJson,
  saveAllPagesToCache,
  saveBookContextToCache,
  savePageToCache,
} from './services/cacheService';
import { SidebarPages } from './components/SidebarPages';
import { CalloutReader } from './components/CalloutReader';
import { TypesetCanvas } from './components/TypesetCanvas';
import { StudyPanel } from './components/StudyPanel';
import { SettingsModal } from './components/SettingsModal';
import { ContextModal } from './components/ContextModal';
import { ExportModal } from './components/ExportModal';
import { BatchTranslateModal } from './components/BatchTranslateModal';

const SETTINGS_STORAGE_KEY = 'manga_ai_callout_settings_v3';

function loadSavedSettings(): AppSettings {
  try {
    const raw =
      localStorage.getItem(SETTINGS_STORAGE_KEY) ||
      localStorage.getItem('manga_ai_callout_settings_v2');
    if (raw) {
      const parsed: AppSettings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
      if (parsed.geminiModel?.startsWith('gemini-2')) {
        parsed.geminiModel = 'gemini-4-hydrogen';
      }
      const keys = getAllApiKeys(parsed);
      parsed.geminiApiKeys = keys;
      parsed.activeApiKeyIndex =
        keys.length > 0 ? Math.min(parsed.activeApiKeyIndex || 0, keys.length - 1) : 0;
      parsed.geminiApiKey = keys[parsed.activeApiKeyIndex] || '';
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
  const [contextModalOpen, setContextModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);

  const [bookInfo, setBookInfo] = useState<{ bookKey: string; bookTitle: string }>({
    bookKey: '',
    bookTitle: '',
  });
  const [pages, setPages] = useState<MangaPage[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [scrollRequestToken, setScrollRequestToken] = useState(0);

  // 2 chế độ: 'callout' (Thẻ nổi 2 lề) | 'typeset' (Xóa thoại + Gemini AI Redraw + Điền chữ trực tiếp)
  const [workspaceMode, setWorkspaceMode] = useState<AppWorkspaceMode>('callout');
  const [readingLayout, setReadingLayout] = useState<ReadingLayout>('scroll');
  const [viewMode, setViewMode] = useState<ViewMode>('vi');
  const [zoom, setZoom] = useState(1);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);

  const [storyContext, setStoryContext] = useState<StoryContext | null>(null);
  const [contextSavedPermanently, setContextSavedPermanently] = useState(false);

  const [showSidebar, setShowSidebar] = useState(true);
  const [showStudyPanel, setShowStudyPanel] = useState(false);

  const [isBusy, setIsBusy] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const batchStopRef = useRef(false);
  const prefetchingIdsRef = useRef<Set<string>>(new Set());
  const [statusMsg, setStatusMsg] = useState('Sẵn sàng. Mở file CBZ, PDF hoặc ảnh truyện để đọc hoặc Redraw.');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const importJsonRef = useRef<HTMLInputElement>(null);

  const activePage = pages[activeIndex] || null;
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  const hasApiKeys = getAllApiKeys(settings).length > 0;

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  const updatePageById = useCallback((pageId: string, updater: (p: MangaPage) => MangaPage) => {
    setPages((prev) => prev.map((p) => (p.id === pageId ? updater(p) : p)));
  }, []);

  const jumpToPage = useCallback((index: number) => {
    setActiveIndex(index);
    setScrollRequestToken((t) => t + 1);
  }, []);

  const handleKeyAutoSwitched = useCallback((newIdx: number, total: number, masked: string) => {
    setSettings((prev) => {
      const keys = getAllApiKeys(prev);
      return {
        ...prev,
        activeApiKeyIndex: newIdx,
        geminiApiKey: keys[newIdx] || prev.geminiApiKey,
      };
    });
    setStatusMsg(`Key cũ lỗi → đã tự động chuyển sang Key #${newIdx + 1}/${total} (${masked})!`);
  }, []);

  const translatePage = useCallback(
    async (page: MangaPage, silent = false): Promise<TextBlock[]> => {
      if (getAllApiKeys(settings).length === 0) {
        if (!silent) setSettingsOpen(true);
        throw new Error('Vui lòng thêm ít nhất 1 Gemini API Key.');
      }

      updatePageById(page.id, (p) => ({ ...p, status: 'processing', errorMessage: undefined }));
      if (!silent) {
        setStatusMsg(`Đang OCR & dịch trang #${page.index + 1} (${settings.geminiModel})...`);
      }

      try {
        const origUrl = await page.getOriginalDataUrl();
        const prevPage = pagesRef.current[page.index - 1];
        const prevContext =
          prevPage?.blocks.map((b) => `${b.originalText} -> ${b.translatedText}`) || [];

        const blocks = await translateMangaPageWithGemini(
          origUrl,
          settings,
          prevContext,
          storyContext,
          handleKeyAutoSwitched
        );

        updatePageById(page.id, (p) => ({
          ...p,
          blocks,
          status: 'done',
          fromCache: false,
          errorMessage: undefined,
        }));

        if (bookInfo.bookKey) {
          await savePageToCache(bookInfo.bookKey, bookInfo.bookTitle, page.name, blocks);
        }

        if (!silent) {
          setStatusMsg(`Đã dịch & tự lưu trang #${page.index + 1}: ${blocks.length} ô thoại.`);
        }
        return blocks;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        updatePageById(page.id, (p) => ({ ...p, status: 'error', errorMessage: msg }));
        if (!silent) setStatusMsg(`Lỗi trang #${page.index + 1}: ${msg}`);
        throw err;
      }
    },
    [settings, bookInfo, storyContext, updatePageById, handleKeyAutoSwitched]
  );

  // Quy trình trọn gói: OCR+Dịch (nếu chưa dịch) -> Xóa bóng thoại giữ viền + Gemini AI Redraw nền -> Điền chữ dàn bầu dục!
  const handleAutoCleanAndTypeset = useCallback(
    async (page: MangaPage) => {
      if (isBusy) return;
      if (!hasApiKeys) {
        setSettingsOpen(true);
        return;
      }
      setIsBusy(true);
      try {
        let blocks = page.blocks;
        if (blocks.length === 0) {
          blocks = await translatePage(page, false);
        }
        if (blocks.length === 0) {
          setStatusMsg(`Trang #${page.index + 1} không phát hiện khung thoại nào.`);
          return;
        }

        const origUrl = await page.getOriginalDataUrl();
        const res = await cleanAndPrepareTypesetPage(
          origUrl,
          blocks,
          settings,
          (msg) => setStatusMsg(`Trang #${page.index + 1}: ${msg}`),
          handleKeyAutoSwitched
        );

        updatePageById(page.id, (p) => ({
          ...p,
          cleanedDataUrl: res.cleanedDataUrl,
          blocks: res.updatedBlocks,
          status: 'done',
        }));

        if (bookInfo.bookKey) {
          await savePageToCache(bookInfo.bookKey, bookInfo.bookTitle, page.name, res.updatedBlocks);
        }

        const summary = `Hoàn tất trang #${page.index + 1}: ${res.solidCount} bóng thoại (0 API) + ${res.redrawCount} vùng AI Redraw!`;
        setStatusMsg(res.warning ? `${summary} Lưu ý Redraw: ${res.warning}` : summary);
      } catch (err) {
        setStatusMsg(`Lỗi Redraw & Typeset: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setIsBusy(false);
      }
    },
    [isBusy, hasApiKeys, translatePage, settings, handleKeyAutoSwitched, updatePageById, bookInfo]
  );

  // Chạy Gemini AI Redraw lại riêng 1 ô thoại bất kỳ
  const handleRedrawSingleBlock = useCallback(
    async (page: MangaPage, block: TextBlock) => {
      if (isBusy) return;
      if (!hasApiKeys) {
        setSettingsOpen(true);
        return;
      }
      setIsBusy(true);
      setStatusMsg(`Đang dùng ${settings.redrawModel} Redraw riêng ô thoại này...`);
      try {
        const baseSrc = page.cleanedDataUrl || (await page.getOriginalDataUrl());
        const nextCleaned = await redrawSingleBlock(baseSrc, block, settings, handleKeyAutoSwitched);
        updatePageById(page.id, (p) => ({
          ...p,
          cleanedDataUrl: nextCleaned,
          blocks: p.blocks.map((b) =>
            b.id === block.id
              ? { ...b, isBackgroundText: true, strokeColor: b.strokeColor || '#ffffff', strokeWidth: b.strokeWidth ?? 3 }
              : b
          ),
        }));
        setStatusMsg('✓ Đã AI Redraw xong ô thoại này!');
      } catch (err) {
        setStatusMsg(`Lỗi AI Redraw: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setIsBusy(false);
      }
    },
    [isBusy, hasApiKeys, settings, handleKeyAutoSwitched, updatePageById]
  );

  const handleResetCleanedImage = useCallback(
    (page: MangaPage) => {
      updatePageById(page.id, (p) => ({ ...p, cleanedDataUrl: undefined }));
      setStatusMsg(`Đã khôi phục ảnh gốc cho trang #${page.index + 1}.`);
    },
    [updatePageById]
  );

  useEffect(() => {
    if (!settings.autoPrefetchNext || !hasApiKeys || batchRunning || workspaceMode !== 'callout') return;
    const nextPage = pages[activeIndex + 1];
    if (!nextPage || nextPage.status !== 'idle' || nextPage.blocks.length > 0) return;
    if (prefetchingIdsRef.current.has(nextPage.id)) return;

    prefetchingIdsRef.current.add(nextPage.id);
    translatePage(nextPage, true)
      .catch(() => {})
      .finally(() => {
        prefetchingIdsRef.current.delete(nextPage.id);
      });
  }, [activeIndex, pages, settings.autoPrefetchNext, hasApiKeys, batchRunning, workspaceMode, translatePage]);

  useEffect(() => {
    const isTyping = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      return ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target) || contextModalOpen || settingsOpen || exportModalOpen || batchModalOpen) return;
      if (e.code === 'ArrowRight' && pages.length > 0) {
        jumpToPage(Math.min(pages.length - 1, activeIndex + 1));
      } else if (e.code === 'ArrowLeft' && pages.length > 0) {
        jumpToPage(Math.max(0, activeIndex - 1));
      } else if (e.code === 'Escape') {
        setSelectedBlockId(null);
        setThemeMenuOpen(false);
      } else if (e.key === '1') {
        setViewMode('vi');
      } else if (e.key === '2') {
        setViewMode('bilingual');
      } else if (e.key === '3') {
        setViewMode('hover');
      } else if ((e.key === 't' || e.key === 'T') && activePage && !isBusy) {
        if (workspaceMode === 'typeset') {
          void handleAutoCleanAndTypeset(activePage);
        } else {
          setIsBusy(true);
          translatePage(activePage)
            .catch(() => {})
            .finally(() => setIsBusy(false));
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    pages.length,
    activeIndex,
    activePage,
    isBusy,
    workspaceMode,
    contextModalOpen,
    settingsOpen,
    exportModalOpen,
    batchModalOpen,
    jumpToPage,
    translatePage,
    handleAutoCleanAndTypeset,
  ]);

  const handleOpenFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsBusy(true);
    setStatusMsg('Đang mở truyện & kiểm tra bộ nhớ lưu...');

    try {
      const identity = computeBookIdentity(files);
      const loadedPages = await loadMangaFiles(files);
      const cached = await loadBookCache(identity.bookKey);

      let restoredCount = 0;
      const mergedPages = loadedPages.map((p) => {
        const entry = cached?.pages[p.name];
        if (entry && Array.isArray(entry.blocks)) {
          restoredCount += 1;
          return { ...p, blocks: entry.blocks, status: 'done' as const, fromCache: true };
        }
        return p;
      });

      setBookInfo(identity);
      setPages(mergedPages);
      setActiveIndex(0);
      setScrollRequestToken((t) => t + 1);
      setSelectedBlockId(null);

      if (cached?.storyContext) {
        setStoryContext(cached.storyContext);
        setContextSavedPermanently(true);
      } else {
        setStoryContext(null);
        setContextSavedPermanently(false);
      }

      const ctxMsg = cached?.storyContext ? ' + đã nạp Ngữ cảnh nhân vật' : '';
      setStatusMsg(
        restoredCount > 0 || cached?.storyContext
          ? `Đã mở ${mergedPages.length} trang — khôi phục ${restoredCount} trang đã dịch${ctxMsg}!`
          : `Đã mở "${identity.bookTitle}" (${mergedPages.length} trang).`
      );
    } catch (err) {
      setStatusMsg(`Lỗi mở file: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsBusy(false);
      e.target.value = '';
    }
  };

  const handleTranslateOne = useCallback(
    async (page: MangaPage) => {
      if (isBusy) return;
      if (workspaceMode === 'typeset') {
        await handleAutoCleanAndTypeset(page);
        return;
      }
      setIsBusy(true);
      try {
        await translatePage(page);
      } catch {
        // handled
      } finally {
        setIsBusy(false);
      }
    },
    [isBusy, workspaceMode, handleAutoCleanAndTypeset, translatePage]
  );

  const runBatchTranslate = async (
    startIndex: number,
    endIndex: number,
    skipCached: boolean,
    concurrency: number
  ) => {
    if (!pages.length || isBusy) return;
    if (!hasApiKeys) {
      setSettingsOpen(true);
      return;
    }

    const queue: MangaPage[] = [];
    for (let i = startIndex; i <= endIndex; i++) {
      const p = pagesRef.current[i];
      if (!p) continue;
      if (skipCached && p.status === 'done' && p.blocks.length > 0 && (workspaceMode !== 'typeset' || Boolean(p.cleanedDataUrl))) {
        continue;
      }
      queue.push(p);
    }

    if (queue.length === 0) {
      setStatusMsg('Tất cả các trang trong phạm vi này đều đã xử lý xong!');
      return;
    }

    batchStopRef.current = false;
    setBatchRunning(true);
    setIsBusy(true);

    try {
      const step = workspaceMode === 'typeset' ? 1 : Math.max(1, Math.min(3, concurrency));
      for (let i = 0; i < queue.length; i += step) {
        if (batchStopRef.current) {
          setStatusMsg('Đã dừng dịch hàng loạt.');
          break;
        }
        const chunk = queue.slice(i, i + step);
        setStatusMsg(
          `Đang xử lý trang ${chunk.map((p) => `#${p.index + 1}`).join(', ')} (${Math.min(
            queue.length,
            i + chunk.length
          )}/${queue.length})...`
        );

        await Promise.allSettled(
          chunk.map(async (p) => {
            let blks = p.blocks;
            if (!blks.length || !skipCached) {
              blks = await translatePage(p, true);
            }
            if (workspaceMode === 'typeset' && blks.length > 0) {
              const origUrl = await p.getOriginalDataUrl();
              const res = await cleanAndPrepareTypesetPage(origUrl, blks, settings, undefined, handleKeyAutoSwitched);
              updatePageById(p.id, (cur) => ({
                ...cur,
                cleanedDataUrl: res.cleanedDataUrl,
                blocks: res.updatedBlocks,
                status: 'done',
              }));
              if (bookInfo.bookKey) {
                await savePageToCache(bookInfo.bookKey, bookInfo.bookTitle, p.name, res.updatedBlocks);
              }
            }
          })
        );
      }
      if (!batchStopRef.current) {
        setStatusMsg(`Hoàn tất xử lý hàng loạt ${queue.length} trang!`);
      }
    } finally {
      setBatchRunning(false);
      setIsBusy(false);
    }
  };

  const handleUpdateBlock = useCallback(
    (pageId: string, blockId: string, patch: Partial<TextBlock>) => {
      let updatedPageName = '';
      let nextBlocks: TextBlock[] = [];

      setPages((prev) =>
        prev.map((p) => {
          if (p.id !== pageId) return p;
          updatedPageName = p.name;
          nextBlocks = p.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b));
          return { ...p, blocks: nextBlocks };
        })
      );

      if (bookInfo.bookKey && updatedPageName) {
        void savePageToCache(bookInfo.bookKey, bookInfo.bookTitle, updatedPageName, nextBlocks);
      }
    },
    [bookInfo]
  );

  const handleDeleteBlockByPage = useCallback(
    (pageId: string, blockId: string) => {
      const target = pagesRef.current.find((p) => p.id === pageId);
      if (!target) return;
      const nextBlocks = target.blocks.filter((b) => b.id !== blockId);
      updatePageById(pageId, (p) => ({ ...p, blocks: nextBlocks }));
      if (selectedBlockId === blockId) setSelectedBlockId(null);
      if (bookInfo.bookKey) {
        void savePageToCache(bookInfo.bookKey, bookInfo.bookTitle, target.name, nextBlocks);
      }
    },
    [bookInfo, selectedBlockId, updatePageById]
  );

  const handleResetAllPositions = () => {
    if (!activePage) return;
    const nextBlocks = activePage.blocks.map((b) => ({ ...b, customOffset: undefined }));
    updatePageById(activePage.id, (p) => ({ ...p, blocks: nextBlocks }));
    if (bookInfo.bookKey) {
      void savePageToCache(bookInfo.bookKey, bookInfo.bookTitle, activePage.name, nextBlocks);
    }
  };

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
      if (record.storyContext) {
        setStoryContext(record.storyContext);
        setContextSavedPermanently(true);
      }
      if (bookInfo.bookKey) {
        await saveAllPagesToCache(bookInfo.bookKey, bookInfo.bookTitle, updatedPages, record.storyContext);
      }
      setStatusMsg(`Đã nạp bản dịch cho ${matched} trang${record.storyContext ? ' + Ngữ cảnh' : ''}.`);
    } catch (err) {
      setStatusMsg(`Lỗi nạp file dịch: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleClearBookCache = async () => {
    if (!bookInfo.bookKey) return;
    const ok = window.confirm('Xóa toàn bộ bản dịch & ngữ cảnh đã lưu của bộ truyện hiện tại?');
    if (!ok) return;
    await clearBookCache(bookInfo.bookKey);
    setPages((prev) =>
      prev.map((p) => ({ ...p, blocks: [], cleanedDataUrl: undefined, status: 'idle', fromCache: false }))
    );
    setStoryContext(null);
    setContextSavedPermanently(false);
    setStatusMsg('Đã xóa bộ nhớ lưu của bộ truyện này.');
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
      <header className="py-2 bg-zinc-900 border-b border-zinc-800 px-3 flex items-center justify-between gap-2 shrink-0 overflow-x-auto relative z-30">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setShowSidebar((s) => !s)}
            className={`p-1.5 rounded-lg border ${
              showSidebar
                ? 'bg-zinc-800 border-zinc-700 text-zinc-100'
                : 'bg-zinc-950 border-zinc-800 text-zinc-500 hover:text-zinc-200'
            }`}
            title="Ẩn/hiện cột trang bên trái"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1 pr-1.5 border-r border-zinc-800">
            <Layers className="w-4 h-4 text-sky-400" />
            <span className="font-bold text-xs hidden 2xl:inline">MangaAI</span>
          </div>

          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isBusy}
            className="px-2.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-xs font-medium flex items-center gap-1.5"
          >
            <FolderOpen className="w-4 h-4 text-sky-400" /> Mở
          </button>

          {/* Chuyển đổi 2 chế độ: Thẻ 2 lề <-> Redraw & Typeset trực tiếp lên tranh */}
          <div className="flex bg-zinc-950 rounded-lg p-0.5 border border-zinc-700 text-xs">
            <button
              onClick={() => setWorkspaceMode('callout')}
              className={`px-2 py-1 rounded-md font-semibold transition ${
                workspaceMode === 'callout' ? 'bg-sky-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Đọc truyện với thẻ dịch nổi 2 bên lề (giữ nguyên chữ gốc)"
            >
              Thẻ 2 lề
            </button>
            <button
              onClick={() => setWorkspaceMode('typeset')}
              className={`px-2 py-1 rounded-md font-semibold flex items-center gap-1 transition ${
                workspaceMode === 'typeset' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Xóa thoại giữ viền + Gemini AI Redraw nền + Điền chữ dàn bầu dục lên tranh"
            >
              <Paintbrush className="w-3.5 h-3.5" /> Redraw &amp; Typeset
            </button>
          </div>

          <select
            value={settings.genre}
            onChange={(e) => setSettings({ ...settings, genre: e.target.value as MangaGenreId })}
            className={`px-2 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer focus:outline-none ${
              settings.genre === 'hentai'
                ? 'bg-pink-950/60 border-pink-500/50 text-pink-200'
                : 'bg-zinc-950 border-zinc-700 text-amber-200'
            }`}
          >
            {MANGA_GENRES.map((g) => (
              <option key={g.id} value={g.id} className="bg-zinc-900 text-zinc-100">
                {g.shortLabel}
              </option>
            ))}
          </select>

          <button
            onClick={() => setContextModalOpen(true)}
            disabled={pages.length === 0}
            className={`px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 border transition disabled:opacity-40 ${
              storyContext
                ? contextSavedPermanently
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-zinc-800 border-zinc-700 text-zinc-200 hover:bg-zinc-700'
            }`}
          >
            <BookMarked className="w-3.5 h-3.5" /> Ngữ cảnh
          </button>

          <button
            onClick={() => activePage && void handleTranslateOne(activePage)}
            disabled={!activePage || isBusy}
            className="px-2.5 py-1.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-40 rounded-lg text-xs font-semibold flex items-center gap-1 text-white shadow"
          >
            {isBusy && !batchRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
            {workspaceMode === 'typeset' ? 'Redraw & Dịch' : 'Dịch'}
          </button>

          {!batchRunning ? (
            <button
              onClick={() => {
                if (!hasApiKeys) {
                  setSettingsOpen(true);
                  return;
                }
                setBatchModalOpen(true);
              }}
              disabled={!activePage || isBusy}
              className="px-2 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 disabled:opacity-40 rounded-lg text-xs font-medium text-emerald-300 flex items-center gap-1"
            >
              <Play className="w-3.5 h-3.5" /> Hàng loạt
            </button>
          ) : (
            <button
              onClick={() => { batchStopRef.current = true; }}
              className="px-2 py-1.5 bg-rose-600 hover:bg-rose-500 rounded-lg text-xs font-semibold text-white flex items-center gap-1"
            >
              <Square className="w-3.5 h-3.5" /> Dừng
            </button>
          )}
        </div>

        {/* Giữa: Hiển thị & Zoom */}
        <div className="flex items-center gap-1.5 shrink-0">
          {workspaceMode === 'callout' && (
            <>
              <div className="flex bg-zinc-950 rounded-lg p-0.5 border border-zinc-800 text-xs">
                <button
                  onClick={() => setViewMode('vi')}
                  className={`px-2 py-1 rounded-md flex items-center gap-1 ${
                    viewMode === 'vi' ? 'bg-sky-600 text-white font-semibold' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" /> Việt
                </button>
                <button
                  onClick={() => setViewMode('bilingual')}
                  className={`px-2 py-1 rounded-md flex items-center gap-1 ${
                    viewMode === 'bilingual' ? 'bg-amber-500 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Languages className="w-3.5 h-3.5" /> Song ngữ
                </button>
                <button
                  onClick={() => setViewMode('hover')}
                  className={`px-2 py-1 rounded-md flex items-center gap-1 ${
                    viewMode === 'hover' ? 'bg-emerald-600 text-white font-semibold' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <EyeOff className="w-3.5 h-3.5" /> Luyện đọc
                </button>
              </div>

              <button
                onClick={() => setReadingLayout((m) => (m === 'scroll' ? 'single' : 'scroll'))}
                className="px-2 py-1.5 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-xs flex items-center gap-1 text-zinc-200 border border-zinc-700"
              >
                {readingLayout === 'scroll' ? (
                  <>
                    <Rows3 className="w-3.5 h-3.5 text-sky-400" /> Dọc
                  </>
                ) : (
                  <>
                    <FileText className="w-3.5 h-3.5 text-amber-400" /> Trang
                  </>
                )}
              </button>
            </>
          )}

          <div className="flex items-center gap-0.5 bg-zinc-950 rounded-lg px-1 py-0.5 border border-zinc-800">
            <button onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))} className="p-1 text-zinc-400 hover:text-white">
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] w-9 text-center text-zinc-300">{Math.round(zoom * 100)}%</span>
            <button onClick={() => setZoom((z) => Math.min(2.0, Number((z + 0.1).toFixed(2))))} className="p-1 text-zinc-400 hover:text-white">
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Phải */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => setThemeMenuOpen((o) => !o)}
            className={`p-1.5 rounded-lg border ${
              themeMenuOpen ? 'bg-sky-600 border-sky-500 text-white' : 'bg-zinc-800 border-zinc-700 text-zinc-200 hover:bg-zinc-700'
            }`}
            title="Đổi màu nền đọc truyện"
          >
            <Palette className="w-4 h-4" />
          </button>

          <button
            onClick={() => setExportModalOpen(true)}
            disabled={pages.length === 0}
            className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 rounded-lg text-xs font-semibold text-white flex items-center gap-1 shadow"
          >
            <Save className="w-3.5 h-3.5" /> Lưu / Xuất
          </button>

          <button
            onClick={() => importJsonRef.current?.click()}
            disabled={pages.length === 0}
            className="p-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 rounded-lg text-sky-400"
            title="Nạp file bản dịch (.manga-trans.json)"
          >
            <Upload className="w-4 h-4" />
          </button>

          <button
            onClick={handleClearBookCache}
            disabled={translatedCount === 0 && !storyContext}
            className="p-1.5 bg-zinc-800 hover:bg-rose-600/30 disabled:opacity-30 rounded-lg text-zinc-400 hover:text-rose-300"
            title="Xóa bản dịch & ngữ cảnh đã lưu"
          >
            <Trash2 className="w-4 h-4" />
          </button>

          {workspaceMode === 'callout' && (
            <button
              onClick={() => setShowStudyPanel((s) => !s)}
              className={`p-1.5 rounded-lg border ${
                showStudyPanel ? 'bg-sky-600 border-sky-500 text-white' : 'bg-zinc-800 border-zinc-700 text-zinc-300'
              }`}
              title="Bật/tắt Bảng hội thoại song ngữ"
            >
              <PanelRight className="w-4 h-4" />
            </button>
          )}

          <button
            onClick={() => setSettingsOpen(true)}
            className={`px-2 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 ${
              hasApiKeys ? 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200' : 'bg-amber-500 text-zinc-950 animate-pulse'
            }`}
          >
            <Settings className="w-4 h-4" /> Cài đặt
          </button>
        </div>
      </header>

      {/* Thanh chọn nhanh Màu nền */}
      {themeMenuOpen && (
        <div className="bg-zinc-900/95 border-b border-zinc-800 px-4 py-2 flex flex-wrap items-center gap-2 text-xs shrink-0 z-20">
          <span className="text-zinc-400 font-semibold mr-1">Màu nền:</span>
          {READER_THEMES.map((t) => (
            <button
              key={t.id}
              onClick={() => setSettings({ ...settings, readerThemeId: t.id })}
              className={`px-2.5 py-1 rounded-full border flex items-center gap-1.5 transition ${
                settings.readerThemeId === t.id
                  ? 'border-sky-400 bg-sky-500/20 text-white font-semibold'
                  : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500'
              }`}
            >
              <span className="w-3 h-3 rounded-full border border-white/30" style={{ backgroundColor: t.swatch }} />
              {t.label}
            </button>
          ))}
          <label className="px-2.5 py-1 rounded-full border border-zinc-700 bg-zinc-950 text-zinc-300 flex items-center gap-1.5 cursor-pointer">
            <input
              type="color"
              value={settings.customBgColor}
              onChange={(e) => setSettings({ ...settings, readerThemeId: 'custom', customBgColor: e.target.value })}
              className="w-3.5 h-3.5 rounded bg-transparent cursor-pointer"
            />
            Tự chọn
          </label>
        </div>
      )}

      {/* Khu vực làm việc chính */}
      <div className="flex-1 flex min-h-0">
        {showSidebar && (
          <SidebarPages pages={pages} activeIndex={activeIndex} onSelectPage={jumpToPage} />
        )}

        {workspaceMode === 'typeset' ? (
          <TypesetCanvas
            page={activePage}
            zoom={zoom}
            settings={settings}
            isBusy={isBusy}
            onUpdateBlock={handleUpdateBlock}
            onDeleteBlock={handleDeleteBlockByPage}
            onAutoCleanAndTypeset={(p) => void handleAutoCleanAndTypeset(p)}
            onRedrawSingleBlock={(p, b) => void handleRedrawSingleBlock(p, b)}
            onResetCleanedImage={handleResetCleanedImage}
          />
        ) : (
          <>
            <CalloutReader
              pages={pages}
              activeIndex={activeIndex}
              scrollRequestToken={scrollRequestToken}
              readingLayout={readingLayout}
              viewMode={viewMode}
              zoom={zoom}
              settings={settings}
              selectedBlockId={selectedBlockId}
              isBusy={isBusy}
              onActiveIndexChange={setActiveIndex}
              onSelectBlock={(pageId, blockId) => {
                setSelectedBlockId(blockId);
                const idx = pages.findIndex((p) => p.id === pageId);
                if (idx !== -1) setActiveIndex(idx);
              }}
              onUpdateBlock={handleUpdateBlock}
              onTranslatePage={(page) => void handleTranslateOne(page)}
            />

            {showStudyPanel && (
              <StudyPanel
                page={activePage}
                selectedBlockId={selectedBlockId}
                onSelectBlock={setSelectedBlockId}
                onUpdateBlock={(blockId, patch) => {
                  if (activePage) handleUpdateBlock(activePage.id, blockId, patch);
                }}
                onDeleteBlock={(blockId) => {
                  if (activePage) handleDeleteBlockByPage(activePage.id, blockId);
                }}
                onResetAllPositions={handleResetAllPositions}
              />
            )}
          </>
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
                onClick={() => jumpToPage(Math.max(0, activeIndex - 1))}
                disabled={activeIndex <= 0}
                className="p-0.5 hover:text-white disabled:opacity-30"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-zinc-200 font-medium">
                Trang {activeIndex + 1} / {pages.length}
              </span>
              <button
                onClick={() => jumpToPage(Math.min(pages.length - 1, activeIndex + 1))}
                disabled={activeIndex >= pages.length - 1}
                className="p-0.5 hover:text-white disabled:opacity-30"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
          <span className="hidden lg:inline text-[11px] text-zinc-500">
            {workspaceMode === 'typeset'
              ? 'Giữ Space: Xem bản gốc | T: Redraw & Dịch | ←/→: Chuyển trang'
              : 'T: Dịch | 1/2/3: Việt / Song ngữ / Luyện đọc | Esc: Bỏ chọn'}
          </span>
        </div>
      </footer>

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onChange={setSettings}
        onClose={() => setSettingsOpen(false)}
      />

      <BatchTranslateModal
        open={batchModalOpen}
        pages={pages}
        currentPageIndex={activeIndex}
        onStart={(s, e, skip, conc) => void runBatchTranslate(s, e, skip, conc)}
        onClose={() => setBatchModalOpen(false)}
      />

      <ContextModal
        open={contextModalOpen}
        pages={pages}
        settings={settings}
        context={storyContext}
        isSavedPermanently={contextSavedPermanently}
        onUpdateTempContext={(next) => {
          setStoryContext(next);
          setContextSavedPermanently(false);
        }}
        onSavePermanentContext={async (ctx) => {
          if (!bookInfo.bookKey) return;
          await saveBookContextToCache(bookInfo.bookKey, bookInfo.bookTitle, ctx);
          setContextSavedPermanently(true);
          setStatusMsg('Đã lưu vĩnh viễn Ngữ cảnh & Bảng xưng hô cho bộ truyện này.');
        }}
        onDeletePermanentContext={async () => {
          if (bookInfo.bookKey) await deleteBookContextFromCache(bookInfo.bookKey);
          setContextSavedPermanently(false);
          setStatusMsg('Đã xóa Ngữ cảnh.');
        }}
        onClose={() => setContextModalOpen(false)}
      />

      <ExportModal
        open={exportModalOpen}
        bookKey={bookInfo.bookKey}
        bookTitle={bookInfo.bookTitle}
        pages={pages}
        storyContext={storyContext}
        viewMode={viewMode}
        settings={settings}
        onClose={() => setExportModalOpen(false)}
      />
    </div>
  );
}
