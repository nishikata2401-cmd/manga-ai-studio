export type ViewMode = 'vi' | 'bilingual' | 'hover';

export interface TextBlock {
  id: string;
  /** Tọa độ chuẩn hóa [ymin, xmin, ymax, xmax] thang 0..1000 của ô thoại gốc */
  box: [number, number, number, number];
  /** Thoại gốc (Nhật / Anh / Trung / Hàn) */
  originalText: string;
  /** Phiên âm hỗ trợ học (Hiragana / Romaji nếu là tiếng Nhật) */
  reading: string;
  /** Bản dịch tiếng Việt */
  translatedText: string;
  /** Ghi chú ngắn về từ vựng / ngữ pháp thú vị trong câu */
  notes: string;
  /** Độ lệch vị trí (px) nếu người dùng tự nắm chuột kéo thẻ dịch đi chỗ khác */
  customOffset?: { dx: number; dy: number };
}

export interface MangaPage {
  id: string;
  index: number;
  name: string;
  width: number;
  height: number;
  getOriginalDataUrl: () => Promise<string>;
  getThumbnailDataUrl: () => Promise<string>;
  blocks: TextBlock[];
  status: 'idle' | 'processing' | 'done' | 'error';
  errorMessage?: string;
  /** Đánh dấu trang này được nạp tự động từ bộ nhớ đã lưu (0 tốn API) */
  fromCache?: boolean;
}

export interface AppSettings {
  geminiApiKey: string;
  geminiModel: string;
  sourceLang: string;
  targetLang: string;
  translationStyle: string;
  includeStudyNotes: boolean;
  autoPrefetchNext: boolean;
  cardFontSize: number;
  cardOpacity: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: '',
  geminiModel: 'gemini-4-hydrogen',
  sourceLang: 'Tự động phát hiện (Nhật / Anh / Trung / Hàn)',
  targetLang: 'Tiếng Việt',
  translationStyle:
    'Tự nhiên như truyện tranh xuất bản, giữ đúng tính cách và đại từ xưng hô nhân vật, câu gọn dễ đọc.',
  includeStudyNotes: true,
  autoPrefetchNext: false,
  cardFontSize: 13,
  cardOpacity: 0.92,
};
