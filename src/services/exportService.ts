import JSZip from 'jszip';
import { resolveReaderBgColor } from '../data/mangaGenres';
import { AppSettings, MangaPage, StoryContext, ViewMode } from '../types/manga';
import { computeCalloutLayout } from '../utils/calloutLayout';
import { CachedBookRecord } from './cacheService';

// Khai báo tối giản kiểu File System Access API để TypeScript biên dịch sạch 100%
interface WritableFileLike {
  write: (data: Blob | string) => Promise<void>;
  close: () => Promise<void>;
}
interface FileHandleLike {
  createWritable: () => Promise<WritableFileLike>;
}
export interface DirHandleLike {
  name: string;
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<DirHandleLike>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FileHandleLike>;
  queryPermission?: (desc: { mode: 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc: { mode: 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

const HANDLE_DB = 'MangaAI_ExportDir_DB';
const HANDLE_STORE = 'handles';
const ROOT_KEY = 'translated_root_dir';

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

function openHandleDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HANDLE_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(HANDLE_STORE)) {
        req.result.createObjectStore(HANDLE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getSavedRootDirHandle(): Promise<DirHandleLike | null> {
  try {
    const db = await openHandleDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readonly');
      const req = tx.objectStore(HANDLE_STORE).get(ROOT_KEY);
      req.onsuccess = () => resolve((req.result as DirHandleLike) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function pickAndSaveRootDirHandle(): Promise<DirHandleLike> {
  if (!isFileSystemAccessSupported()) {
    throw new Error('Trình duyệt hiện tại không hỗ trợ chọn thư mục trực tiếp (hãy dùng Chrome hoặc Edge).');
  }
  const picker = (window as unknown as {
    showDirectoryPicker: (opts?: Record<string, unknown>) => Promise<DirHandleLike>;
  }).showDirectoryPicker;

  const dirHandle = await picker({
    id: 'manga_ai_translated_root',
    mode: 'readwrite',
    startIn: 'downloads',
  });

  try {
    const db = await openHandleDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      tx.objectStore(HANDLE_STORE).put(dirHandle, ROOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
  return dirHandle;
}

export function sanitizeFolderName(raw: string): string {
  return (
    raw
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/\s+/g, ' ')
      .trim() || 'Manga_Translated'
  );
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    if (!para.trim()) {
      out.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let cur = '';
    for (const w of words) {
      const test = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(test).width > maxW && cur) {
        out.push(cur);
        cur = w;
      } else {
        cur = test;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

/**
 * Render 1 trang truyện đã dịch kèm thẻ dịch 2 bên lề ra PNG sắc nét để lưu trữ / đọc offline
 */
export async function renderCalloutPageBlob(
  page: MangaPage,
  viewMode: ViewMode,
  settings: AppSettings
): Promise<Blob> {
  const origUrl = await page.getOriginalDataUrl();
  const img = await loadImage(origUrl);

  const pageW = Math.min(1100, Math.max(700, img.naturalWidth));
  const scale = pageW / img.naturalWidth;
  const pageH = Math.round(img.naturalHeight * scale);

  const exportMode: ViewMode = viewMode === 'hover' ? 'vi' : viewMode;
  const cardW = exportMode === 'bilingual' ? 310 : 270;
  const marginGap = 24;
  const padX = cardW + marginGap + 24;
  const padY = 24;

  const canvas = document.createElement('canvas');
  canvas.width = pageW + padX * 2;
  canvas.height = pageH + padY * 2;
  const ctx = canvas.getContext('2d')!;

  // Vẽ màu nền đọc truyện
  ctx.fillStyle = resolveReaderBgColor(settings.readerThemeId, settings.customBgColor);
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Vẽ ảnh trang truyện gốc ở chính giữa
  ctx.drawImage(img, padX, padY, pageW, pageH);

  // Vẽ các thẻ dịch ở 2 bên lề (không vẽ dây nối & không đè khung lên tranh gốc)
  const fontSize = Math.max(13, Math.round(settings.cardFontSize * 1.1));
  const callouts = computeCalloutLayout(
    page.blocks,
    pageW,
    pageH,
    cardW,
    marginGap,
    exportMode,
    fontSize
  );

  for (const c of callouts) {
    const x = padX + c.cardX;
    const y = padY + c.cardY;
    const innerPad = 10;
    const maxTextW = c.cardWidth - innerPad * 2;

    const sections: Array<{ lines: string[]; color: string; size: number; bold?: boolean }> = [];
    if (exportMode === 'bilingual' && c.block.originalText) {
      ctx.font = `600 ${fontSize}px sans-serif`;
      sections.push({
        lines: wrapLines(ctx, c.block.originalText, maxTextW),
        color: '#fde68a',
        size: fontSize,
        bold: true,
      });
      if (c.block.reading) {
        ctx.font = `400 ${Math.max(11, fontSize - 2)}px sans-serif`;
        sections.push({
          lines: wrapLines(ctx, c.block.reading, maxTextW),
          color: '#7dd3fc',
          size: Math.max(11, fontSize - 2),
        });
      }
    }

    ctx.font = `400 ${fontSize}px sans-serif`;
    sections.push({
      lines: wrapLines(ctx, c.block.translatedText, maxTextW),
      color: '#f8fafc',
      size: fontSize,
    });

    let cardH = innerPad * 2;
    sections.forEach((sec, idx) => {
      cardH += sec.lines.length * Math.round(sec.size * 1.38);
      if (idx < sections.length - 1) cardH += 6;
    });

    ctx.save();
    ctx.fillStyle = `rgba(15, 23, 42, ${settings.cardOpacity})`;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(x, y, c.cardWidth, cardH, 8);
    ctx.fill();
    ctx.stroke();

    let cursorY = y + innerPad;
    sections.forEach((sec, idx) => {
      ctx.font = `${sec.bold ? '600' : '400'} ${sec.size}px sans-serif`;
      ctx.fillStyle = sec.color;
      ctx.textBaseline = 'top';
      for (const line of sec.lines) {
        ctx.fillText(line, x + innerPad, cursorY);
        cursorY += Math.round(sec.size * 1.38);
      }
      if (idx < sections.length - 1) cursorY += 6;
    });
    ctx.restore();
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Không thể tạo ảnh PNG.'));
    }, 'image/png');
  });
}

export function buildBilingualScriptText(
  bookTitle: string,
  pages: MangaPage[],
  storyContext?: StoryContext | null
): string {
  const lines: string[] = [`=== ${bookTitle} ===`, ''];

  if (storyContext?.summary) {
    lines.push('[TÓM TẮT CỐT TRUYỆN]', storyContext.summary, '');
  }

  for (const p of pages) {
    if (p.blocks.length === 0) continue;
    lines.push(`--- Trang #${p.index + 1} (${p.name}) ---`);
    p.blocks.forEach((b, i) => {
      lines.push(`${i + 1}. Gốc: ${b.originalText}`);
      if (b.reading) lines.push(`   Đọc: ${b.reading}`);
      lines.push(`   Việt: ${b.translatedText}`);
      if (b.notes) lines.push(`   Ghi chú: ${b.notes}`);
    });
    lines.push('');
  }

  return lines.join('\n');
}

export interface ExportOptions {
  folderNameA: string;
  includeJson: boolean;
  includeScriptTxt: boolean;
  includeRenderedImages: boolean;
  onlyTranslatedImages: boolean;
}

function buildJsonPayload(
  bookKey: string,
  bookTitle: string,
  pages: MangaPage[],
  storyContext?: StoryContext | null
): string {
  const payload: CachedBookRecord = {
    bookKey,
    bookTitle,
    updatedAt: Date.now(),
    pages: {},
    storyContext: storyContext || undefined,
  };
  for (const p of pages) {
    if (p.blocks.length > 0 || p.status === 'done') {
      payload.pages[p.name] = { blocks: p.blocks, updatedAt: Date.now() };
    }
  }
  return JSON.stringify(payload, null, 2);
}

/**
 * Lưu trực tiếp vào thư mục con <A> nằm trong thư mục gốc đã chọn (VD: C:\Users\Admin\Downloads\Manga\Translated\<A>)
 */
export async function saveDirectlyToFolder(
  rootDir: DirHandleLike,
  bookKey: string,
  bookTitle: string,
  pages: MangaPage[],
  storyContext: StoryContext | null,
  viewMode: ViewMode,
  settings: AppSettings,
  opts: ExportOptions,
  onProgress: (msg: string) => void
): Promise<string> {
  if (rootDir.queryPermission && rootDir.requestPermission) {
    const perm = await rootDir.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      const next = await rootDir.requestPermission({ mode: 'readwrite' });
      if (next !== 'granted') throw new Error('Bạn chưa cấp quyền ghi vào thư mục.');
    }
  }

  const safeA = sanitizeFolderName(opts.folderNameA || bookTitle);
  const targetDir = await rootDir.getDirectoryHandle(safeA, { create: true });

  const writeFile = async (dir: DirHandleLike, filename: string, content: Blob | string) => {
    const fh = await dir.getFileHandle(filename, { create: true });
    const writable = await fh.createWritable();
    await writable.write(content);
    await writable.close();
  };

  if (opts.includeJson) {
    onProgress(`Đang ghi ${safeA}.manga-trans.json...`);
    await writeFile(
      targetDir,
      `${safeA}.manga-trans.json`,
      buildJsonPayload(bookKey, bookTitle, pages, storyContext)
    );
  }

  if (opts.includeScriptTxt) {
    onProgress(`Đang ghi ${safeA}_song_ngu.txt...`);
    await writeFile(
      targetDir,
      `${safeA}_song_ngu.txt`,
      buildBilingualScriptText(bookTitle, pages, storyContext)
    );
  }

  if (opts.includeRenderedImages) {
    const targets = opts.onlyTranslatedImages
      ? pages.filter((p) => p.blocks.length > 0 || p.status === 'done')
      : pages;
    const pad = String(pages.length).length + 1;
    for (let i = 0; i < targets.length; i++) {
      const p = targets[i];
      onProgress(`Đang xuất ảnh trang ${i + 1}/${targets.length} vào thư mục ${safeA}...`);
      const blob = await renderCalloutPageBlob(p, viewMode, settings);
      const base = sanitizeFolderName(p.name.split('/').pop()?.replace(/\.[^.]+$/, '') || `page_${p.index + 1}`);
      await writeFile(targetDir, `${String(p.index + 1).padStart(pad, '0')}_${base}.png`, blob);
    }
  }

  return `${rootDir.name}\\${safeA}`;
}

/**
 * Xuất gói .ZIP mang đúng tên <A>.zip chứa trọn bộ file bên trong thư mục <A>/
 */
export async function exportAsZipPackage(
  bookKey: string,
  bookTitle: string,
  pages: MangaPage[],
  storyContext: StoryContext | null,
  viewMode: ViewMode,
  settings: AppSettings,
  opts: ExportOptions,
  onProgress: (msg: string) => void
): Promise<void> {
  const safeA = sanitizeFolderName(opts.folderNameA || bookTitle);
  const zip = new JSZip();
  const folder = zip.folder(safeA)!;

  if (opts.includeJson) {
    onProgress('Đang đóng gói dữ liệu dịch JSON...');
    folder.file(`${safeA}.manga-trans.json`, buildJsonPayload(bookKey, bookTitle, pages, storyContext));
  }

  if (opts.includeScriptTxt) {
    onProgress('Đang đóng gói kịch bản song ngữ...');
    folder.file(`${safeA}_song_ngu.txt`, buildBilingualScriptText(bookTitle, pages, storyContext));
  }

  if (opts.includeRenderedImages) {
    const targets = opts.onlyTranslatedImages
      ? pages.filter((p) => p.blocks.length > 0 || p.status === 'done')
      : pages;
    const pad = String(pages.length).length + 1;
    for (let i = 0; i < targets.length; i++) {
      const p = targets[i];
      onProgress(`Đang xuất ảnh trang ${i + 1}/${targets.length}...`);
      const blob = await renderCalloutPageBlob(p, viewMode, settings);
      const base = sanitizeFolderName(p.name.split('/').pop()?.replace(/\.[^.]+$/, '') || `page_${p.index + 1}`);
      folder.file(`${String(p.index + 1).padStart(pad, '0')}_${base}.png`, blob);
    }
  }

  onProgress('Đang nén file .ZIP...');
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeA}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
