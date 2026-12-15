export interface BoundingBox {
  x: number; // pixel trên ảnh gốc
  y: number;
  width: number;
  height: number;
}

export interface TextBlock {
  id: string;
  box: BoundingBox;
  originalText: string;       // Thoại gốc lưu trong bộ nhớ tạm
  translatedText: string;     // Thoại đã dịch
  isBackgroundText: boolean;  // true = chữ đè lên tranh (cần AI vẽ lại nền)
  bgColor: string;            // Màu nền ước lượng của ô thoại
  textColor: string;          // Màu chữ
  strokeColor: string;        // Màu viền chữ (hữu ích cho chữ trên nền tranh)
  strokeWidth: number;
  fontFamily: string;
  fontSize: number;
  fontWeight: 'normal' | 'bold';
  fontStyle: 'normal' | 'italic';
  textAlign: 'left' | 'center' | 'right';
  lineHeight: number;
  angle: number;
}

export interface MangaPage {
  id: string;
  index: number;
  name: string;
  width: number;
  height: number;
  /** Hàm tải ảnh gốc dạng lazy (không nạp toàn bộ ngàn trang vào RAM) */
  getOriginalDataUrl: () => Promise<string>;
  getThumbnailDataUrl: () => Promise<string>;
  /** Dữ liệu sau khi xử lý */
  cleanedDataUrl?: string;    // Ảnh đã xóa thoại + inpaint
  renderedDataUrl?: string;   // Ảnh thành phẩm (cleaned + text) để export nhanh
  blocks: TextBlock[];
  status: 'idle' | 'processing' | 'done' | 'error';
  errorMessage?: string;
}

export interface AppSettings {
  geminiApiKey: string;
  geminiModel: string;        // VD: gemini-3.8-flash, gemini-3.5-flash-lite, gemini-4-hydrogen
  colabUrl: string;           // VD: https://xxxx.trycloudflare.com
  sourceLang: string;
  targetLang: string;
  translationStyle: string;   // Phong cách dịch (truyện tranh tự nhiên, kiếm hiệp, đời thường...)
  defaultFont: string;
  autoInpaintBgWithColab: boolean;
}

export const MANGA_FONTS = [
  { label: 'Patrick Hand (Thoại Manga chuẩn)', value: 'Patrick Hand' },
  { label: 'Shantell Sans (Nét vẽ tay đẹp)', value: 'Shantell Sans' },
  { label: 'Mali (Dễ thương / Đời thường)', value: 'Mali' },
  { label: 'Be Vietnam Pro (Sắc nét / Hộp dẫn)', value: 'Be Vietnam Pro' },
  { label: 'Comic Neue (Comic cổ điển)', value: 'Comic Neue' },
  { label: 'Bangers (Hét lớn / SFX)', value: 'Bangers' },
];

export const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: '',
  geminiModel: 'gemini-3.8-flash',
  colabUrl: '',
  sourceLang: 'Tự động phát hiện (Nhật / Trung / Hàn / Anh)',
  targetLang: 'Tiếng Việt',
  translationStyle: 'Tự nhiên như truyện tranh xuất bản, xưng hô phù hợp ngữ cảnh nhân vật, câu ngắn gọn vừa khung thoại.',
  defaultFont: 'Patrick Hand',
  autoInpaintBgWithColab: true,
};
