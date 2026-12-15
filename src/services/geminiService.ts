import { AppSettings, TextBlock } from '../types/manga';
import { calculateOptimalFontSize } from '../utils/textFit';

interface RawGeminiDetection {
  box_2d: [number, number, number, number]; // [ymin, xmin, ymax, xmax] thang 0..1000
  originalText: string;
  translatedText: string;
  isBackgroundText: boolean;
  bgColor?: string;
  textColor?: string;
}

function stripDataUrlPrefix(dataUrl: string): { mimeType: string; base64: string } {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    throw new Error('Định dạng ảnh không hợp lệ.');
  }
  return { mimeType: match[1], base64: match[2] };
}

/**
 * Quét OCR toàn bộ thoại (ô thoại tròn, ô chữ nhật, chữ ngoài nền) + Dịch luôn theo ngữ cảnh trang
 */
export async function detectAndTranslateWithGemini(
  imageDataUrl: string,
  imgWidth: number,
  imgHeight: number,
  settings: AppSettings
): Promise<TextBlock[]> {
  if (!settings.geminiApiKey.trim()) {
    throw new Error('Vui lòng nhập Gemini API Key trong phần Cài đặt.');
  }

  const { mimeType, base64 } = stripDataUrlPrefix(imageDataUrl);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    settings.geminiModel.trim() || 'gemini-3.8-flash'
  )}:generateContent?key=${encodeURIComponent(settings.geminiApiKey.trim())}`;

  const prompt = `Bạn là chuyên gia OCR và biên dịch truyện tranh (Manga/Manhwa/Comic).
Hãy quét TOÀN BỘ văn bản trong trang truyện này: bao gồm thoại trong bóng thoại tròn, khung dẫn chuyện, và cả chữ viết trực tiếp lên nền tranh (ngoại trừ các ký hiệu cực nhỏ không có nghĩa).

Với MỖI cụm thoại (gom các dòng trong cùng 1 ô thoại thành 1 block duy nhất), hãy trả về mảng JSON với cấu trúc:
[
  {
    "box_2d": [ymin, xmin, ymax, xmax],
    "originalText": "Văn bản gốc OCR chính xác",
    "translatedText": "Bản dịch sang ${settings.targetLang}",
    "isBackgroundText": true hoặc false,
    "bgColor": "#FFFFFF",
    "textColor": "#000000"
  }
]

Quy tắc QUAN TRỌNG:
1. "box_2d" là tọa độ [ymin, xmin, ymax, xmax] theo thang chuẩn hóa 0 đến 1000, ôm sát toàn bộ phần chữ cần xóa và thay thế (không cắt lẹm vào viền đen của bóng thoại).
2. "isBackgroundText": đặt là FALSE nếu chữ nằm trong bóng thoại/khung màu đồng nhất (trắng, đen, xám đơn sắc); đặt là TRUE nếu chữ đè trực tiếp lên nét vẽ nhân vật, phong cảnh hoặc nền chuyển sắc phức tạp (cần AI vẽ lại nền).
3. Phong cách dịch: ${settings.translationStyle}
4. Sắp xếp thứ tự đọc hợp lý theo ngữ cảnh hội thoại để dịch xưng hô tự nhiên.
5. CHỈ trả về JSON hợp lệ, không thêm markdown hay giải thích.`;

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
    throw new Error(`Lỗi Gemini API (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = await res.json();
  const rawText: string = data?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';

  let parsed: RawGeminiDetection[] = [];
  try {
    const cleanJson = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    parsed = JSON.parse(cleanJson);
    if (!Array.isArray(parsed)) parsed = [];
  } catch {
    throw new Error('Gemini trả về JSON không đúng định dạng. Vui lòng thử lại.');
  }

  return parsed
    .filter((item) => Array.isArray(item.box_2d) && item.box_2d.length === 4 && item.originalText?.trim())
    .map((item, idx) => {
      const [ymin, xmin, ymax, xmax] = item.box_2d;
      const x = Math.max(0, Math.round((xmin / 1000) * imgWidth));
      const y = Math.max(0, Math.round((ymin / 1000) * imgHeight));
      const width = Math.max(24, Math.round(((xmax - xmin) / 1000) * imgWidth));
      const height = Math.max(24, Math.round(((ymax - ymin) / 1000) * imgHeight));

      const translated = (item.translatedText || item.originalText).trim();
      const fontFamily = settings.defaultFont || 'Patrick Hand';
      const optimalSize = calculateOptimalFontSize(translated, width, height, fontFamily, 'normal', 1.15);

      const isBg = Boolean(item.isBackgroundText);
      const textColor = item.textColor || '#111111';
      const strokeColor = isBg ? (textColor.toLowerCase() === '#ffffff' ? '#000000' : '#ffffff') : 'transparent';

      return {
        id: `blk-${Date.now()}-${idx}`,
        box: { x, y, width, height },
        originalText: item.originalText.trim(),
        translatedText: translated,
        isBackgroundText: isBg,
        bgColor: item.bgColor || '#FFFFFF',
        textColor,
        strokeColor,
        strokeWidth: isBg ? 3 : 0,
        fontFamily,
        fontSize: optimalSize,
        fontWeight: isBg ? 'bold' : 'normal',
        fontStyle: 'normal',
        textAlign: 'center',
        lineHeight: 1.15,
        angle: 0,
      };
    });
}

/**
 * Dịch lại danh sách thoại đã lưu trong bộ nhớ tạm (khi người dùng sửa văn bản gốc hoặc đổi phong cách dịch)
 */
export async function retranslateCachedBlocks(
  blocks: TextBlock[],
  settings: AppSettings
): Promise<TextBlock[]> {
  if (!settings.geminiApiKey.trim() || blocks.length === 0) return blocks;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    settings.geminiModel.trim() || 'gemini-3.8-flash'
  )}:generateContent?key=${encodeURIComponent(settings.geminiApiKey.trim())}`;

  const payload = blocks.map((b) => ({ id: b.id, text: b.originalText }));

  const prompt = `Dịch danh sách câu thoại truyện tranh sau sang ${settings.targetLang}.
Phong cách: ${settings.translationStyle}
Giữ nguyên đúng "id" của từng câu, trả về mảng JSON [{"id": "...", "translatedText": "..."}].

Dữ liệu:
${JSON.stringify(payload, null, 2)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
    }),
  });

  if (!res.ok) throw new Error(`Lỗi dịch lại (${res.status})`);
  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
  const results: Array<{ id: string; translatedText: string }> = JSON.parse(raw);
  const map = new Map(results.map((r) => [r.id, r.translatedText]));

  return blocks.map((b) => {
    const newText = map.get(b.id) || b.translatedText;
    return {
      ...b,
      translatedText: newText,
      fontSize: calculateOptimalFontSize(
        newText,
        b.box.width,
        b.box.height,
        b.fontFamily,
        b.fontWeight,
        b.lineHeight
      ),
    };
  });
}
