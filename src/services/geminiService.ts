import {
  getRelationshipPresetById,
  JP_RELATIONSHIP_PRESETS,
  stripMarkdownArtifacts,
} from '../data/jpRelationships';
import { getGenrePreset } from '../data/mangaGenres';
import {
  AppSettings,
  BubbleShape,
  CharacterProfile,
  DEFAULT_CUSTOM_RULES,
  GlossaryEntry,
  MangaPage,
  RelationshipEntry,
  StoryContext,
  TextBlock,
} from '../types/manga';
import { compressImageForAI } from './fileLoader';

const SAFETY_OFF = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'OFF' },
];

const SAFETY_BLOCK_NONE = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
];

async function callGeminiRaw(
  apiKey: string,
  model: string,
  parts: Array<Record<string, unknown>>,
  options: { temperature?: number; fastMode?: boolean; maxOutputTokens?: number } = {}
): Promise<string> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const makePayload = (useThinkingConfig: boolean, useOffSafety: boolean) => {
    const generationConfig: Record<string, unknown> = {
      temperature: options.temperature ?? 0.25,
      responseMimeType: 'application/json',
      maxOutputTokens: options.maxOutputTokens ?? 4096,
    };

    if (useThinkingConfig && options.fastMode) {
      const lower = model.toLowerCase();
      if (lower.includes('gemini-3') || lower.includes('gemini-4')) {
        generationConfig.thinkingConfig = { thinkingLevel: 'low' };
      }
    }

    return {
      contents: [{ parts }],
      safetySettings: useOffSafety ? SAFETY_OFF : SAFETY_BLOCK_NONE,
      generationConfig,
    };
  };

  let res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(makePayload(true, true)),
  });

  if (res.status === 400) {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makePayload(false, false)),
    });
  }

  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 429) {
      throw new Error('Hết hạn mức gọi API tạm thời (429 Rate Limit). Hãy đợi vài giây hoặc đổi model khác.');
    }
    if (res.status === 404) {
      throw new Error(`Model "${model}" không tồn tại. Hãy bấm "Lấy model từ Key" trong Cài đặt.`);
    }
    throw new Error(`Lỗi Gemini API (${res.status}): ${errText.slice(0, 260)}`);
  }

  const data = await res.json();

  const blockReason: string | undefined = data?.promptFeedback?.blockReason;
  if (blockReason) {
    throw new Error(
      `Bị bộ lọc nội dung của Google chặn (${blockReason}). Mẹo: Thử đổi sang model khác (VD: gemini-3.5-flash-lite hoặc gemini-3.8-flash).`
    );
  }

  const candidate = data?.candidates?.[0];
  const finishReason: string | undefined = candidate?.finishReason;

  if (!candidate?.content?.parts?.length) {
    if (finishReason === 'SAFETY' || finishReason === 'PROHIBITED_CONTENT' || finishReason === 'IMAGE_SAFETY') {
      throw new Error(
        `Trang này bị bộ lọc cứng của Google chặn (${finishReason}). Mẹo: Thử đổi sang model khác trong Cài đặt.`
      );
    }
    throw new Error(`Gemini không trả về nội dung (finishReason: ${finishReason || 'UNKNOWN'}).`);
  }

  const textParts = candidate.content.parts
    .filter((p: { thought?: boolean; text?: string }) => !p.thought && typeof p.text === 'string')
    .map((p: { text: string }) => p.text);

  return textParts.join('').trim();
}

function parseJsonSafely<T>(raw: string, expectArray: boolean): T {
  const cleaned = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const openChar = expectArray ? '[' : '{';
    const closeChar = expectArray ? ']' : '}';
    const start = cleaned.indexOf(openChar);
    const end = cleaned.lastIndexOf(closeChar);
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
    throw new Error('Dữ liệu JSON từ AI bị cắt ngang. Vui lòng bấm Thử lại.');
  }
}

/**
 * Luật cấm "mày - tao" giữa nam và nữ cực mạnh kèm bảng quy đổi đại từ tiếng Nhật tường minh
 */
function buildStrictPronounRule(settings: AppSettings, ctx?: StoryContext | null): string {
  const customRule = ctx?.customRules?.trim() || DEFAULT_CUSTOM_RULES;
  if (!settings.strictNoMayTao) {
    return `QUY TẮC XƯNG HÔ:\n- ${customRule}`;
  }

  return `LUẬT SỐ 0 — CẤM TUYỆT ĐỐI "MÀY / TAO" GIỮA NAM VÀ NỮ (VI PHẠM = LỖI NGHIÊM TRỌNG):
- KHÔNG BAO GIỜ dùng từ "mày" hoặc "tao" khi nhân vật Nam nói chuyện với nhân vật Nữ (hoặc Nữ nói với Nam), kể cả khi đang cãi nhau, tức giận, hay trong cảnh thân mật/18+!
- Quy đổi đại từ tiếng Nhật BẮT BUỘC khi Nam ↔ Nữ nói chuyện:
  + 俺 / 僕 / わし (Nam tự xưng với Nữ) => dịch là "anh", "tôi", hoặc "tớ" (CẤM dịch là "tao").
  + お前 / あんた / 君 / てめえ (Nam gọi Nữ) => dịch là "em", "cậu", hoặc "cô" (CẤM dịch là "mày").
  + 私 / あたし / うち (Nữ tự xưng với Nam) => dịch là "em", "tôi", "tớ", hoặc "mình" (CẤM dịch là "tao").
  + あんた / お前 / あなた (Nữ gọi Nam) => dịch là "anh", "cậu", hoặc "ông" (CẤM dịch là "mày").
- Nếu KHÔNG CHẮC CHẮN giới tính người nói và người nghe, MẶC ĐỊNH dùng "tôi - cậu" hoặc "anh - em", KHÔNG ĐƯỢC tự ý dùng "mày - tao".
- Quy tắc bổ sung: ${customRule}`;
}

function buildContextPromptBlock(settings: AppSettings, ctx?: StoryContext | null): string {
  const genrePreset = getGenrePreset(settings.genre);
  const pronounRule = buildStrictPronounRule(settings, ctx);

  let storySection = '';
  if (ctx) {
    const charsText = ctx.characters
      .map((c) => `- ${c.name} (${c.gender}): ${c.role}`)
      .join('\n');

    const relText = ctx.relationships
      .map(
        (r) =>
          `- ${r.charA} <-> ${r.charB}: ${r.charA} xưng "${r.aSelf}" gọi "${r.aCallsB}" | ${r.charB} xưng "${r.bSelf}" gọi "${r.bCallsA}" (${r.tone}${
            r.progression ? `; Tiến triển: ${r.progression}` : ''
          })`
      )
      .join('\n');

    const glossaryText = ctx.glossary
      .filter((g) => g.term.trim() && g.translation.trim())
      .map((g) => `- ${g.term} => ${g.translation}${g.note ? ` (${g.note})` : ''}`)
      .join('\n');

    storySection = `\n=== NGỮ CẢNH BỘ TRUYỆN ===
Tóm tắt: ${ctx.summary || '(Chưa có)'}
${charsText ? `Nhân vật:\n${charsText}` : ''}
${relText ? `Bảng xưng hô & mối quan hệ:\n${relText}` : ''}
${glossaryText ? `Thuật ngữ / Tên riêng:\n${glossaryText}` : ''}\n`;
  }

  return `
=== THỂ LOẠI TRUYỆN ĐANG DỊCH: ${genrePreset.label.toUpperCase()} ===
${genrePreset.promptGuide}

${pronounRule}
${storySection}`;
}

function normalizeShape(raw?: string): BubbleShape {
  const s = (raw || '').toLowerCase().trim();
  if (s === 'oval' || s === 'cloud' || s === 'spiky' || s === 'rect' || s === 'bg') {
    return s;
  }
  return 'oval';
}

interface RawGeminiBubble {
  b?: [number, number, number, number];
  box_2d?: [number, number, number, number];
  s?: string;
  shape?: string;
  o?: string;
  originalText?: string;
  r?: string;
  reading?: string;
  t?: string;
  translatedText?: string;
  n?: string;
  notes?: string;
}

/**
 * Dịch 1 trang truyện nhanh, sát thể loại, nhận diện hình dạng bóng thoại & chặn mày-tao nam-nữ
 */
export async function translateMangaPageWithGemini(
  imageDataUrl: string,
  settings: AppSettings,
  previousContextLines: string[] = [],
  storyContext?: StoryContext | null
): Promise<TextBlock[]> {
  if (!settings.geminiApiKey.trim()) {
    throw new Error('Vui lòng nhập Gemini API Key trong phần Cài đặt.');
  }

  const { mimeType, base64 } = await compressImageForAI(imageDataUrl, 1280, 0.8);
  const model = settings.geminiModel.trim() || 'gemini-4-hydrogen';

  const prevBlock =
    previousContextLines.length > 0
      ? `\nThoại trang trước để nối mạch & giữ đồng nhất xưng hô:\n${previousContextLines
          .slice(-5)
          .join('\n')}\n`
      : '';

  const contextBlock = buildContextPromptBlock(settings, storyContext);

  const studyFields = settings.includeStudyNotes
    ? `"r":"hiragana/pinyin (trống nếu tiếng Anh)","n":"ghi chú ngắn (trống nếu đơn giản)"`
    : `"r":"","n":""`;

  const prompt = `Bạn là hệ thống OCR và dịch giả văn học truyện tranh chuyên nghiệp sang ${settings.targetLang}.
Hãy đọc hình ảnh trang truyện, quan sát kỹ giới tính và biểu cảm của nhân vật đang nói để chọn xưng hô CHUẨN XÁC NHẤT, quét toàn bộ bóng thoại, khung dẫn chuyện và thoại viết ngoài nền (bỏ qua âm thanh SFX trang trí thuần túy, riêng thể loại Hentai hãy giữ các lời rên/cảm thán có chữ rõ ràng).
${contextBlock}${prevBlock}
Trả về MẢNG JSON gọn:
[{"b":[ymin,xmin,ymax,xmax],"s":"oval|cloud|spiky|rect|bg","o":"chữ gốc","t":"dịch ${settings.targetLang}",${studyFields}}]

Quy tắc kỹ thuật:
1. "b": tọa độ [ymin,xmin,ymax,xmax] thang 0..1000 ôm sát ĐÚNG phần bóng thoại (hoặc ôm sát chữ nếu là thoại ngoài nền). Gom các dòng trong cùng 1 ô thoại thành 1 phần tử.
2. "s" (Hình dạng bóng thoại):
   - "oval": bóng thoại tròn / bầu dục thông thường
   - "cloud": bóng thoại suy nghĩ / gợn mây
   - "spiky": bóng thoại hét lớn / có gai nhọn
   - "rect": khung dẫn chuyện / hộp hình chữ nhật
   - "bg": chữ viết thẳng trên nền tranh (không có viền bóng thoại)
3. Thứ tự đọc Manga Nhật: trên xuống dưới, phải sang trái.
4. Phong cách bổ sung: ${settings.translationStyle}
5. TUYỆT ĐỐI KHÔNG dùng ký tự Markdown ** hoặc __ trong kết quả.
6. Kiểm tra lại toàn bộ trường "t" trước khi xuất: nếu thấy từ "mày" hoặc "tao" trong lời thoại giữa nam và nữ, PHẢI đổi ngay sang "anh/em", "tôi/cậu" hoặc "tôi/cô".
7. Nếu trang không có chữ, trả về [].`;

  const rawText = await callGeminiRaw(
    settings.geminiApiKey.trim(),
    model,
    [{ text: prompt }, { inline_data: { mime_type: mimeType, data: base64 } }],
    { temperature: 0.25, fastMode: true, maxOutputTokens: 4096 }
  );

  const parsed = parseJsonSafely<RawGeminiBubble[]>(rawText, true);
  if (!Array.isArray(parsed)) return [];

  return parsed
    .filter((item) => {
      const box = item.b || item.box_2d;
      const orig = item.o || item.originalText;
      const trans = item.t || item.translatedText;
      return Array.isArray(box) && box.length === 4 && (orig?.trim() || trans?.trim());
    })
    .map((item, idx) => {
      const rawBox = (item.b || item.box_2d)!;
      const [ymin, xmin, ymax, xmax] = rawBox.map((v) =>
        Math.max(0, Math.min(1000, Math.round(Number(v) || 0)))
      );
      const orig = stripMarkdownArtifacts(item.o || item.originalText || '');
      const trans = stripMarkdownArtifacts(item.t || item.translatedText || orig);
      const read = stripMarkdownArtifacts(item.r || item.reading || '');
      const note = stripMarkdownArtifacts(item.n || item.notes || '');

      return {
        id: `call-${Date.now()}-${idx}`,
        box: [
          Math.min(ymin, ymax),
          Math.min(xmin, xmax),
          Math.max(ymin, ymax),
          Math.max(xmin, xmax),
        ],
        shape: normalizeShape(item.s || item.shape),
        originalText: orig,
        reading: read,
        translatedText: trans,
        notes: note,
      };
    });
}

interface RawContextScanResponse {
  summary?: string;
  progressionSummary?: string;
  characters?: Array<{ name?: string; gender?: string; role?: string }>;
  relationships?: Array<{
    charA?: string;
    charB?: string;
    presetId?: string;
    progression?: string;
  }>;
  glossary?: Array<{ term?: string; translation?: string; note?: string }>;
}

export async function scanMangaContextWithGemini(
  targetPages: MangaPage[],
  rangeLabel: string,
  settings: AppSettings,
  existingContext: StoryContext | null,
  onProgress: (done: number, total: number, msg: string) => void,
  shouldStop: () => boolean
): Promise<StoryContext> {
  if (!settings.geminiApiKey.trim()) {
    throw new Error('Vui lòng nhập Gemini API Key trước khi quét ngữ cảnh.');
  }
  if (targetPages.length === 0) {
    throw new Error('Không có trang nào trong phạm vi đã chọn.');
  }

  const model = settings.geminiModel.trim() || 'gemini-4-hydrogen';
  const genrePreset = getGenrePreset(settings.genre);

  let pagesToScan = targetPages;
  if (targetPages.length > 80) {
    const step = targetPages.length / 80;
    const sampled: MangaPage[] = [];
    for (let i = 0; i < 80; i++) {
      sampled.push(targetPages[Math.min(targetPages.length - 1, Math.floor(i * step))]);
    }
    pagesToScan = sampled;
  }

  const presetListPrompt = JP_RELATIONSHIP_PRESETS.map(
    (p) => `- "${p.id}": ${p.label} (${p.description})`
  ).join('\n');

  const BATCH_SIZE = 8;
  let runningSummary = existingContext?.summary || '';
  let runningProgression = existingContext?.progressionSummary || '';
  const charMap = new Map<string, CharacterProfile>();
  const relMap = new Map<string, RelationshipEntry>();
  const glossMap = new Map<string, GlossaryEntry>();

  existingContext?.characters.forEach((c) => charMap.set(c.name.toLowerCase(), c));
  existingContext?.relationships.forEach((r) =>
    relMap.set(`${r.charA.toLowerCase()}::${r.charB.toLowerCase()}`, r)
  );
  existingContext?.glossary.forEach((g) => glossMap.set(g.term.toLowerCase(), g));

  for (let start = 0; start < pagesToScan.length; start += BATCH_SIZE) {
    if (shouldStop()) break;

    const batch = pagesToScan.slice(start, start + BATCH_SIZE);
    onProgress(
      start,
      pagesToScan.length,
      `Đang đọc & phân tích trang ${batch[0].index + 1} - ${batch[batch.length - 1].index + 1}...`
    );

    const parts: Array<Record<string, unknown>> = [];

    const prevStateText = runningSummary
      ? `Ngữ cảnh đã tích lũy:\nCốt truyện hiện tại: ${runningSummary}\nNhân vật đã biết: ${Array.from(
          charMap.values()
        )
          .map((c) => `${c.name} (${c.gender})`)
          .join(', ')}\nTiến triển hiện tại: ${runningProgression}\nHãy cập nhật và mở rộng dựa trên các trang mới.\n`
      : '';

    const prompt = `Bạn là biên tập viên truyện tranh Nhật Bản (Thể loại: ${genrePreset.label}). Hãy đọc loạt trang truyện dưới đây để trích xuất NGỮ CẢNH PHỤC VỤ DỊCH THUẬT bằng Tiếng Việt.
${prevStateText}
Danh sách mã mối quan hệ hệ thống (chọn đúng 1 presetId phù hợp nhất cho mỗi cặp nhân vật):
${presetListPrompt}

Trả về duy nhất 1 JSON object:
{
  "summary": "Tóm tắt mạch cốt truyện rõ ràng bằng tiếng Việt thuần",
  "progressionSummary": "Tóm tắt sự tiến triển trong mối quan hệ giữa các nhân vật",
  "characters": [
    { "name": "Tên nhân vật", "gender": "Nam" hoặc "Nữ" hoặc "Không rõ", "role": "Vai trò, tính cách ngắn gọn" }
  ],
  "relationships": [
    {
      "charA": "Tên A (người lớn tuổi hơn / nam / tiền bối / cấp trên nếu có thứ bậc)",
      "charB": "Tên B",
      "presetId": "1 mã chính xác trong danh sách hệ thống",
      "progression": "Tiến triển cụ thể giữa A và B"
    }
  ],
  "glossary": [
    { "term": "Tên riêng / Thuật ngữ gốc", "translation": "Cách dịch thống nhất", "note": "Giải thích ngắn" }
  ]
}

QUY TẮC:
1. TUYỆT ĐỐI KHÔNG dùng dấu ** hay ký hiệu Markdown trong mọi chuỗi văn bản.
2. Xác định thật chính xác giới tính Nam / Nữ của từng nhân vật.
3. Chỉ trả về JSON hợp lệ.`;

    parts.push({ text: prompt });

    for (const p of batch) {
      const origUrl = await p.getOriginalDataUrl();
      const { mimeType, base64 } = await compressImageForAI(origUrl, 768, 0.65);
      parts.push({ inline_data: { mime_type: mimeType, data: base64 } });
    }

    const raw = await callGeminiRaw(settings.geminiApiKey.trim(), model, parts, {
      temperature: 0.2,
      fastMode: true,
      maxOutputTokens: 4096,
    });

    const parsed = parseJsonSafely<RawContextScanResponse>(raw, false);

    if (parsed.summary) runningSummary = stripMarkdownArtifacts(parsed.summary);
    if (parsed.progressionSummary) {
      runningProgression = stripMarkdownArtifacts(parsed.progressionSummary);
    }

    if (Array.isArray(parsed.characters)) {
      for (const c of parsed.characters) {
        const name = stripMarkdownArtifacts(c.name || '');
        if (!name) continue;
        const gRaw = stripMarkdownArtifacts(c.gender || '');
        const gender: CharacterProfile['gender'] = gRaw.includes('Nữ')
          ? 'Nữ'
          : gRaw.includes('Nam')
            ? 'Nam'
            : 'Không rõ';
        charMap.set(name.toLowerCase(), {
          id: `char-${name.toLowerCase()}`,
          name,
          gender,
          role: stripMarkdownArtifacts(c.role || ''),
        });
      }
    }

    if (Array.isArray(parsed.relationships)) {
      for (const r of parsed.relationships) {
        const charA = stripMarkdownArtifacts(r.charA || '');
        const charB = stripMarkdownArtifacts(r.charB || '');
        if (!charA || !charB) continue;

        const key = `${charA.toLowerCase()}::${charB.toLowerCase()}`;
        const preset = getRelationshipPresetById(r.presetId || 'strangers_polite');
        const existingRel = relMap.get(key);

        relMap.set(key, {
          id: existingRel?.id || `rel-${Date.now()}-${relMap.size}`,
          charA,
          charB,
          presetId: preset.id,
          aSelf: existingRel?.aSelf || preset.aSelf,
          aCallsB: existingRel?.aCallsB || preset.aCallsB,
          bSelf: existingRel?.bSelf || preset.bSelf,
          bCallsA: existingRel?.bCallsA || preset.bCallsA,
          tone: existingRel?.tone || preset.tone,
          progression: stripMarkdownArtifacts(r.progression || existingRel?.progression || ''),
        });
      }
    }

    if (Array.isArray(parsed.glossary)) {
      for (const g of parsed.glossary) {
        const term = stripMarkdownArtifacts(g.term || '');
        const translation = stripMarkdownArtifacts(g.translation || '');
        if (!term || !translation) continue;
        glossMap.set(term.toLowerCase(), {
          id: `gl-${term.toLowerCase()}`,
          term,
          translation,
          note: stripMarkdownArtifacts(g.note || ''),
        });
      }
    }

    onProgress(
      Math.min(pagesToScan.length, start + BATCH_SIZE),
      pagesToScan.length,
      `Đã phân tích xong ${Math.min(pagesToScan.length, start + BATCH_SIZE)}/${pagesToScan.length} trang.`
    );
  }

  return {
    summary: runningSummary,
    progressionSummary: runningProgression,
    characters: Array.from(charMap.values()),
    relationships: Array.from(relMap.values()),
    glossary: Array.from(glossMap.values()),
    customRules: existingContext?.customRules || DEFAULT_CUSTOM_RULES,
    scannedRangeLabel: rangeLabel,
    updatedAt: Date.now(),
  };
}
