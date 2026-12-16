import { TextBlock, ViewMode } from '../types/manga';

export interface ComputedCallout {
  block: TextBlock;
  /** Tọa độ khung bao bóng thoại trên ảnh (px) */
  bubbleRect: { x: number; y: number; w: number; h: number };
  /** Vị trí cuối cùng của thẻ dịch (tính theo gốc tọa độ góc trên-trái của ảnh; x âm là ở lề trái!) */
  cardX: number;
  cardY: number;
  cardWidth: number;
  side: 'left' | 'right';
  /** Điểm nối dây trên khung thoại gốc */
  bubbleAnchor: { x: number; y: number };
  /** Điểm nối dây trên thẻ dịch */
  cardAnchor: { x: number; y: number };
}

function estimateCardHeight(block: TextBlock, viewMode: ViewMode, fontSize: number, cardWidth: number): number {
  const charsPerLine = Math.max(16, Math.floor((cardWidth - 24) / (fontSize * 0.56)));
  let totalHeight = 20; // padding trên dưới

  if (viewMode === 'bilingual') {
    if (block.originalText) {
      const origLines = Math.ceil(block.originalText.length / Math.max(12, charsPerLine * 0.85));
      totalHeight += origLines * (fontSize * 1.35) + 6;
    }
    if (block.reading) {
      const readLines = Math.ceil(block.reading.length / Math.max(14, charsPerLine));
      totalHeight += readLines * (fontSize * 1.2) + 4;
    }
    if (block.notes) {
      const noteLines = Math.ceil(block.notes.length / Math.max(16, charsPerLine));
      totalHeight += noteLines * (fontSize * 1.2) + 8;
    }
  }

  const viLines = Math.max(1, Math.ceil(block.translatedText.length / charsPerLine));
  totalHeight += viLines * (fontSize * 1.42);
  return Math.max(40, Math.round(totalHeight));
}

/**
 * Sắp xếp thông minh các thẻ dịch sang lề trái / lề phải sao cho không bị chồng lên nhau
 */
export function computeCalloutLayout(
  blocks: TextBlock[],
  pageWidth: number,
  pageHeight: number,
  cardWidth: number,
  marginGap: number,
  viewMode: ViewMode,
  fontSize: number
): ComputedCallout[] {
  if (!pageWidth || !pageHeight || blocks.length === 0) return [];

  interface PendingItem {
    block: TextBlock;
    bubbleRect: { x: number; y: number; w: number; h: number };
    idealY: number;
    estHeight: number;
    y: number;
    side: 'left' | 'right';
  }

  const leftItems: PendingItem[] = [];
  const rightItems: PendingItem[] = [];

  for (const block of blocks) {
    const [ymin, xmin, ymax, xmax] = block.box;
    const x = (xmin / 1000) * pageWidth;
    const y = (ymin / 1000) * pageHeight;
    const w = Math.max(16, ((xmax - xmin) / 1000) * pageWidth);
    const h = Math.max(16, ((ymax - ymin) / 1000) * pageHeight);

    const centerX = x + w / 2;
    const centerY = y + h / 2;
    const side: 'left' | 'right' = centerX < pageWidth * 0.5 ? 'left' : 'right';
    const estHeight = estimateCardHeight(block, viewMode, fontSize, cardWidth);
    const idealY = Math.max(4, Math.min(pageHeight - estHeight, centerY - estHeight / 2));

    const item: PendingItem = {
      block,
      bubbleRect: { x, y, w, h },
      idealY,
      estHeight,
      y: idealY,
      side,
    };

    if (side === 'left') leftItems.push(item);
    else rightItems.push(item);
  }

  // Thuật toán chống chồng chéo theo chiều dọc cho mỗi bên lề
  const resolveCollisions = (items: PendingItem[]) => {
    items.sort((a, b) => a.idealY - b.idealY);
    const spacing = 10;

    // Đẩy xuống nếu bị đè
    for (let i = 1; i < items.length; i++) {
      const prev = items[i - 1];
      const minTop = prev.y + prev.estHeight + spacing;
      if (items[i].y < minTop) {
        items[i].y = minTop;
      }
    }

    // Nếu thẻ cuối bị tràn khỏi đáy trang, đẩy nhẹ ngược lên trên
    if (items.length > 0) {
      const last = items[items.length - 1];
      const overflow = last.y + last.estHeight - pageHeight;
      if (overflow > 0) {
        last.y = Math.max(4, last.y - overflow);
        for (let i = items.length - 2; i >= 0; i--) {
          const maxBottom = items[i + 1].y - spacing;
          if (items[i].y + items[i].estHeight > maxBottom) {
            items[i].y = Math.max(4, maxBottom - items[i].estHeight);
          }
        }
      }
    }
  };

  resolveCollisions(leftItems);
  resolveCollisions(rightItems);

  const all = [...leftItems, ...rightItems];

  return all.map((item) => {
    const baseCardX = item.side === 'left' ? -(cardWidth + marginGap) : pageWidth + marginGap;
    const baseCardY = item.y;

    const dx = item.block.customOffset?.dx ?? 0;
    const dy = item.block.customOffset?.dy ?? 0;

    const cardX = Math.round(baseCardX + dx);
    const cardY = Math.round(baseCardY + dy);

    // Tính điểm nối dây tối ưu giữa thẻ dịch và bóng thoại gốc
    const cardCenterX = cardX + cardWidth / 2;
    const cardCenterY = cardY + Math.min(26, item.estHeight / 2);

    const b = item.bubbleRect;
    const bCenterX = b.x + b.w / 2;
    const bCenterY = b.y + b.h / 2;

    const isCardLeftOfBubble = cardCenterX < bCenterX;

    const cardAnchor = {
      x: isCardLeftOfBubble ? cardX + cardWidth : cardX,
      y: cardCenterY,
    };

    const bubbleAnchor = {
      x: isCardLeftOfBubble ? b.x : b.x + b.w,
      y: Math.max(b.y + 6, Math.min(b.y + b.h - 6, bCenterY)),
    };

    return {
      block: item.block,
      bubbleRect: b,
      cardX,
      cardY,
      cardWidth,
      side: item.side,
      bubbleAnchor,
      cardAnchor,
    };
  });
}
