const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|bmp|gif|avif)$/i;

function guessMimeType(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.avif')) return 'image/avif';
  return 'image/jpeg';
}

function extractFolderChapter(entryPath) {
  const parts = entryPath.split('/').filter(Boolean);
  if (parts.length <= 1) return 'Mặc định';
  parts.pop();
  return parts.join(' / ');
}

/**
 * Đọc mục lục Central Directory của file .CBZ / .ZIP cực nhanh (KHÔNG nạp cả file vào RAM)
 */
async function readZipEntries(file) {
  const tailSize = Math.min(file.size, 65557);
  const tailBuf = await file.slice(file.size - tailSize, file.size).arrayBuffer();
  const tailView = new DataView(tailBuf);

  let eocdPos = -1;
  for (let i = tailBuf.byteLength - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos === -1) {
    throw new Error('File không đúng định dạng nén ZIP / CBZ hợp lệ.');
  }

  const cdSize = tailView.getUint32(eocdPos + 12, true);
  const cdOffset = tailView.getUint32(eocdPos + 16, true);
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new Error('File ZIP64 quá lớn (>4GB) chưa được hỗ trợ trực tiếp.');
  }

  const cdBuf = await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
  const cdBytes = new Uint8Array(cdBuf);
  const cdView = new DataView(cdBuf);
  const decoder = new TextDecoder('utf-8');

  const entries = [];
  let p = 0;
  while (p + 46 <= cdBytes.length) {
    if (cdView.getUint32(p, true) !== 0x02014b50) break;
    const method = cdView.getUint16(p + 10, true);
    const compSize = cdView.getUint32(p + 20, true);
    const nameLen = cdView.getUint16(p + 28, true);
    const extraLen = cdView.getUint16(p + 30, true);
    const commentLen = cdView.getUint16(p + 32, true);
    const localHeaderOffset = cdView.getUint32(p + 42, true);

    const name = decoder.decode(cdBytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    const baseName = name.split('/').pop() || '';
    if (
      !name.endsWith('/') &&
      !name.startsWith('__MACOSX/') &&
      !baseName.startsWith('._') &&
      IMAGE_EXT_REGEX.test(name) &&
      (method === 0 || method === 8)
    ) {
      entries.push({ name, method, compSize, localHeaderOffset });
    }
  }

  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  return entries;
}

/** Giải nén duy nhất 1 trang ảnh khi cần xem (Lazy) */
async function extractZipEntryBlob(file, entry) {
  const lhBuf = await file.slice(entry.localHeaderOffset, entry.localHeaderOffset + 30).arrayBuffer();
  const lhView = new DataView(lhBuf);
  const localNameLen = lhView.getUint16(26, true);
  const localExtraLen = lhView.getUint16(28, true);
  const dataStart = entry.localHeaderOffset + 30 + localNameLen + localExtraLen;
  const rawBlob = file.slice(dataStart, dataStart + entry.compSize);
  const mime = guessMimeType(entry.name);

  if (entry.method === 0) {
    return rawBlob.slice(0, rawBlob.size, mime);
  }
  const stream = rawBlob.stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const outBlob = await new Response(stream).blob();
  return outBlob.slice(0, outBlob.size, mime);
}

async function createThumbFromBlob(blob, maxWidth = 230) {
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, maxWidth / bitmap.width);
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', 0.72);
  } catch {
    return URL.createObjectURL(blob);
  }
}

/** Bộ nhớ đệm LRU giới hạn RAM để lướt 1000+ trang không bao giờ nặng máy */
class ObjectUrlLRU {
  constructor(maxSize = 26) {
    this.maxSize = maxSize;
    this.map = new Map();
  }
  get(key) {
    const v = this.map.get(key);
    if (v) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }
  set(key, url) {
    if (this.map.has(key)) this.map.delete(key);
    else if (this.map.size >= this.maxSize) {
      const oldest = this.map.keys().next().value;
      const oldUrl = this.map.get(oldest);
      this.map.delete(oldest);
      if (oldUrl && oldUrl.startsWith('blob:')) URL.revokeObjectURL(oldUrl);
    }
    this.map.set(key, url);
  }
  clear() {
    this.map.forEach((u) => {
      if (u && u.startsWith('blob:')) URL.revokeObjectURL(u);
    });
    this.map.clear();
  }
}

const fullCache = new ObjectUrlLRU(26);
const thumbCache = new Map();

export function clearReaderCaches() {
  fullCache.clear();
  thumbCache.clear();
}

export async function loadLocalMangaFiles(fileList) {
  clearReaderCaches();
  const files = Array.from(fileList || []);
  if (!files.length) return { bookKey: '', bookTitle: '', pages: [] };

  const first = files[0];
  const lower = first.name.toLowerCase();

  if (files.length === 1 && (lower.endsWith('.cbz') || lower.endsWith('.zip'))) {
    const entries = await readZipEntries(first);
    const bookKey = `cbz::${first.name}::${first.size}`;
    const bookTitle = first.name.replace(/\.[^.]+$/, '');

    const pages = entries.map((entry, idx) => {
      const id = `p-${idx}-${entry.name}`;
      const getBlob = () => extractZipEntryBlob(first, entry);
      const getImageUrl = async () => {
        const cached = fullCache.get(id);
        if (cached) return cached;
        const blob = await getBlob();
        const url = URL.createObjectURL(blob);
        fullCache.set(id, url);
        return url;
      };
      const getThumbUrl = async () => {
        if (thumbCache.has(id)) return thumbCache.get(id);
        const blob = await getBlob();
        const t = await createThumbFromBlob(blob, 230);
        thumbCache.set(id, t);
        return t;
      };
      return {
        id,
        index: idx,
        name: entry.name,
        chapterName: extractFolderChapter(entry.name),
        getImageUrl,
        getThumbUrl,
        blocks: [],
        status: 'idle',
        error: '',
        fromCache: false,
        expanded: {},
      };
    });

    return { bookKey, bookTitle, pages };
  }

  // Hoặc mở nhiều ảnh rời
  const imgs = files
    .filter((f) => IMAGE_EXT_REGEX.test(f.name) || f.type.startsWith('image/'))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  const totalSize = imgs.reduce((s, f) => s + f.size, 0);
  const bookKey =
    imgs.length > 0
      ? `imgs::${imgs.length}::${imgs[0].name}::${imgs[imgs.length - 1].name}::${totalSize}`
      : 'empty';
  const bookTitle = imgs.length > 0 ? `${imgs[0].name.replace(/\.[^.]+$/, '')} (${imgs.length} trang)` : '';

  const pages = imgs.map((file, idx) => {
    const id = `im-${idx}-${file.name}-${file.lastModified}`;
    const getImageUrl = async () => {
      const cached = fullCache.get(id);
      if (cached) return cached;
      const url = URL.createObjectURL(file);
      fullCache.set(id, url);
      return url;
    };
    const getThumbUrl = async () => {
      if (thumbCache.has(id)) return thumbCache.get(id);
      const t = await createThumbFromBlob(file, 230);
      thumbCache.set(id, t);
      return t;
    };
    return {
      id,
      index: idx,
      name: file.name,
      chapterName: 'Ảnh rời',
      getImageUrl,
      getThumbUrl,
      blocks: [],
      status: 'idle',
      error: '',
      fromCache: false,
      expanded: {},
    };
  });

  return { bookKey, bookTitle, pages };
}

export function extractChapters(pages) {
  const chapters = [];
  for (const p of pages) {
    const last = chapters[chapters.length - 1];
    if (last && last.name === p.chapterName) {
      last.endIndex = p.index;
      last.count += 1;
    } else {
      chapters.push({
        name: p.chapterName || 'Mặc định',
        startIndex: p.index,
        endIndex: p.index,
        count: 1,
      });
    }
  }
  return chapters;
}

export async function compressUrlForAI(url, maxDim = 1280, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const longest = Math.max(img.naturalWidth, img.naturalHeight);
      const scale = longest > maxDim ? maxDim / longest : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = reject;
    img.src = url;
  });
}
