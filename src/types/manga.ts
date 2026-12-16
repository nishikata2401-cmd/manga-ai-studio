export type ViewMode = 'vi' | 'bilingual' | 'hover';
export type ReadingLayout = 'scroll' | 'single';

export interface TextBlock {
  id: string;
  /** Tọa độ chuẩn hóa [ymin, xmin, ymax, xmax] thang 0..1000 của ô thoại gốc */
  box: [number, number, number, number];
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
  /** Tên chương / thư mục gốc nếu mở file CBZ có chia folder */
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
  /** ID ánh xạ từ src/data/jpRelationships.ts */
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
  /** Quy tắc dùng từ tùy chỉnh (mặc định luôn cấm mày-tao giữa nam và nữ) */
  customRules: string;
  scannedRangeLabel: string;
  updatedAt: number;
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

export const DEFAULT_CUSTOM_RULES =
  'Tuyệt đối KHÔNG dùng "mày" - "tao" giữa nhân vật nam và nhân vật nữ trong mọi hoàn cảnh. Giữ đúng xưng hô theo bảng quan hệ.';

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
