import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  Eye,
  FolderOpen,
  Layers,
  Loader2,
  MousePointer2,
  Package,
  Play,
  Plus,
  Save,
  Settings,
  Square,
  Upload,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AppSettings, DEFAULT_SETTINGS, MangaPage, TextBlock } from './types/manga';
import { getImageDimensions, loadMangaFiles } from './services/fileLoader';
import { detectAndTranslateWithGemini, retranslateCachedBlocks } from './services/geminiService';
import { cleanMangaPage } from './services/inpaintService';
import {
  exportMangaCbz,
  exportSinglePagePng,
  parseProjectFile,
  saveProjectFile,
} from './services/exportService';
import { SidebarPages } from './components/SidebarPages';
import { MangaCanvas } from './components/MangaCanvas';
import { PropertiesPanel } from './components/PropertiesPanel';
import { SettingsModal } from './components/SettingsModal';

const SETTINGS_STORAGE_KEY = 'manga_ai_studio_settings_v1';

function loadSavedSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
      // Tự động nâng cấp nếu trình duyệt còn lưu model 2.x cũ
      if (parsed.geminiModel?.startsWith('gemini-2')) {
        parsed.geminiModel = 'gemini-4-hydrogen';
      }
      return parsed;
    }
  } catch {
    // Bỏ qua nếu localStorage lỗi
  }
  return { ...DEFAULT_SETTINGS, geminiModel: 'gemini-4-hydrogen' };
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(loadSavedSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [pages, setPages] = useState<MangaPage[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [activeOriginalUrl, setActiveOriginalUrl] = useState('');

  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [zoom, setZoom] = useState(0.75);

  const [toolMode, setToolMode] = useState<'select' | 'erase'>('select');
  const [brushSize, setBrushSize] = useState(24);
  const [brushColor, setBrushColor] = useState('#ffffff');

  const [isBusy, setIsBusy] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const batchStopRef = useRef(false);
  const [statusMsg, setStatusMsg] = useState('Sẵn sàng.');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);

  const activePage = pages[activeIndex] || null;

  // Lưu cài đặt tự động
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  // Nạp ảnh gốc của trang đang xem (Lazy load)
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
        if (!cancelled) setStatusMsg(`Lỗi tải trang: ${String(err)}`);
      });

    return () => {
      cancelled = true;
    };
  }, [activePage?.id]);

  // Phím tắt: Giữ Space để xem Bản Gốc tức thì, Mũi tên trái/phải chuyển trang
  useEffect(() => {
    const isTyping = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setShowOriginal(true);
      } else if (e.code === 'ArrowRight' && pages.length > 0) {
        setActiveIndex((i) => Math.min(pages.length - 1, i + 1));
      } else if (e.code === 'ArrowLeft' && pages.length > 0) {
        setActiveIndex((i) => Math.max(0, i - 1));
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setShowOriginal(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [pages.length]);

  const updatePageById = useCallback((pageId: string, updater: (p: MangaPage) => MangaPage) => {
    setPages((prev) => prev.map((p) => (p.id === pageId ? updater(p) : p)));
  }, []);

  // Mở file truyện (Ảnh / CBZ / PDF)
  const handleOpenFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsBusy(true);
    setStatusMsg('Đang phân tích mục lục truyện...');
    try {
      const loaded = await loadMangaFiles(files);
      setPages(loaded);
      setActiveIndex(0);
      setSelectedBlockId(null);
      setShowOriginal(false);
      setStatusMsg(`Đã nạp ${loaded.length} trang thành công.`);
    } catch (err) {
      setStatusMsg(`Lỗi mở file: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsBusy(false);
      e.target.value = '';
    }
  };

  // Quy trình AI chính cho 1 trang: OCR -> Lưu thoại tạm & Dịch -> Xóa thoại / Inpaint -> Điền chữ
  const processSinglePage = useCallback(
    async (page: MangaPage) => {
      if (!settings.geminiApiKey.trim()) {
        setSettingsOpen(true);
        throw new Error('Vui lòng nhập Gemini API Key trước khi dịch.');
      }

      updatePageById(page.id, (p) => ({ ...p, status: 'processing', errorMessage: undefined }));
      setStatusMsg(`Trang #${page.index + 1}: Đang quét OCR & dịch ngữ cảnh bằng Gemini...`);

      try {
        const origUrl = await page.getOriginalDataUrl();
        const dims = await getImageDimensions(origUrl);

        // 1 & 2. OCR nhận diện ô thoại + lưu thoại gốc tạm + dịch
        const blocks = await detectAndTranslateWithGemini(origUrl, dims.width, dims.height, settings);

        // 3. Xóa thoại (ô thoại nền phẳng xóa tại máy + chữ nền tranh gửi Colab LaMa AI)
        setStatusMsg(
          `Trang #${page.index + 1}: Tìm thấy ${blocks.length} khung thoại. Đang xóa thoại & vẽ lại nền...`
        );
        const { cleanedDataUrl, usedColabAI, warning } = await cleanMangaPage(origUrl, blocks, settings);

        updatePageById(page.id, (p) => ({
          ...p,
          width: dims.width,
          height: dims.height,
          blocks,
          cleanedDataUrl,
          status: 'done',
        }));

        const aiTag = usedColabAI ? ' (đã dùng LaMa AI Colab vẽ nền)' : '';
        setStatusMsg(
          warning
            ? `Hoàn tất trang #${page.index + 1} (${blocks.length} ô). Lưu ý: ${warning}`
            : `Hoàn tất trang #${page.index + 1}: ${blocks.length} ô thoại${aiTag}.`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        updatePageById(page.id, (p) => ({ ...p, status: 'error', errorMessage: msg }));
        setStatusMsg(`Lỗi trang #${page.index + 1}: ${msg}`);
        throw err;
      }
    },
    [settings, updatePageById]
  );

  const handleProcessCurrentPage = async () => {
    if (!activePage || isBusy) return;
    setIsBusy(true);
    try {
      await processSinglePage(activePage);
    } catch {
      // Đã hiển thị thông báo lỗi
    } finally {
      setIsBusy(false);
    }
  };

  // Dịch hàng loạt từ trang hiện tại trở đi
  const handleBatchProcess = async () => {
    if (!pages.length || isBusy) return;
    if (!settings.geminiApiKey.trim()) {
      setSettingsOpen(true);
      return;
    }
    const countStr = window.prompt(
      `Dịch tự động bao nhiêu trang liên tiếp kể từ trang #${activeIndex + 1}?`,
      String(Math.min(10, pages.length - activeIndex))
    );
    const count = parseInt(countStr || '', 10);
    if (Number.isNaN(count) || count <= 0) return;

    const endIndex = Math.min(pages.length - 1, activeIndex + count - 1);
    batchStopRef.current = false;
    setBatchRunning(true);
    setIsBusy(true);

    try {
      for (let i = activeIndex; i <= endIndex; i++) {
        if (batchStopRef.current) {
          setStatusMsg(`Đã dừng dịch hàng loạt tại trang #${i + 1}.`);
          break;
        }
        setActiveIndex(i);
        await processSinglePage(pages[i]);
        // Nghỉ nhẹ 600ms tránh chạm giới hạn rate limit của API miễn phí
        await new Promise((r) => setTimeout(r, 600));
      }
    } catch {
      // Dừng nếu lỗi API nghiêm trọng
    } finally {
      setBatchRunning(false);
      setIsBusy(false);
    }
  };

  const handleUpdateBlock = useCallback(
    (blockId: string, patch: Partial<TextBlock>) => {
      if (!activePage) return;
      updatePageById(activePage.id, (p) => ({
        ...p,
        blocks: p.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
      }));
    },
    [activePage, updatePageById]
  );

  const handleDeleteBlock = (blockId: string) => {
    if (!activePage) return;
    updatePageById(activePage.id, (p) => ({
      ...p,
      blocks: p.blocks.filter((b) => b.id !== blockId),
    }));
    if (selectedBlockId === blockId) setSelectedBlockId(null);
  };

  const handleAddManualBlock = () => {
    if (!activePage) return;
    const newBlock: TextBlock = {
      id: `manual-${Date.now()}`,
      box: { x: 120, y: 120, width: 220, height: 90 },
      originalText: '',
      translatedText: 'Nhập lời thoại...',
      isBackgroundText: false,
      bgColor: '#FFFFFF',
      textColor: '#111111',
      strokeColor: 'transparent',
      strokeWidth: 0,
      fontFamily: settings.defaultFont,
      fontSize: 24,
      fontWeight: 'normal',
      fontStyle: 'normal',
      textAlign: 'center',
      lineHeight: 1.15,
      angle: 0,
    };
    updatePageById(activePage.id, (p) => ({ ...p, blocks: [...p.blocks, newBlock] }));
    setSelectedBlockId(newBlock.id);
    setToolMode('select');
    setShowOriginal(false);
  };

  const handleRetranslateAll = async () => {
    if (!activePage || activePage.blocks.length === 0 || isBusy) return;
    setIsBusy(true);
    setStatusMsg('Đang dịch lại toàn bộ thoại trong bộ nhớ tạm...');
    try {
      const nextBlocks = await retranslateCachedBlocks(activePage.blocks, settings);
      updatePageById(activePage.id, (p) => ({ ...p, blocks: nextBlocks }));
      setStatusMsg('Đã cập nhật bản dịch mới.');
    } catch (err) {
      setStatusMsg(`Lỗi dịch lại: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleReInpaintPage = async () => {
    if (!activePage || isBusy) return;
    setIsBusy(true);
    setStatusMsg('Đang chạy lại bước xóa thoại & vẽ nền...');
    try {
      const origUrl = await activePage.getOriginalDataUrl();
      const { cleanedDataUrl, warning } = await cleanMangaPage(origUrl, activePage.blocks, settings);
      updatePageById(activePage.id, (p) => ({ ...p, cleanedDataUrl }));
      setStatusMsg(warning ? `Xóa nền xong (${warning})` : 'Đã chạy lại xóa nền thành công.');
    } catch (err) {
      setStatusMsg(`Lỗi xóa nền: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportPng = async () => {
    if (!activePage || isBusy) return;
    setIsBusy(true);
    setStatusMsg('Đang xuất trang ảnh PNG...');
    try {
      await exportSinglePagePng(activePage);
      setStatusMsg('Đã tải xuống ảnh PNG thành phẩm.');
    } catch (err) {
      setStatusMsg(`Lỗi xuất PNG: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportCbz = async (onlyTranslated: boolean) => {
    if (!pages.length || isBusy) return;
    setIsBusy(true);
    try {
      await exportMangaCbz(pages, onlyTranslated, (cur, total) => {
        setStatusMsg(`Đang nén CBZ (${cur}/${total} trang)...`);
      });
      setStatusMsg('Xuất file .CBZ thành công!');
    } catch (err) {
      setStatusMsg(`Lỗi xuất CBZ: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleLoadProject = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || pages.length === 0) return;
    try {
      const proj = await parseProjectFile(file);
      const mapByName = new Map(proj.pages.map((p) => [p.name, p]));
      const mapByIdx = new Map(proj.pages.map((p) => [p.index, p]));

      setPages((prev) =>
        prev.map((page) => {
          const saved = mapByName.get(page.name) || mapByIdx.get(page.index);
          if (!saved) return page;
          return {
            ...page,
            status: saved.status,
            blocks: saved.blocks,
            cleanedDataUrl: saved.cleanedDataUrl,
          };
        })
      );
      setStatusMsg(`Đã khôi phục tiến độ của ${proj.pages.length} trang.`);
    } catch (err) {
      setStatusMsg(`Lỗi nạp Project: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-zinc-950 text-zinc-100 overflow-hidden">
      {/* Input ẩn */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".cbz,.zip,.pdf,image/*"
        onChange={handleOpenFiles}
        className="hidden"
      />
      <input
        ref={projectInputRef}
        type="file"
        accept=".json"
        onChange={handleLoadProject}
        className="hidden"
      />

      {/* Thanh công cụ trên cùng */}
      <header className="h-14 bg-zinc-900 border-b border-zinc-800 px-3 flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
        {/* Trái: Logo + Mở truyện + AI */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 pr-2 border-r border-zinc-800">
            <Layers className="w-5 h-5 text-indigo-400" />
            <span className="font-bold text-sm tracking-tight hidden sm:inline">MangaAI</span>
          </div>

          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isBusy}
            className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-xs font-medium flex items-center gap-1.5"
          >
            <FolderOpen className="w-4 h-4 text-indigo-400" /> Mở truyện
          </button>

          <button
            onClick={handleProcessCurrentPage}
            disabled={!activePage || isBusy}
            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 rounded-lg text-xs font-semibold flex items-center gap-1.5 text-white shadow"
          >
            {isBusy && !batchRunning ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Wand2 className="w-4 h-4" />
            )}
            Xóa &amp; Dịch trang này
          </button>

          {!batchRunning ? (
            <button
              onClick={handleBatchProcess}
              disabled={!activePage || isBusy}
              className="px-2.5 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 disabled:opacity-40 rounded-lg text-xs font-medium text-emerald-300 flex items-center gap-1"
              title="Tự động xóa & dịch nhiều trang liên tiếp"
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

        {/* Giữa: Công cụ biên tập & Xem gốc/dịch */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex bg-zinc-950 rounded-lg p-0.5 border border-zinc-800">
            <button
              onClick={() => setToolMode('select')}
              className={`px-2 py-1 rounded text-xs flex items-center gap-1 ${
                toolMode === 'select' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Chỉnh sửa chữ & di chuyển khung"
            >
              <MousePointer2 className="w-3.5 h-3.5" /> Sửa
            </button>
            <button
              onClick={() => setToolMode('erase')}
              disabled={!activePage}
              className={`px-2 py-1 rounded text-xs flex items-center gap-1 ${
                toolMode === 'erase' ? 'bg-rose-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Cọ xóa tay đè lên vùng chữ còn sót"
            >
              <Eraser className="w-3.5 h-3.5" /> Cọ xóa
            </button>
          </div>

          {toolMode === 'erase' && (
            <div className="flex items-center gap-1.5 px-2 py-1 bg-zinc-950 rounded-lg border border-zinc-800 text-xs">
              <input
                type="color"
                value={brushColor}
                onChange={(e) => setBrushColor(e.target.value)}
                className="w-5 h-5 rounded cursor-pointer bg-transparent"
                title="Màu cọ xóa"
              />
              <input
                type="range"
                min={6}
                max={80}
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
                className="w-16 accent-rose-500"
                title={`Cỡ cọ: ${brushSize}px`}
              />
            </div>
          )}

          <button
            onClick={handleAddManualBlock}
            disabled={!activePage}
            className="px-2 py-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 rounded-lg text-xs flex items-center gap-1"
            title="Thêm khung thoại mới bằng tay"
          >
            <Plus className="w-3.5 h-3.5" /> Thêm thoại
          </button>

          <button
            onClick={() => setShowOriginal((s) => !s)}
            disabled={!activePage}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 border transition ${
              showOriginal
                ? 'bg-amber-500 text-zinc-950 border-amber-400'
                : 'bg-zinc-800 text-zinc-200 border-zinc-700 hover:bg-zinc-700'
            }`}
            title="Bấm (hoặc giữ phím Space) để xem lại bản gốc"
          >
            <Eye className="w-3.5 h-3.5" /> {showOriginal ? 'Đang xem Gốc' : 'Xem Gốc'}
          </button>

          <div className="flex items-center gap-0.5 bg-zinc-950 rounded-lg px-1 py-0.5 border border-zinc-800">
            <button
              onClick={() => setZoom((z) => Math.max(0.15, Number((z - 0.1).toFixed(2))))}
              className="p-1 text-zinc-400 hover:text-white"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] w-10 text-center text-zinc-300">{Math.round(zoom * 100)}%</span>
            <button
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.1).toFixed(2))))}
              className="p-1 text-zinc-400 hover:text-white"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Phải: Lưu Project, Xuất file & Cài đặt */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => saveProjectFile(pages)}
            disabled={pages.length === 0}
            className="p-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 rounded-lg text-zinc-200"
            title="Lưu tiến độ dịch (.mproj.json)"
          >
            <Save className="w-4 h-4" />
          </button>
          <button
            onClick={() => projectInputRef.current?.click()}
            disabled={pages.length === 0}
            className="p-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 rounded-lg text-zinc-200"
            title="Nạp lại tiến độ đã lưu"
          >
            <Upload className="w-4 h-4" />
          </button>

          <button
            onClick={handleExportPng}
            disabled={!activePage || isBusy}
            className="px-2.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 rounded-lg text-xs flex items-center gap-1"
            title="Lưu trang hiện tại thành ảnh PNG"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" /> PNG
          </button>
          <button
            onClick={() => handleExportCbz(true)}
            disabled={pages.length === 0 || isBusy}
            className="px-2.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 rounded-lg text-xs flex items-center gap-1"
            title="Xuất tất cả các trang đã dịch thành file .CBZ"
          >
            <Package className="w-3.5 h-3.5 text-amber-400" /> Xuất CBZ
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

      {/* Khu vực làm việc 3 cột */}
      <div className="flex-1 flex min-h-0">
        <SidebarPages pages={pages} activeIndex={activeIndex} onSelectPage={setActiveIndex} />

        <MangaCanvas
          page={activePage}
          originalUrl={activeOriginalUrl}
          showOriginal={showOriginal}
          zoom={zoom}
          toolMode={toolMode}
          brushSize={brushSize}
          brushColor={brushColor}
          selectedBlockId={selectedBlockId}
          onSelectBlock={setSelectedBlockId}
          onUpdateBlock={handleUpdateBlock}
          onUpdateCleanedImage={(dataUrl) => {
            if (!activePage) return;
            updatePageById(activePage.id, (p) => ({ ...p, cleanedDataUrl: dataUrl }));
          }}
          onAutoFitZoom={setZoom}
        />

        <PropertiesPanel
          page={activePage}
          selectedBlockId={selectedBlockId}
          isBusy={isBusy}
          onSelectBlock={setSelectedBlockId}
          onUpdateBlock={handleUpdateBlock}
          onDeleteBlock={handleDeleteBlock}
          onRetranslateAll={handleRetranslateAll}
          onReInpaintPage={handleReInpaintPage}
        />
      </div>

      {/* Thanh trạng thái dưới cùng */}
      <footer className="h-8 bg-zinc-900 border-t border-zinc-800 px-3 flex items-center justify-between text-xs text-zinc-400 shrink-0">
        <div className="truncate max-w-[65%]">{statusMsg}</div>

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
          <span className="hidden md:inline text-[11px] text-zinc-500">
            Giữ <b>Space</b>: Xem bản gốc | <b>←/→</b>: Chuyển trang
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
