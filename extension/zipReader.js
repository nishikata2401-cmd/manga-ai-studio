const IMAGE_EXT_REGEX = /\.(jpe?g|jfif|png|webp|bmp|gif|avif|tiff?)$/i;

function guessMimeType(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.avif')) return 'image/avif';
  return 'image/jpeg';
}

function normalizePath(raw) {
  return String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

function extractFolderChapter(entryPath) {
  const norm = normalizePath(entryPath);
  const parts = norm.split('/').filter(Boolean);
  if (parts.length <= 1) return 'Mặc định';
  parts.pop();
  return parts.join(' / ');
}

function readUint64LE(view, offset) {
  const lo = view.getUint32(offset, true);
  const hi = view.getUint32(offset + 4, true);
  return hi * 4294967296 + lo;
}

/**
 * Kiểm tra chữ ký file & đọc mục lục Central Directory của ZIP / ZIP64 (KHÔNG nạp cả file vào RAM)
 */
async function readZipEntries(file) {
  if (file.size < 22) throw new Error('File quá nhỏ hoặc bị hỏng.');

  // Kiểm tra 4 byte đầu để phát hiện file RAR / 7z bị đổi đuôi sang .cbz
  const sigBytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (sigBytes[0] === 0x52 && sigBytes[1] === 0x61 && sigBytes[2] === 0x72 && sigBytes[3] === 0x21) {
    throw new Error(
      'File .cbz này thực chất là file RAR (.cbr) bị đổi đuôi! Bạn hãy giải nén rồi nén lại đúng định dạng .ZIP (hoặc đổi lại sang .ZIP bằng 7-Zip/WinRAR).'
    );
  }
  if (sigBytes[0] === 0x37 && sigBytes[1] === 0x7a && sigBytes[2] === 0xbc && sigBytes[3] === 0xaf) {
    throw new Error(
      'File .cbz này thực chất là file 7-Zip (.cb7) bị đổi đuôi! Hãy giải nén rồi nén lại chuẩn .ZIP.'
    );
  }

  const tailSize = Math.min(file.size, 65557);
  const tailStart = file.size - tailSize;
  const tailBuf = await file.slice(tailStart, file.size).arrayBuffer();
  const tailView = new DataView(tailBuf);

  // Quét ngược tìm End of Central Directory (0x06054b50) hợp lệ
  let eocdPos = -1;
  for (let i = tailBuf.byteLength - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === 0x06054b50) {
      const commentLen = tailView.getUint16(i + 20, true);
      if (i + 22 + commentLen <= tailBuf.byteLength) {
        eocdPos = i;
        break;
      }
    }
  }
  if (eocdPos === -1) {
    throw new Error('Không tìm thấy cấu trúc ZIP chuẩn (EOCD) trong file này.');
  }

  let cdSize = tailView.getUint32(eocdPos + 12, true);
  let cdOffset = tailView.getUint32(eocdPos + 16, true);

  // Hỗ trợ ZIP64 nếu cdOffset hoặc cdSize chạm ngưỡng 0xffffffff
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    const locPos = eocdPos - 20;
    if (locPos >= 0 && tailView.getUint32(locPos, true) === 0x07064b50) {
      const z64EocdOffset = readUint64LE(tailView, locPos + 8);
      const z64Buf = await file.slice(z64EocdOffset, z64EocdOffset + 56).arrayBuffer();
      const z64View = new DataView(z64Buf);
      if (z64View.getUint32(0, true) === 0x06064b50) {
        cdSize = readUint64LE(z64View, 40);
        cdOffset = readUint64LE(z64View, 48);
      }
    }
  }

  if (cdOffset + cdSize > file.size) {
    throw new Error('Mục lục file ZIP bị hỏng hoặc cắt cụt.');
  }

  const cdBuf = await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
  const cdBytes = new Uint8Array(cdBuf);
  const cdView = new DataView(cdBuf);
  const decoder = new TextDecoder('utf-8', { fatal: false });

  const entries = [];
  let p = 0;

  while (p + 46 <= cdBytes.length) {
    if (cdView.getUint32(p, true) !== 0x02014b50) break;

    const method = cdView.getUint16(p + 10, true);
    let compSize = cdView.getUint32(p + 20, true);
    let uncompSize = cdView.getUint32(p + 24, true);
    const nameLen = cdView.getUint16(p + 28, true);
    const extraLen = cdView.getUint16(p + 30, true);
    const commentLen = cdView.getUint16(p + 32, true);
    let localHeaderOffset = cdView.getUint32(p + 42, true);

    const rawName = decoder.decode(cdBytes.subarray(p + 46, p + 46 + nameLen));
    const normName = normalizePath(rawName);

    // Đọc trường ZIP64 Extra Field nếu cần
    if (
      (compSize === 0xffffffff || uncompSize === 0xffffffff || localHeaderOffset === 0xffffffff) &&
      extraLen > 0
    ) {
      let ep = p + 46 + nameLen;
      const eEnd = ep + extraLen;
      while (ep + 4 <= eEnd) {
        const headerId = cdView.getUint16(ep, true);
        const dataSize = cdView.getUint16(ep + 2, true);
        ep += 4;
        if (headerId === 0x0001) {
          let zp = ep;
          if (uncompSize === 0xffffffff && zp + 8 <= ep + dataSize) {
            uncompSize = readUint64LE(cdView, zp);
            zp += 8;
          }
          if (compSize === 0xffffffff && zp + 8 <= ep + dataSize) {
            compSize = readUint64LE(cdView, zp);
            zp += 8;
          }
          if (localHeaderOffset === 0xffffffff && zp + 8 <= ep + dataSize) {
            localHeaderOffset = readUint64LE(cdView, zp);
          }
          break;
        }
        ep += dataSize;
      }
    }

    p += 46 + nameLen + extraLen + commentLen;

    const baseName = normName.split('/').pop() || '';
    if (
      !normName.endsWith('/') &&
      !normName.startsWith('__MACOSX/') &&
      !baseName.startsWith('._') &&
      IMAGE_EXT_REGEX.test(normName) &&
      (method === 0 || method === 8)
    ) {
      entries.push({ name: normName, method, compSize, localHeaderOffset });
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

async function createThumbFromBlob(blob, maxWidth = 210) {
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

class ObjectUrlLRU {
  constructor(maxSize = 30) {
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

const fullCache = new ObjectUrlLRU(30);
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
        const t = await createThumbFromBlob(blob, 210);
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
      };
    });

    return { bookKey, bookTitle, pages };
  }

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
      const t = await createThumbFromBlob(file, 210);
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
