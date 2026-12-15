import JSZip from 'jszip';
import { MangaPage, TextBlock } from '../types/manga';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/**
 * Kết xuất trang truyện (Ảnh đã xóa thoại + Toàn bộ TextBlock đã chỉnh sửa) ra PNG độ phân giải gốc
 */
export async function renderPageToDataUrl(page: MangaPage): Promise<string> {
  const baseSrc = page.cleanedDataUrl || (await page.getOriginalDataUrl());
  const img = await loadImage(baseSrc);

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);

  for (const block of page.blocks) {
    drawTextBlock(ctx, block);
  }

  return canvas.toDataURL('image/png');
}

function drawTextBlock(ctx: CanvasRenderingContext2D, b: TextBlock) {
  if (!b.translatedText.trim()) return;

  ctx.save();
  const cx = b.box.x + b.box.width / 2;
  const cy = b.box.y + b.box.height / 2;

  if (b.angle) {
    ctx.translate(cx, cy);
    ctx.rotate((b.angle * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  ctx.font = `${b.fontStyle} ${b.fontWeight} ${b.fontSize}px "${b.fontFamily}", sans-serif`;
  ctx.textBaseline = 'top';
  ctx.textAlign = b.textAlign;

  const lines = wrapTextLines(ctx, b.translatedText, Math.max(20, b.box.width));
  const stepY = b.fontSize * b.lineHeight;

  let startX = b.box.x;
  if (b.textAlign === 'center') startX = b.box.x + b.box.width / 2;
  if (b.textAlign === 'right') startX = b.box.x + b.box.width;

  const startY = b.box.y;

  lines.forEach((line, idx) => {
    const y = startY + idx * stepY;
    if (b.strokeWidth > 0 && b.strokeColor && b.strokeColor !== 'transparent') {
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.lineWidth = b.strokeWidth * 2;
      ctx.strokeStyle = b.strokeColor;
      ctx.strokeText(line, startX, y);
    }
    ctx.fillStyle = b.textColor || '#111111';
    ctx.fillText(line, startX, y);
  });

  ctx.restore();
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mime = header.match(/:(.*?);/)?.[1] || 'image/png';
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

export async function exportSinglePagePng(page: MangaPage) {
  const dataUrl = await renderPageToDataUrl(page);
  const baseName = page.name.replace(/\.[^.]+$/, '');
  triggerDownload(dataUrlToBlob(dataUrl), `${baseName}_translated.png`);
}

/**
 * Xuất các trang đã dịch (hoặc toàn bộ bộ truyện) thành file .CBZ chuẩn
 */
export async function exportMangaCbz(
  pages: MangaPage[],
  onlyTranslated: boolean,
  onProgress?: (current: number, total: number) => void
) {
  const targetPages = onlyTranslated
    ? pages.filter((p) => p.status === 'done' || p.blocks.length > 0 || Boolean(p.cleanedDataUrl))
    : pages;

  if (targetPages.length === 0) {
    throw new Error('Chưa có trang nào được dịch để xuất file.');
  }

  const zip = new JSZip();
  const padLen = String(targetPages.length).length + 1;

  for (let i = 0; i < targetPages.length; i++) {
    const p = targetPages[i];
    onProgress?.(i + 1, targetPages.length);

    const hasEdits = p.blocks.length > 0 || Boolean(p.cleanedDataUrl);
    const dataUrl = hasEdits ? await renderPageToDataUrl(p) : await p.getOriginalDataUrl();
    const blob = dataUrlToBlob(dataUrl);
    const ext = blob.type.includes('jpeg') ? 'jpg' : 'png';
    const fileName = `${String(i + 1).padStart(padLen, '0')}_${p.name.replace(/\.[^.]+$/, '')}.${ext}`;
    zip.file(fileName, blob);
  }

  const cbzBlob = await zip.generateAsync({ type: 'blob' });
  const suffix = onlyTranslated ? 'translated_pages' : 'full_manga';
  triggerDownload(cbzBlob, `MangaAI_${suffix}_${Date.now()}.cbz`);
}

export interface SavedProjectPayload {
  version: 1;
  savedAt: string;
  pages: Array<{
    name: string;
    index: number;
    status: MangaPage['status'];
    blocks: TextBlock[];
    cleanedDataUrl?: string;
  }>;
}

/** Lưu tiến độ dự án ra file JSON để hôm sau mở lên chỉnh tiếp */
export function saveProjectFile(pages: MangaPage[]) {
  const editedPages = pages
    .filter((p) => p.blocks.length > 0 || Boolean(p.cleanedDataUrl))
    .map((p) => ({
      name: p.name,
      index: p.index,
      status: p.status,
      blocks: p.blocks,
      cleanedDataUrl: p.cleanedDataUrl,
    }));

  const payload: SavedProjectPayload = {
    version: 1,
    savedAt: new Date().toISOString(),
    pages: editedPages,
  };

  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  triggerDownload(blob, `MangaAI_Project_${Date.now()}.mproj.json`);
}

export async function parseProjectFile(file: File): Promise<SavedProjectPayload> {
  const text = await file.text();
  const parsed = JSON.parse(text) as SavedProjectPayload;
  if (!parsed || !Array.isArray(parsed.pages)) {
    throw new Error('File dự án không hợp lệ.');
  }
  return parsed;
}
