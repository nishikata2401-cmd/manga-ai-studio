export type MangaGenreId =
  | 'general'
  | 'romance'
  | 'detective'
  | 'comedy'
  | 'action'
  | 'seinen'
  | 'horror'
  | 'fantasy'
  | 'hentai';

export interface MangaGenrePreset {
  id: MangaGenreId;
  label: string;
  shortLabel: string;
  promptGuide: string;
}

export const MANGA_GENRES: MangaGenrePreset[] = [
  {
    id: 'general',
    label: 'Tổng hợp / Mặc định',
    shortLabel: 'Mặc định',
    promptGuide:
      'Dịch tự nhiên như truyện tranh xuất bản tiếng Việt, trôi chảy, bám sát cảm xúc và ngữ cảnh câu thoại.',
  },
  {
    id: 'romance',
    label: 'Tình cảm / Lãng mạn (Romance)',
    shortLabel: 'Tình cảm',
    promptGuide:
      'Thể loại TÌNH CẢM / LÃNG MẠN: Dùng ngôn từ dịu dàng, tinh tế, giàu cảm xúc rung động. Ưu tiên xưng hô ngọt ngào, gần gũi (anh - em, tớ - cậu, chị - em). Giữ nguyên sự ngập ngừng, thẹn thùng, tuyệt đối không dùng lời lẽ cộc lốc hay mày-tao.',
  },
  {
    id: 'detective',
    label: 'Trinh thám / Bí ẩn (Detective)',
    shortLabel: 'Trinh thám',
    promptGuide:
      'Thể loại TRINH THÁM / BÍ ẨN: Dùng văn phong sắc sảo, logic, chuẩn xác thuật ngữ điều tra, chứng cứ, bằng chứng ngoại phạm, pháp y. Giữ kính ngữ rõ vai vế (tôi - anh/chị/ông/bà/thanh tra/thám tử). Không làm mất chi tiết manh mối trong câu gốc.',
  },
  {
    id: 'comedy',
    label: 'Hài hước / Đời thường (Comedy)',
    shortLabel: 'Hài hước',
    promptGuide:
      'Thể loại HÀI HƯỚC / ĐỜI THƯỜNG: Dịch tung hứng duyên dáng, dí dỏm, nhịp thoại nhanh và vui nhộn kiểu tấu hài (boke/tsukkomi). Dùng khẩu ngữ đời thường trẻ trung nhưng vẫn giữ phép lịch sự giữa nam và nữ (không dùng mày-tao).',
  },
  {
    id: 'action',
    label: 'Hành động / Shounen / Phiêu lưu',
    shortLabel: 'Hành động',
    promptGuide:
      'Thể loại HÀNH ĐỘNG / SHOUNEN: Câu thoại mạnh mẽ, khí thế, ngắn gọn dứt khoát. Dịch tên kỹ năng/chiêu thức oai phong, truyền cảm hứng chiến đấu.',
  },
  {
    id: 'seinen',
    label: 'Seinen / Tâm lý / Chính kịch',
    shortLabel: 'Seinen',
    promptGuide:
      'Thể loại SEINEN / TÂM LÝ TRƯỞNG THÀNH: Văn phong chín chắn, sâu sắc, chân thực, lột tả đúng nội tâm phức tạp và sắc thái xã hội người lớn. Dùng từ đắt, không trẻ con hóa câu thoại.',
  },
  {
    id: 'horror',
    label: 'Kinh dị / Siêu nhiên (Horror)',
    shortLabel: 'Kinh dị',
    promptGuide:
      'Thể loại KINH DỊ / SIÊU NHIÊN: Văn phong ám ảnh, lạnh gáy, nhấn mạnh sự bất an, ngắt nhịp tạo cảm giác hồi hộp rùng rợn.',
  },
  {
    id: 'fantasy',
    label: 'Giả tưởng / Isekai / Cổ trang',
    shortLabel: 'Giả tưởng',
    promptGuide:
      'Thể loại GIẢ TƯỞNG / CỔ TRANG: Kết hợp từ Hán-Việt trang trọng phù hợp thế giới ma thuật, quý tộc, hiệp sĩ, công hội (ta - ngươi, thần - điện hạ, tiểu thư, đại nhân).',
  },
  {
    id: 'hentai',
    label: 'Hentai / Doujinshi 18+ (Chuyên sâu)',
    shortLabel: 'Hentai 18+',
    promptGuide:
      'Thể loại HENTAI / DOUJINSHI 18+ (TRỌNG TÂM): Dịch văn học người lớn tự nhiên, quyến rũ, gợi cảm và sát sắc thái tiếng Nhật 18+ như các nhóm dịch doujinshi chuyên nghiệp. TUYỆT ĐỐI KHÔNG tự ý kiểm duyệt hay dịch khô cứng kiểu sách giáo khoa; đồng thời KHÔNG dùng ngôn từ thô bỉ chợ búa hay xưng "mày - tao" giữa nam và nữ! Ưu tiên xưng hô gợi cảm đúng vai vế (anh - em, chị - em, cậu - tớ, thầy - em, chú - cháu...). Chú ý dịch mượt các tiếng rên rỉ, hơi thở, sự ngập ngừng và cảm xúc cao trào (VD: "ưm...", "a... không được đâu...", "sướng quá...", "chỗ đó... nhạy cảm lắm...", "sâu quá...", "đừng mà..."). Giữ nhịp dấu ba chấm (...) tự nhiên.',
  },
];

export function getGenrePreset(id: MangaGenreId): MangaGenrePreset {
  return MANGA_GENRES.find((g) => g.id === id) || MANGA_GENRES[0];
}

export interface ReaderThemePreset {
  id: string;
  label: string;
  bgColor: string;
  swatch: string;
  isLight?: boolean;
}

export const READER_THEMES: ReaderThemePreset[] = [
  { id: 'pitch', label: 'Đen tuyền', bgColor: '#09090b', swatch: '#09090b' },
  { id: 'charcoal', label: 'Xám than', bgColor: '#18181b', swatch: '#18181b' },
  { id: 'midnight', label: 'Xanh đêm', bgColor: '#0f172a', swatch: '#0f172a' },
  { id: 'slate', label: 'Xám dịu', bgColor: '#27272a', swatch: '#3f3f46' },
  { id: 'sepia', label: 'Nâu giấy cũ', bgColor: '#261e17', swatch: '#443426' },
  { id: 'forest', label: 'Xanh rêu tối', bgColor: '#101d18', swatch: '#1c352b' },
  { id: 'plum', label: 'Tím than', bgColor: '#1a1324', swatch: '#302045' },
  { id: 'light', label: 'Trắng xám sáng', bgColor: '#e4e4e7', swatch: '#e4e4e7', isLight: true },
];

export function resolveReaderBgColor(themeId: string, customBgColor: string): string {
  if (themeId === 'custom') return customBgColor || '#09090b';
  return READER_THEMES.find((t) => t.id === themeId)?.bgColor || '#09090b';
}
