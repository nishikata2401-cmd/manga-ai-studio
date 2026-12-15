const measureCanvas = document.createElement('canvas');
const measureCtx = measureCanvas.getContext('2d')!;

function countWrappedLines(
  text: string,
  maxWidth: number,
  fontSize: number,
  fontFamily: string,
  fontWeight: string
): number {
  measureCtx.font = `${fontWeight} ${fontSize}px "${fontFamily}", sans-serif`;
  const paragraphs = text.split('\n');
  let totalLines = 0;

  for (const para of paragraphs) {
    if (!para.trim()) {
      totalLines += 1;
      continue;
    }
    const words = para.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      const metrics = measureCtx.measureText(testLine);
      if (metrics.width > maxWidth && currentLine) {
        totalLines += 1;
        currentLine = word;
      } else {
        currentLine = testLine;
      }
    }
    if (currentLine) totalLines += 1;
  }

  return Math.max(1, totalLines);
}

/**
 * Tìm fontSize lớn nhất sao cho đoạn text nằm gọn trong (boxWidth x boxHeight)
 */
export function calculateOptimalFontSize(
  text: string,
  boxWidth: number,
  boxHeight: number,
  fontFamily: string,
  fontWeight: string = 'normal',
  lineHeight: number = 1.15
): number {
  if (!text.trim()) return 18;

  const safeW = Math.max(24, boxWidth * 0.9);
  const safeH = Math.max(24, boxHeight * 0.9);

  let low = 10;
  let high = Math.min(120, Math.max(20, Math.floor(safeH * 0.75)));
  let best = low;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const lines = countWrappedLines(text, safeW, mid, fontFamily, fontWeight);
    const neededHeight = lines * mid * lineHeight;

    // Kiểm tra thêm từ dài nhất không bị tràn chiều ngang
    measureCtx.font = `${fontWeight} ${mid}px "${fontFamily}", sans-serif`;
    const longestWord = text
      .split(/\s+/)
      .reduce((a, b) => (measureCtx.measureText(a).width > measureCtx.measureText(b).width ? a : b), '');
    const wordFits = measureCtx.measureText(longestWord).width <= safeW * 1.05;

    if (neededHeight <= safeH && wordFits) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return Math.max(11, best);
}
