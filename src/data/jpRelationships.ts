export interface JPRelationshipPreset {
  id: string;
  label: string;
  description: string;
  aSelf: string;
  aCallsB: string;
  bSelf: string;
  bCallsA: string;
  tone: string;
}

export const JP_RELATIONSHIP_PRESETS: JPRelationshipPreset[] = [
  {
    id: 'childhood_friends_mf',
    label: 'Bạn thuở nhỏ (Nam - Nữ)',
    description: 'Osananajimi - thân thiết từ bé, tự nhiên nhưng lịch sự vừa phải',
    aSelf: 'tớ / tôi',
    aCallsB: 'cậu',
    bSelf: 'tớ / mình',
    bCallsA: 'cậu',
    tone: 'Thân mật, tự nhiên, không dùng mày-tao',
  },
  {
    id: 'classmates_mf',
    label: 'Bạn cùng lớp / Đồng trang lứa (Nam - Nữ)',
    description: 'Bạn học hoặc người ngang tuổi khác giới',
    aSelf: 'tôi / tớ',
    aCallsB: 'cậu',
    bSelf: 'tớ / mình',
    bCallsA: 'cậu',
    tone: 'Tự nhiên, trẻ trung, không dùng mày-tao',
  },
  {
    id: 'close_friends_mm',
    label: 'Bạn thân (Nam - Nam)',
    description: 'Hai nhân vật nam cực thân, nói chuyện thoải mái',
    aSelf: 'tôi / tớ / tao',
    aCallsB: 'ông / cậu / mày',
    bSelf: 'tôi / tớ / tao',
    bCallsA: 'ông / cậu / mày',
    tone: 'Suồng sã, thân thiết kiểu con trai',
  },
  {
    id: 'close_friends_ff',
    label: 'Bạn thân (Nữ - Nữ)',
    description: 'Hai nhân vật nữ thân thiết',
    aSelf: 'tớ / mình',
    aCallsB: 'cậu / bà',
    bSelf: 'tớ / mình',
    bCallsA: 'cậu / bà',
    tone: 'Thân mật, nhẹ nhàng kiểu con gái',
  },
  {
    id: 'lovers_mf',
    label: 'Người yêu / Cặp đôi (Nam - Nữ)',
    description: 'A là Nam, B là Nữ đang yêu nhau',
    aSelf: 'anh',
    aCallsB: 'em',
    bSelf: 'em',
    bCallsA: 'anh',
    tone: 'Tình cảm, ngọt ngào, gần gũi',
  },
  {
    id: 'lovers_young_shy',
    label: 'Cặp đôi mới yêu / Còn ngại (Nam - Nữ)',
    description: 'Học sinh mới hẹn hò hoặc còn ngại ngùng',
    aSelf: 'tớ / anh',
    aCallsB: 'cậu / em',
    bSelf: 'tớ / em',
    bCallsA: 'cậu / anh',
    tone: 'Ngại ngùng, dễ thương, tình cảm',
  },
  {
    id: 'husband_wife',
    label: 'Vợ chồng (Chồng - Vợ)',
    description: 'A là Chồng, B là Vợ',
    aSelf: 'anh',
    aCallsB: 'em',
    bSelf: 'em',
    bCallsA: 'anh',
    tone: 'Ấm áp, gần gũi gia đình',
  },
  {
    id: 'crush_mf',
    label: 'Thầm thích / Tỏ tình (Nam - Nữ)',
    description: 'Có tình cảm nhưng chưa chính thức yêu',
    aSelf: 'tớ / tôi',
    aCallsB: 'cậu',
    bSelf: 'tớ / mình',
    bCallsA: 'cậu',
    tone: 'Hơi ngập ngừng, quan tâm, chân thành',
  },
  {
    id: 'tsundere_mf',
    label: 'Hay cãi vã / Tsundere (Nam - Nữ)',
    description: 'Ngoài mặt hay chọc ghẹo, cãi nhau nhưng thực ra quan tâm',
    aSelf: 'tôi / anh',
    aCallsB: 'cậu / cô / em',
    bSelf: 'tôi / tớ',
    bCallsA: 'cậu / anh',
    tone: 'Hơi gắt gỏng trêu chọc nhưng tuyệt đối không dùng mày-tao',
  },
  {
    id: 'senpai_kouhai_m_f',
    label: 'Tiền bối (Nam) - Hậu bối (Nữ)',
    description: 'A là Senpai nam, B là Kouhai nữ',
    aSelf: 'anh',
    aCallsB: 'em',
    bSelf: 'em',
    bCallsA: 'anh / tiền bối',
    tone: 'Tiền bối điềm đạm, hậu bối lễ phép',
  },
  {
    id: 'senpai_kouhai_f_m',
    label: 'Tiền bối (Nữ) - Hậu bối (Nam)',
    description: 'A là Senpai nữ, B là Kouhai nam',
    aSelf: 'chị',
    aCallsB: 'em',
    bSelf: 'em',
    bCallsA: 'chị / tiền bối',
    tone: 'Chị khóa trên thân thiện, em khóa dưới tôn trọng',
  },
  {
    id: 'senpai_kouhai_same',
    label: 'Tiền bối - Hậu bối (Cùng giới)',
    description: 'A là Tiền bối, B là Hậu bối cùng giới',
    aSelf: 'anh / chị',
    aCallsB: 'em',
    bSelf: 'em',
    bCallsA: 'anh / chị / tiền bối',
    tone: 'Tôn ti khóa trên - khóa dưới chuẩn Nhật',
  },
  {
    id: 'older_bro_younger_sis',
    label: 'Anh trai - Em gái',
    description: 'A là Anh trai (Onii-chan), B là Em gái (Imouto)',
    aSelf: 'anh',
    aCallsB: 'em',
    bSelf: 'em',
    bCallsA: 'anh',
    tone: 'Thân thiết gia đình',
  },
  {
    id: 'older_sis_younger_bro',
    label: 'Chị gái - Em trai',
    description: 'A là Chị gái (Onee-chan), B là Em trai (Otouto)',
    aSelf: 'chị',
    aCallsB: 'em',
    bSelf: 'em',
    bCallsA: 'chị',
    tone: 'Thân thiết gia đình',
  },
  {
    id: 'siblings_same',
    label: 'Anh/Chị - Em (Cùng giới)',
    description: 'A là Anh/Chị, B là Em ruột cùng giới',
    aSelf: 'anh / chị',
    aCallsB: 'em',
    bSelf: 'em',
    bCallsA: 'anh / chị',
    tone: 'Gia đình thân mật',
  },
  {
    id: 'parent_child',
    label: 'Cha/Mẹ - Con',
    description: 'A là Bố/Mẹ, B là Con',
    aSelf: 'bố / mẹ',
    aCallsB: 'con',
    bSelf: 'con',
    bCallsA: 'bố / mẹ',
    tone: 'Gia đình, lễ phép',
  },
  {
    id: 'teacher_student',
    label: 'Thầy/Cô giáo - Học sinh',
    description: 'A là Sensei, B là Học sinh',
    aSelf: 'thầy / cô',
    aCallsB: 'em',
    bSelf: 'em',
    bCallsA: 'thầy / cô',
    tone: 'Tôn sư trọng đạo, lễ phép',
  },
  {
    id: 'boss_subordinate',
    label: 'Cấp trên / Sếp - Cấp dưới',
    description: 'A là Sếp/Quản lý, B là Nhân viên/Cấp dưới',
    aSelf: 'tôi / anh / chị',
    aCallsB: 'cậu / cô / em',
    bSelf: 'tôi / em',
    bCallsA: 'sếp / anh / chị / giám đốc',
    tone: 'Công sở chuyên nghiệp, kính ngữ',
  },
  {
    id: 'colleagues',
    label: 'Đồng nghiệp ngang cấp',
    description: 'Cùng làm việc chung công ty / cơ quan',
    aSelf: 'tôi',
    aCallsB: 'anh / chị / cô / cậu',
    bSelf: 'tôi',
    bCallsA: 'anh / chị / cô / cậu',
    tone: 'Lịch sự công sở, thân thiện',
  },
  {
    id: 'master_servant',
    label: 'Chủ nhân - Người hầu / Quản gia / Hầu gái',
    description: 'A là Chủ nhân/Tiểu thư/Cậu chủ, B là Hầu gái/Quản gia',
    aSelf: 'tôi / ta',
    aCallsB: 'cô / anh / ngươi',
    bSelf: 'tôi / thần',
    bCallsA: 'cậu chủ / tiểu thư / chủ nhân',
    tone: 'Kính cẩn, chuẩn phong cách quản gia Nhật',
  },
  {
    id: 'age_gap_older_younger',
    label: 'Lệch tuổi (Người lớn - Trẻ nhỏ / Chú-Cháu / Chị-Em)',
    description: 'A lớn tuổi hơn hẳn B',
    aSelf: 'chú / cô / anh / chị',
    aCallsB: 'cháu / em',
    bSelf: 'cháu / em',
    bCallsA: 'chú / cô / anh / chị',
    tone: 'Ôn hòa, đúng thứ bậc tuổi tác',
  },
  {
    id: 'rivals_enemies_mf',
    label: 'Đối thủ / Kẻ thù (Nam - Nữ)',
    description: 'Căng thẳng, đối đầu giữa Nam và Nữ',
    aSelf: 'tôi / ta',
    aCallsB: 'cô / anh / ngươi',
    bSelf: 'tôi / ta',
    bCallsA: 'anh / cô / ngươi',
    tone: 'Lạnh lùng, gay gắt nhưng TUYỆT ĐỐI không dùng mày-tao',
  },
  {
    id: 'rivals_enemies_same',
    label: 'Đối thủ / Kẻ thù (Cùng giới)',
    description: 'Đối đầu quyết liệt cùng giới',
    aSelf: 'tôi / ta / tao',
    aCallsB: 'anh / ngươi / mày',
    bSelf: 'tôi / ta / tao',
    bCallsA: 'anh / ngươi / mày',
    tone: 'Căng thẳng, quyết liệt',
  },
  {
    id: 'strangers_polite',
    label: 'Người lạ / Mới quen (Lịch sự)',
    description: 'Chưa thân quen, dùng kính ngữ xã giao',
    aSelf: 'tôi',
    aCallsB: 'anh / chị / cô / cậu / ông / bà',
    bSelf: 'tôi',
    bCallsA: 'anh / chị / cô / cậu / ông / bà',
    tone: 'Xã giao lịch sự, chừng mực',
  },
];

export function getRelationshipPresetById(id: string): JPRelationshipPreset {
  return (
    JP_RELATIONSHIP_PRESETS.find((p) => p.id === id) ||
    JP_RELATIONSHIP_PRESETS[JP_RELATIONSHIP_PRESETS.length - 1]
  );
}

/**
 * Xóa triệt để dấu ** (in đậm Markdown) và ký tự thừa mà Gemini hay vô tình chèn vào văn bản
 */
export function stripMarkdownArtifacts(text: string): string {
  if (!text) return '';
  return text
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\*\s+/gm, '- ')
    .trim();
}
