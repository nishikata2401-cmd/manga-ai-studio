import { AppSettings, TextBlock } from '../types/manga';

interface RawGeminiBubble {
  box_2d: [number, number, number, number];
  originalText: string;
  reading?: string;
  translatedText: string;
  notes?: string;
}

function stripDataUrlPrefix(dataUrl: string): { mimeType: string; base64: string } {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) throw new Error('Định dạng ảnh không hợp lệ.');
  return { mimeType: match[1], base64: match[2] };
}

/**
 * Quét OCR toàn bộ khung thoại / khung dẫn chuyện & dịch song ngữ bằng Gemini Vision
 */
export async function translateMangaPageWithGemini(
  imageDataUrl: string,
  settings: AppSettings,
  previousContextLines: string[] = []
): Promise<TextBlock[]> {
  if (!settings.geminiApiKey.trim()) {
    throw new Error('Vui lòng nhập Gemini API Key trong phần Cài đặt.');
  }

  const { mimeType, base64 } = stripDataUrlPrefix(imageDataUrl);
  const model = settings.geminiModel.trim() || 'gemini-4-hydrogen';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(settings.geminiApiKey.trim())}`;

  const contextSection =
    previousContextLines.length > 0
      ? `\nNgữ cảnh thoại gần nhất từ trang trước (dùng để giữ nhất quán tên nhân vật & xưng hô):\n- ${previousContextLines
          .slice(-6)
          .join('\n- ')}\n`
      : '';

  const studyRule = settings.includeStudyNotes
    ? `- "reading": Nếu văn bản gốc là tiếng Nhật, ghi cách đọc đầy đủ bằng Hiragana (kèm khoảng trắng tách từ cho dễ học); nếu là tiếng Trung ghi Pinyin; nếu là tiếng Anh thì để chuỗi rỗng "".
- "notes": Ghi chú cực ngắn (tối đa 1 dòng tiếng Việt) giải thích 1 từ vựng/ngữ pháp/thành ngữ hay trong câu (nếu câu quá đơn giản thì để "").`
    : `- "reading": ""
- "notes": ""`;

  const prompt = `Bạn là chuyên gia OCR và biên dịch truyện tranh (Manga/Manhwa/Comic) song ngữ.
Hãy tìm TẤT CẢ các bóng thoại, hộp dẫn chuyện, chú thích nhân vật và các dòng chữ mang ý nghĩa nội dung trong trang truyện này (bỏ qua âm thanh SFX vẽ trang trí không quan trọng).
${contextSection}
Trả về một mảng JSON theo đúng cấu trúc:
[
  {
    "box_2d": [ymin, xmin, ymax, xmax],
    "originalText": "Chính xác văn bản gốc trong ô thoại (nối gọn thành câu tự nhiên, không chèn ký tự furigana thừa vào giữa chữ Kanji)",
    "reading": "Phiên âm hỗ trợ đọc (nếu có)",
    "translatedText": "Bản dịch sang ${settings.targetLang}",
    "notes": "Ghi chú từ vựng/ngữ pháp ngắn (nếu có)"
  }
]

Quy tắc QUAN TRỌNG:
1. "box_2d": tọa độ [ymin, xmin, ymax, xmax] thang 0..1000 ôm gọn toàn bộ bóng thoại/khung chữ đó.
2. Gom các dòng nằm trong CÙNG 1 ô thoại thành 1 phần tử duy nhất.
3. Sắp xếp đúng thứ tự đọc truyện (Manga Nhật: từ trên xuống dưới, từ phải sang trái).
4. Phong cách dịch: ${settings.translationStyle}
${studyRule}
5. CHỈ trả về JSON hợp lệ, không thêm giải thích hay markdown.`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64 } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Lỗi Gemini API (${res.status}): ${errText.slice(0, 320)}`);
  }

  const data = await res.json();
  const rawText: string = data?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';

  let parsed: RawGeminiBubble[] = [];
  try {
    const clean = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    parsed = JSON.parse(clean);
    if (!Array.isArray(parsed)) parsed = [];
  } catch {
    throw new Error('Gemini trả về JSON không hợp lệ. Bạn hãy thử bấm dịch lại.');
  }

  return parsed
    .filter(
      (item) =>
        Array.isArray(item.box_2d) &&
        item.box_2d.length === 4 &&
        (item.originalText?.trim() || item.translatedText?.trim())
    )
    .map((item, idx) => {
      const [ymin, xmin, ymax, xmax] = item.box_2d.map((v) =>
        Math.max(0, Math.min(1000, Math.round(Number(v) || 0)))
      );
      return {
        id: `call-${Date.now()}-${idx}`,
        box: [
          Math.min(ymin, ymax),
          Math.min(xmin, xmax),
          Math.max(ymin, ymax),
          Math.max(xmin, xmax),
        ],
        originalText: (item.originalText || '').trim(),
        reading: (item.reading || '').trim(),
        translatedText: (item.translatedText || item.originalText || '').trim(),
        notes: (item.notes || '').trim(),
      };
    });
}
