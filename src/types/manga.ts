import { MangaGenreId } from '../data/mangaGenres';

export type ViewMode = 'vi' | 'bilingual' | 'hover';
export type ReadingLayout = 'scroll' | 'single';

/**
 * Hình dạng bóng thoại gốc để bo viền sáng đúng hình dáng khi bấm vào thẻ dịch:
 * - oval: Bóng thoại bầu dục / tròn truyền thống
 * - cloud: Bóng thoại suy nghĩ / gợn mây
 * - spiky: Bóng thoại hét lớn / gai nhọn
 * - rect: Hộp dẫn chuyện / khung chữ nhật
 * - bg: Thoại nằm ngoài nền tranh không có bóng thoại
 */
export type BubbleShape = 'oval' | 'cloud' | 'spiky' | 'rect' | 'bg';

export interface TextBlock {
  id: string;
  /** Tọa độ chuẩn hóa [ymin, xmin, ymax, xmax] thang 0..1000 của ô thoại gốc */
  box: [number, number, number, number];
  /** Hình dạng bóng thoại (mặc định oval nếu dữ liệu cũ chưa có) */
  shape?: BubbleShape;
  /** Thoại gốc (Nhật / Anh / Trung / Hàn) */
  originalText: string;
  /** Phiên âm hỗ trợ học (Hiragana / Pinyin) */
  reading: string;
  /** Bản dịch tiếng Việt */
  translatedText: string;
  /** Ghi chú ngắn về từ vựng / ngữ pháp */
  notes: string;
  /** Độ lệch vị trí (px) nếu người dùng kéo thả thẻ dịch */
  customOffset?: { dx: number; dy: number };
}

export interface MangaPage {
  id: string;
  index: number;
  name: string;
  chapterName: string;
  width: number;
  height: number;
  getOriginalDataUrl: () => Promise<string>;
  getThumbnailDataUrl: () => Promise<string>;
  blocks: TextBlock[];
  status: 'idle' | 'processing' | 'done' | 'error';
  errorMessage?: string;
  fromCache?: boolean;
}

export interface CharacterProfile {
  id: string;
  name: string;
  gender: 'Nam' | 'Nữ' | 'Không rõ';
  role: string;
}

export interface RelationshipEntry {
  id: string;
  charA: string;
  charB: string;
  presetId: string;
  aSelf: string;
  aCallsB: string;
  bSelf: string;
  bCallsA: string;
  tone: string;
  progression: string;
}

export interface GlossaryEntry {
  id: string;
  term: string;
  translation: string;
  note: string;
}

export interface StoryContext {
  summary: string;
  characters: CharacterProfile[];
  relationships: RelationshipEntry[];
  progressionSummary: string;
  glossary: GlossaryEntry[];
  customRules: string;
  scannedRangeLabel: string;
  updatedAt: number;
}

export interface AppSettings {
  geminiApiKey: string;
  geminiModel: string;
  genre: MangaGenreId;
  sourceLang: string;
  targetLang: string;
  translationStyle: string;
  /** Khóa cứng cấm dùng mày - tao giữa nam và nữ */
  strictNoMayTao: boolean;
  includeStudyNotes: boolean;
  autoPrefetchNext: boolean;
  cardFontSize: number;
  cardOpacity: number;
  /** Tùy chỉnh khung sáng bóng thoại khi bấm chọn */
  highlightBorderColor: string;
  highlightBorderWidth: number;
  highlightFillColor: string;
  highlightFillOpacity: number;
  /** Màu nền đọc truyện */
  readerThemeId: string;
  customBgColor: string;
  /** Đường dẫn thư mục lưu mặc định hiển thị */
  defaultExportRoot: string;
}

export const DEFAULT_CUSTOM_RULES =
  'TUYỆT ĐỐI CẤM dùng "mày" - "tao" giữa nhân vật nam và nhân vật nữ trong mọi tình huống (kể cả khi tiếng Nhật dùng 俺/お前/あんた/てめえ thì vẫn dịch là anh-em, tôi-cậu, tôi-cô hoặc tôi-anh).';

export const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: '',
  geminiModel: 'gemini-4-hydrogen',
  genre: 'general',
  sourceLang: 'Tự động phát hiện (Nhật / Anh / Trung / Hàn)',
  targetLang: 'Tiếng Việt',
  translationStyle:
    'Tự nhiên như truyện tranh xuất bản, giữ đúng tính cách và đại từ xưng hô nhân vật, câu gọn dễ đọc.',
  strictNoMayTao: true,
  includeStudyNotes: true,
  autoPrefetchNext: false,
  cardFontSize: 13,
  cardOpacity: 0.92,
  highlightBorderColor: '#38bdf8',
  highlightBorderWidth: 2.5,
  highlightFillColor: '#38bdf8',
  highlightFillOpacity: 0.2,
  readerThemeId: 'pitch',
  customBgColor: '#09090b',
  defaultExportRoot: 'C:\\Users\\Admin\\Downloads\\Manga\\Translated',
};
