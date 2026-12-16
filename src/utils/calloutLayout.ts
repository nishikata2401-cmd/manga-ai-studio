import { TextBlock, ViewMode } from '../types/manga';

export interface ComputedCallout {
  block: TextBlock;
  bubbleRect: { x: number; y: number; w: number; h: number };
  cardX: number;
  cardY: number;
  cardWidth: number;
  estimatedHeight: number;
  side: 'left' | 'right';
  bubbleAnchor: { x: number; y: number };
  cardAnchor: { x: number; y: number };
}

const CARD_GAP = 14;

function estimateCardHeight(
  block: TextBlock,
  viewMode: ViewMode,
  fontSize: number,
  cardWidth: number
): number {
  const charsPerLine = Math.max(14, Math.floor((cardWidth - 26) / (fontSize * 0.58)));
  let totalHeight = 46; // Thanh kéo header (26px) + padding trên dưới (20px)

  if (viewMode === 'bilingual') {
    if (block.originalText) {
      const origLines = Math.max(1, Math.ceil(block.originalText.length / Math.max(10, charsPerLine * 0.78)));
      totalHeight += origLines * (fontSize * 1.45) + 12;
    }
    if (block.reading) {
      const readLines = Math.max(1, Math.ceil(block.reading.length / Math.max(12, charsPerLine * 0.9)));
      totalHeight += readLines * (fontSize * 1.3) + 6;
    }
    if (block.notes) {
      const noteLines = Math.max(1, Math.ceil(block.notes.length / Math.max(14, charsPerLine)));
      totalHeight += noteLines * (fontSize * 1.35) + 14;
    }
  }

  const paragraphs = (block.translatedText || '').split('\n');
  let viLines = 0;
  for (const p of paragraphs) {
    viLines += Math.max(1, Math.ceil(p.length / charsPerLine));
  }
  totalHeight += Math.max(1, viLines) * (fontSize * 1.48);
  return Math.max(66, Math.ceil(totalHeight));
}

/**
 * Thuật toán sắp xếp thẻ dịch 2 bên lề ĐẢM BẢO KHÔNG BAO GIỜ CHỒNG LÊN NHAU (luôn cách nhau ít nhất 14px)
 */
export function computeCalloutLayout(
  blocks: TextBlock[],
  pageWidth: number,
  pageHeight: number,
  cardWidth: number,
  marginGap: number,
  viewMode: ViewMode,
  fontSize: number,
  measuredHeights?: Record<string, number>
): ComputedCallout[] {
  if (!pageWidth || !pageHeight || blocks.length === 0) return [];

  interface PendingItem {
    block: TextBlock;
    bubbleRect: { x: number; y: number; w: number; h: number };
    centerXNorm: number;
    idealY: number;
    height: number;
    y: number;
    side: 'left' | 'right';
  }

  const rawItems: PendingItem[] = blocks.map((block) => {
    const [ymin, xmin, ymax, xmax] = block.box;
    const x = (xmin / 1000) * pageWidth;
    const y = (ymin / 1000) * pageHeight;
    const w = Math.max(16, ((xmax - xmin) / 1000) * pageWidth);
    const h = Math.max(16, ((ymax - ymin) / 1000) * pageHeight);

    const centerXNorm = (xmin + xmax) / 2;
    const centerY = y + h / 2;
    const measured = measuredHeights?.[block.id];
    const height =
      measured && measured > 20
        ? Math.ceil(measured)
        : estimateCardHeight(block, viewMode, fontSize, cardWidth);

    const side: 'left' | 'right' = centerXNorm < 500 ? 'left' : 'right';
    const idealY = Math.max(0, centerY - height / 2);

    return { block, bubbleRect: { x, y, w, h }, centerXNorm, idealY, height, y: idealY, side };
  });

  // Cân bằng nhẹ các bóng thoại nằm gần giữa trang (380..620) sang bên ít chật hơn
  const leftItems = rawItems.filter((i) => i.side === 'left');
  const rightItems = rawItems.filter((i) => i.side === 'right');

  const totalH = (arr: PendingItem[]) =>
    arr.reduce((s, it) => s + it.height + CARD_GAP, 0);

  if (totalH(leftItems) > pageHeight && totalH(rightItems) < pageHeight * 0.75) {
    const candidates = leftItems
      .filter((it) => it.centerXNorm >= 380)
      .sort((a, b) => b.centerXNorm - a.centerXNorm);
    for (const c of candidates) {
      if (totalH(leftItems) <= totalH(rightItems) + c.height) break;
      const idx = leftItems.indexOf(c);
      if (idx !== -1) {
        leftItems.splice(idx, 1);
        c.side = 'right';
        rightItems.push(c);
      }
    }
  } else if (totalH(rightItems) > pageHeight && totalH(leftItems) < pageHeight * 0.75) {
    const candidates = rightItems
      .filter((it) => it.centerXNorm <= 620)
      .sort((a, b) => a.centerXNorm - b.centerXNorm);
    for (const c of candidates) {
      if (totalH(rightItems) <= totalH(leftItems) + c.height) break;
      const idx = rightItems.indexOf(c);
      if (idx !== -1) {
        rightItems.splice(idx, 1);
        c.side = 'left';
        leftItems.push(c);
      }
    }
  }

  // Giải quyết xung đột 2 chiều + lượt khóa cuối từ trên xuống để TUYỆT ĐỐI không bao giờ đè nhau
  const resolveSide = (items: PendingItem[]) => {
    if (items.length === 0) return;
    items.sort((a, b) => a.idealY - b.idealY);

    const needed = items.reduce((sum, it) => sum + it.height, 0) + (items.length - 1) * CARD_GAP;

    if (needed >= pageHeight) {
      // Nếu quá nhiều thoại vượt chiều cao trang -> xếp đều từ y = 0 xuống dưới, cách nhau đúng CARD_GAP
      let cursor = 0;
      for (const it of items) {
        it.y = cursor;
        cursor += it.height + CARD_GAP;
      }
      return;
    }

    // Lượt 1: Đẩy xuống từ trên
    items[0].y = Math.max(0, items[0].idealY);
    for (let i = 1; i < items.length; i++) {
      const minTop = items[i - 1].y + items[i - 1].height + CARD_GAP;
      items[i].y = Math.max(items[i].idealY, minTop);
    }

    // Lượt 2: Nếu thẻ cuối vượt đáy trang (nhưng tổng chiều cao vẫn chứa đủ), đẩy nhẹ ngược lên
    const last = items[items.length - 1];
    const overflow = last.y + last.height - pageHeight;
    if (overflow > 0) {
      last.y = Math.max(0, last.y - overflow);
      for (let i = items.length - 2; i >= 0; i--) {
        const maxTop = items[i + 1].y - CARD_GAP - items[i].height;
        if (items[i].y > maxTop) {
          items[i].y = Math.max(0, maxTop);
        }
      }
    }

    // Lượt 3 (Bắt buộc bảo vệ): Quét lại từ trên xuống bảo đảm khoảng cách >= CARD_GAP 100%
    for (let i = 1; i < items.length; i++) {
      const minTop = items[i - 1].y + items[i - 1].height + CARD_GAP;
      if (items[i].y < minTop) {
        items[i].y = minTop;
      }
    }
  };

  resolveSide(leftItems);
  resolveSide(rightItems);

  return [...leftItems, ...rightItems].map((item) => {
    const baseCardX = item.side === 'left' ? -(cardWidth + marginGap) : pageWidth + marginGap;
    const dx = item.block.customOffset?.dx ?? 0;
    const dy = item.block.customOffset?.dy ?? 0;
    const cardX = Math.round(baseCardX + dx);
    const cardY = Math.round(item.y + dy);

    const b = item.bubbleRect;
    const isCardLeft = cardX + cardWidth / 2 < b.x + b.w / 2;

    return {
      block: item.block,
      bubbleRect: b,
      cardX,
      cardY,
      cardWidth,
      estimatedHeight: item.height,
      side: item.side,
      cardAnchor: { x: isCardLeft ? cardX + cardWidth : cardX, y: cardY + 24 },
      bubbleAnchor: { x: isCardLeft ? b.x : b.x + b.w, y: b.y + b.h / 2 },
    };
  });
}
