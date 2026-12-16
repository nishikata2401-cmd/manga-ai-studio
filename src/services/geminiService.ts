import {
  getRelationshipPresetById,
  JP_RELATIONSHIP_PRESETS,
  stripMarkdownArtifacts,
} from '../data/jpRelationships';
import {
  AppSettings,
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

/**
 * Gọi Gemini API với tốc độ cao (thinkingLevel: low) + tắt bộ lọc an toàn + tự động fallback nếu model không hỗ trợ tham số
 */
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
      temperature: options.temperature ?? 0.2,
      responseMimeType: 'application/json',
      maxOutputTokens: options.maxOutputTokens ?? 4096,
    };

    // Gemini 3.x / 4 mặc định thinking=medium rất chậm -> hạ xuống low để dịch siêu nhanh!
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

  // Tự động thử lại không dùng thinkingConfig / đổi OFF -> BLOCK_NONE nếu model trả 400 Invalid Argument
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
      throw new Error(`Model "${model}" không tồn tại hoặc đã ngừng hỗ trợ. Hãy bấm "Lấy model từ Key" trong Cài đặt.`);
    }
    throw new Error(`Lỗi Gemini API (${res.status}): ${errText.slice(0, 260)}`);
  }

  const data = await res.json();

  // Kiểm tra rõ lý do nếu bị bộ lọc Google chặn
  const blockReason: string | undefined = data?.promptFeedback?.blockReason;
  if (blockReason) {
    throw new Error(
      `Bị bộ lọc nội dung của Google chặn (${blockReason}). Với truyện Seinen/18+, thử đổi sang model khác (như gemini-3.5-flash-lite hoặc gemini-3.8-flash).`
    );
  }

  const candidate = data?.candidates?.[0];
  const finishReason: string | undefined = candidate?.finishReason;

  if (!candidate?.content?.parts?.length) {
    if (finishReason === 'SAFETY' || finishReason === 'PROHIBITED_CONTENT' || finishReason === 'IMAGE_SAFETY') {
      throw new Error(
        `Trang này bị bộ lọc cứng của Google chặn (${finishReason}) do hình ảnh quá nhạy cảm. Mẹo: Thử đổi model khác trong Cài đặt.`
      );
    }
    throw new Error(`Gemini không trả về nội dung (finishReason: ${finishReason || 'UNKNOWN'}). Hãy thử dịch lại.`);
  }

  // Ghép các phần text (bỏ qua phần thought nếu có)
  const textParts = candidate.content.parts
    .filter((p: { thought?: boolean; text?: string }) => !p.thought && typeof p.text === 'string')
    .map((p: { text: string }) => p.text);

  return textParts.join('').trim();
}

/** Tách JSON an toàn ngay cả khi model lỡ thêm chữ thừa xung quanh */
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
      const sliced = cleaned.slice(start, end + 1);
      return JSON.parse(sliced) as T;
    }
    throw new Error('Dữ liệu JSON từ AI bị cắt ngang hoặc sai cú pháp. Vui lòng bấm Thử lại.');
  }
}

/** Tạo đoạn hướng dẫn Ngữ cảnh + Bảng xưng hô để tiêm vào Prompt dịch */
function buildContextPromptBlock(ctx?: StoryContext | null): string {
  const rules = ctx?.customRules?.trim() || DEFAULT_CUSTOM_RULES;
  if (!ctx) {
    return `\nQUY TẮC XƯNG HÔ BẮT BUỘC:\n- ${rules}\n`;
  }

  const charsText = ctx.characters
    .map((c) => `- ${c.name} (${c.gender}): ${c.role}`)
    .join('\n');

  const relText = ctx.relationships
    .map(
      (r) =>
        `- ${r.charA} <-> ${r.charB}: ${r.charA} xưng "${r.aSelf}" gọi "${r.aCallsB}" | ${r.charB} xưng "${r.bSelf}" gọi "${r.bCallsA}" (Sắc thái: ${r.tone}${
          r.progression ? `; Tiến triển: ${r.progression}` : ''
        })`
    )
    .join('\n');

  const glossaryText = ctx.glossary
    .filter((g) => g.term.trim() && g.translation.trim())
    .map((g) => `- ${g.term} => ${g.translation}${g.note ? ` (${g.note})` : ''}`)
    .join('\n');

  return `\n=== NGỮ CẢNH BỘ TRUYỆN (BẮT BUỘC TUÂN THỦ XƯNG HÔ) ===
Tóm tắt: ${ctx.summary || '(Chưa có)'}
${charsText ? `Nhân vật:\n${charsText}` : ''}
${relText ? `Bảng xưng hô & mối quan hệ:\n${relText}` : ''}
${glossaryText ? `Thuật ngữ / Tên riêng:\n${glossaryText}` : ''}
Quy tắc cứng: ${rules}
=========================================================\n`;
}

interface RawGeminiBubble {
  b?: [number, number, number, number];
  box_2d?: [number, number, number, number];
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
 * Dịch 1 trang truyện cực nhanh (ảnh nén 1280px + JSON ngắn gọn + thinkingLevel low + áp dụng ngữ cảnh xưng hô)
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
      ? `\nThoại trang trước để nối mạch:\n${previousContextLines.slice(-5).join('\n')}\n`
      : '';

  const contextBlock = buildContextPromptBlock(storyContext);

  const studyFields = settings.includeStudyNotes
    ? `"r":"hiragana/pinyin (trống nếu tiếng Anh)","n":"ghi chú ngữ pháp 1 dòng (trống nếu đơn giản)"`
    : `"r":"","n":""`;

  const prompt = `Bạn là hệ thống OCR và dịch thuật văn học truyện tranh chuyên nghiệp, dịch trung thực mọi thể loại hư cấu (kể cả seinen/tình cảm trưởng thành) sang ${settings.targetLang}.
Quét toàn bộ bóng thoại, khung dẫn chuyện, chữ có nghĩa trên trang này (bỏ qua SFX trang trí).
${contextBlock}${prevBlock}
Trả về MẢNG JSON gọn với các khóa ngắn sau:
[{"b":[ymin,xmin,ymax,xmax],"o":"chữ gốc chuẩn","t":"dịch ${settings.targetLang}",${studyFields}}]

Quy tắc:
1. "b": tọa độ [ymin,xmin,ymax,xmax] thang 0..1000 ôm gọn ô thoại. Gom các dòng trong cùng 1 ô thoại thành 1 phần tử.
2. Thứ tự đọc Manga Nhật: trên xuống dưới, phải sang trái.
3. Phong cách: ${settings.translationStyle}
4. TUYỆT ĐỐI KHÔNG dùng ký tự Markdown như ** hoặc __ trong câu trả lời.
5. Nếu trang hoàn toàn không có chữ (tranh không lời), trả về [].`;

  const rawText = await callGeminiRaw(
    settings.geminiApiKey.trim(),
    model,
    [{ text: prompt }, { inline_data: { mime_type: mimeType, data: base64 } }],
    { temperature: 0.2, fastMode: true, maxOutputTokens: 4096 }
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

/**
 * Quét ngữ cảnh theo từng lô trang (Trang->Trang / Chương / Toàn bộ file),
 * tự động ánh xạ mối quan hệ sang file hệ thống jpRelationships.ts và lọc sạch dấu **
 */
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

  // Nếu quét quá nhiều trang (>80 trang), lấy mẫu thông minh đều khắp truyện để nhanh & tiết kiệm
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
      ? `Ngữ cảnh đã tích lũy từ các trang trước:\nCốt truyện hiện tại: ${runningSummary}\nNhân vật đã biết: ${Array.from(
          charMap.values()
        )
          .map((c) => `${c.name} (${c.gender})`)
          .join(', ')}\nTiến triển hiện tại: ${runningProgression}\nHãy CẬP NHẬT và MỞ RỘNG dựa trên các trang mới dưới đây.\n`
      : '';

    const prompt = `Bạn là biên tập viên truyện tranh Nhật Bản. Hãy đọc loạt trang truyện dưới đây để trích xuất NGỮ CẢNH PHỤC VỤ DỊCH THUẬT bằng Tiếng Việt.
${prevStateText}
Danh sách mã mối quan hệ hệ thống (chọn đúng 1 presetId phù hợp nhất cho mỗi cặp nhân vật):
${presetListPrompt}

Trả về duy nhất 1 JSON object theo cấu trúc:
{
  "summary": "Tóm tắt mạch cốt truyện rõ ràng, súc tích bằng tiếng Việt thuần",
  "progressionSummary": "Tóm tắt sự thay đổi / tiến triển trong quan hệ giữa các nhân vật chính qua các trang",
  "characters": [
    { "name": "Tên nhân vật", "gender": "Nam" hoặc "Nữ" hoặc "Không rõ", "role": "Vai trò, tính cách ngắn gọn" }
  ],
  "relationships": [
    {
      "charA": "Tên A (người lớn tuổi hơn / nam / tiền bối / cấp trên nếu có thứ bậc)",
      "charB": "Tên B",
      "presetId": "1 mã chính xác trong danh sách hệ thống ở trên",
      "progression": "Tiến triển cụ thể giữa A và B (VD: Ban đầu ngại ngùng -> dần thân thiết)"
    }
  ],
  "glossary": [
    { "term": "Tên riêng / Thuật ngữ gốc", "translation": "Cách dịch thống nhất", "note": "Giải thích ngắn" }
  ]
}

QUY TẮC QUAN TRỌNG:
1. TUYỆT ĐỐI KHÔNG dùng dấu ** hay bất kỳ ký hiệu Markdown nào trong mọi chuỗi văn bản!
2. Đảm bảo xác định đúng giới tính Nam/Nữ để áp dụng quy tắc không dùng mày-tao giữa nam và nữ.
3. Chỉ trả về JSON hợp lệ.`;

    parts.push({ text: prompt });

    for (const p of batch) {
      const origUrl = await p.getOriginalDataUrl();
      // Nén 768px chất lượng 0.65 cho bước quét ngữ cảnh -> đọc 8 trang chỉ tốn ~3-4 giây!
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
        const gender: CharacterProfile['gender'] =
          gRaw.includes('Nữ') ? 'Nữ' : gRaw.includes('Nam') ? 'Nam' : 'Không rõ';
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

        // Gán trực tiếp xưng hô chuẩn từ file hệ thống jpRelationships.ts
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
