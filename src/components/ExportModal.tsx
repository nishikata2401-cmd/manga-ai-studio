import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, FolderCheck, FolderOpen, Loader2, Save, X } from 'lucide-react';
import { AppSettings, MangaPage, StoryContext, ViewMode } from '../types/manga';
import {
  DirHandleLike,
  exportAsZipPackage,
  getSavedRootDirHandle,
  isFileSystemAccessSupported,
  pickAndSaveRootDirHandle,
  sanitizeFolderName,
  saveDirectlyToFolder,
} from '../services/exportService';

interface ExportModalProps {
  open: boolean;
  bookKey: string;
  bookTitle: string;
  pages: MangaPage[];
  storyContext: StoryContext | null;
  viewMode: ViewMode;
  settings: AppSettings;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  bookKey,
  bookTitle,
  pages,
  storyContext,
  viewMode,
  settings,
  onClose,
}) => {
  const [folderNameA, setFolderNameA] = useState('');
  const [includeJson, setIncludeJson] = useState(true);
  const [includeScriptTxt, setIncludeScriptTxt] = useState(true);
  const [includeRenderedImages, setIncludeRenderedImages] = useState(true);
  const [onlyTranslatedImages, setOnlyTranslatedImages] = useState(true);

  const [savedDir, setSavedDir] = useState<DirHandleLike | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [copiedPath, setCopiedPath] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFolderNameA(sanitizeFolderName(bookTitle || 'Manga'));
    setProgress('');
    setError('');
    void getSavedRootDirHandle().then((h) => setSavedDir(h));
  }, [open, bookTitle]);

  if (!open) return null;

  const rootPathDisplay = settings.defaultExportRoot.replace(/\\+$/, '');
  const fullDisplayPath = `${rootPathDisplay}\\${sanitizeFolderName(folderNameA || bookTitle)}`;
  const translatedCount = pages.filter((p) => p.blocks.length > 0 || p.status === 'done').length;
  const fsSupported = isFileSystemAccessSupported();

  const handlePickFolder = async () => {
    setError('');
    try {
      const handle = await pickAndSaveRootDirHandle();
      setSavedDir(handle);
      setProgress(`Đã liên kết thư mục gốc: "${handle.name}". Từ giờ bấm Lưu sẽ tự tạo thư mục con "${folderNameA}".`);
    } catch (err) {
      if (err instanceof Error && err.name !== 'AbortError') {
        setError(err.message);
      }
    }
  };

  const handleSaveDirect = async () => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      let dir = savedDir;
      if (!dir) {
        dir = await pickAndSaveRootDirHandle();
        setSavedDir(dir);
      }
      const savedRel = await saveDirectlyToFolder(
        dir,
        bookKey,
        bookTitle,
        pages,
        storyContext,
        viewMode,
        settings,
        {
          folderNameA,
          includeJson,
          includeScriptTxt,
          includeRenderedImages,
          onlyTranslatedImages,
        },
        setProgress
      );
      setProgress(`✅ Đã lưu thành công vào thư mục: ${savedRel}`);
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadZip = async () => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await exportAsZipPackage(
        bookKey,
        bookTitle,
        pages,
        storyContext,
        viewMode,
        settings,
        {
          folderNameA,
          includeJson,
          includeScriptTxt,
          includeRenderedImages,
          onlyTranslatedImages,
        },
        setProgress
      );
      setProgress(`✅ Đã tải xuống gói ${sanitizeFolderName(folderNameA)}.zip!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-zinc-900 border border-zinc-700 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-base font-bold text-zinc-100 flex items-center gap-2">
            <Save className="w-4 h-4 text-emerald-400" /> Lưu &amp; Xuất File Truyện Đã Dịch
          </h2>
          <button onClick={onClose} className="p-1 text-zinc-400 hover:text-white rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {/* Đường dẫn mặc định */}
          <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-zinc-300">Đường dẫn lưu mục tiêu:</span>
              <button
                onClick={() => {
                  void navigator.clipboard?.writeText(rootPathDisplay);
                  setCopiedPath(true);
                  setTimeout(() => setCopiedPath(false), 1500);
                }}
                className="text-[11px] text-sky-400 hover:text-sky-300 flex items-center gap-1"
                title="Copy đường dẫn thư mục gốc để dán nhanh vào hộp thoại chọn thư mục Windows"
              >
                {copiedPath ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                Copy đường dẫn gốc
              </button>
            </div>
            <div className="px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-800 font-mono text-[11px] text-emerald-300 break-all">
              {fullDisplayPath}
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                Tên thư mục con (A = tên file gốc):
              </label>
              <input
                type="text"
                value={folderNameA}
                onChange={(e) => setFolderNameA(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </div>

            {fsSupported && (
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-zinc-400">
                  {savedDir ? (
                    <span className="text-emerald-400 flex items-center gap-1">
                      <FolderCheck className="w-3.5 h-3.5" /> Đã liên kết: <b>{savedDir.name}</b>
                    </span>
                  ) : (
                    'Chọn thư mục "Translated" 1 lần để tự động lưu vào thư mục con A'
                  )}
                </span>
                <button
                  type="button"
                  onClick={handlePickFolder}
                  disabled={busy}
                  className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center gap-1 shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                  {savedDir ? 'Đổi thư mục' : 'Chọn thư mục'}
                </button>
              </div>
            )}
          </div>

          {/* Nội dung muốn xuất */}
          <div className="space-y-2">
            <span className="font-semibold text-zinc-300 block">Nội dung xuất vào thư mục {folderNameA}:</span>

            <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
              <input
                type="checkbox"
                checked={includeJson}
                onChange={(e) => setIncludeJson(e.target.checked)}
                className="accent-emerald-500"
              />
              File bản dịch &amp; ngữ cảnh (<code>.manga-trans.json</code> — để nạp lại vào app)
            </label>

            <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
              <input
                type="checkbox"
                checked={includeScriptTxt}
                onChange={(e) => setIncludeScriptTxt(e.target.checked)}
                className="accent-emerald-500"
              />
              File kịch bản song ngữ Nhật/Anh - Việt (<code>_song_ngu.txt</code>)
            </label>

            <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
              <input
                type="checkbox"
                checked={includeRenderedImages}
                onChange={(e) => setIncludeRenderedImages(e.target.checked)}
                className="accent-emerald-500"
              />
              Xuất ảnh PNG các trang kèm thẻ dịch 2 bên lề ({translatedCount} trang đã dịch)
            </label>

            {includeRenderedImages && (
              <label className="flex items-center gap-2 pl-5 cursor-pointer text-zinc-400">
                <input
                  type="checkbox"
                  checked={onlyTranslatedImages}
                  onChange={(e) => setOnlyTranslatedImages(e.target.checked)}
                  className="accent-sky-500"
                />
                Chỉ xuất những trang đã dịch (bỏ qua trang chưa dịch)
              </label>
            )}
          </div>

          {progress && (
            <div className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sky-300 flex items-center gap-2">
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
              <span>{progress}</span>
            </div>
          )}

          {error && (
            <div className="px-3 py-2 rounded-lg bg-rose-950/60 border border-rose-500/40 text-rose-300">
              {error}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-zinc-800 flex items-center justify-end gap-2 bg-zinc-900">
          <button
            onClick={handleDownloadZip}
            disabled={busy || pages.length === 0}
            className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-xs font-medium text-zinc-200 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-sky-400" /> Tải gói .ZIP
          </button>

          {fsSupported && (
            <button
              onClick={handleSaveDirect}
              disabled={busy || pages.length === 0}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 shadow"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Lưu trực tiếp vào thư mục {folderNameA}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
