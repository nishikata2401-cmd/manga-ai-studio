import { AppSettings, TextBlock } from '../types/manga';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mime = header.match(/:(.*?);/)?.[1] || 'image/png';
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

/**
 * Lấy màu nền trung vị dọc theo viền của ô thoại để xóa sạch khớp màu giấy/bong bóng
 */
function sampleBorderColor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  canvasW: number,
  canvasH: number
): string {
  const pad = 2;
  const sx = Math.max(0, Math.floor(x - pad));
  const sy = Math.max(0, Math.floor(y - pad));
  const sw = Math.min(canvasW - sx, Math.ceil(w + pad * 2));
  const sh = Math.min(canvasH - sy, Math.ceil(h + pad * 2));

  if (sw <= 2 || sh <= 2) return '#FFFFFF';
  const imgData = ctx.getImageData(sx, sy, sw, sh).data;

  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  const pushPixel = (px: number, py: number) => {
    const i = (py * sw + px) * 4;
    rs.push(imgData[i]);
    gs.push(imgData[i + 1]);
    bs.push(imgData[i + 2]);
  };

  for (let px = 0; px < sw; px += 2) {
    pushPixel(px, 0);
    pushPixel(px, sh - 1);
  }
  for (let py = 0; py < sh; py += 2) {
    pushPixel(0, py);
    pushPixel(sw - 1, py);
  }

  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);

  const mid = Math.floor(rs.length / 2);
  return `rgb(${rs[mid] ?? 255}, ${gs[mid] ?? 255}, ${bs[mid] ?? 255})`;
}

/**
 * Xóa các ô thoại nền phẳng cực nhanh bằng thuật toán tô viền bo tròn khớp màu nền
 */
function cleanBubbleLocally(ctx: CanvasRenderingContext2D, block: TextBlock, w: number, h: number) {
  const { x, y, width, height } = block.box;
  const fill = sampleBorderColor(ctx, x, y, width, height, w, h);

  ctx.save();
  ctx.fillStyle = fill;
  const radius = Math.min(width, height) * 0.22;
  ctx.beginPath();
  ctx.roundRect(x - 2, y - 2, width + 4, height + 4, radius);
  ctx.fill();
  ctx.restore();
}

/**
 * Dự phòng xóa chữ trên nền phức tạp khi người dùng CHƯA kết nối Google Colab LaMa AI
 */
function fallbackSoftInpaint(ctx: CanvasRenderingContext2D, block: TextBlock, w: number, h: number) {
  const { x, y, width, height } = block.box;
  const fill = sampleBorderColor(ctx, x, y, width, height, w, h);

  ctx.save();
  ctx.filter = 'blur(4px)';
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x - 3, y - 3, width + 6, height + 6, 8);
  ctx.fill();
  ctx.restore();
}

/**
 * Gọi Google Colab chạy model LaMa AI Inpainting vẽ lại nền tranh
 */
async function callColabLamaInpaint(
  imageDataUrl: string,
  blocksToInpaint: TextBlock[],
  imgWidth: number,
  imgHeight: number,
  colabUrl: string
): Promise<string> {
  // Tạo ảnh Mask (nền đen, vùng cần AI vẽ lại tô trắng)
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = imgWidth;
  maskCanvas.height = imgHeight;
  const mctx = maskCanvas.getContext('2d')!;
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, imgWidth, imgHeight);

  mctx.fillStyle = '#FFFFFF';
  for (const b of blocksToInpaint) {
    const pad = 6;
    mctx.fillRect(
      Math.max(0, b.box.x - pad),
      Math.max(0, b.box.y - pad),
      b.box.width + pad * 2,
      b.box.height + pad * 2
    );
  }

  const maskDataUrl = maskCanvas.toDataURL('image/png');
  const formData = new FormData();
  formData.append('image', dataUrlToBlob(imageDataUrl), 'page.png');
  formData.append('mask', dataUrlToBlob(maskDataUrl), 'mask.png');

  const baseUrl = colabUrl.replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/api/inpaint`, {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    throw new Error(`Colab AI lỗi (${res.status}). Đang chuyển sang chế độ xóa dự phòng.`);
  }

  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Quy trình xóa thoại tổng hợp cho cả trang
 */
export async function cleanMangaPage(
  originalDataUrl: string,
  blocks: TextBlock[],
  settings: AppSettings
): Promise<{ cleanedDataUrl: string; usedColabAI: boolean; warning?: string }> {
  const img = await loadImage(originalDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);

  if (blocks.length === 0) {
    return { cleanedDataUrl: originalDataUrl, usedColabAI: false };
  }

  const bubbleBlocks = blocks.filter((b) => !b.isBackgroundText);
  const bgBlocks = blocks.filter((b) => b.isBackgroundText);

  // Bước 1: Xóa tức thời toàn bộ bóng thoại đơn sắc
  for (const b of bubbleBlocks) {
    cleanBubbleLocally(ctx, b, canvas.width, canvas.height);
  }

  let currentDataUrl = canvas.toDataURL('image/png');
  let usedColabAI = false;
  let warning: string | undefined;

  // Bước 2: Xử lý các chữ nằm đè lên nền tranh bằng LaMa AI (Colab)
  if (bgBlocks.length > 0) {
    if (settings.colabUrl.trim() && settings.autoInpaintBgWithColab) {
      try {
        currentDataUrl = await callColabLamaInpaint(
          currentDataUrl,
          bgBlocks,
          canvas.width,
          canvas.height,
          settings.colabUrl.trim()
        );
        usedColabAI = true;
      } catch (err) {
        warning = err instanceof Error ? err.message : 'Không kết nối được Colab AI.';
        for (const b of bgBlocks) {
          fallbackSoftInpaint(ctx, b, canvas.width, canvas.height);
        }
        currentDataUrl = canvas.toDataURL('image/png');
      }
    } else {
      for (const b of bgBlocks) {
        fallbackSoftInpaint(ctx, b, canvas.width, canvas.height);
      }
      currentDataUrl = canvas.toDataURL('image/png');
    }
  }

  return { cleanedDataUrl: currentDataUrl, usedColabAI, warning };
}
