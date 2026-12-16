export const MANGA_GENRES = [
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
      'Thể loại TÌNH CẢM / LÃNG MẠN: Ngôn từ dịu dàng, tinh tế, giàu cảm xúc rung động. Ưu tiên xưng hô ngọt ngào (anh - em, tớ - cậu, chị - em). Tuyệt đối không dùng lời lẽ cộc lốc hay mày-tao.',
  },
  {
    id: 'detective',
    label: 'Trinh thám / Bí ẩn (Detective)',
    shortLabel: 'Trinh thám',
    promptGuide:
      'Thể loại TRINH THÁM / BÍ ẨN: Văn phong sắc sảo, logic, chuẩn thuật ngữ điều tra, chứng cứ, ngoại phạm, pháp y. Giữ kính ngữ đúng vai vế (tôi - anh/chị/ông/bà/thanh tra/thám tử).',
  },
  {
    id: 'comedy',
    label: 'Hài hước / Đời thường (Comedy)',
    shortLabel: 'Hài hước',
    promptGuide:
      'Thể loại HÀI HƯỚC / ĐỜI THƯỜNG: Tung hứng duyên dáng, dí dỏm, nhịp thoại nhanh vui nhộn kiểu tấu hài Nhật. Giữ lịch sự giữa nam và nữ (không dùng mày-tao).',
  },
  {
    id: 'action',
    label: 'Hành động / Shounen',
    shortLabel: 'Hành động',
    promptGuide:
      'Thể loại HÀNH ĐỘNG / SHOUNEN: Mạnh mẽ, khí thế, ngắn gọn dứt khoát, giữ tên chiêu thức oai phong.',
  },
  {
    id: 'seinen',
    label: 'Seinen / Tâm lý trưởng thành',
    shortLabel: 'Seinen',
    promptGuide:
      'Thể loại SEINEN / TÂM LÝ: Chín chắn, sâu sắc, chân thực, lột tả đúng nội tâm người lớn.',
  },
  {
    id: 'horror',
    label: 'Kinh dị / Siêu nhiên',
    shortLabel: 'Kinh dị',
    promptGuide:
      'Thể loại KINH DỊ: Văn phong ám ảnh, lạnh gáy, ngắt nhịp tạo sự hồi hộp rùng rợn.',
  },
  {
    id: 'fantasy',
    label: 'Giả tưởng / Isekai / Cổ trang',
    shortLabel: 'Giả tưởng',
    promptGuide:
      'Thể loại GIẢ TƯỞNG / CỔ TRANG: Kết hợp từ Hán-Việt trang trọng hợp bối cảnh ma thuật, quý tộc, hiệp sĩ (ta - ngươi, thần - điện hạ, tiểu thư).',
  },
  {
    id: 'hentai',
    label: 'Hentai / Doujinshi 18+ (Chuyên sâu)',
    shortLabel: 'Hentai 18+',
    promptGuide:
      'Thể loại HENTAI / DOUJINSHI 18+ (TRỌNG TÂM): Dịch văn học người lớn tự nhiên, quyến rũ, gợi cảm và sát sắc thái tiếng Nhật 18+ như các nhóm dịch doujinshi chuyên nghiệp. TUYỆT ĐỐI KHÔNG tự ý kiểm duyệt hay dịch khô cứng kiểu sách giáo khoa; đồng thời KHÔNG dùng ngôn từ chợ búa hay xưng "mày - tao" giữa nam và nữ! Ưu tiên xưng hô gợi cảm đúng vai vế (anh - em, chị - em, cậu - tớ, thầy - em, chú - cháu...). Chú ý dịch mượt các tiếng rên rỉ, hơi thở, sự ngập ngừng và cảm xúc cao trào (VD: "ưm...", "a... không được đâu...", "sướng quá...", "chỗ đó... nhạy cảm lắm...", "sâu quá...", "đừng mà..."). Giữ nhịp dấu ba chấm (...) tự nhiên.',
  },
];

export const JP_RELATIONSHIP_PRESETS = [
  { id: 'childhood_friends_mf', label: 'Bạn thuở nhỏ (Nam - Nữ)', aSelf: 'tớ / tôi', aCallsB: 'cậu', bSelf: 'tớ / mình', bCallsA: 'cậu', tone: 'Thân mật, tự nhiên, không mày-tao' },
  { id: 'classmates_mf', label: 'Bạn cùng lớp (Nam - Nữ)', aSelf: 'tôi / tớ', aCallsB: 'cậu', bSelf: 'tớ / mình', bCallsA: 'cậu', tone: 'Tự nhiên, trẻ trung, không mày-tao' },
  { id: 'close_friends_mm', label: 'Bạn thân (Nam - Nam)', aSelf: 'tôi / tớ / tao', aCallsB: 'ông / cậu / mày', bSelf: 'tôi / tớ / tao', bCallsA: 'ông / cậu / mày', tone: 'Suồng sã kiểu con trai' },
  { id: 'close_friends_ff', label: 'Bạn thân (Nữ - Nữ)', aSelf: 'tớ / mình', aCallsB: 'cậu / bà', bSelf: 'tớ / mình', bCallsA: 'cậu / bà', tone: 'Thân mật kiểu con gái' },
  { id: 'lovers_mf', label: 'Người yêu (Nam - Nữ)', aSelf: 'anh', aCallsB: 'em', bSelf: 'em', bCallsA: 'anh', tone: 'Tình cảm, ngọt ngào' },
  { id: 'lovers_young_shy', label: 'Mới yêu / Còn ngại (Nam - Nữ)', aSelf: 'tớ / anh', aCallsB: 'cậu / em', bSelf: 'tớ / em', bCallsA: 'cậu / anh', tone: 'Ngại ngùng, dễ thương' },
  { id: 'husband_wife', label: 'Vợ chồng', aSelf: 'anh', aCallsB: 'em', bSelf: 'em', bCallsA: 'anh', tone: 'Ấm áp, gần gũi' },
  { id: 'crush_mf', label: 'Thầm thích (Nam - Nữ)', aSelf: 'tớ / tôi', aCallsB: 'cậu', bSelf: 'tớ / mình', bCallsA: 'cậu', tone: 'Ngập ngừng, quan tâm' },
  { id: 'tsundere_mf', label: 'Tsundere / Hay cãi (Nam - Nữ)', aSelf: 'tôi / anh', aCallsB: 'cậu / cô / em', bSelf: 'tôi / tớ', bCallsA: 'cậu / anh', tone: 'Hơi gắt nhưng tuyệt đối không mày-tao' },
  { id: 'senpai_kouhai_m_f', label: 'Tiền bối (Nam) - Hậu bối (Nữ)', aSelf: 'anh', aCallsB: 'em', bSelf: 'em', bCallsA: 'anh / tiền bối', tone: 'Tiền bối điềm đạm, hậu bối lễ phép' },
  { id: 'senpai_kouhai_f_m', label: 'Tiền bối (Nữ) - Hậu bối (Nam)', aSelf: 'chị', aCallsB: 'em', bSelf: 'em', bCallsA: 'chị / tiền bối', tone: 'Chị khóa trên thân thiện' },
  { id: 'senpai_kouhai_same', label: 'Tiền bối - Hậu bối (Cùng giới)', aSelf: 'anh / chị', aCallsB: 'em', bSelf: 'em', bCallsA: 'anh / chị / tiền bối', tone: 'Tôn ti khóa trên - dưới' },
  { id: 'older_bro_younger_sis', label: 'Anh trai - Em gái', aSelf: 'anh', aCallsB: 'em', bSelf: 'em', bCallsA: 'anh', tone: 'Gia đình thân thiết' },
  { id: 'older_sis_younger_bro', label: 'Chị gái - Em trai', aSelf: 'chị', aCallsB: 'em', bSelf: 'em', bCallsA: 'chị', tone: 'Gia đình thân thiết' },
  { id: 'siblings_same', label: 'Anh/Chị - Em (Cùng giới)', aSelf: 'anh / chị', aCallsB: 'em', bSelf: 'em', bCallsA: 'anh / chị', tone: 'Gia đình thân mật' },
  { id: 'parent_child', label: 'Cha/Mẹ - Con', aSelf: 'bố / mẹ', aCallsB: 'con', bSelf: 'con', bCallsA: 'bố / mẹ', tone: 'Gia đình lễ phép' },
  { id: 'teacher_student', label: 'Thầy/Cô giáo - Học sinh', aSelf: 'thầy / cô', aCallsB: 'em', bSelf: 'em', bCallsA: 'thầy / cô', tone: 'Tôn sư trọng đạo' },
  { id: 'boss_subordinate', label: 'Sếp / Cấp trên - Cấp dưới', aSelf: 'tôi / anh / chị', aCallsB: 'cậu / cô / em', bSelf: 'tôi / em', bCallsA: 'sếp / anh / chị', tone: 'Công sở chuyên nghiệp' },
  { id: 'colleagues', label: 'Đồng nghiệp', aSelf: 'tôi', aCallsB: 'anh / chị / cô / cậu', bSelf: 'tôi', bCallsA: 'anh / chị / cô / cậu', tone: 'Lịch sự công sở' },
  { id: 'master_servant', label: 'Chủ nhân - Người hầu / Quản gia', aSelf: 'tôi / ta', aCallsB: 'cô / anh / ngươi', bSelf: 'tôi / thần', bCallsA: 'cậu chủ / tiểu thư / chủ nhân', tone: 'Kính cẩn chuẩn Nhật' },
  { id: 'age_gap_older_younger', label: 'Lệch tuổi (Chú-Cháu / Chị-Em)', aSelf: 'chú / cô / anh / chị', aCallsB: 'cháu / em', bSelf: 'cháu / em', bCallsA: 'chú / cô / anh / chị', tone: 'Ôn hòa đúng tuổi tác' },
  { id: 'rivals_enemies_mf', label: 'Đối thủ / Kẻ thù (Nam - Nữ)', aSelf: 'tôi / ta', aCallsB: 'cô / anh / ngươi', bSelf: 'tôi / ta', bCallsA: 'anh / cô / ngươi', tone: 'Căng thẳng nhưng CẤM mày-tao' },
  { id: 'rivals_enemies_same', label: 'Đối thủ / Kẻ thù (Cùng giới)', aSelf: 'tôi / ta / tao', aCallsB: 'anh / ngươi / mày', bSelf: 'tôi / ta / tao', bCallsA: 'anh / ngươi / mày', tone: 'Quyết liệt' },
  { id: 'strangers_polite', label: 'Người lạ / Mới quen', aSelf: 'tôi', aCallsB: 'anh / chị / cô / cậu', bSelf: 'tôi', bCallsA: 'anh / chị / cô / cậu', tone: 'Lịch sự xã giao' },
];

export const DEFAULT_CUSTOM_RULES =
  'TUYỆT ĐỐI CẤM dùng "mày" - "tao" giữa nhân vật nam và nhân vật nữ trong mọi tình huống (kể cả khi tiếng Nhật dùng 俺/お前/あんた/てめえ thì vẫn dịch là anh-em, tôi-cậu, tôi-cô hoặc tôi-anh).';

export const DEFAULT_SETTINGS = {
  geminiApiKey: '',
  geminiApiKeys: [],
  activeApiKeyIndex: 0,
  geminiModel: 'gemini-4-hydrogen',
  genre: 'general',
  targetLang: 'Tiếng Việt',
  translationStyle:
    'Tự nhiên như truyện tranh xuất bản, giữ đúng tính cách và đại từ xưng hô nhân vật, câu gọn dễ đọc.',
  strictNoMayTao: true,
  includeStudyNotes: true,
  viewMode: 'vi',
  /** Khung dịch to gấp đôi mặc định (420px, chữ 16px) — có thể kéo góc thay đổi tùy ý */
  defaultCardWidth: 420,
  cardFontSize: 16,
  cardOpacity: 0.93,
  highlightBorderColor: '#38bdf8',
  highlightBorderWidth: 2.5,
  highlightFillColor: '#38bdf8',
  highlightFillOpacity: 0.2,
  autoTranslateOnScroll: false,
};

export function getGenrePreset(id) {
  return MANGA_GENRES.find((g) => g.id === id) || MANGA_GENRES[0];
}

export function getRelationshipPresetById(id) {
  return (
    JP_RELATIONSHIP_PRESETS.find((p) => p.id === id) ||
    JP_RELATIONSHIP_PRESETS[JP_RELATIONSHIP_PRESETS.length - 1]
  );
}

export function stripMarkdownArtifacts(text) {
  if (!text) return '';
  return String(text)
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\*\s+/gm, '- ')
    .trim();
}
