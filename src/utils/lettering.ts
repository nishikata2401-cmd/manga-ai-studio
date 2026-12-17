import { DialogueShape } from '../types/manga';

const measureCanvas = document.createElement('canvas');
const measureCtx = measureCanvas.getContext('2d')!;

export function preferredLines(text: string): number {
  const length = Array.from(text.trim().replace(/\s+/g, ' ')).length;
  return length <= 12 ? 1 : length < 25 ? 2 : length < 34 ? 3 : length < 42 ? 4 : 6;
}

/**
 * Thuật toán Quy hoạch động dàn dòng văn bản khớp theo đường cong Bầu dục / Hình thoi / Khối
 */
export function shapedDialogue(
  text: string,
  shape: DialogueShape,
  requested: number,
  measure: (word: string) => number
): string {
  if (!['auto', 'ellipse', 'diamond', 'block'].includes(shape) || !text.trim()) return text.trim();
  const effectiveShape = shape === 'auto' ? 'ellipse' : shape;

  const blocks = text
    .trim()
    .split(/\r\n|[\r\n]/)
    .map((paragraph) => {
      const compact =
        /^[^\s]+$/u.test(paragraph) && /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u.test(paragraph);
      const words = compact ? Array.from(paragraph) : paragraph.trim().split(/\s+/);
      const gap = compact ? 0 : measure(' ');
      const ends = [0];
      for (const word of words) ends.push(ends[ends.length - 1] + measure(word) + gap);
      return { words, gap, ends, join: compact ? '' : ' ', count: 1, width: ends[ends.length - 1] - gap };
    });

  const goal = requested || preferredLines(text);
  for (let n = blocks.length; n < goal; n++) {
    let next: (typeof blocks)[0] | undefined;
    for (const p of blocks) {
      if (p.count < p.words.length && (!next || p.width / p.count > next.width / next.count)) {
        next = p;
      }
    }
    if (!next) break;
    next.count++;
  }

  return blocks
    .map(({ words, gap, ends, join, count, width }) => {
      if (count === 1) return words.join(join);
      const weights = Array.from({ length: count }, (_, i) => {
        if (effectiveShape === 'block') return 1;
        const y = Math.abs((2 * (i + 0.5)) / count - 1);
        return effectiveShape === 'diamond' ? 1 - 0.72 * y : Math.sqrt(Math.max(0.08, 1 - y * y));
      });

      const sum = weights.reduce((a, b) => a + b, 0);
      const scale = sum / Math.max(1, width - (count - 1) * gap);

      interface State {
        end: number;
        cost: number;
        prev?: State;
        width: number;
      }

      let states: State[] = [{ end: 0, cost: 0, width: 0 }];
      let cumulative = 0;
      let nearest = 0;

      for (let line = 0; line < count; line++) {
        cumulative += weights[line] / scale + gap;
        while (
          nearest < words.length &&
          Math.abs(ends[nearest + 1] - cumulative) < Math.abs(ends[nearest] - cumulative)
        ) {
          nearest++;
        }
        const last = line === count - 1;
        const upper = words.length - (count - 1 - line);
        const center = Math.min(upper, Math.max(line + 1, nearest));
        const nextStates: State[] = [];

        const startEnd = last ? words.length : Math.max(line + 1, center - 5);
        const maxEnd = last ? words.length : Math.min(upper, center + 5);

        for (let end = startEnd; end <= maxEnd; end++) {
          let best: State | undefined;
          for (const prev of states) {
            if (prev.end >= end) continue;
            const actual = (ends[end] - ends[prev.end] - gap) * scale;
            const delta = actual - weights[line];
            const step = line ? actual - prev.width : 0;
            const targetStep = line ? weights[line] - weights[line - 1] : 0;
            const reversal =
              effectiveShape === 'ellipse' && line
                ? Math.max(0, line <= (count - 1) / 2 ? -step : step)
                : 0;
            const punctuation =
              /^[,.;:!?…。，、！？；：]/u.test(words[prev.end]) ||
              /[("“‘「『]$/u.test(words[end - 1]);

            let balance = 0;
            if (effectiveShape === 'ellipse' && line > (count - 1) / 2) {
              let mirror: State | undefined = prev;
              for (let k = line - 1; k > count - 1 - line && mirror; k--) mirror = mirror.prev;
              if (mirror) balance = actual - mirror.width;
            }

            const cost =
              prev.cost +
              delta * delta +
              0.45 * (step - targetStep) ** 2 +
              2.5 * reversal ** 2 +
              balance ** 2 +
              (punctuation ? 3 : 0);

            if (!best || cost < best.cost) best = { end, cost, prev, width: actual };
          }
          if (best) nextStates.push(best);
        }
        if (nextStates.length > 0) states = nextStates;
      }

      const bestFinal = states.reduce((a, b) => (a.cost <= b.cost ? a : b));
      const cuts: number[] = [];
      for (let s: State | undefined = bestFinal; s; s = s.prev) cuts.unshift(s.end);
      return cuts
        .slice(1)
        .map((end, i) => words.slice(cuts[i], end).join(join))
        .join('\n');
    })
    .join('\n');
}

/**
 * Tự động tìm cỡ chữ lớn nhất + dàn dòng theo hình dạng bóng thoại sao cho nằm gọn & cân đối bên trong (boxW x boxH)
 */
export function fitShapedDialogue(
  text: string,
  boxW: number,
  boxH: number,
  shape: DialogueShape,
  fontFamily: string,
  fontWeight: string = 'normal',
  lineHeight: number = 1.18
): { fontSize: number; lines: string[] } {
  const clean = text.trim();
  if (!clean) return { fontSize: 18, lines: [''] };

  const safeW = Math.max(28, boxW * 0.86);
  const safeH = Math.max(24, boxH * 0.86);

  let low = 10;
  let high = Math.min(96, Math.max(16, Math.floor(safeH * 0.65)));
  let bestSize = low;
  let bestLines = [clean];

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    measureCtx.font = `${fontWeight} ${mid}px "${fontFamily}", sans-serif`;
    const measure = (w: string) => measureCtx.measureText(w).width;

    // Ước lượng số dòng phù hợp với tỷ lệ chiều rộng/cao bóng thoại
    const totalW = measure(clean);
    const estByAspect = Math.max(1, Math.round(Math.sqrt((totalW * mid * lineHeight) / Math.max(1, safeW * safeH)) * (safeH / Math.max(1, safeW))));
    const maxLinesFitH = Math.max(1, Math.floor(safeH / (mid * lineHeight)));
    const targetLines = Math.max(1, Math.min(maxLinesFitH, Math.max(preferredLines(clean), estByAspect)));

    const formatted = shapedDialogue(clean, shape, targetLines, measure);
    const lines = formatted.split('\n');
    const maxLineW = Math.max(...lines.map((l) => measure(l)));
    const neededH = lines.length * mid * lineHeight;

    if (maxLineW <= safeW && neededH <= safeH) {
      bestSize = mid;
      bestLines = lines;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return { fontSize: bestSize, lines: bestLines };
}
