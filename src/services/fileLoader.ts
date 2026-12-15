import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { MangaPage } from '../types/manga';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|bmp|gif)$/i;

/** Bộ nhớ đệm LRU để không bao giờ tràn RAM khi mở truyện 1000+ trang */
class LRUCache<K, V> {
  private map = new Map<K, V>();
  constructor(private maxSize: number, private onEvict?: (val: V) => void) {}

  get(key: K): V | undefined {
    const val = this.map.get(key);
    if (val !== undefined) {
      this.map.delete(key);
      this.map.set(key, val);
    }
    return val;
  }

  set(key: K, val: V) {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxSize) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        const oldVal = this.map.get(oldestKey);
        this.map.delete(oldestKey);
        if (oldVal !== undefined && this.onEvict) this.onEvict(oldVal);
      }
    }
    this.map.set(key, val);
  }

  clear() {
    if (this.onEvict) {
      this.map.forEach((v) => this.onEvict!(v));
    }
    this.map.clear();
  }
}

const fullImageCache = new LRUCache<string, string>(18);
const thumbCache = new LRUCache<string, string>(120);

export function clearLoaderCaches() {
  fullImageCache.clear();
  thumbCache.clear();
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function createThumbnailFromDataUrl(dataUrl: string, maxWidth = 140): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxWidth / img.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.65));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function getImageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = reject;
    img.src = dataUrl;
  });
}

/** Đọc file CBZ / ZIP: chỉ đọc mục lục trước, giải nén từng trang khi cần */
async function loadCbzFile(file: File): Promise<MangaPage[]> {
  const zip = await JSZip.loadAsync(file);
  const imageEntries = Object.values(zip.files)
    .filter((entry) => !entry.dir && IMAGE_EXT_REGEX.test(entry.name) && !entry.name.startsWith('__MACOSX'))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  return imageEntries.map((entry, idx) => {
    const id = `cbz-${idx}-${entry.name}`;
    const getOriginalDataUrl = async () => {
      const cached = fullImageCache.get(id);
      if (cached) return cached;
      const blob = await entry.async('blob');
      const dataUrl = await blobToDataUrl(blob);
      fullImageCache.set(id, dataUrl);
      return dataUrl;
    };

    const getThumbnailDataUrl = async () => {
      const cached = thumbCache.get(id);
      if (cached) return cached;
      const full = await getOriginalDataUrl();
      const thumb = await createThumbnailFromDataUrl(full);
      thumbCache.set(id, thumb);
      return thumb;
    };

    return {
      id,
      index: idx,
      name: entry.name.split('/').pop() || `Trang ${idx + 1}`,
      width: 0,
      height: 0,
      getOriginalDataUrl,
      getThumbnailDataUrl,
      blocks: [],
      status: 'idle',
    };
  });
}

/** Đọc file PDF: chỉ render trang PDF ra Canvas khi người dùng mở tới trang đó */
async function loadPdfFile(file: File): Promise<MangaPage[]> {
  const arrayBuffer = await file.arrayBuffer();
  const pdfDoc = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const pages: MangaPage[] = [];

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    const idx = pageNum - 1;
    const id = `pdf-${file.name}-${pageNum}`;

    const renderPageAtScale = async (scale: number, quality: number) => {
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d')!;
      await page.render({ canvasContext: ctx, viewport }).promise;
      return canvas.toDataURL('image/jpeg', quality);
    };

    const getOriginalDataUrl = async () => {
      const cached = fullImageCache.get(id);
      if (cached) return cached;
      const dataUrl = await renderPageAtScale(2.0, 0.92);
      fullImageCache.set(id, dataUrl);
      return dataUrl;
    };

    const getThumbnailDataUrl = async () => {
      const cached = thumbCache.get(id);
      if (cached) return cached;
      const thumb = await renderPageAtScale(0.3, 0.65);
      thumbCache.set(id, thumb);
      return thumb;
    };

    pages.push({
      id,
      index: idx,
      name: `Trang ${pageNum}`,
      width: 0,
      height: 0,
      getOriginalDataUrl,
      getThumbnailDataUrl,
      blocks: [],
      status: 'idle',
    });
  }

  return pages;
}

/** Đọc danh sách nhiều file ảnh */
function loadImageFiles(files: File[]): MangaPage[] {
  const sorted = [...files]
    .filter((f) => IMAGE_EXT_REGEX.test(f.name) || f.type.startsWith('image/'))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  return sorted.map((file, idx) => {
    const id = `img-${idx}-${file.name}-${file.lastModified}`;
    const getOriginalDataUrl = async () => {
      const cached = fullImageCache.get(id);
      if (cached) return cached;
      const dataUrl = await blobToDataUrl(file);
      fullImageCache.set(id, dataUrl);
      return dataUrl;
    };

    const getThumbnailDataUrl = async () => {
      const cached = thumbCache.get(id);
      if (cached) return cached;
      const full = await getOriginalDataUrl();
      const thumb = await createThumbnailFromDataUrl(full);
      thumbCache.set(id, thumb);
      return thumb;
    };

    return {
      id,
      index: idx,
      name: file.name,
      width: 0,
      height: 0,
      getOriginalDataUrl,
      getThumbnailDataUrl,
      blocks: [],
      status: 'idle',
    };
  });
}

export async function loadMangaFiles(fileList: FileList | File[]): Promise<MangaPage[]> {
  clearLoaderCaches();
  const files = Array.from(fileList);
  if (files.length === 0) return [];

  const first = files[0];
  const lowerName = first.name.toLowerCase();

  if (files.length === 1 && (lowerName.endsWith('.cbz') || lowerName.endsWith('.zip'))) {
    return loadCbzFile(first);
  }
  if (files.length === 1 && lowerName.endsWith('.pdf')) {
    return loadPdfFile(first);
  }
  return loadImageFiles(files);
}
