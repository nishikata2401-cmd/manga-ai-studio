import { MangaPage, StoryContext, TextBlock } from '../types/manga';

const DB_NAME = 'MangaAI_CalloutReader_DB';
const DB_VERSION = 1;
const STORE_NAME = 'book_translations';

export interface CachedPageEntry {
  blocks: TextBlock[];
  updatedAt: number;
}

export interface CachedBookRecord {
  bookKey: string;
  bookTitle: string;
  updatedAt: number;
  pages: Record<string, CachedPageEntry>;
  /** Ngữ cảnh cốt truyện + nhân vật + xưng hô (chỉ có khi người dùng bấm nút "Lưu") */
  storyContext?: StoryContext;
}

export function computeBookIdentity(fileList: FileList | File[]): {
  bookKey: string;
  bookTitle: string;
} {
  const files = Array.from(fileList);
  if (files.length === 0) return { bookKey: 'empty', bookTitle: 'Untitled' };

  if (files.length === 1) {
    const f = files[0];
    return {
      bookKey: `single::${f.name}::${f.size}`,
      bookTitle: f.name.replace(/\.[^.]+$/, ''),
    };
  }

  const sorted = [...files].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  );
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const totalSize = sorted.reduce((acc, f) => acc + f.size, 0);

  return {
    bookKey: `multi::${sorted.length}::${first.name}::${last.name}::${totalSize}`,
    bookTitle: `${first.name.replace(/\.[^.]+$/, '')} (${sorted.length} trang)`,
  };
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'bookKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadBookCache(bookKey: string): Promise<CachedBookRecord | null> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(bookKey);
      req.onsuccess = () => resolve((req.result as CachedBookRecord) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function putBookRecord(record: CachedBookRecord): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function savePageToCache(
  bookKey: string,
  bookTitle: string,
  pageName: string,
  blocks: TextBlock[]
): Promise<void> {
  try {
    const existing = (await loadBookCache(bookKey)) || {
      bookKey,
      bookTitle,
      updatedAt: Date.now(),
      pages: {},
    };
    existing.bookTitle = bookTitle;
    existing.updatedAt = Date.now();
    existing.pages[pageName] = { blocks, updatedAt: Date.now() };
    await putBookRecord(existing);
  } catch {
    // ignore
  }
}

export async function saveBookContextToCache(
  bookKey: string,
  bookTitle: string,
  context: StoryContext
): Promise<void> {
  try {
    const existing = (await loadBookCache(bookKey)) || {
      bookKey,
      bookTitle,
      updatedAt: Date.now(),
      pages: {},
    };
    existing.bookTitle = bookTitle;
    existing.updatedAt = Date.now();
    existing.storyContext = context;
    await putBookRecord(existing);
  } catch {
    // ignore
  }
}

export async function deleteBookContextFromCache(bookKey: string): Promise<void> {
  try {
    const existing = await loadBookCache(bookKey);
    if (!existing) return;
    delete existing.storyContext;
    existing.updatedAt = Date.now();
    await putBookRecord(existing);
  } catch {
    // ignore
  }
}

export async function saveAllPagesToCache(
  bookKey: string,
  bookTitle: string,
  pages: MangaPage[],
  storyContext?: StoryContext | null
): Promise<void> {
  try {
    const existing = await loadBookCache(bookKey);
    const record: CachedBookRecord = {
      bookKey,
      bookTitle,
      updatedAt: Date.now(),
      pages: existing?.pages ? { ...existing.pages } : {},
      storyContext: storyContext ?? existing?.storyContext,
    };
    for (const p of pages) {
      if (p.blocks.length > 0 || p.status === 'done') {
        record.pages[p.name] = { blocks: p.blocks, updatedAt: Date.now() };
      }
    }
    await putBookRecord(record);
  } catch {
    // ignore
  }
}

export async function clearBookCache(bookKey: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(bookKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export function exportTranslationJson(
  bookKey: string,
  bookTitle: string,
  pages: MangaPage[],
  storyContext?: StoryContext | null
) {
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

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${bookTitle.replace(/[^\w\u00C0-\u1EF9-]+/g, '_')}.manga-trans.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function parseTranslationJson(file: File): Promise<CachedBookRecord> {
  const text = await file.text();
  const parsed = JSON.parse(text) as CachedBookRecord;
  if (!parsed || typeof parsed.pages !== 'object') {
    throw new Error('File bản dịch không hợp lệ.');
  }
  return parsed;
}
