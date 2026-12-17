import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  CheckCircle2,
  Eye,
  Italic,
  Loader2,
  Paintbrush,
  RotateCcw,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { resolveReaderBgColor } from '../data/mangaGenres';
import {
  AppSettings,
  DialogueShape,
  MangaPage,
  TextBlock,
  TYPESET_FONTS,
} from '../types/manga';
import { fitShapedDialogue, preferredLines, shapedDialogue } from '../utils/lettering';

interface TypesetCanvasProps {
  page: MangaPage | null;
  zoom: number;
  settings: AppSettings;
  isBusy: boolean;
  onUpdateBlock: (pageId: string, blockId: string, patch: Partial<TextBlock>) => void;
  onDeleteBlock: (pageId: string, blockId: string) => void;
  onAutoCleanAndTypeset: (page: MangaPage) => void;
  onRedrawSingleBlock: (page: MangaPage, block: TextBlock) => void;
  onResetCleanedImage: (page: MangaPage) => void;
}

const measureCanvas = document.createElement('canvas');
const measureCtx = measureCanvas.getContext('2d')!;

function formatDialogueForDisplay(
  block: TextBlock,
  boxW: number,
  boxH: number,
  fontFamily: string,
  fontSize: number,
  fontWeight: string,
  lineHeight: number
): string {
  const raw = block.translatedText.trim();
  if (!raw) return '';
  // Nếu người dùng đã tự bấm Enter ngắt dòng thủ công -> tôn trọng đúng ý người dùng
  if (raw.includes('\n')) return raw;

  const shape: DialogueShape = block.textShape || (block.shape === 'rect' ? 'block' : 'ellipse');
  measureCtx.font = `${fontWeight} ${fontSize}px "${fontFamily}", sans-serif`;
  const measure = (w: string) => measureCtx.measureText(w).width;

  const safeW = Math.max(24, boxW * 0.88);
  const safeH = Math.max(20, boxH * 0.88);
  const totalW = measure(raw);
  const maxFitH = Math.max(1, Math.floor(safeH / Math.max(1, fontSize * lineHeight)));
  const estByWidth = Math.max(1, Math.ceil(totalW / safeW));
  const goal = Math.max(estByWidth, Math.min(maxFitH, preferredLines(raw)));

  return shapedDialogue(raw, shape, goal, measure);
}

export const TypesetCanvas: React.FC<TypesetCanvasProps> = ({
  page,
  zoom,
  settings,
  isBusy,
  onUpdateBlock,
  onDeleteBlock,
  onAutoCleanAndTypeset,
  onRedrawSingleBlock,
  onResetCleanedImage,
}) => {
  const [originalUrl, setOriginalUrl] = useState('');
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 800, h: 1150 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);

  const dragRef = useRef<{
    blockId: string;
    startX: number;
    startY: number;
    origDx: number;
    origDy: number;
    scale: number;
  } | null>(null);

  useEffect(() => {
    setSelectedId(null);
    if (!page) {
      setOriginalUrl('');
      return;
    }
    let cancelled = false;
    page
      .getOriginalDataUrl()
      .then((u) => {
        if (!cancelled) setOriginalUrl(u);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [page?.id]);

  // Giữ Space để đối chiếu bản gốc tức thì (khi không đang gõ chữ)
  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return Boolean(el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
    };
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && !isTyping(e.target)) {
        e.preventDefault();
        setShowOriginal(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setShowOriginal(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // Kéo thả vị trí từng khối thoại trực tiếp trên trang truyện
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || !page) return;
      const dx = Math.round(d.origDx + (e.clientX - d.startX) / Math.max(0.1, d.scale));
      const dy = Math.round(d.origDy + (e.clientY - d.startY) / Math.max(0.1, d.scale));
      onUpdateBlock(page.id, d.blockId, { typesetOffset: { dx, dy } });
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [page, onUpdateBlock]);

  const bgColor = resolveReaderBgColor(settings.readerThemeId, settings.customBgColor);
  const displayWidth = Math.max(300, Math.round(700 * zoom));
  const scale = displayWidth / Math.max(1, naturalSize.w);
  const displayHeight = Math.max(300, Math.round(naturalSize.h * scale));

  const blocks = page?.blocks || [];
  const selectedBlock = useMemo(
    () => blocks.find((b) => b.id === selectedId) || null,
    [blocks, selectedId]
  );

  const handleAutoFitSelected = () => {
    if (!page || !selectedBlock) return;
    const [ymin, xmin, ymax, xmax] = selectedBlock.box;
    const boxW = selectedBlock.typesetCenter
      ? (selectedBlock.typesetCenter.wNorm / 1000) * naturalSize.w
      : ((xmax - xmin) / 1000) * naturalSize.w;
    const boxH = selectedBlock.typesetCenter
      ? (selectedBlock.typesetCenter.hNorm / 1000) * naturalSize.h
      : ((ymax - ymin) / 1000) * naturalSize.h;

    const font = selectedBlock.fontFamily || settings.defaultTypesetFont || 'Patrick Hand';
    const shape: DialogueShape =
      selectedBlock.textShape || (selectedBlock.shape === 'rect' ? 'block' : 'ellipse');
    const fitted = fitShapedDialogue(
      selectedBlock.translatedText,
      boxW,
      boxH,
      shape,
      font,
      selectedBlock.fontWeight || 'normal',
      selectedBlock.lineHeight || 1.18
    );
    onUpdateBlock(page.id, selectedBlock.id, { fontSize: fitted.fontSize });
  };

  if (!page) {
    return (
      <div
        className="flex-1 flex items-center justify-center p-6 text-zinc-400 text-sm"
        style={{ backgroundColor: bgColor }}
      >
        Mở file truyện (.CBZ / .PDF / Ảnh) để bắt đầu Xóa thoại, Redraw bằng Gemini &amp; Điền chữ.
      </div>
    );
  }

  const activeImageSrc = showOriginal ? originalUrl : page.cleanedDataUrl || originalUrl;

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* Sân khấu trung tâm hiển thị trang truyện đã xóa/Redraw + chữ dịch */}
      <div
        style={{ backgroundColor: bgColor }}
        className="flex-1 overflow-auto flex flex-col items-center py-5 px-6 transition-colors"
        onClick={() => setSelectedId(null)}
      >
        {/* Thanh điều khiển nhanh trên đầu trang */}
        <div
          className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{ width: `${displayWidth}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-2">
            <button
              onClick={() => onAutoCleanAndTypeset(page)}
              disabled={isBusy}
              className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-semibold flex items-center gap-1.5 shadow"
            >
              {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
              {page.cleanedDataUrl ? 'Chạy lại Xóa + Redraw + Điền chữ' : 'Xóa thoại + Redraw + Điền chữ'}
            </button>

            <button
              onClick={() => setShowOriginal((s) => !s)}
              className={`px-3 py-1.5 rounded-lg font-medium border flex items-center gap-1.5 transition ${
                showOriginal
                  ? 'bg-amber-500 text-zinc-950 border-amber-400'
                  : 'bg-zinc-900/90 text-zinc-200 border-zinc-700 hover:bg-zinc-800'
              }`}
              title="Bấm hoặc giữ phím Space để xem bản gốc"
            >
              <Eye className="w-3.5 h-3.5" /> {showOriginal ? 'Đang xem Gốc' : 'Xem Gốc (Space)'}
            </button>
          </div>

          {page.cleanedDataUrl && (
            <button
              onClick={() => onResetCleanedImage(page)}
              disabled={isBusy}
              className="px-2.5 py-1.5 rounded-lg bg-zinc-900/80 hover:bg-zinc-800 border border-zinc-700 text-zinc-400 hover:text-zinc-200 flex items-center gap-1"
              title="Bỏ ảnh đã xóa, quay lại ảnh gốc"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Ảnh gốc
            </button>
          )}
        </div>

        {/* Khung trang truyện */}
        <div
          className="relative shadow-2xl ring-1 ring-black/40 bg-zinc-900 select-none"
          style={{ width: `${displayWidth}px`, height: `${displayHeight}px` }}
          onClick={(e) => {
            e.stopPropagation();
            setSelectedId(null);
          }}
        >
          {showOriginal && (
            <div className="absolute top-3 left-3 z-30 px-3 py-1 rounded-full bg-amber-500 text-zinc-950 text-xs font-bold shadow-lg pointer-events-none">
              ĐANG XEM BẢN GỐC (Thả Space để xem bản đã Redraw &amp; Điền chữ)
            </div>
          )}

          {activeImageSrc && (
            <img
              src={activeImageSrc}
              alt={page.name}
              draggable={false}
              onLoad={(e) => {
                const im = e.currentTarget;
                if (im.naturalWidth && im.naturalHeight) {
                  setNaturalSize({ w: im.naturalWidth, h: im.naturalHeight });
                }
              }}
              className="w-full h-full object-contain block pointer-events-none"
            />
          )}

          {/* Lớp chữ dịch dàn hình Bầu dục/Thoi/Khối nằm đúng tâm từng bóng thoại */}
          {!showOriginal &&
            blocks.map((b) => {
              const [ymin, xmin, ymax, xmax] = b.box;
              const cxNorm = b.typesetCenter ? b.typesetCenter.xNorm : (xmin + xmax) / 2;
              const cyNorm = b.typesetCenter ? b.typesetCenter.yNorm : (ymin + ymax) / 2;
              const wNorm = b.typesetCenter ? b.typesetCenter.wNorm : xmax - xmin;
              const hNorm = b.typesetCenter ? b.typesetCenter.hNorm : ymax - ymin;

              const natBoxW = Math.max(24, (wNorm / 1000) * naturalSize.w);
              const natBoxH = Math.max(24, (hNorm / 1000) * naturalSize.h);

              const fontFamily = b.fontFamily || settings.defaultTypesetFont || 'Patrick Hand';
              const fontSizeNat = b.fontSize || 24;
              const fontWeight = b.fontWeight || (b.isBackgroundText ? 'bold' : 'normal');
              const fontStyle = b.fontStyle || 'normal';
              const lineHeight = b.lineHeight || 1.18;

              const shapedText = formatDialogueForDisplay(
                b,
                natBoxW,
                natBoxH,
                fontFamily,
                fontSizeNat,
                fontWeight,
                lineHeight
              );

              const dx = b.typesetOffset?.dx || 0;
              const dy = b.typesetOffset?.dy || 0;
              const leftPx = (cxNorm / 1000) * displayWidth + dx * scale;
              const topPx = (cyNorm / 1000) * displayHeight + dy * scale;
              const fontPx = Math.max(9, fontSizeNat * scale);
              const strokePx = (b.strokeWidth ?? 0) * scale;
              const isSelected = selectedId === b.id;

              return (
                <div
                  key={`ts-${b.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId(b.id);
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedId(b.id);
                    dragRef.current = {
                      blockId: b.id,
                      startX: e.clientX,
                      startY: e.clientY,
                      origDx: dx,
                      origDy: dy,
                      scale,
                    };
                  }}
                  style={{
                    position: 'absolute',
                    left: `${leftPx}px`,
                    top: `${topPx}px`,
                    transform: 'translate(-50%, -50%)',
                    fontFamily: `"${fontFamily}", sans-serif`,
                    fontSize: `${fontPx}px`,
                    fontWeight,
                    fontStyle,
                    lineHeight,
                    color: b.textColor || '#111111',
                    textAlign: 'center',
                    whiteSpace: 'pre',
                    WebkitTextStroke:
                      strokePx > 0 && b.strokeColor && b.strokeColor !== 'transparent'
                        ? `${strokePx * 2}px ${b.strokeColor}`
                        : undefined,
                    paintOrder: 'stroke fill',
                    zIndex: isSelected ? 30 : 20,
                  }}
                  className={`cursor-grab active:cursor-grabbing px-1 py-0.5 rounded transition ${
                    isSelected
                      ? 'ring-2 ring-sky-400 bg-sky-500/10'
                      : 'hover:ring-1 hover:ring-sky-400/60'
                  }`}
                >
                  {shapedText}
                </div>
              );
            })}
        </div>
      </div>

      {/* Bảng công cụ Typeset & Redraw riêng bên phải */}
      <aside className="w-80 bg-zinc-900/95 border-l border-zinc-800 flex flex-col shrink-0 overflow-hidden">
        <div className="p-3 border-b border-zinc-800 overflow-y-auto max-h-[60%] space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="font-bold uppercase tracking-wider text-sky-400">
              Biên tập Typeset &amp; Redraw
            </h3>
            {selectedBlock && (
              <button
                onClick={() => {
                  onDeleteBlock(page.id, selectedBlock.id);
                  setSelectedId(null);
                }}
                className="p-1 text-rose-400 hover:bg-rose-500/15 rounded"
                title="Xóa khung chữ này"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>

          {!selectedBlock ? (
            <div className="text-zinc-500 py-5 text-center bg-zinc-950/60 rounded-xl border border-dashed border-zinc-800 px-3 leading-relaxed">
              Bấm vào bất kỳ câu thoại nào trên tranh (hoặc bên dưới) để chỉnh font, cỡ chữ, dáng bầu dục/thoi,
              hoặc bấm <b>AI Redraw riêng ô đó</b>.
            </div>
          ) : (
            <div className="space-y-2.5">
              {/* Nút AI Redraw riêng cho ô đang chọn */}
              <button
                onClick={() => onRedrawSingleBlock(page, selectedBlock)}
                disabled={isBusy}
                className="w-full py-1.5 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Paintbrush className="w-3.5 h-3.5" />}
                Gemini AI Redraw lại riêng ô này
              </button>

              {selectedBlock.originalText && (
                <div className="px-2 py-1.5 rounded bg-zinc-950 border border-zinc-800 text-[11px] text-amber-200/80">
                  <span className="text-zinc-500">Gốc:</span> {selectedBlock.originalText}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-sky-300 font-medium">
                    Lời thoại dịch (Enter để tự ngắt dòng)
                  </label>
                  <button
                    onClick={handleAutoFitSelected}
                    className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/30 flex items-center gap-1"
                  >
                    <Sparkles className="w-3 h-3" /> Tự Fit cỡ
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={selectedBlock.translatedText}
                  onChange={(e) =>
                    onUpdateBlock(page.id, selectedBlock.id, { translatedText: e.target.value })
                  }
                  className="w-full px-2 py-1.5 bg-zinc-950 border border-sky-500/50 rounded text-zinc-100 focus:outline-none"
                />
              </div>

              {/* Dáng dàn chữ (Afang lettering.js) */}
              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">Dáng dàn dòng (Afang DP)</label>
                <div className="grid grid-cols-3 gap-1 bg-zinc-950 p-0.5 rounded-lg border border-zinc-800">
                  {(
                    [
                      ['ellipse', 'Bầu dục'],
                      ['diamond', 'Hình thoi'],
                      ['block', 'Khối vuông'],
                    ] as Array<[DialogueShape, string]>
                  ).map(([val, lbl]) => {
                    const active =
                      (selectedBlock.textShape || (selectedBlock.shape === 'rect' ? 'block' : 'ellipse')) ===
                      val;
                    return (
                      <button
                        key={val}
                        onClick={() => onUpdateBlock(page.id, selectedBlock.id, { textShape: val })}
                        className={`py-1 rounded text-[11px] font-medium ${
                          active ? 'bg-sky-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {lbl}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">Font Manga</label>
                <select
                  value={selectedBlock.fontFamily || settings.defaultTypesetFont || 'Patrick Hand'}
                  onChange={(e) => onUpdateBlock(page.id, selectedBlock.id, { fontFamily: e.target.value })}
                  className="w-full px-2 py-1.5 bg-zinc-950 border border-zinc-700 rounded text-zinc-100"
                >
                  {TYPESET_FONTS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2 items-end">
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Cỡ chữ (px)</label>
                  <input
                    type="number"
                    min={8}
                    max={140}
                    value={selectedBlock.fontSize || 24}
                    onChange={(e) =>
                      onUpdateBlock(page.id, selectedBlock.id, {
                        fontSize: Math.max(8, Number(e.target.value) || 18),
                      })
                    }
                    className="w-full px-2 py-1 bg-zinc-950 border border-zinc-700 rounded"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Giãn dòng</label>
                  <input
                    type="number"
                    step={0.05}
                    min={0.8}
                    max={2.2}
                    value={selectedBlock.lineHeight || 1.18}
                    onChange={(e) =>
                      onUpdateBlock(page.id, selectedBlock.id, {
                        lineHeight: Math.max(0.8, Number(e.target.value) || 1.18),
                      })
                    }
                    className="w-full px-2 py-1 bg-zinc-950 border border-zinc-700 rounded"
                  />
                </div>
                <div className="flex gap-1 bg-zinc-950 p-0.5 rounded border border-zinc-800 justify-center">
                  <button
                    onClick={() =>
                      onUpdateBlock(page.id, selectedBlock.id, {
                        fontWeight: selectedBlock.fontWeight === 'bold' ? 'normal' : 'bold',
                      })
                    }
                    className={`p-1.5 rounded ${
                      selectedBlock.fontWeight === 'bold' ? 'bg-sky-600 text-white' : 'text-zinc-400'
                    }`}
                  >
                    <Bold className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() =>
                      onUpdateBlock(page.id, selectedBlock.id, {
                        fontStyle: selectedBlock.fontStyle === 'italic' ? 'normal' : 'italic',
                      })
                    }
                    className={`p-1.5 rounded ${
                      selectedBlock.fontStyle === 'italic' ? 'bg-sky-600 text-white' : 'text-zinc-400'
                    }`}
                  >
                    <Italic className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Màu chữ</label>
                  <input
                    type="color"
                    value={selectedBlock.textColor?.startsWith('#') ? selectedBlock.textColor : '#111111'}
                    onChange={(e) => onUpdateBlock(page.id, selectedBlock.id, { textColor: e.target.value })}
                    className="w-full h-7 rounded bg-zinc-950 border border-zinc-700 cursor-pointer"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Màu viền</label>
                  <input
                    type="color"
                    value={selectedBlock.strokeColor?.startsWith('#') ? selectedBlock.strokeColor : '#ffffff'}
                    onChange={(e) =>
                      onUpdateBlock(page.id, selectedBlock.id, {
                        strokeColor: e.target.value,
                        strokeWidth: selectedBlock.strokeWidth || 3,
                      })
                    }
                    className="w-full h-7 rounded bg-zinc-950 border border-zinc-700 cursor-pointer"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Dày viền</label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step={0.5}
                    value={selectedBlock.strokeWidth ?? 0}
                    onChange={(e) =>
                      onUpdateBlock(page.id, selectedBlock.id, {
                        strokeWidth: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-full h-7 px-2 bg-zinc-950 border border-zinc-700 rounded"
                  />
                </div>
              </div>

              {selectedBlock.typesetOffset && (
                <button
                  onClick={() => onUpdateBlock(page.id, selectedBlock.id, { typesetOffset: undefined })}
                  className="w-full py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px]"
                >
                  ↺ Đưa chữ về đúng tâm bóng thoại
                </button>
              )}
            </div>
          )}
        </div>

        {/* Danh sách các ô thoại trên trang */}
        <div className="flex-1 flex flex-col min-h-0 p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold uppercase tracking-wider text-zinc-400">
              Danh sách thoại ({blocks.length})
            </span>
            {page.cleanedDataUrl && (
              <span className="text-[10px] text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> Đã xóa nền
              </span>
            )}
          </div>

          <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
            {blocks.length === 0 ? (
              <div className="text-xs text-zinc-500 text-center py-6">
                Bấm <b>Xóa thoại + Redraw + Điền chữ</b> ở phía trên trang để tự động chạy trọn gói!
              </div>
            ) : (
              blocks.map((b, i) => (
                <button
                  key={b.id}
                  onClick={() => setSelectedId(b.id)}
                  className={`w-full text-left p-2 rounded-lg border text-xs transition ${
                    b.id === selectedId
                      ? 'bg-sky-600/20 border-sky-500'
                      : 'bg-zinc-950/70 border-zinc-800 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="font-bold text-[10px] text-zinc-400">#{i + 1}</span>
                    <span
                      className={`text-[9.5px] px-1.5 py-0.5 rounded ${
                        b.isBackgroundText
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {b.isBackgroundText ? 'AI Redraw nền' : 'Bóng thoại'}
                    </span>
                  </div>
                  <p className="text-zinc-100 line-clamp-2 font-medium">{b.translatedText}</p>
                </button>
              ))
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};
