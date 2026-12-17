import { AppSettings, TextBlock } from '../types/manga';
import { getAllApiKeys, maskApiKey } from './geminiService';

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

export interface DetectedBubbleRegion {
  blockId: string;
  labelIndex: number;
  selected: boolean;
  isDark: boolean;
  bgColor: [number, number, number];
  /** Vùng lấy mẫu trên tọa độ pixel ảnh gốc */
  fx: number;
  fy: number;
  fw: number;
  fh: number;
  cols: number;
  rows: number;
  /** Mask gốc toàn bộ ruột bóng thoại (chưa co né viền) */
  rawMask: Uint8Array | null;
  /** Vùng dự phòng khi bóng thoại bị cắt hở ở mép trang */
  fallbackRect?: { x: number; y: number; w: number; h: number; isRect: boolean };
  center?: { xNorm: number; yNorm: number; wNorm: number; hNorm: number };
}

export type CustomRedrawSelection =
  | { mode: 'rect'; rect: { x: number; y: number; w: number; h: number } }
  | { mode: 'lasso'; points: Array<{ x: number; y: number }> };

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b]
    .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * Co (erode) mask vào bên trong theo bán kính để NÉ VIỀN ĐEN BÓNG THOẠI an toàn
 */
export function erodeMask(mask: Uint8Array, cols: number, rows: number, radius: number): Uint8Array {
  if (radius <= 0) return mask;
  let cur = mask;
  const steps = Math.max(1, Math.min(12, Math.round(radius)));
  for (let s = 0; s < steps; s++) {
    const next = new Uint8Array(cols * rows);
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        const i = y * cols + x;
        if (cur[i] && cur[i - 1] && cur[i + 1] && cur[i - cols] && cur[i + cols]) {
          next[i] = 1;
        }
      }
    }
    cur = next;
  }
  return cur;
}

/**
 * Dò tìm ruột bóng thoại hữu cơ (từ Afang tool)
 */
function detectBalloonInteriorRaw(
  rgba: Uint8ClampedArray,
  cols: number,
  rows: number,
  anchorX: number,
  anchorY: number
): {
  rawMask: Uint8Array;
  isDark: boolean;
  bgColor: [number, number, number];
  center: { cx: number; cy: number; w: number; h: number };
} | null {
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
    if (size < Math.max(16, n * 0.035)) continue;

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

    if (
      left === 0 || top === 0 || right === cols - 1 || bottom === rows - 1 ||
      anchorX < left || anchorX > right + 1 || anchorY < top || anchorY > bottom + 1 ||
      size < 0.28 * (right - left + 1) * (bottom - top + 1) ||
      inside > (Math.min(cols, rows) * 0.24) ** 2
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

  const bgColor: [number, number, number] =
    bgCount > 0
      ? [Math.round(sumR / bgCount), Math.round(sumG / bgCount), Math.round(sumB / bgCount)]
      : bestIsDark
        ? [18, 18, 18]
        : [255, 255, 255];

  return {
    rawMask: filled,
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
  const luma = avgR * 0.299 + avgG * 0.587 + avgB * 0.114;

  return {
    isSolid: matching / rimPixels.length >= 0.7,
    color: [Math.round(avgR), Math.round(avgG), Math.round(avgB)],
    isDark: luma < 110,
  };
}

/**
 * BƯỚC XÁC ĐỊNH Ô THOẠI (KHÔNG XÓA NGAY):
 * Trả về danh sách các vùng ô thoại đã nhận diện được (né viền) để hiển thị xem trước cho người dùng duyệt!
 */
export async function detectBubbleRegionsForPreview(
  baseDataUrl: string,
  blocks: TextBlock[]
): Promise<DetectedBubbleRegion[]> {
  const img = await loadImage(baseDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);

  const imgW = canvas.width;
  const imgH = canvas.height;
  const results: DetectedBubbleRegion[] = [];

  blocks.forEach((b, idx) => {
    // Bỏ qua chữ nằm trên nền tranh ('bg') vì vùng đó nên dùng công cụ Redraw vẽ tay/chữ nhật
    if (b.shape === 'bg') return;

    const [ymin, xmin, ymax, xmax] = b.box;
    const bx = (xmin / 1000) * imgW;
    const by = (ymin / 1000) * imgH;
    const bw = Math.max(16, ((xmax - xmin) / 1000) * imgW);
    const bh = Math.max(16, ((ymax - ymin) / 1000) * imgH);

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
    tctx.drawImage(canvas, fx, fy, fw, fh, 0, 0, cols, rows);
    const sampleData = tctx.getImageData(0, 0, cols, rows).data;

    const anchorX = ((bx + bw / 2 - fx) / fw) * cols;
    const anchorY = ((by + bh / 2 - fy) / fh) * rows;

    const interior = detectBalloonInteriorRaw(sampleData, cols, rows, anchorX, anchorY);
    if (interior) {
      results.push({
        blockId: b.id,
        labelIndex: idx + 1,
        selected: true,
        isDark: interior.isDark,
        bgColor: interior.bgColor,
        fx,
        fy,
        fw,
        fh,
        cols,
        rows,
        rawMask: interior.rawMask,
        center: {
          xNorm: ((fx + (interior.center.cx / cols) * fw) / imgW) * 1000,
          yNorm: ((fy + (interior.center.cy / rows) * fh) / imgH) * 1000,
          wNorm: (((interior.center.w / cols) * fw) / imgW) * 1000,
          hNorm: (((interior.center.h / rows) * fh) / imgH) * 1000,
        },
      });
      return;
    }

    const rim = sampleSolidRimBackground(ctx, bx, by, bw, bh, imgW, imgH);
    if (rim.isSolid) {
      results.push({
        blockId: b.id,
        labelIndex: idx + 1,
        selected: true,
        isDark: rim.isDark,
        bgColor: rim.color,
        fx: Math.floor(bx),
        fy: Math.floor(by),
        fw: Math.ceil(bw),
        fh: Math.ceil(bh),
        cols: 1,
        rows: 1,
        rawMask: null,
        fallbackRect: { x: bx, y: by, w: bw, h: bh, isRect: b.shape === 'rect' },
      });
    }
  });

  return results;
}

/**
 * BƯỚC XÓA THOẠI SAU KHI NGƯỜI DÙNG DUYỆT:
 * Chỉ xóa đúng những ô thoại đang được tick chọn, co vào trong đúng insetPx để né sạch viền bóng thoại!
 */
export async function applyApprovedBubbleClean(
  baseDataUrl: string,
  regions: DetectedBubbleRegion[],
  insetPx: number
): Promise<string> {
  const img = await loadImage(baseDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);

  for (const r of regions) {
    if (!r.selected) continue;
    const [cr, cg, cb] = r.bgColor;

    if (r.rawMask) {
      const sampleScale = r.cols / Math.max(1, r.fw);
      const erodeSteps = Math.max(1, Math.round(insetPx * sampleScale));
      const safeMask = erodeMask(r.rawMask, r.cols, r.rows, erodeSteps);

      const mc = document.createElement('canvas');
      mc.width = r.cols;
      mc.height = r.rows;
      const mctx = mc.getContext('2d')!;
      const out = mctx.createImageData(r.cols, r.rows);
      for (let i = 0; i < safeMask.length; i++) {
        if (safeMask[i]) {
          const k = i * 4;
          out.data[k] = cr;
          out.data[k + 1] = cg;
          out.data[k + 2] = cb;
          out.data[k + 3] = 255;
        }
      }
      mctx.putImageData(out, 0, 0);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(mc, 0, 0, r.cols, r.rows, r.fx, r.fy, r.fw, r.fh);
      ctx.restore();
    } else if (r.fallbackRect) {
      const fb = r.fallbackRect;
      const pad = Math.max(2, insetPx);
      ctx.save();
      ctx.fillStyle = rgbToHex(cr, cg, cb);
      ctx.beginPath();
      if (fb.isRect) {
        ctx.roundRect(fb.x + pad, fb.y + pad, Math.max(4, fb.w - pad * 2), Math.max(4, fb.h - pad * 2), 4);
      } else {
        ctx.ellipse(
          fb.x + fb.w / 2,
          fb.y + fb.h / 2,
          Math.max(4, fb.w / 2 - pad),
          Math.max(4, fb.h / 2 - pad),
          0,
          0,
          Math.PI * 2
        );
      }
      ctx.fill();
      ctx.restore();
    }
  }

  return canvas.toDataURL('image/png');
}

/** Hút mã màu #RRGGBB tại 1 tọa độ pixel trên ảnh (cho công cụ Tẩy thủ công) */
export async function samplePixelHexFromImage(
  imageDataUrl: string,
  natX: number,
  natY: number
): Promise<string> {
  const img = await loadImage(imageDataUrl);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const px = Math.max(0, Math.min(c.width - 1, Math.round(natX)));
  const py = Math.max(0, Math.min(c.height - 1, Math.round(natY)));
  const d = ctx.getImageData(px, py, 1, 1).data;
  return rgbToHex(d[0], d[1], d[2]);
}

/** Gọi Gemini Image Editing API (Nano Banana 3 / 2.1 / 3.1 Flash Image) với Đa API Key Auto-Failover */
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
    'Remove ALL text, Japanese/Chinese/Korean/English lettering, furigana, and sound effects inside the masked area of this manga image. Seamlessly redraw and reconstruct the original manga artwork, screentones, lines, hair, clothing, and background behind the removed text so it looks 100% hand-drawn by the original manga artist. Preserve everything outside the mask untouched. Do NOT add any new text.';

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
 * REDRAW VÙNG TỰ CHỌN BẰNG CHUỘT (Hình chữ nhật hoặc Khoanh vùng tự do Lasso):
 * Cắt vùng đệm ngữ cảnh -> gửi Gemini Image Redraw API -> ghép ngược chỉ đúng vùng chọn (mờ viền 3.5px)!
 */
export async function redrawCustomRegion(
  baseDataUrl: string,
  selection: CustomRedrawSelection,
  settings: AppSettings,
  onKeySwitched?: (newIdx: number, total: number, masked: string) => void
): Promise<string> {
  const img = await loadImage(baseDataUrl);
  const imgW = img.naturalWidth;
  const imgH = img.naturalHeight;

  const pageCanvas = document.createElement('canvas');
  pageCanvas.width = imgW;
  pageCanvas.height = imgH;
  const ctx = pageCanvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);

  let minX = imgW, minY = imgH, maxX = 0, maxY = 0;
  if (selection.mode === 'rect') {
    minX = Math.max(0, Math.floor(selection.rect.x));
    minY = Math.max(0, Math.floor(selection.rect.y));
    maxX = Math.min(imgW, Math.ceil(selection.rect.x + selection.rect.w));
    maxY = Math.min(imgH, Math.ceil(selection.rect.y + selection.rect.h));
  } else {
    for (const pt of selection.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
    minX = Math.max(0, Math.floor(minX));
    minY = Math.max(0, Math.floor(minY));
    maxX = Math.min(imgW, Math.ceil(maxX));
    maxY = Math.min(imgH, Math.ceil(maxY));
  }

  const selW = maxX - minX;
  const selH = maxY - minY;
  if (selW < 8 || selH < 8) throw new Error('Vùng chọn quá nhỏ để Redraw.');

  // Thêm khung đệm ngữ cảnh xung quanh để AI nhìn thấy nét vẽ & screentone lân cận
  const pad = Math.min(220, Math.max(56, Math.round(Math.max(selW, selH) * 0.35)));
  const cx = Math.max(0, minX - pad);
  const cy = Math.max(0, minY - pad);
  const cw = Math.min(imgW - cx, selW + pad * 2);
  const ch = Math.min(imgH - cy, selH + pad * 2);

  const scale = Math.max(cw, ch) > 1024 ? 1024 / Math.max(cw, ch) : 1;
  const sendW = Math.max(32, Math.round(cw * scale));
  const sendH = Math.max(32, Math.round(ch * scale));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = sendW;
  cropCanvas.height = sendH;
  cropCanvas.getContext('2d')!.drawImage(pageCanvas, cx, cy, cw, ch, 0, 0, sendW, sendH);
  const cropBase64 = cropCanvas.toDataURL('image/png').split(',')[1] || '';

  const traceSelectionPath = (targetCtx: CanvasRenderingContext2D, s: number) => {
    targetCtx.beginPath();
    if (selection.mode === 'rect') {
      targetCtx.roundRect((minX - cx) * s, (minY - cy) * s, selW * s, selH * s, 6);
    } else {
      selection.points.forEach((pt, idx) => {
        const px = (pt.x - cx) * s;
        const py = (pt.y - cy) * s;
        if (idx === 0) targetCtx.moveTo(px, py);
        else targetCtx.lineTo(px, py);
      });
      targetCtx.closePath();
    }
  };

  // Tạo Binary Mask đúng hình chữ nhật hoặc đúng đường khoanh tự do
  const maskSendCanvas = document.createElement('canvas');
  maskSendCanvas.width = sendW;
  maskSendCanvas.height = sendH;
  const mctx = maskSendCanvas.getContext('2d')!;
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, sendW, sendH);
  mctx.fillStyle = '#ffffff';
  traceSelectionPath(mctx, scale);
  mctx.fill();
  const maskBase64 = maskSendCanvas.toDataURL('image/png').split(',')[1] || '';

  const redrawnDataUrl = await callGeminiImageRedraw(cropBase64, maskBase64, settings, onKeySwitched);
  const redrawnImg = await loadImage(redrawnDataUrl);

  // Ghép ngược CHỈ ĐÚNG VÙNG VỪA CHỌN (làm mềm viền 3.5px) lên ảnh gốc -> phần ngoài không đổi 1 pixel!
  const patchCanvas = document.createElement('canvas');
  patchCanvas.width = cw;
  patchCanvas.height = ch;
  const pctx = patchCanvas.getContext('2d')!;
  pctx.drawImage(redrawnImg, 0, 0, cw, ch);

  const alphaMask = document.createElement('canvas');
  alphaMask.width = cw;
  alphaMask.height = ch;
  const actx = alphaMask.getContext('2d')!;
  actx.filter = 'blur(3.5px)';
  actx.fillStyle = '#ffffff';
  traceSelectionPath(actx, 1);
  actx.fill();

  pctx.globalCompositeOperation = 'destination-in';
  pctx.drawImage(alphaMask, 0, 0);

  ctx.drawImage(patchCanvas, cx, cy);
  return pageCanvas.toDataURL('image/png');
}
