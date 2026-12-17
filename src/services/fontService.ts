export interface CustomFontItem {
  id: string;
  name: string;
  fileName: string;
  dataBase64: string;
}

const FONT_DB = 'MangaAI_CustomFonts_DB';
const FONT_STORE = 'fonts';

function openFontDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(FONT_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(FONT_STORE)) {
        req.result.createObjectStore(FONT_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(bin);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr.buffer;
}

const loadedFontIds = new Set<string>();

async function registerFontInBrowser(item: CustomFontItem): Promise<void> {
  if (loadedFontIds.has(item.id)) return;
  try {
    const buffer = base64ToArrayBuffer(item.dataBase64);
    const face = new FontFace(item.name, buffer);
    const loaded = await face.load();
    document.fonts.add(loaded);
    loadedFontIds.add(item.id);
  } catch (err) {
    console.warn(`Không thể nạp font ${item.name}:`, err);
  }
}

export async function loadAllCustomFonts(): Promise<CustomFontItem[]> {
  try {
    const db = await openFontDB();
    const list = await new Promise<CustomFontItem[]>((resolve, reject) => {
      const tx = db.transaction(FONT_STORE, 'readonly');
      const req = tx.objectStore(FONT_STORE).getAll();
      req.onsuccess = () => resolve((req.result as CustomFontItem[]) || []);
      req.onerror = () => reject(req.error);
    });
    await Promise.all(list.map(registerFontInBrowser));
    return list;
  } catch {
    return [];
  }
}

function cleanFontDisplayName(fileName: string): string {
  return (
    fileName
      .replace(/\.(ttf|otf|woff2?)$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'Custom Font'
  );
}

export async function addCustomFontFiles(fileList: FileList | File[]): Promise<CustomFontItem[]> {
  const files = Array.from(fileList).filter((f) => /\.(ttf|otf|woff2?)$/i.test(f.name));
  if (files.length === 0) {
    throw new Error('Vui lòng chọn file font định dạng .ttf, .otf, .woff hoặc .woff2.');
  }

  const db = await openFontDB();
  for (const file of files) {
    const buf = await file.arrayBuffer();
    const name = cleanFontDisplayName(file.name);
    const item: CustomFontItem = {
      id: `font-${name.toLowerCase().replace(/\s+/g, '-')}`,
      name,
      fileName: file.name,
      dataBase64: arrayBufferToBase64(buf),
    };
    await registerFontInBrowser(item);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FONT_STORE, 'readwrite');
      tx.objectStore(FONT_STORE).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  return loadAllCustomFonts();
}

export async function deleteCustomFont(id: string): Promise<CustomFontItem[]> {
  try {
    const db = await openFontDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FONT_STORE, 'readwrite');
      tx.objectStore(FONT_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    loadedFontIds.delete(id);
  } catch {
    // ignore
  }
  return loadAllCustomFonts();
}
