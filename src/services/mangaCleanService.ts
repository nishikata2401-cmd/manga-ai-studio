import { AppSettings, TextBlock } from '../types/manga';
import { getAllApiKeys, maskApiKey } from './geminiService';
import { fitShapedDialogue } from '../utils/lettering';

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

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Thuật toán dò tìm ruột bóng thoại hữu cơ (từ imaging.js của Afang tool):
 * Nhận diện chính xác phần lòng trong bóng thoại (trắng >= 195 hoặc đen <= 58)
 * và lấp sạch các lỗ chữ bên trong mà TUYỆT ĐỐI KHÔNG chạm vào đường viền đen vẽ tay của bóng thoại!
 */
function detectBalloonInterior(
  rgba: Uint8ClampedArray,
  cols: number,
  rows: number,
  anchorX: number,
  anchorY: number
): { mask: Uint8Array; isDark: boolean; bgColor: [number, number, number]; center: { cx: number; cy: number; w: number; h: number } } | null {
  const n = cols * rows;
  const light = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const k = i * 4;
    light[i] = Math.round(rgba[k] * 0.299 + rgba[k + 1] * 0.587 + rgba[k + 2] * 0.114);
  }

  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);

  function flood(start: number, allows: (idx: number) => boolean, mark: Uint8Array): number {
    let head = 0;
    let tail = 1;
    queue[0] = start;
    mark[start] = 1;
    const visit = (idx: number) => {
      if (!mark[idx] && allows(idx)) {
        mark[idx] = 1;
        queue[tail++] = idx;
      }
    };
    while (head < tail) {
      const i = queue[head++];
      const x = i % cols;
      if (x > 0) visit(i - 1);
      if (x + 1 < cols) visit(i + 1);
      if (i >= cols) visit(i - cols);
      if (i + cols < n) visit(i + cols);
    }
    return tail;
  }

  let bestMask: Uint8Array | null = null;
  let bestScore = Infinity;
  let bestIsDark = false;

  for (let start = 0; start < n; start++) {
    if (seen[start] || (light[start] > 58 && light[start] < 195)) continue;
    const isWhite = light[start] >= 195;
    const size = flood(start, (i) => (isWhite ? light[i] >= 195 : light[i] <= 58), seen);
    if (size < Math.max(16, n * 0.04)) continue;

    let left = cols, right = 0, top = rows, bottom = 0, inside = Infinity;
    for (let j = 0; j < size; j++) {
      const i = queue[j];
      const x = i % cols;
      const y = Math.floor(i / cols);
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      const d = (x + 0.5 - anchorX) ** 2 + (y + 0.5 - anchorY) ** 2;
      if (d < inside) inside = d;
    }

    // Bóng thoại phải khép kín trong khung đệm và ôm chứa tâm câu thoại
    if (
      left === 0 || top === 0 || right === cols - 1 || bottom === rows - 1 ||
      anchorX < left || anchorX > right + 1 || anchorY < top || anchorY > bottom + 1 ||
      size < 0.3 * (right - left + 1) * (bottom - top + 1) ||
      inside > (Math.min(cols, rows) * 0.22) ** 2
    ) {
      continue;
    }

    const score = inside + ((left + right + 1) / 2 - anchorX) ** 2 + ((top + bottom + 1) / 2 - anchorY) ** 2;
    if (score < bestScore) {
      bestScore = score;
      bestIsDark = !isWhite;
      bestMask = new Uint8Array(n);
      for (let j = 0; j < size; j++) bestMask[queue[j]] = 1;
    }
  }

  if (!bestMask) return null;

  // Lấp toàn bộ các lỗ chữ kín bên trong bóng thoại (đảo ngược vùng bên ngoài)
  const exterior = new Uint8Array(n);
  flood(0, (i) => !bestMask![i], exterior);
  const filled = new Uint8Array(n);
  let sumR = 0, sumG = 0, sumB = 0, bgCount = 0;
  let sumX = 0, sumY = 0, totalCount = 0;
  let minX = cols, maxX = 0, minY = rows, maxY = 0;

  for (let i = 0; i < n; i++) {
    if (!exterior[i]) {
      filled[i] = 1;
      const x = i % cols;
      const y = Math.floor(i / cols);
      sumX += x + 0.5;
      sumY += y + 0.5;
      totalCount++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      // Lấy màu nền chính xác từ các pixel nền (không tính nét chữ)
      if (bestMask[i]) {
        const k = i * 4;
        sumR += rgba[k];
        sumG += rgba[k + 1];
        sumB += rgba[k + 2];
        bgCount++;
      }
    }
  }

  if (totalCount < 10) return null;

  // Co nhẹ 1px vào trong (erode) để bảo vệ tuyệt đối viền đen của bóng thoại không bị dính răng cưa!
  const safeMask = new Uint8Array(n);
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      const i = y * cols + x;
      if (filled[i] && filled[i - 1] && filled[i + 1] && filled[i - cols] && filled[i + cols]) {
        safeMask[i] = 1;
      }
    }
  }

  const bgColor: [number, number, number] =
    bgCount > 0
      ? [Math.round(sumR / bgCount), Math.round(sumG / bgCount), Math.round(sumB / bgCount)]
      : bestIsDark
        ? [18, 18, 18]
        : [255, 255, 255];

  return {
    mask: safeMask,
    isDark: bestIsDark,
    bgColor,
    center: {
      cx: sumX / totalCount,
      cy: sumY / totalCount,
      w: Math.max(8, maxX - minX + 1),
      h: Math.max(8, maxY - minY + 1),
    },
  };
}

/**
 * Kiểm tra nền đơn sắc (cảm hứng từ solid-fill.js) trên viền ô thoại khi bóng thoại bị hở viền
 */
function sampleSolidRimBackground(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  imgW: number,
  imgH: number
): { isSolid: boolean; color: [number, number, number]; isDark: boolean } {
  const sx = Math.max(0, Math.floor(x));
  const sy = Math.max(0, Math.floor(y));
  const sw = Math.min(imgW - sx, Math.ceil(w));
  const sh = Math.min(imgH - sy, Math.ceil(h));
  if (sw < 4 || sh < 4) return { isSolid: false, color: [255, 255, 255], isDark: false };

  const data = ctx.getImageData(sx, sy, sw, sh).data;
  const buckets = new Map<number, { r: number; g: number; b: number; count: number }>();
  const rimPixels: Array<[number, number, number]> = [];

  const pushAt = (px: number, py: number) => {
    const k = (py * sw + px) * 4;
    const r = data[k], g = data[k + 1], b = data[k + 2];
    rimPixels.push([r, g, b]);
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const cur = buckets.get(key) || { r: 0, g: 0, b: 0, count: 0 };
    cur.r += r; cur.g += g; cur.b += b; cur.count++;
    buckets.set(key, cur);
  };

  for (let px = 0; px < sw; px += 2) { pushAt(px, 0); pushAt(px, sh - 1); }
  for (let py = 0; py < sh; py += 2) { pushAt(0, py); pushAt(sw - 1, py); }

  let best: { r: number; g: number; b: number; count: number } | undefined;
  for (const b of buckets.values()) if (!best || b.count > best.count) best = b;
  if (!best || rimPixels.length === 0) return { isSolid: false, color: [255, 255, 255], isDark: false };

  const avgR = best.r / best.count;
  const avgG = best.g / best.count;
  const avgB = best.b / best.count;

  const matching = rimPixels.filter(
    ([r, g, b]) => Math.abs(r - avgR) <= 18 && Math.abs(g - avgG) <= 18 && Math.abs(b - avgB) <= 18
  ).length;

  const ratio = matching / rimPixels.length;
  const luma = avgR * 0.299 + avgG * 0.587 + avgB * 0.114;
  return {
    isSolid: ratio >= 0.72,
    color: [Math.round(avgR), Math.round(avgG), Math.round(avgB)],
    isDark: luma < 110,
  };
}

/**
 * Thử xóa thoại nền đơn sắc (giữ nguyên 100% viền bóng thoại).
 * Trả về true nếu xóa sạch được mà không cần tốn AI Redraw!
 */
function tryCleanSolidBubble(
  ctx: CanvasRenderingContext2D,
  block: TextBlock,
  imgW: number,
  imgH: number
): { cleaned: boolean; isDark: boolean; center?: { xNorm: number; yNorm: number; wNorm: number; hNorm: number } } {
  const [ymin, xmin, ymax, xmax] = block.box;
  const bx = (xmin / 1000) * imgW;
  const by = (ymin / 1000) * imgH;
  const bw = Math.max(16, ((xmax - xmin) / 1000) * imgW);
  const bh = Math.max(16, ((ymax - ymin) / 1000) * imgH);

  // Nếu OCR đã gắn nhãn rõ ràng là chữ viết trên nền tranh ('bg') -> để Gemini AI Redraw xử lý!
  if (block.shape === 'bg' || block.isBackgroundText) {
    return { cleaned: false, isDark: false };
  }

  // Bước 1: Dò lòng bóng thoại hữu cơ bằng balloonInterior (chính xác từng đường cong viền!)
  const pad = Math.round(Math.max(bw, bh) * 0.45);
  const fx = Math.max(0, Math.floor(bx - pad));
  const fy = Math.max(0, Math.floor(by - pad));
  const fw = Math.min(imgW - fx, Math.ceil(bw + pad * 2));
  const fh = Math.min(imgH - fy, Math.ceil(bh + pad * 2));

  const sampleScale = Math.min(1, 220 / Math.max(fw, fh));
  const cols = Math.max(12, Math.round(fw * sampleScale));
  const rows = Math.max(12, Math.round(fh * sampleScale));

  const tmp = document.createElement('canvas');
  tmp.width = cols;
  tmp.height = rows;
  const tctx = tmp.getContext('2d')!;
  tctx.drawImage(ctx.canvas, fx, fy, fw, fh, 0, 0, cols, rows);
  const sampleData = tctx.getImageData(0, 0, cols, rows).data;

  const anchorX = ((bx + bw / 2 - fx) / fw) * cols;
  const anchorY = ((by + bh / 2 - fy) / fh) * rows;

  const interior = detectBalloonInterior(sampleData, cols, rows, anchorX, anchorY);
  if (interior) {
    // Vẽ đúng hình dạng ruột bóng thoại bằng màu nền thật -> KHÔNG CHẠM VIỀN ĐEN!
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = cols;
    maskCanvas.height = rows;
    const mctx = maskCanvas.getContext('2d')!;
    const outImg = mctx.createImageData(cols, rows);
    const [r, g, b] = interior.bgColor;
    for (let i = 0; i < interior.mask.length; i++) {
      if (interior.mask[i]) {
        const k = i * 4;
        outImg.data[k] = r;
        outImg.data[k + 1] = g;
        outImg.data[k + 2] = b;
        outImg.data[k + 3] = 255;
      }
    }
    mctx.putImageData(outImg, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(maskCanvas, 0, 0, cols, rows, fx, fy, fw, fh);
    ctx.restore();

    return {
      cleaned: true,
      isDark: interior.isDark,
      center: {
        xNorm: ((fx + (interior.center.cx / cols) * fw) / imgW) * 1000,
        yNorm: ((fy + (interior.center.cy / rows) * fh) / imgH) * 1000,
        wNorm: (((interior.center.w / cols) * fw) / imgW) * 1000,
        hNorm: (((interior.center.h / rows) * fh) / imgH) * 1000,
      },
    };
  }

  // Bước 2: Dự phòng nếu bóng thoại bị cắt hở ở mép trang nhưng nền bên trong vẫn đồng nhất 1 màu
  const rim = sampleSolidRimBackground(ctx, bx, by, bw, bh, imgW, imgH);
  if (rim.isSolid) {
    ctx.save();
    ctx.fillStyle = rgbToHex(rim.color[0], rim.color[1], rim.color[2]);
    ctx.beginPath();
    if (block.shape === 'rect') {
      ctx.roundRect(bx + 2, by + 2, Math.max(4, bw - 4), Math.max(4, bh - 4), 4);
    } else {
      ctx.ellipse(bx + bw / 2, by + bh / 2, Math.max(4, bw * 0.46), Math.max(4, bh * 0.46), 0, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.restore();
    return { cleaned: true, isDark: rim.isDark };
  }

  return { cleaned: false, isDark: false };
}

/**
 * Gọi Gemini Image Editing API (Nano Banana 3 / 2.1 / 3.1 Flash Image) để Redraw vùng chữ trên nền tranh
 * Dùng chung cơ chế Đa API Key Auto-Failover!
 */
async function callGeminiImageRedraw(
  cropBase64: string,
  maskBase64: string,
  settings: AppSettings,
  onKeySwitched?: (newIdx: number, total: number, masked: string) => void
): Promise<string> {
  const keys = getAllApiKeys(settings);
  if (keys.length === 0) throw new Error('Chưa có Gemini API Key để chạy AI Redraw.');

  const model = (settings.redrawModel || 'gemini-nano-banana-3').trim();
  const isNano3 = model.includes('nano-banana-3');
  const startIdx = ((settings.activeApiKeyIndex || 0) % keys.length + keys.length) % keys.length;

  const prompt =
    'Remove ALL text, Japanese/Chinese/Korean/English lettering, furigana, and sound effects inside the masked/target text area of this manga panel. Seamlessly redraw and reconstruct the original manga artwork, screentones, hair, clothing, background lines, and shading behind the removed text so it looks 100% hand-drawn by the original manga artist. Do NOT alter anything outside the text area. Do NOT add any new text.';

  const errors: string[] = [];

  for (let attempt = 0; attempt < keys.length; attempt++) {
    const idx = (startIdx + attempt) % keys.length;
    const apiKey = keys[idx];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const makeBody = (useHardMask: boolean, useOffSafety: boolean) => {
      const parts: Array<Record<string, unknown>> = useHardMask
        ? [
            { text: prompt },
            {
              inline_data: { mime_type: 'image/png', data: cropBase64 },
              image_metadata: { reference_type: 'BASE_IMAGE' },
            },
            {
              inline_data: { mime_type: 'image/png', data: maskBase64 },
              image_metadata: { reference_type: 'MASK' },
            },
          ]
        : [
            { text: prompt },
            { inline_data: { mime_type: 'image/png', data: cropBase64 } },
          ];

      return {
        contents: [{ parts }],
        safetySettings: useOffSafety ? SAFETY_OFF : SAFETY_BLOCK_NONE,
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
          temperature: 0.2,
        },
      };
    };

    let res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeBody(isNano3, true)),
    });

    // Fallback nếu model không hỗ trợ hard binary mask hoặc OFF safety
    if (res.status === 400) {
      const t = await res.text();
      if (/API_KEY_INVALID/i.test(t)) {
        errors.push(`Key #${idx + 1}: Không hợp lệ`);
        continue;
      }
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(makeBody(false, false)),
      });
    }

    if (!res.ok) {
      const errText = await res.text();
      if ([401, 403, 429, 500, 503].includes(res.status)) {
        errors.push(`Key #${idx + 1} (${maskApiKey(apiKey)}): HTTP ${res.status}`);
        continue;
      }
      throw new Error(`Lỗi Gemini Redraw (${res.status}): ${errText.slice(0, 220)}`);
    }

    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const imgPart = parts.find(
      (p: { inlineData?: { data?: string }; inline_data?: { data?: string } }) =>
        p.inlineData?.data || p.inline_data?.data
    );
    const inline = imgPart?.inlineData || imgPart?.inline_data;

    if (!inline?.data) {
      const reason = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason || 'NO_IMAGE';
      throw new Error(`Model ${model} không trả về ảnh Redraw (${reason}). Thử đổi model ảnh khác trong Cài đặt.`);
    }

    if (attempt > 0) onKeySwitched?.(idx, keys.length, maskApiKey(apiKey));
    return `data:${inline.mimeType || inline.mime_type || 'image/png'};base64,${inline.data}`;
  }

  throw new Error(`Tất cả ${keys.length} Key đều lỗi khi Redraw: ${errors.join(' | ')}`);
}

/**
 * Cắt vùng đệm (Padded Context Crop) quanh các khối thoại nền -> Gọi Gemini Redraw -> Ghép ngược bằng Mặt nạ mờ viền!
 * Đảm bảo 99% trang truyện giữ nguyên độ nét gốc 100%, chỉ phần chữ trên nền được vẽ lại!
 */
async function redrawBlocksWithFeatheredMask(
  pageCanvas: HTMLCanvasElement,
  blocks: TextBlock[],
  settings: AppSettings,
  onKeySwitched?: (newIdx: number, total: number, masked: string) => void
): Promise<void> {
  if (blocks.length === 0) return;
  const imgW = pageCanvas.width;
  const imgH = pageCanvas.height;
  const ctx = pageCanvas.getContext('2d')!;

  // Tính hộp bao gom toàn bộ các vùng chữ nền cần redraw
  let minX = imgW, minY = imgH, maxX = 0, maxY = 0;
  const rects = blocks.map((b) => {
    const [ymin, xmin, ymax, xmax] = b.box;
    const x = Math.max(0, Math.floor((xmin / 1000) * imgW) - 4);
    const y = Math.max(0, Math.floor((ymin / 1000) * imgH) - 4);
    const w = Math.min(imgW - x, Math.ceil(((xmax - xmin) / 1000) * imgW) + 8);
    const h = Math.min(imgH - y, Math.ceil(((ymax - ymin) / 1000) * imgH) + 8);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x + w > maxX) maxX = x + w;
    if (y + h > maxY) maxY = y + h;
    return { x, y, w, h };
  });

  // Thêm vùng đệm ngữ cảnh (giống Afang tool) để AI nhìn thấy nét vẽ xung quanh
  const span = Math.max(maxX - minX, maxY - minY);
  const pad = Math.min(220, Math.max(48, Math.round(span * 0.28)));
  const cx = Math.max(0, minX - pad);
  const cy = Math.max(0, minY - pad);
  const cw = Math.min(imgW - cx, maxX - minX + pad * 2);
  const ch = Math.min(imgH - cy, maxY - minY + pad * 2);

  // Giới hạn kích thước gửi lên API tối đa 1024px để cực nhanh
  const scale = Math.max(cw, ch) > 1024 ? 1024 / Math.max(cw, ch) : 1;
  const sendW = Math.max(32, Math.round(cw * scale));
  const sendH = Math.max(32, Math.round(ch * scale));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = sendW;
  cropCanvas.height = sendH;
  cropCanvas.getContext('2d')!.drawImage(pageCanvas, cx, cy, cw, ch, 0, 0, sendW, sendH);
  const cropBase64 = cropCanvas.toDataURL('image/png').split(',')[1] || '';

  // Tạo ảnh Binary Mask (nền đen, vùng chữ cần xóa & vẽ lại tô trắng)
  const maskSendCanvas = document.createElement('canvas');
  maskSendCanvas.width = sendW;
  maskSendCanvas.height = sendH;
  const mctx = maskSendCanvas.getContext('2d')!;
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, sendW, sendH);
  mctx.fillStyle = '#ffffff';
  for (const r of rects) {
    mctx.beginPath();
    mctx.roundRect((r.x - cx) * scale, (r.y - cy) * scale, r.w * scale, r.h * scale, 6);
    mctx.fill();
  }
  const maskBase64 = maskSendCanvas.toDataURL('image/png').split(',')[1] || '';

  const redrawnDataUrl = await callGeminiImageRedraw(cropBase64, maskBase64, settings, onKeySwitched);
  const redrawnImg = await loadImage(redrawnDataUrl);

  // Ghép ngược CHỈ VÙNG MẶT NẠ MỜ VIỀN lên trang gốc -> phần còn lại của trang truyện sắc nét 100%!
  const patchCanvas = document.createElement('canvas');
  patchCanvas.width = cw;
  patchCanvas.height = ch;
  const pctx = patchCanvas.getContext('2d')!;
  pctx.drawImage(redrawnImg, 0, 0, cw, ch);

  // Tạo mặt nạ alpha làm mềm viền 4px
  const alphaMask = document.createElement('canvas');
  alphaMask.width = cw;
  alphaMask.height = ch;
  const actx = alphaMask.getContext('2d')!;
  actx.filter = 'blur(3.5px)';
  actx.fillStyle = '#ffffff';
  for (const r of rects) {
    actx.beginPath();
    actx.roundRect(r.x - cx, r.y - cy, r.w, r.h, 8);
    actx.fill();
  }

  pctx.globalCompositeOperation = 'destination-in';
  pctx.drawImage(alphaMask, 0, 0);

  ctx.drawImage(patchCanvas, cx, cy);
}

/**
 * Quy trình hoàn chỉnh cho 1 trang:
 * 1. Xóa thoại trong ô nền đơn sắc không chạm viền bóng thoại (0ms, 0 API)
 * 2. Gọi Gemini Redraw vẽ lại các vùng chữ nằm trên nền tranh (ghép mặt nạ mờ viền)
 * 3. Tự tính tâm quang học + cỡ chữ dàn hình bầu dục/thoi/khối cho từng câu dịch!
 */
export async function cleanAndPrepareTypesetPage(
  originalDataUrl: string,
  blocks: TextBlock[],
  settings: AppSettings,
  onProgress?: (msg: string) => void,
  onKeySwitched?: (newIdx: number, total: number, masked: string) => void
): Promise<{ cleanedDataUrl: string; updatedBlocks: TextBlock[]; solidCount: number; redrawCount: number; warning?: string }> {
  const img = await loadImage(originalDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);

  const imgW = canvas.width;
  const imgH = canvas.height;
  const bgBlocksToRedraw: TextBlock[] = [];
  let solidCount = 0;

  onProgress?.('Đang dò bóng thoại & xóa thoại nền đơn sắc (giữ nguyên viền)...');

  const preparedBlocks: TextBlock[] = blocks.map((b) => {
    const res = tryCleanSolidBubble(ctx, b, imgW, imgH);
    const defaultFont = b.fontFamily || settings.defaultTypesetFont || 'Patrick Hand';
    const isBg = !res.cleaned;
    if (isBg) bgBlocksToRedraw.push(b);
    else solidCount++;

    const [ymin, xmin, ymax, xmax] = b.box;
    const boxW = res.center ? (res.center.wNorm / 1000) * imgW : ((xmax - xmin) / 1000) * imgW;
    const boxH = res.center ? (res.center.hNorm / 1000) * imgH : ((ymax - ymin) / 1000) * imgH;
    const shape = b.textShape || (b.shape === 'rect' ? 'block' : 'ellipse');
    const fitted = fitShapedDialogue(b.translatedText, boxW, boxH, shape, defaultFont, isBg ? 'bold' : 'normal', b.lineHeight || 1.18);

    return {
      ...b,
      isBackgroundText: isBg,
      typesetCenter: res.center || b.typesetCenter,
      textShape: shape,
      fontFamily: defaultFont,
      fontSize: b.fontSize || fitted.fontSize,
      textColor: b.textColor || (res.isDark ? '#ffffff' : '#111111'),
      strokeColor: b.strokeColor || (isBg ? '#ffffff' : 'transparent'),
      strokeWidth: b.strokeWidth ?? (isBg ? 3.5 : 0),
      fontWeight: b.fontWeight || (isBg ? 'bold' : 'normal'),
      fontStyle: b.fontStyle || 'normal',
      lineHeight: b.lineHeight || 1.18,
    };
  });

  let warning: string | undefined;
  let redrawCount = 0;

  if (bgBlocksToRedraw.length > 0) {
    onProgress?.(`Đang dùng Gemini Redraw (${settings.redrawModel}) xóa & vẽ lại ${bgBlocksToRedraw.length} thoại trên nền tranh...`);
    try {
      await redrawBlocksWithFeatheredMask(canvas, bgBlocksToRedraw, settings, onKeySwitched);
      redrawCount = bgBlocksToRedraw.length;
    } catch (err) {
      warning = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    cleanedDataUrl: canvas.toDataURL('image/png'),
    updatedBlocks: preparedBlocks,
    solidCount,
    redrawCount,
    warning,
  };
}

/** Chạy AI Redraw lại riêng lẻ cho 1 ô thoại bất kỳ theo yêu cầu người dùng */
export async function redrawSingleBlock(
  currentBaseDataUrl: string,
  block: TextBlock,
  settings: AppSettings,
  onKeySwitched?: (newIdx: number, total: number, masked: string) => void
): Promise<string> {
  const img = await loadImage(currentBaseDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);

  await redrawBlocksWithFeatheredMask(canvas, [block], settings, onKeySwitched);
  return canvas.toDataURL('image/png');
}
