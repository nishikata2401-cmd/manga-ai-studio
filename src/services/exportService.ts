import JSZip from 'jszip';
import { resolveReaderBgColor } from '../data/mangaGenres';
import { AppSettings, DialogueShape, MangaPage, StoryContext, ViewMode } from '../types/manga';
import { computeCalloutLayout } from '../utils/calloutLayout';
import { preferredLines, shapedDialogue } from '../utils/lettering';
import { CachedBookRecord } from './cacheService';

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
    if (!para.trim()) { out.push(''); continue; }
    const words = para.split(/\s+/);
    let cur = '';
    for (const w of words) {
      const test = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(test).width > maxW && cur) { out.push(cur); cur = w; }
      else cur = test;
    }
    if (cur) out.push(cur);
  }
  return out;
}

/** Kết xuất trang đã Xóa thoại / Redraw + Điền chữ (khớp kích thước kéo thả, căn lề & Font riêng) */
async function renderTypesetPageBlob(page: MangaPage, settings: AppSettings): Promise<Blob> {
  const img = await loadImage(page.cleanedDataUrl!);
  const w = img.naturalWidth;
  const h = img.naturalHeight;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);

  for (const b of page.blocks) {
    const raw = b.translatedText.trim();
    if (!raw) continue;

    const [ymin, xmin, ymax, xmax] = b.box;
    const cxNorm = b.typesetCenter ? b.typesetCenter.xNorm : (xmin + xmax) / 2;
    const cyNorm = b.typesetCenter ? b.typesetCenter.yNorm : (ymin + ymax) / 2;
    const wNorm = b.typesetCenter ? b.typesetCenter.wNorm : xmax - xmin;
    const hNorm = b.typesetCenter ? b.typesetCenter.hNorm : ymax - ymin;

    const boxW = Math.max(24, b.typesetSize?.w || (wNorm / 1000) * w);
    const boxH = Math.max(24, b.typesetSize?.h || (hNorm / 1000) * h);
    const fontFamily = b.fontFamily || settings.defaultTypesetFont || 'Patrick Hand';
    const fontSize = b.fontSize || 24;
    const fontWeight = b.fontWeight || (b.isBackgroundText ? 'bold' : 'normal');
    const fontStyle = b.fontStyle || 'normal';
    const lineHeight = b.lineHeight || 1.18;
    const textAlign = b.textAlign || 'center';

    ctx.save();
    ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px "${fontFamily}", sans-serif`;
    ctx.textAlign = textAlign;
    ctx.textBaseline = 'middle';

    let formatted = raw;
    if (!raw.includes('\n')) {
      const shape: DialogueShape = b.textShape || (b.shape === 'rect' ? 'block' : 'ellipse');
      const measure = (word: string) => ctx.measureText(word).width;
      const safeW = Math.max(24, boxW * 0.9);
      const safeH = Math.max(20, boxH * 0.9);
      const maxFitH = Math.max(1, Math.floor(safeH / Math.max(1, fontSize * lineHeight)));
      const estByWidth = Math.max(1, Math.ceil(measure(raw) / safeW));
      const goal = Math.max(estByWidth, Math.min(maxFitH, preferredLines(raw)));
      formatted = shapedDialogue(raw, shape, goal, measure);
    }

    const lines = formatted.split('\n');
    const stepY = fontSize * lineHeight;
    const totalH = (lines.length - 1) * stepY;

    const cx = (cxNorm / 1000) * w + (b.typesetOffset?.dx || 0);
    const cy = (cyNorm / 1000) * h + (b.typesetOffset?.dy || 0);
    const drawX =
      textAlign === 'left' ? cx - boxW / 2 : textAlign === 'right' ? cx + boxW / 2 : cx;
    const startY = cy - totalH / 2;

    lines.forEach((line, i) => {
      const y = startY + i * stepY;
      if ((b.strokeWidth ?? 0) > 0 && b.strokeColor && b.strokeColor !== 'transparent') {
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.lineWidth = (b.strokeWidth || 0) * 2;
        ctx.strokeStyle = b.strokeColor;
        ctx.strokeText(line, drawX, y);
      }
      ctx.fillStyle = b.textColor || '#111111';
      ctx.fillText(line, drawX, y);
    });
    ctx.restore();
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Không thể tạo ảnh PNG.'))), 'image/png');
  });
}

export async function renderCalloutPageBlob(
  page: MangaPage,
  viewMode: ViewMode,
  settings: AppSettings
): Promise<Blob> {
  if (page.cleanedDataUrl) {
    return renderTypesetPageBlob(page, settings);
  }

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

  ctx.fillStyle = resolveReaderBgColor(settings.readerThemeId, settings.customBgColor);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, padX, padY, pageW, pageH);

  const fontSize = Math.max(13, Math.round(settings.cardFontSize * 1.1));
  const callouts = computeCalloutLayout(page.blocks, pageW, pageH, cardW, marginGap, exportMode, fontSize);

  for (const c of callouts) {
    const x = padX + c.cardX;
    const y = padY + c.cardY;
    const innerPad = 10;
    const maxTextW = c.cardWidth - innerPad * 2;

    const sections: Array<{ lines: string[]; color: string; size: number; bold?: boolean }> = [];
    if (exportMode === 'bilingual' && c.block.originalText) {
      ctx.font = `600 ${fontSize}px sans-serif`;
      sections.push({ lines: wrapLines(ctx, c.block.originalText, maxTextW), color: '#fde68a', size: fontSize, bold: true });
      if (c.block.reading) {
        ctx.font = `400 ${Math.max(11, fontSize - 2)}px sans-serif`;
        sections.push({ lines: wrapLines(ctx, c.block.reading, maxTextW), color: '#7dd3fc', size: Math.max(11, fontSize - 2) });
      }
    }

    ctx.font = `400 ${fontSize}px sans-serif`;
    sections.push({ lines: wrapLines(ctx, c.block.translatedText, maxTextW), color: '#f8fafc', size: fontSize });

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
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Không thể tạo ảnh PNG.'))), 'image/png');
  });
}

export function buildBilingualScriptText(
  bookTitle: string,
  pages: MangaPage[],
  storyContext?: StoryContext | null
): string {
  const lines: string[] = [`=== ${bookTitle} ===`, ''];
  if (storyContext?.summary) lines.push('[TÓM TẮT CỐT TRUYỆN]', storyContext.summary, '');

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
    await writeFile(targetDir, `${safeA}.manga-trans.json`, buildJsonPayload(bookKey, bookTitle, pages, storyContext));
  }
  if (opts.includeScriptTxt) {
    onProgress(`Đang ghi ${safeA}_song_ngu.txt...`);
    await writeFile(targetDir, `${safeA}_song_ngu.txt`, buildBilingualScriptText(bookTitle, pages, storyContext));
  }
  if (opts.includeRenderedImages) {
    const targets = opts.onlyTranslatedImages
      ? pages.filter((p) => p.blocks.length > 0 || p.status === 'done' || Boolean(p.cleanedDataUrl))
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
      ? pages.filter((p) => p.blocks.length > 0 || p.status === 'done' || Boolean(p.cleanedDataUrl))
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
