import {
  DEFAULT_CUSTOM_RULES,
  DEFAULT_SETTINGS,
  getGenrePreset,
  getRelationshipPresetById,
  JP_RELATIONSHIP_PRESETS,
  MANGA_GENRES,
  stripMarkdownArtifacts,
} from './data.js';

const KEY_SETTINGS = 'mangaai_settings';
const KEY_AUTO_DOMAINS = 'mangaai_auto_domains';
const KEY_VOCAB = 'mangaai_vocab_list';
const PREFIX_IMG = 'img::';
const PREFIX_CTX = 'ctx::';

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

const refererRuleMap = new Map();
let nextRuleId = 2001;

async function ensureRefererRule(imageUrl, pageUrl) {
  if (!chrome.declarativeNetRequest?.updateSessionRules || !pageUrl || !imageUrl) return;
  try {
    const imgHost = new URL(imageUrl).hostname;
    const pageOrigin = new URL(pageUrl).origin + '/';
    if (!imgHost) return;

    const existing = refererRuleMap.get(imgHost);
    if (existing && existing.origin === pageOrigin) return;

    const ruleId = existing ? existing.id : nextRuleId++;
    refererRuleMap.set(imgHost, { id: ruleId, origin: pageOrigin });

    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [
        {
          id: ruleId,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'Referer', operation: 'set', value: pageOrigin },
              { header: 'Origin', operation: 'remove' },
            ],
          },
          condition: {
            urlFilter: `||${imgHost}/`,
            resourceTypes: ['xmlhttprequest', 'other', 'image'],
          },
        },
      ],
    });
  } catch {
    // ignore
  }
}

function getAllApiKeys(settings) {
  const list = Array.isArray(settings.geminiApiKeys) ? [...settings.geminiApiKeys] : [];
  if (settings.geminiApiKey?.trim() && !list.includes(settings.geminiApiKey.trim())) {
    list.unshift(settings.geminiApiKey.trim());
  }
  return Array.from(new Set(list.map((k) => String(k).trim()).filter(Boolean)));
}

function maskKey(k) {
  const s = String(k || '').trim();
  return s.length <= 12 ? s : `${s.slice(0, 7)}...${s.slice(-4)}`;
}

async function getSettings() {
  const res = await chrome.storage.local.get(KEY_SETTINGS);
  const merged = { ...DEFAULT_SETTINGS, ...(res[KEY_SETTINGS] || {}) };
  const keys = getAllApiKeys(merged);
  merged.geminiApiKeys = keys;
  merged.activeApiKeyIndex = keys.length > 0 ? Math.min(merged.activeApiKeyIndex || 0, keys.length - 1) : 0;
  merged.geminiApiKey = keys[merged.activeApiKeyIndex] || '';
  return merged;
}

async function getAutoDomains() {
  const res = await chrome.storage.local.get(KEY_AUTO_DOMAINS);
  return Array.isArray(res[KEY_AUTO_DOMAINS]) ? res[KEY_AUTO_DOMAINS] : [];
}

async function getVocabList() {
  const res = await chrome.storage.local.get(KEY_VOCAB);
  return Array.isArray(res[KEY_VOCAB]) ? res[KEY_VOCAB] : [];
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function fetchAndCompressImage(imageUrl, pageUrl, maxDim = 1280, quality = 0.8) {
  await ensureRefererRule(imageUrl, pageUrl);

  let res;
  try {
    res = await fetch(imageUrl, { credentials: 'include' });
  } catch {
    res = null;
  }

  if (!res || !res.ok) {
    try {
      res = await fetch(imageUrl, { credentials: 'omit' });
    } catch (err) {
      throw new Error(`Không tải được ảnh từ web: ${err?.message || err}`);
    }
  }

  if (!res.ok) throw new Error(`Web ảnh từ chối tải (HTTP ${res.status}).`);

  const blob = await res.blob();
  if (!blob.size) throw new Error('Ảnh tải về bị rỗng.');

  try {
    const bitmap = await createImageBitmap(blob);
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = longest > maxDim ? maxDim / longest : 1;
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();

    const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    const buf = await outBlob.arrayBuffer();
    return { mimeType: 'image/jpeg', base64: arrayBufferToBase64(buf) };
  } catch {
    const buf = await blob.arrayBuffer();
    const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
    return { mimeType: mime, base64: arrayBufferToBase64(buf) };
  }
}

async function prepareImagePart(payload, maxDim = 1280, quality = 0.8) {
  if (payload.imageDataUrl) {
    const match = payload.imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (match) return { mime_type: match[1], data: match[2] };
  }
  if (payload.imageUrl) {
    const { mimeType, base64 } = await fetchAndCompressImage(
      payload.imageUrl,
      payload.pageUrl || '',
      maxDim,
      quality
    );
    return { mime_type: mimeType, data: base64 };
  }
  throw new Error('Không tìm thấy nguồn ảnh để dịch.');
}

async function callSingleKey(apiKey, model, parts, options = {}) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const makePayload = (useThinking, useOff) => {
    const generationConfig = {
      temperature: options.temperature ?? 0.25,
      responseMimeType: 'application/json',
      maxOutputTokens: options.maxOutputTokens ?? 4096,
    };
    if (useThinking && options.fastMode) {
      const lower = model.toLowerCase();
      if (lower.includes('gemini-3') || lower.includes('gemini-4')) {
        generationConfig.thinkingConfig = { thinkingLevel: 'low' };
      }
    }
    return {
      contents: [{ parts }],
      safetySettings: useOff ? SAFETY_OFF : SAFETY_BLOCK_NONE,
      generationConfig,
    };
  };

  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makePayload(true, true)),
    });
  } catch (netErr) {
    return { retryable: true, error: `Lỗi mạng: ${netErr?.message || netErr}` };
  }

  if (res.status === 400) {
    const firstErr = await res.text();
    if (/API_KEY_INVALID|API key not valid/i.test(firstErr)) {
      return { retryable: true, error: 'Key không hợp lệ (API_KEY_INVALID).' };
    }
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makePayload(false, false)),
    });
  }

  if (!res.ok) {
    const errText = await res.text();
    const retryable =
      [401, 403, 429, 500, 503].includes(res.status) ||
      /API_KEY|QUOTA|RESOURCE_EXHAUSTED|PERMISSION_DENIED|RATE_LIMIT/i.test(errText);

    if (res.status === 429) return { retryable: true, error: 'Hết hạn mức (429).' };
    if (res.status === 401 || res.status === 403) return { retryable: true, error: `Key bị từ chối (${res.status}).` };
    if (res.status === 404) {
      return { retryable: false, error: `Model "${model}" không tồn tại. Hãy mở Popup bấm "Lấy model".` };
    }
    return { retryable, error: `Lỗi Gemini (${res.status}): ${errText.slice(0, 180)}` };
  }

  const data = await res.json();
  if (data?.promptFeedback?.blockReason) {
    return { retryable: false, error: `Bị bộ lọc Google chặn (${data.promptFeedback.blockReason}). Thử đổi model khác.` };
  }
  const cand = data?.candidates?.[0];
  if (!cand?.content?.parts?.length) {
    return { retryable: false, error: `Không có nội dung trả về (${cand?.finishReason || 'BLOCKED'}).` };
  }
  const text = cand.content.parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();

  return { text };
}

async function callGeminiWithFailover(settings, parts, options = {}) {
  const keys = getAllApiKeys(settings);
  if (keys.length === 0) {
    throw new Error('Chưa có Gemini API Key! Hãy bấm vào biểu tượng Extension để dán Key.');
  }

  const model = settings.geminiModel.trim() || 'gemini-4-hydrogen';
  const startIdx = ((settings.activeApiKeyIndex || 0) % keys.length + keys.length) % keys.length;
  const errors = [];

  for (let attempt = 0; attempt < keys.length; attempt++) {
    const idx = (startIdx + attempt) % keys.length;
    const key = keys[idx];
    const result = await callSingleKey(key, model, parts, options);

    if (result.text !== undefined) {
      let switchedNotice = '';
      if (attempt > 0) {
        const nextSettings = {
          ...settings,
          geminiApiKeys: keys,
          activeApiKeyIndex: idx,
          geminiApiKey: key,
        };
        await chrome.storage.local.set({ [KEY_SETTINGS]: nextSettings });
        switchedNotice = `Key cũ lỗi → tự chuyển sang Key #${idx + 1}/${keys.length} (${maskKey(key)})`;
      }
      return { text: result.text, switchedNotice };
    }

    errors.push(`Key #${idx + 1} (${maskKey(key)}): ${result.error}`);
    if (!result.retryable) throw new Error(result.error);
  }

  throw new Error(
    keys.length > 1
      ? `Tất cả ${keys.length} Key đều lỗi: ${errors.join(' | ')}`
      : errors[0] || 'Lỗi Gemini API.'
  );
}

function parseJsonSafely(raw, expectArray) {
  const cleaned = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const open = expectArray ? '[' : '{';
    const close = expectArray ? ']' : '}';
    const s = cleaned.indexOf(open);
    const e = cleaned.lastIndexOf(close);
    if (s !== -1 && e > s) return JSON.parse(cleaned.slice(s, e + 1));
    throw new Error('JSON từ AI bị lỗi cú pháp. Hãy thử dịch lại.');
  }
}

function buildContextPromptBlock(settings, ctx) {
  const genre = getGenrePreset(settings.genre);
  const customRule = ctx?.customRules?.trim() || DEFAULT_CUSTOM_RULES;

  const pronounRule = settings.strictNoMayTao
    ? `LUẬT SỐ 0 — CẤM TUYỆT ĐỐI "MÀY / TAO" GIỮA NAM VÀ NỮ:
- KHÔNG BAO GIỜ dùng "mày" hoặc "tao" giữa Nam và Nữ (kể cả khi cãi nhau hay cảnh 18+).
- Quy đổi đại từ Nhật khi Nam ↔ Nữ:
  + 俺 / 僕 (Nam nói với Nữ) => "anh", "tôi", hoặc "tớ" (CẤM "tao").
  + お前 / あんた / 君 / てめえ (Nam gọi Nữ) => "em", "cậu", hoặc "cô" (CẤM "mày").
  + 私 / あたし (Nữ nói với Nam) => "em", "tôi", "tớ", hoặc "mình" (CẤM "tao").
  + あんた / お前 / あなた (Nữ gọi Nam) => "anh", "cậu", hoặc "ông" (CẤM "mày").
- Khi không rõ giới tính người nghe, MẶC ĐỊNH dùng "tôi - cậu" hoặc "anh - em".
- Bổ sung: ${customRule}`
    : `QUY TẮC XƯNG HÔ: ${customRule}`;

  let storySection = '';
  if (ctx) {
    const chars = (ctx.characters || []).map((c) => `- ${c.name} (${c.gender}): ${c.role}`).join('\n');
    const rels = (ctx.relationships || [])
      .map(
        (r) =>
          `- ${r.charA} <-> ${r.charB}: ${r.charA} xưng "${r.aSelf}" gọi "${r.aCallsB}" | ${r.charB} xưng "${r.bSelf}" gọi "${r.bCallsA}" (${r.tone})`
      )
      .join('\n');
    const gloss = (ctx.glossary || [])
      .filter((g) => g.term && g.translation)
      .map((g) => `- ${g.term} => ${g.translation}`)
      .join('\n');
    storySection = `\n=== NGỮ CẢNH TRUYỆN ===\nTóm tắt: ${ctx.summary || ''}\n${
      chars ? `Nhân vật:\n${chars}\n` : ''
    }${rels ? `Bảng xưng hô:\n${rels}\n` : ''}${gloss ? `Thuật ngữ:\n${gloss}\n` : ''}`;
  }

  return `\n=== THỂ LOẠI: ${genre.label.toUpperCase()} ===\n${genre.promptGuide}\n\n${pronounRule}\n${storySection}`;
}

async function handleTranslateImage(msg) {
  const settings = await getSettings();
  const inlineData = await prepareImagePart(msg, 1280, 0.8);
  const ctxBlock = buildContextPromptBlock(settings, msg.storyContext || null);
  const prevBlock =
    msg.prevContextLines?.length > 0
      ? `\nThoại trang trước để giữ mạch:\n${msg.prevContextLines.slice(-5).join('\n')}\n`
      : '';

  const studyFields = settings.includeStudyNotes
    ? `"r":"hiragana/pinyin (trống nếu tiếng Anh)","n":"ghi chú ngắn (trống nếu đơn giản)"`
    : `"r":"","n":""`;

  const prompt = `Bạn là hệ thống OCR và dịch giả văn học truyện tranh chuyên nghiệp sang ${settings.targetLang}.
Đọc hình ảnh trang truyện, quan sát giới tính và biểu cảm nhân vật để chọn xưng hô chuẩn nhất, quét toàn bộ bóng thoại, hộp dẫn chuyện và chữ nền có nghĩa.
${ctxBlock}${prevBlock}
Trả về MẢNG JSON gọn:
[{"b":[ymin,xmin,ymax,xmax],"s":"oval|cloud|spiky|rect|bg","o":"chữ gốc","t":"dịch ${settings.targetLang}",${studyFields}}]

Quy tắc:
1. "b": tọa độ [ymin,xmin,ymax,xmax] thang 0..1000 ôm sát bóng thoại (hoặc ôm sát chữ nếu là thoại nền). Gom các dòng cùng 1 ô thoại thành 1 phần tử.
2. "s": "oval" (bóng thoại tròn/bầu dục), "cloud" (suy nghĩ/mây), "spiky" (hét/gai), "rect" (hộp chữ nhật), "bg" (thoại ngoài nền).
3. Thứ tự đọc Manga Nhật: trên xuống dưới, phải sang trái.
4. Phong cách: ${settings.translationStyle}
5. TUYỆT ĐỐI KHÔNG dùng dấu ** hay __ trong kết quả.
6. Kiểm tra lại toàn bộ trường "t": cấm "mày/tao" giữa nam và nữ.
7. Nếu ảnh không có thoại, trả về [].`;

  const { text: raw, switchedNotice } = await callGeminiWithFailover(
    settings,
    [{ text: prompt }, { inline_data: inlineData }],
    { temperature: 0.25, fastMode: true, maxOutputTokens: 4096 }
  );

  const parsed = parseJsonSafely(raw, true);
  const blocks = (Array.isArray(parsed) ? parsed : [])
    .filter((item) => Array.isArray(item.b || item.box_2d) && (item.o || item.t || item.originalText || item.translatedText))
    .map((item, idx) => {
      const rawBox = (item.b || item.box_2d).map((v) => Math.max(0, Math.min(1000, Math.round(Number(v) || 0))));
      const shapeRaw = String(item.s || item.shape || 'oval').toLowerCase();
      const shape = ['oval', 'cloud', 'spiky', 'rect', 'bg'].includes(shapeRaw) ? shapeRaw : 'oval';
      const orig = stripMarkdownArtifacts(item.o || item.originalText || '');
      const trans = stripMarkdownArtifacts(item.t || item.translatedText || orig);
      return {
        id: `ext-${Date.now()}-${idx}`,
        box: [
          Math.min(rawBox[0], rawBox[2]),
          Math.min(rawBox[1], rawBox[3]),
          Math.max(rawBox[0], rawBox[2]),
          Math.max(rawBox[1], rawBox[3]),
        ],
        shape,
        originalText: orig,
        reading: stripMarkdownArtifacts(item.r || item.reading || ''),
        translatedText: trans,
        notes: stripMarkdownArtifacts(item.n || item.notes || ''),
      };
    });

  if (msg.cacheKey) {
    await chrome.storage.local.set({
      [`${PREFIX_IMG}${msg.cacheKey}`]: { blocks, updatedAt: Date.now() },
    });
  }

  return { blocks, switchedNotice };
}

async function handleTranslateRegion(msg, sender) {
  const settings = await getSettings();
  const winId = sender?.tab?.windowId ?? null;
  const screenshotUrl = await chrome.tabs.captureVisibleTab(winId, {
    format: 'jpeg',
    quality: 92,
  });

  const shotRes = await fetch(screenshotUrl);
  const shotBlob = await shotRes.blob();
  const bitmap = await createImageBitmap(shotBlob);

  const scaleX = bitmap.width / Math.max(1, msg.viewportWidth || bitmap.width);
  const scaleY = bitmap.height / Math.max(1, msg.viewportHeight || bitmap.height);

  const crop = msg.cropRect;
  const sx = Math.max(0, Math.round(crop.x * scaleX));
  const sy = Math.max(0, Math.round(crop.y * scaleY));
  const sw = Math.min(bitmap.width - sx, Math.max(10, Math.round(crop.w * scaleX)));
  const sh = Math.min(bitmap.height - sy, Math.max(10, Math.round(crop.h * scaleY)));

  const maxOut = 1280;
  const outScale = Math.max(sw, sh) > maxOut ? maxOut / Math.max(sw, sh) : 1;
  const outW = Math.max(1, Math.round(sw * outScale));
  const outH = Math.max(1, Math.round(sh * outScale));

  const canvas = new OffscreenCanvas(outW, outH);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);

  if (msg.mode === 'lasso' && Array.isArray(msg.points) && msg.points.length >= 3) {
    ctx.save();
    ctx.beginPath();
    msg.points.forEach((pt, idx) => {
      const px = (pt.x - crop.x) * scaleX * outScale;
      const py = (pt.y - crop.y) * scaleY * outScale;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, outW, outH);
    ctx.restore();
  } else {
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, outW, outH);
  }
  bitmap.close();

  const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  const base64 = arrayBufferToBase64(await outBlob.arrayBuffer());

  const ctxBlock = buildContextPromptBlock(settings, msg.storyContext || null);
  const studyFields = settings.includeStudyNotes
    ? `"reading":"phiên âm hiragana/pinyin (để trống nếu là tiếng Anh)","notes":"ghi chú ngữ pháp/từ vựng cực ngắn (để trống nếu đơn giản)"`
    : `"reading":"","notes":""`;

  const prompt = `Bạn là chuyên gia OCR và dịch thuật truyện tranh sang ${settings.targetLang}.
Hãy đọc CHÍNH XÁC toàn bộ đoạn văn bản nằm trong ảnh cắt nhỏ này và dịch tự nhiên sang ${settings.targetLang}.
${ctxBlock}
Trả về DUY NHẤT 1 JSON object:
{
  "originalText": "Văn bản gốc OCR đầy đủ",
  "translatedText": "Bản dịch sang ${settings.targetLang}",
  ${studyFields}
}
Quy tắc:
1. Phong cách: ${settings.translationStyle}
2. TUYỆT ĐỐI KHÔNG dùng dấu ** hay __ trong câu trả lời.
3. Nếu không thấy chữ nào, đặt "originalText": "" và "translatedText": "(Không tìm thấy chữ trong vùng đã chọn)".`;

  const { text: raw, switchedNotice } = await callGeminiWithFailover(
    settings,
    [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: base64 } }],
    { temperature: 0.2, fastMode: true, maxOutputTokens: 1500 }
  );

  const parsed = parseJsonSafely(raw, false);
  return {
    switchedNotice,
    result: {
      originalText: stripMarkdownArtifacts(parsed.originalText || parsed.o || ''),
      reading: stripMarkdownArtifacts(parsed.reading || parsed.r || ''),
      translatedText: stripMarkdownArtifacts(
        parsed.translatedText || parsed.t || '(Không tìm thấy chữ trong vùng đã chọn)'
      ),
      notes: stripMarkdownArtifacts(parsed.notes || parsed.n || ''),
    },
  };
}

/** Dùng AI giải nghĩa & đọc phiên âm riêng cho 1 từ/cụm từ người dùng vừa tô đen */
async function handleExplainWordInContext(msg) {
  const settings = await getSettings();
  const word = String(msg.word || '').trim();
  if (!word) throw new Error('Chưa có từ cần giải nghĩa.');

  const prompt = `Bạn là từ điển ngoại ngữ (Nhật / Anh / Trung / Hàn → ${settings.targetLang}).
Từ / cụm từ người học vừa tô đen: "${word}"
${msg.contextOriginal ? `Câu gốc chứa từ đó: "${msg.contextOriginal}"` : ''}
${msg.contextTranslated ? `Bản dịch câu đó: "${msg.contextTranslated}"` : ''}

Trả về DUY NHẤT 1 JSON object:
{
  "reading": "Cách đọc Hiragana / IPA / Pinyin ngắn gọn (để trống nếu không cần)",
  "meaning": "Nghĩa tiếng Việt chính xác, ngắn gọn nhất của từ/cụm từ trên trong ngữ cảnh này",
  "note": "Loại từ hoặc cách dùng ngắn gọn 1 dòng (để trống nếu không cần)"
}
TUYỆT ĐỐI KHÔNG dùng dấu ** hay Markdown!`;

  const { text: raw, switchedNotice } = await callGeminiWithFailover(
    settings,
    [{ text: prompt }],
    { temperature: 0.15, fastMode: true, maxOutputTokens: 512 }
  );

  const parsed = parseJsonSafely(raw, false);
  return {
    switchedNotice,
    explanation: {
      reading: stripMarkdownArtifacts(parsed.reading || ''),
      meaning: stripMarkdownArtifacts(parsed.meaning || ''),
      note: stripMarkdownArtifacts(parsed.note || ''),
    },
  };
}

async function handleScanContextBatch(msg) {
  const settings = await getSettings();
  const genre = getGenrePreset(settings.genre);
  const existing = msg.existingContext || null;

  const presetList = JP_RELATIONSHIP_PRESETS.map((p) => `- "${p.id}": ${p.label}`).join('\n');
  const prevSummary = existing?.summary
    ? `Ngữ cảnh đã có:\nCốt truyện: ${existing.summary}\nNhân vật: ${(existing.characters || [])
        .map((c) => `${c.name} (${c.gender})`)
        .join(', ')}\nTiến triển: ${existing.progressionSummary || ''}\nHãy cập nhật và mở rộng thêm.\n`
    : '';

  const prompt = `Bạn là biên tập viên truyện tranh Nhật (Thể loại: ${genre.label}). Đọc loạt trang sau để trích xuất NGỮ CẢNH bằng Tiếng Việt.
${prevSummary}
Mã quan hệ hệ thống (chọn đúng 1 presetId):
${presetList}

Trả về duy nhất 1 JSON object:
{
  "summary": "Tóm tắt cốt truyện súc tích",
  "progressionSummary": "Tiến triển mối quan hệ giữa các nhân vật",
  "characters": [{"name":"Tên","gender":"Nam|Nữ|Không rõ","role":"Vai trò ngắn"}],
  "relationships": [{"charA":"A","charB":"B","presetId":"mã trong danh sách","progression":"Tiến triển cụ thể"}],
  "glossary": [{"term":"Từ gốc","translation":"Dịch chuẩn","note":""}]
}
QUY TẮC: TUYỆT ĐỐI KHÔNG dùng dấu ** hay Markdown! Chỉ trả JSON hợp lệ.`;

  const parts = [{ text: prompt }];
  for (const item of msg.images || []) {
    try {
      const inlineData = await prepareImagePart({ ...item, pageUrl: msg.pageUrl }, 768, 0.65);
      parts.push({ inline_data: inlineData });
    } catch {
      // skip
    }
  }

  const { text: raw, switchedNotice } = await callGeminiWithFailover(settings, parts, {
    temperature: 0.2,
    fastMode: true,
    maxOutputTokens: 4096,
  });
  const parsed = parseJsonSafely(raw, false);

  const charMap = new Map();
  (existing?.characters || []).forEach((c) => charMap.set(c.name.toLowerCase(), c));
  (parsed.characters || []).forEach((c) => {
    const name = stripMarkdownArtifacts(c.name || '');
    if (!name) return;
    const gRaw = stripMarkdownArtifacts(c.gender || '');
    const gender = gRaw.includes('Nữ') ? 'Nữ' : gRaw.includes('Nam') ? 'Nam' : 'Không rõ';
    charMap.set(name.toLowerCase(), { id: `c-${name.toLowerCase()}`, name, gender, role: stripMarkdownArtifacts(c.role || '') });
  });

  const relMap = new Map();
  (existing?.relationships || []).forEach((r) => relMap.set(`${r.charA.toLowerCase()}::${r.charB.toLowerCase()}`, r));
  (parsed.relationships || []).forEach((r) => {
    const charA = stripMarkdownArtifacts(r.charA || '');
    const charB = stripMarkdownArtifacts(r.charB || '');
    if (!charA || !charB) return;
    const key = `${charA.toLowerCase()}::${charB.toLowerCase()}`;
    const preset = getRelationshipPresetById(r.presetId || 'strangers_polite');
    const prev = relMap.get(key);
    relMap.set(key, {
      id: prev?.id || `r-${Date.now()}-${relMap.size}`,
      charA,
      charB,
      presetId: preset.id,
      aSelf: prev?.aSelf || preset.aSelf,
      aCallsB: prev?.aCallsB || preset.aCallsB,
      bSelf: prev?.bSelf || preset.bSelf,
      bCallsA: prev?.bCallsA || preset.bCallsA,
      tone: prev?.tone || preset.tone,
      progression: stripMarkdownArtifacts(r.progression || prev?.progression || ''),
    });
  });

  const glossMap = new Map();
  (existing?.glossary || []).forEach((g) => glossMap.set(g.term.toLowerCase(), g));
  (parsed.glossary || []).forEach((g) => {
    const term = stripMarkdownArtifacts(g.term || '');
    const translation = stripMarkdownArtifacts(g.translation || '');
    if (!term || !translation) return;
    glossMap.set(term.toLowerCase(), { id: `g-${term.toLowerCase()}`, term, translation, note: stripMarkdownArtifacts(g.note || '') });
  });

  return {
    switchedNotice,
    context: {
      summary: stripMarkdownArtifacts(parsed.summary || existing?.summary || ''),
      progressionSummary: stripMarkdownArtifacts(parsed.progressionSummary || existing?.progressionSummary || ''),
      characters: Array.from(charMap.values()),
      relationships: Array.from(relMap.values()),
      glossary: Array.from(glossMap.values()),
      customRules: existing?.customRules || DEFAULT_CUSTOM_RULES,
      updatedAt: Date.now(),
    },
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg?.type) {
      case 'GET_INIT_DATA': {
        const [settings, autoDomains, vocab] = await Promise.all([
          getSettings(),
          getAutoDomains(),
          getVocabList(),
        ]);
        return {
          settings,
          autoDomains,
          vocabCount: vocab.length,
          genres: MANGA_GENRES,
          presets: JP_RELATIONSHIP_PRESETS,
        };
      }

      case 'SAVE_SETTINGS': {
        const cur = await getSettings();
        const next = { ...cur, ...(msg.settings || {}) };
        const keys = getAllApiKeys(next);
        next.geminiApiKeys = keys;
        next.activeApiKeyIndex = keys.length > 0 ? Math.min(next.activeApiKeyIndex || 0, keys.length - 1) : 0;
        next.geminiApiKey = keys[next.activeApiKeyIndex] || '';
        await chrome.storage.local.set({ [KEY_SETTINGS]: next });
        return { settings: next };
      }

      case 'TOGGLE_AUTO_DOMAIN': {
        const domains = await getAutoDomains();
        const host = msg.hostname;
        const exists = domains.includes(host);
        const next = exists ? domains.filter((d) => d !== host) : [...domains, host];
        await chrome.storage.local.set({ [KEY_AUTO_DOMAINS]: next });
        return { autoDomains: next, enabled: !exists };
      }

      /* ===== Sổ Từ Vựng Đã Lưu ===== */
      case 'GET_VOCAB_LIST': {
        const vocab = await getVocabList();
        return { vocab };
      }

      case 'SAVE_VOCAB_ITEM': {
        const item = msg.item;
        if (!item?.word?.trim()) throw new Error('Từ cần lưu không được để trống.');
        const list = await getVocabList();
        const entry = {
          id: item.id || `v-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          word: item.word.trim(),
          reading: (item.reading || '').trim(),
          meaning: (item.meaning || '').trim(),
          note: (item.note || '').trim(),
          contextOriginal: (item.contextOriginal || '').trim(),
          contextTranslated: (item.contextTranslated || '').trim(),
          sourceTitle: (item.sourceTitle || '').trim(),
          sourceUrl: (item.sourceUrl || '').trim(),
          savedAt: Date.now(),
        };
        // Tránh trùng lặp cùng 1 từ/câu: cập nhật lên đầu danh sách
        const filtered = list.filter((x) => x.id !== entry.id && x.word !== entry.word);
        const next = [entry, ...filtered];
        await chrome.storage.local.set({ [KEY_VOCAB]: next });
        return { vocab: next, savedItem: entry };
      }

      case 'DELETE_VOCAB_ITEM': {
        const list = await getVocabList();
        const next = list.filter((x) => x.id !== msg.id);
        await chrome.storage.local.set({ [KEY_VOCAB]: next });
        return { vocab: next };
      }

      case 'CLEAR_VOCAB_LIST': {
        await chrome.storage.local.set({ [KEY_VOCAB]: [] });
        return { vocab: [] };
      }

      case 'EXPLAIN_WORD_IN_CONTEXT':
        return await handleExplainWordInContext(msg);

      case 'GET_PAGE_CACHE': {
        const keys = (msg.cacheKeys || []).map((k) => `${PREFIX_IMG}${k}`);
        if (msg.contextKey) keys.push(`${PREFIX_CTX}${msg.contextKey}`);
        const raw = keys.length > 0 ? await chrome.storage.local.get(keys) : {};
        const images = {};
        for (const k of msg.cacheKeys || []) {
          if (raw[`${PREFIX_IMG}${k}`]) images[k] = raw[`${PREFIX_IMG}${k}`];
        }
        const context = msg.contextKey ? raw[`${PREFIX_CTX}${msg.contextKey}`] || null : null;
        return { images, context };
      }

      case 'SAVE_IMG_CACHE': {
        if (msg.cacheKey) {
          await chrome.storage.local.set({
            [`${PREFIX_IMG}${msg.cacheKey}`]: { blocks: msg.blocks || [], updatedAt: Date.now() },
          });
        }
        return { ok: true };
      }

      case 'SAVE_CONTEXT_CACHE': {
        if (msg.contextKey && msg.context) {
          await chrome.storage.local.set({ [`${PREFIX_CTX}${msg.contextKey}`]: msg.context });
        }
        return { ok: true };
      }

      case 'DELETE_CONTEXT_CACHE': {
        if (msg.contextKey) {
          await chrome.storage.local.remove(`${PREFIX_CTX}${msg.contextKey}`);
        }
        return { ok: true };
      }

      case 'TRANSLATE_IMAGE':
        return await handleTranslateImage(msg);

      case 'TRANSLATE_REGION':
        return await handleTranslateRegion(msg, sender);

      case 'SCAN_CONTEXT_BATCH':
        return await handleScanContextBatch(msg);

      case 'FETCH_MODELS': {
        const settings = await getSettings();
        const keys = msg.apiKey ? [msg.apiKey.trim()] : getAllApiKeys(settings);
        if (keys.length === 0) throw new Error('Chưa có API Key.');
        for (const key of keys) {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`
          );
          if (res.ok) {
            const data = await res.json();
            const models = (data.models || [])
              .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
              .map((m) => m.name.replace(/^models\//, ''))
              .filter((id) => id.includes('gemini'));
            return { models };
          }
        }
        throw new Error('Không lấy được danh sách model từ các API Key hiện có.');
      }

      case 'GET_STORAGE_STATS': {
        const all = await chrome.storage.local.get(null);
        let imgCount = 0;
        let ctxCount = 0;
        for (const k of Object.keys(all)) {
          if (k.startsWith(PREFIX_IMG)) imgCount++;
          if (k.startsWith(PREFIX_CTX)) ctxCount++;
        }
        const vocabCount = Array.isArray(all[KEY_VOCAB]) ? all[KEY_VOCAB].length : 0;
        return { imgCount, ctxCount, vocabCount };
      }

      case 'EXPORT_ALL_CACHE': {
        const all = await chrome.storage.local.get(null);
        const exported = {};
        for (const [k, v] of Object.entries(all)) {
          if (k.startsWith(PREFIX_IMG) || k.startsWith(PREFIX_CTX) || k === KEY_VOCAB) {
            exported[k] = v;
          }
        }
        return { data: exported };
      }

      case 'IMPORT_ALL_CACHE': {
        if (msg.data && typeof msg.data === 'object') await chrome.storage.local.set(msg.data);
        return { ok: true };
      }

      case 'CLEAR_ALL_CACHE': {
        const all = await chrome.storage.local.get(null);
        const toRemove = Object.keys(all).filter((k) => k.startsWith(PREFIX_IMG) || k.startsWith(PREFIX_CTX));
        if (toRemove.length > 0) await chrome.storage.local.remove(toRemove);
        return { removed: toRemove.length };
      }

      default:
        return { error: 'Unknown message type' };
    }
  })()
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));

  return true;
});
