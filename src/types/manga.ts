import { MangaGenreId } from '../data/mangaGenres';

export type ViewMode = 'vi' | 'bilingual' | 'hover';
export type ReadingLayout = 'scroll' | 'single';
export type AppWorkspaceMode = 'callout' | 'typeset';
export type BubbleShape = 'oval' | 'cloud' | 'spiky' | 'rect' | 'bg';
export type DialogueShape = 'auto' | 'ellipse' | 'diamond' | 'block';

export interface TextBlock {
  id: string;
  /** Tọa độ chuẩn hóa [ymin, xmin, ymax, xmax] thang 0..1000 */
  box: [number, number, number, number];
  shape?: BubbleShape;
  originalText: string;
  reading: string;
  translatedText: string;
  notes: string;
  /** Độ lệch vị trí thẻ ở chế độ Callout 2 lề */
  customOffset?: { dx: number; dy: number };
  /** Các thuộc tính riêng cho chế độ Typeset (điền chữ trực tiếp lên tranh đã xóa/redraw) */
  isBackgroundText?: boolean;
  typesetCenter?: { xNorm: number; yNorm: number; wNorm: number; hNorm: number };
  typesetOffset?: { dx: number; dy: number };
  textShape?: DialogueShape;
  fontFamily?: string;
  fontSize?: number;
  textColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  lineHeight?: number;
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
  /** Ảnh sau khi xóa thoại nền đơn sắc + Gemini AI Redraw chữ trên nền tranh */
  cleanedDataUrl?: string;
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
  geminiApiKeys: string[];
  activeApiKeyIndex: number;
  geminiModel: string;
  /** Model Gemini tạo/chỉnh sửa ảnh dùng cho AI Redraw nền tranh */
  redrawModel: string;
  defaultTypesetFont: string;
  genre: MangaGenreId;
  sourceLang: string;
  targetLang: string;
  translationStyle: string;
  strictNoMayTao: boolean;
  includeStudyNotes: boolean;
  autoPrefetchNext: boolean;
  cardFontSize: number;
  cardOpacity: number;
  highlightBorderColor: string;
  highlightBorderWidth: number;
  highlightFillColor: string;
  highlightFillOpacity: number;
  readerThemeId: string;
  customBgColor: string;
  defaultExportRoot: string;
}

export const TYPESET_FONTS = [
  { label: 'Patrick Hand (Thoại Manga chuẩn)', value: 'Patrick Hand' },
  { label: 'Shantell Sans (Nét vẽ tay đẹp)', value: 'Shantell Sans' },
  { label: 'Mali (Dễ thương / Đời thường)', value: 'Mali' },
  { label: 'Be Vietnam Pro (Hộp dẫn / Sắc nét)', value: 'Be Vietnam Pro' },
  { label: 'Comic Neue (Comic cổ điển)', value: 'Comic Neue' },
  { label: 'Bangers (Hét lớn / SFX)', value: 'Bangers' },
];

export const DEFAULT_CUSTOM_RULES =
  'TUYỆT ĐỐI CẤM dùng "mày" - "tao" giữa nhân vật nam và nhân vật nữ trong mọi tình huống (kể cả khi tiếng Nhật dùng 俺/お前/あんた/てめえ thì vẫn dịch là anh-em, tôi-cậu, tôi-cô hoặc tôi-anh).';

export const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: '',
  geminiApiKeys: [],
  activeApiKeyIndex: 0,
  geminiModel: 'gemini-4-hydrogen',
  redrawModel: 'gemini-nano-banana-3',
  defaultTypesetFont: 'Patrick Hand',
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
