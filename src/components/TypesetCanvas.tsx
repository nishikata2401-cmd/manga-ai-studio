import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  Eraser,
  Eye,
  Italic,
  Loader2,
  MessageSquare,
  MousePointer2,
  Paintbrush,
  PenTool,
  Pipette,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Target,
  Trash2,
  Undo2,
  Wand2,
} from 'lucide-react';
import { resolveReaderBgColor } from '../data/mangaGenres';
import { CustomFontItem } from '../services/fontService';
import {
  applyApprovedBubbleClean,
  detectBubbleRegionsForPreview,
  DetectedBubbleRegion,
  erodeMask,
  loadImage,
  redrawCustomRegion,
  samplePixelHexFromImage,
} from '../services/mangaCleanService';
import {
  AppSettings,
  DialogueShape,
  MangaPage,
  TextBlock,
  TYPESET_FONTS,
} from '../types/manga';
import { fitShapedDialogue, preferredLines, shapedDialogue } from '../utils/lettering';

type EditorTool = 'select' | 'redraw-rect' | 'redraw-lasso' | 'eraser' | 'eyedropper';

interface TypesetCanvasProps {
  page: MangaPage | null;
  zoom: number;
  settings: AppSettings;
  customFonts: CustomFontItem[];
  isBusy: boolean;
  onBusyChange: (busy: boolean) => void;
  onStatusMsg: (msg: string) => void;
  onKeySwitched: (newIdx: number, total: number, masked: string) => void;
  onTranslatePage: (page: MangaPage) => Promise<void>;
  onUpdateCleanedImage: (pageId: string, cleanedDataUrl: string | undefined) => void;
  onUpdateBlock: (pageId: string, blockId: string, patch: Partial<TextBlock>) => void;
  onBatchUpdateBlocks: (pageId: string, updater: (blocks: TextBlock[]) => TextBlock[]) => void;
  onDeleteBlock: (pageId: string, blockId: string) => void;
  onAddCustomFonts: (files: FileList) => Promise<void>;
  onDeleteCustomFont: (id: string) => Promise<void>;
}

const measureCanvas = document.createElement('canvas');
const measureCtx = measureCanvas.getContext('2d')!;

function formatDialogue(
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
  if (raw.includes('\n')) return raw;

  const shape: DialogueShape = block.textShape || (block.shape === 'rect' ? 'block' : 'ellipse');
  measureCtx.font = `${fontWeight} ${fontSize}px "${fontFamily}", sans-serif`;
  const measure = (w: string) => measureCtx.measureText(w).width;

  const safeW = Math.max(24, boxW * 0.9);
  const safeH = Math.max(20, boxH * 0.9);
  const maxFitH = Math.max(1, Math.floor(safeH / Math.max(1, fontSize * lineHeight)));
  const estByWidth = Math.max(1, Math.ceil(measure(raw) / safeW));
  const goal = Math.max(estByWidth, Math.min(maxFitH, preferredLines(raw)));
  return shapedDialogue(raw, shape, goal, measure);
}

export const TypesetCanvas: React.FC<TypesetCanvasProps> = ({
  page,
  zoom,
  settings,
  customFonts,
  isBusy,
  onBusyChange,
  onStatusMsg,
  onKeySwitched,
  onTranslatePage,
  onUpdateCleanedImage,
  onUpdateBlock,
  onBatchUpdateBlocks,
  onDeleteBlock,
  onAddCustomFonts,
  onDeleteCustomFont,
}) => {
  const [originalUrl, setOriginalUrl] = useState('');
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 800, h: 1150 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [showTextLayer, setShowTextLayer] = useState(true);

  const [tool, setTool] = useState<EditorTool>('select');
  const [eraserColor, setEraserColor] = useState('#ffffff');
  const [eraserSize, setEraserSize] = useState(26);

  // Xem trước vùng ô thoại né viền (người dùng duyệt xong mới bấm Xóa thoại!)
  const [previewRegions, setPreviewRegions] = useState<DetectedBubbleRegion[]>([]);
  const [insetPx, setInsetPx] = useState(4);
  const [undoStack, setUndoStack] = useState<Array<string | undefined>>([]);

  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const fontInputRef = useRef<HTMLInputElement>(null);

  const drawSessionRef = useRef<{
    kind: 'redraw-rect' | 'redraw-lasso' | 'eraser';
    sx: number;
    sy: number;
    cx: number;
    cy: number;
    pts: Array<{ x: number; y: number }>;
  } | null>(null);

  const blockDragRef = useRef<{
    blockId: string;
    sx: number;
    sy: number;
    origDx: number;
    origDy: number;
    scale: number;
  } | null>(null);

  const blockResizeRef = useRef<{
    blockId: string;
    sx: number;
    sy: number;
    origW: number;
    origH: number;
    scale: number;
  } | null>(null);

  useEffect(() => {
    setSelectedId(null);
    setPreviewRegions([]);
    setUndoStack([]);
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

  // Giữ Space xem ảnh gốc
  useEffect(() => {
    const isTyping = (t: EventTarget | null) =>
      Boolean(t && ['INPUT', 'TEXTAREA', 'SELECT'].includes((t as HTMLElement).tagName));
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

  // Kéo di chuyển & kéo góc thay đổi kích thước khung thoại
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!page) return;
      if (blockDragRef.current) {
        const d = blockDragRef.current;
        const dx = Math.round(d.origDx + (e.clientX - d.sx) / Math.max(0.1, d.scale));
        const dy = Math.round(d.origDy + (e.clientY - d.sy) / Math.max(0.1, d.scale));
        onUpdateBlock(page.id, d.blockId, { typesetOffset: { dx, dy } });
      }
      if (blockResizeRef.current) {
        const r = blockResizeRef.current;
        const w = Math.max(48, Math.round(r.origW + ((e.clientX - r.sx) * 2) / Math.max(0.1, r.scale)));
        const h = Math.max(32, Math.round(r.origH + ((e.clientY - r.sy) * 2) / Math.max(0.1, r.scale)));
        onUpdateBlock(page.id, r.blockId, { typesetSize: { w, h } });
      }
    };
    const onUp = () => {
      blockDragRef.current = null;
      blockResizeRef.current = null;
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

  // Vẽ lớp xem trước các ô thoại né viền (cập nhật tức thì khi kéo thanh Né viền hoặc tick chọn ô!)
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (previewRegions.length === 0 || showOriginal) return;

    for (const r of previewRegions) {
      if (!r.selected) continue;
      if (r.rawMask) {
        const sampleScale = r.cols / Math.max(1, r.fw);
        const steps = Math.max(1, Math.round(insetPx * sampleScale));
        const eroded = erodeMask(r.rawMask, r.cols, r.rows, steps);

        const mc = document.createElement('canvas');
        mc.width = r.cols;
        mc.height = r.rows;
        const mctx = mc.getContext('2d')!;
        const imgData = mctx.createImageData(r.cols, r.rows);
        for (let i = 0; i < eroded.length; i++) {
          if (eroded[i]) {
            const k = i * 4;
            imgData.data[k] = 16;
            imgData.data[k + 1] = 185;
            imgData.data[k + 2] = 129;
            imgData.data[k + 3] = 135;
          }
        }
        mctx.putImageData(imgData, 0, 0);
        ctx.drawImage(mc, 0, 0, r.cols, r.rows, r.fx * scale, r.fy * scale, r.fw * scale, r.fh * scale);
      } else if (r.fallbackRect) {
        const fb = r.fallbackRect;
        const pad = Math.max(2, insetPx);
        ctx.save();
        ctx.fillStyle = 'rgba(16, 185, 129, 0.45)';
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 2;
        ctx.beginPath();
        if (fb.isRect) {
          ctx.roundRect((fb.x + pad) * scale, (fb.y + pad) * scale, Math.max(4, fb.w - pad * 2) * scale, Math.max(4, fb.h - pad * 2) * scale, 4);
        } else {
          ctx.ellipse(
            (fb.x + fb.w / 2) * scale,
            (fb.y + fb.h / 2) * scale,
            Math.max(4, fb.w / 2 - pad) * scale,
            Math.max(4, fb.h / 2 - pad) * scale,
            0,
            0,
            Math.PI * 2
          );
        }
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }
  }, [previewRegions, insetPx, displayWidth, displayHeight, scale, showOriginal]);

  const pushUndo = (currentCleaned: string | undefined) => {
    setUndoStack((prev) => [...prev.slice(-14), currentCleaned]);
  };

  const handleUndo = () => {
    if (!page || undoStack.length === 0) return;
    const prevImg = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    onUpdateCleanedImage(page.id, prevImg);
    onStatusMsg('↩ Đã hoàn tác 1 bước chỉnh sửa ảnh.');
  };

  // Bước 3A: AI tự xác định các ô thoại (né viền) để người dùng duyệt trước khi xóa!
  const handleDetectBubbles = async () => {
    if (!page || isBusy) return;
    if (page.blocks.length === 0) {
      onStatusMsg('Hãy bấm "1. Dịch trang" trước để có danh sách ô thoại!');
      return;
    }
    onBusyChange(true);
    onStatusMsg('🎯 Đang dò viền từng bóng thoại (chưa xóa, chỉ xem trước)...');
    try {
      const baseSrc = page.cleanedDataUrl || (await page.getOriginalDataUrl());
      const detected = await detectBubbleRegionsForPreview(baseSrc, page.blocks);
      setPreviewRegions(detected);
      setShowTextLayer(false); // Tạm ẩn chữ dịch để người dùng nhìn rõ vùng xanh né viền
      setTool('select');
      onStatusMsg(
        detected.length > 0
          ? `Đã tìm thấy ${detected.length} bóng thoại (vùng màu xanh lá). Chỉnh độ Né viền hoặc tick bỏ ô không muốn rồi bấm "Xóa thoại"!`
          : 'Không phát hiện bóng thoại nền đơn sắc nào (hãy dùng công cụ Redraw hoặc Tẩy tay).'
      );
    } catch (err) {
      onStatusMsg(`Lỗi dò ô thoại: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      onBusyChange(false);
    }
  };

  // Bước 3B: Người dùng đồng ý -> Xóa thoại các ô đã chọn & tự điền lời dịch vào đúng tâm bóng thoại!
  const handleApproveAndClean = async () => {
    if (!page || isBusy || previewRegions.length === 0) return;
    const approved = previewRegions.filter((r) => r.selected);
    if (approved.length === 0) {
      onStatusMsg('Chưa có ô thoại nào được chọn để xóa.');
      return;
    }
    onBusyChange(true);
    onStatusMsg(`🧹 Đang xóa ${approved.length} ô thoại đã duyệt (né viền ${insetPx}px)...`);
    try {
      const baseSrc = page.cleanedDataUrl || (await page.getOriginalDataUrl());
      pushUndo(page.cleanedDataUrl);
      const nextCleaned = await applyApprovedBubbleClean(baseSrc, approved, insetPx);
      onUpdateCleanedImage(page.id, nextCleaned);

      // Cập nhật tâm quang học + màu chữ + tự động fit cỡ chữ vào đúng từng ô vừa xóa
      const regionMap = new Map(approved.map((r) => [r.blockId, r]));
      onBatchUpdateBlocks(page.id, (blks) =>
        blks.map((b) => {
          const reg = regionMap.get(b.id);
          const font = b.fontFamily || settings.defaultTypesetFont || 'Patrick Hand';
          const shape: DialogueShape = b.textShape || (b.shape === 'rect' ? 'block' : 'ellipse');
          const [ymin, xmin, ymax, xmax] = b.box;
          const boxW = reg?.center ? (reg.center.wNorm / 1000) * naturalSize.w : ((xmax - xmin) / 1000) * naturalSize.w;
          const boxH = reg?.center ? (reg.center.hNorm / 1000) * naturalSize.h : ((ymax - ymin) / 1000) * naturalSize.h;
          const fitted = fitShapedDialogue(b.translatedText, boxW, boxH, shape, font, b.fontWeight || 'normal', b.lineHeight || 1.18);
          return {
            ...b,
            typesetCenter: reg?.center || b.typesetCenter,
            textShape: shape,
            fontFamily: font,
            fontSize: b.fontSize || fitted.fontSize,
            textColor: b.textColor || (reg?.isDark ? '#ffffff' : '#111111'),
          };
        })
      );

      setPreviewRegions([]);
      setShowTextLayer(true);
      onStatusMsg(`✓ Đã xóa sạch ${approved.length} ô thoại (giữ nguyên viền) và đặt chữ dịch vào đúng vị trí!`);
    } catch (err) {
      onStatusMsg(`Lỗi xóa thoại: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      onBusyChange(false);
    }
  };

  /* ================= Xử lý vẽ chuột trên Canvas (Redraw Chữ nhật / Khoanh vùng / Tẩy tay / Hút màu) ================= */
  const clearDrawOverlay = () => {
    const c = drawCanvasRef.current;
    if (c) c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
  };

  const handleCanvasPointerDown = async (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!page || e.button !== 0 || tool === 'select' || isBusy) return;
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    // Công cụ Hút màu trực tiếp từ trang truyện
    if (tool === 'eyedropper') {
      const src = page.cleanedDataUrl || originalUrl;
      if (!src) return;
      const hex = await samplePixelHexFromImage(src, x / scale, y / scale);
      setEraserColor(hex);
      setTool('eraser');
      onStatusMsg(`🧪 Đã hút màu ${hex} từ trang truyện và chuyển về Cọ tẩy.`);
      return;
    }

    canvas.setPointerCapture(e.pointerId);
    drawSessionRef.current = {
      kind: tool,
      sx: x,
      sy: y,
      cx: x,
      cy: y,
      pts: [{ x, y }],
    };
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sess = drawSessionRef.current;
    const canvas = drawCanvasRef.current;
    if (!sess || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(canvas.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(canvas.height, e.clientY - rect.top));
    sess.cx = x;
    sess.cy = y;

    if (sess.kind === 'redraw-lasso' || sess.kind === 'eraser') {
      const last = sess.pts[sess.pts.length - 1];
      if (Math.hypot(x - last.x, y - last.y) >= 3) sess.pts.push({ x, y });
    }

    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (sess.kind === 'eraser') {
      ctx.save();
      ctx.strokeStyle = eraserColor;
      ctx.lineWidth = eraserSize * scale;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      sess.pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      ctx.restore();
    } else if (sess.kind === 'redraw-rect') {
      const rx = Math.min(sess.sx, sess.cx);
      const ry = Math.min(sess.sy, sess.cy);
      const rw = Math.abs(sess.cx - sess.sx);
      const rh = Math.abs(sess.cy - sess.sy);
      ctx.save();
      ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.restore();
    } else if (sess.kind === 'redraw-lasso' && sess.pts.length >= 2) {
      ctx.save();
      ctx.fillStyle = 'rgba(192, 132, 252, 0.22)';
      ctx.strokeStyle = '#c084fc';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      sess.pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  };

  const handleCanvasPointerUp = async (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sess = drawSessionRef.current;
    const canvas = drawCanvasRef.current;
    if (!sess || !canvas || !page) return;
    drawSessionRef.current = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch {}
    clearDrawOverlay();

    const baseSrc = page.cleanedDataUrl || originalUrl;
    if (!baseSrc) return;

    // 1. Công cụ Tẩy thủ công -> gộp nét vẽ thẳng vào ảnh nền
    if (sess.kind === 'eraser') {
      pushUndo(page.cleanedDataUrl);
      const img = await loadImage(baseSrc);
      const out = document.createElement('canvas');
      out.width = img.naturalWidth;
      out.height = img.naturalHeight;
      const octx = out.getContext('2d')!;
      octx.drawImage(img, 0, 0);
      octx.save();
      octx.strokeStyle = eraserColor;
      octx.fillStyle = eraserColor;
      octx.lineWidth = eraserSize;
      octx.lineCap = 'round';
      octx.lineJoin = 'round';
      if (sess.pts.length === 1) {
        octx.beginPath();
        octx.arc(sess.pts[0].x / scale, sess.pts[0].y / scale, eraserSize / 2, 0, Math.PI * 2);
        octx.fill();
      } else {
        octx.beginPath();
        sess.pts.forEach((p, i) =>
          i === 0 ? octx.moveTo(p.x / scale, p.y / scale) : octx.lineTo(p.x / scale, p.y / scale)
        );
        octx.stroke();
      }
      octx.restore();
      onUpdateCleanedImage(page.id, out.toDataURL('image/png'));
      return;
    }

    // 2. Redraw vùng chữ nhật hoặc khoanh vùng Lasso bằng Gemini Image API
    const selection =
      sess.kind === 'redraw-rect'
        ? {
            mode: 'rect' as const,
            rect: {
              x: Math.min(sess.sx, sess.cx) / scale,
              y: Math.min(sess.sy, sess.cy) / scale,
              w: Math.abs(sess.cx - sess.sx) / scale,
              h: Math.abs(sess.cy - sess.sy) / scale,
            },
          }
        : {
            mode: 'lasso' as const,
            points: sess.pts.map((p) => ({ x: p.x / scale, y: p.y / scale })),
          };

    if (selection.mode === 'rect' && (selection.rect.w < 12 || selection.rect.h < 12)) return;
    if (selection.mode === 'lasso' && selection.points.length < 4) return;

    onBusyChange(true);
    onStatusMsg(`🎨 Đang dùng ${settings.redrawModel} Redraw vùng bạn vừa chọn...`);
    try {
      pushUndo(page.cleanedDataUrl);
      const nextImg = await redrawCustomRegion(baseSrc, selection, settings, onKeySwitched);
      onUpdateCleanedImage(page.id, nextImg);
      onStatusMsg('✓ Đã Redraw xong vùng chọn! Bạn có thể tiếp tục chọn vùng khác hoặc bấm Hoàn tác nếu chưa ưng.');
    } catch (err) {
      onStatusMsg(`Lỗi AI Redraw: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      onBusyChange(false);
    }
  };

  const blocks = page?.blocks || [];
  const selectedBlock = useMemo(() => blocks.find((b) => b.id === selectedId) || null, [blocks, selectedId]);

  const allFontOptions = useMemo(
    () => [
      ...customFonts.map((f) => ({ label: `★ ${f.name} (Font riêng)`, value: f.name })),
      ...TYPESET_FONTS,
    ],
    [customFonts]
  );

  const handleAutoFitSelected = () => {
    if (!page || !selectedBlock) return;
    const [ymin, xmin, ymax, xmax] = selectedBlock.box;
    const boxW =
      selectedBlock.typesetSize?.w ||
      (selectedBlock.typesetCenter
        ? (selectedBlock.typesetCenter.wNorm / 1000) * naturalSize.w
        : ((xmax - xmin) / 1000) * naturalSize.w);
    const boxH =
      selectedBlock.typesetSize?.h ||
      (selectedBlock.typesetCenter
        ? (selectedBlock.typesetCenter.hNorm / 1000) * naturalSize.h
        : ((ymax - ymin) / 1000) * naturalSize.h);
    const font = selectedBlock.fontFamily || settings.defaultTypesetFont || 'Patrick Hand';
    const shape: DialogueShape = selectedBlock.textShape || (selectedBlock.shape === 'rect' ? 'block' : 'ellipse');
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
      <div className="flex-1 flex items-center justify-center p-6 text-zinc-400 text-sm" style={{ backgroundColor: bgColor }}>
        Mở file truyện (.CBZ / .PDF / Ảnh) để bắt đầu Dịch, Redraw vùng chọn &amp; Typeset.
      </div>
    );
  }

  const activeImageSrc = showOriginal ? originalUrl : page.cleanedDataUrl || originalUrl;
  const approvedCount = previewRegions.filter((r) => r.selected).length;

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      <input
        ref={fontInputRef}
        type="file"
        multiple
        accept=".ttf,.otf,.woff,.woff2"
        onChange={async (e) => {
          if (e.target.files?.length) {
            try {
              await onAddCustomFonts(e.target.files);
              onStatusMsg('✓ Đã thêm & lưu vĩnh viễn Font chữ mới!');
            } catch (err) {
              onStatusMsg(`Lỗi nạp Font: ${err instanceof Error ? err.message : String(err)}`);
            }
            e.target.value = '';
          }
        }}
        className="hidden"
      />

      {/* Sân khấu trung tâm */}
      <div
        style={{ backgroundColor: bgColor }}
        className="flex-1 overflow-auto flex flex-col items-center py-4 px-5 transition-colors"
        onClick={() => setSelectedId(null)}
      >
        {/* Thanh công cụ 4 bước kiểm soát chủ động */}
        <div
          className="mb-3 w-full max-w-4xl bg-zinc-900/95 border border-zinc-800 rounded-xl p-2 flex flex-wrap items-center gap-1.5 text-xs shadow-lg"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Bước 1: Dịch cả trang */}
          <button
            onClick={() => void onTranslatePage(page)}
            disabled={isBusy}
            className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-semibold flex items-center gap-1"
            title="Bước 1: OCR & dịch toàn bộ thoại trên trang (không tự xóa)"
          >
            {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
            1. Dịch trang
          </button>

          {/* Bước 2: Redraw vùng tự chọn bằng chuột */}
          <div className="flex bg-zinc-950 rounded-lg p-0.5 border border-zinc-800">
            <button
              onClick={() => setTool('select')}
              className={`px-2 py-1 rounded flex items-center gap-1 ${tool === 'select' ? 'bg-zinc-700 text-white font-semibold' : 'text-zinc-400 hover:text-zinc-200'}`}
              title="Chọn & kéo thả khung chữ dịch"
            >
              <MousePointer2 className="w-3.5 h-3.5" /> Chọn chữ
            </button>
            <button
              onClick={() => setTool(tool === 'redraw-rect' ? 'select' : 'redraw-rect')}
              className={`px-2 py-1 rounded flex items-center gap-1 ${tool === 'redraw-rect' ? 'bg-amber-500 text-zinc-950 font-semibold' : 'text-amber-300 hover:bg-zinc-800'}`}
              title="Kéo hình chữ nhật vùng bất kỳ để AI Redraw vẽ lại nền"
            >
              <Square className="w-3.5 h-3.5" /> Redraw chữ nhật
            </button>
            <button
              onClick={() => setTool(tool === 'redraw-lasso' ? 'select' : 'redraw-lasso')}
              className={`px-2 py-1 rounded flex items-center gap-1 ${tool === 'redraw-lasso' ? 'bg-purple-600 text-white font-semibold' : 'text-purple-300 hover:bg-zinc-800'}`}
              title="Di chuột vẽ khoanh vùng bất kỳ để AI Redraw"
            >
              <PenTool className="w-3.5 h-3.5" /> Redraw khoanh vùng
            </button>
          </div>

          {/* Bước 3: Xác định ô thoại (xem trước né viền) & Tẩy thủ công + Hút màu */}
          <button
            onClick={() => void handleDetectBubbles()}
            disabled={isBusy || blocks.length === 0}
            className={`px-2.5 py-1.5 rounded-lg font-semibold flex items-center gap-1 border disabled:opacity-40 ${
              previewRegions.length > 0
                ? 'bg-emerald-600 border-emerald-500 text-white'
                : 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30'
            }`}
            title="AI tự tìm lòng các bóng thoại (né viền) và hiện xem trước cho bạn duyệt trước khi xóa"
          >
            <Target className="w-3.5 h-3.5" /> Xác định ô thoại
          </button>

          <div className="flex items-center gap-1 bg-zinc-950 rounded-lg p-0.5 border border-zinc-800">
            <button
              onClick={() => setTool(tool === 'eraser' ? 'select' : 'eraser')}
              className={`px-2 py-1 rounded flex items-center gap-1 ${tool === 'eraser' ? 'bg-rose-600 text-white font-semibold' : 'text-zinc-300 hover:bg-zinc-800'}`}
              title="Công cụ tẩy tay (mặc định màu trắng)"
            >
              <Eraser className="w-3.5 h-3.5" /> Tẩy
            </button>
            {(tool === 'eraser' || tool === 'eyedropper') && (
              <>
                <input
                  type="color"
                  value={eraserColor}
                  onChange={(e) => setEraserColor(e.target.value)}
                  className="w-6 h-6 rounded bg-transparent cursor-pointer"
                  title="Màu tẩy"
                />
                <button
                  onClick={() => setTool(tool === 'eyedropper' ? 'eraser' : 'eyedropper')}
                  className={`p-1 rounded ${tool === 'eyedropper' ? 'bg-sky-600 text-white' : 'text-zinc-300 hover:bg-zinc-800'}`}
                  title="Hút màu trực tiếp từ trang truyện"
                >
                  <Pipette className="w-3.5 h-3.5" />
                </button>
                <input
                  type="range"
                  min={4}
                  max={80}
                  value={eraserSize}
                  onChange={(e) => setEraserSize(Number(e.target.value))}
                  className="w-16 accent-rose-500"
                  title={`Cỡ cọ tẩy: ${eraserSize}px`}
                />
              </>
            )}
          </div>

          <button
            onClick={handleUndo}
            disabled={undoStack.length === 0 || isBusy}
            className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 text-zinc-200"
            title="Hoàn tác 1 bước Redraw / Xóa / Tẩy"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>

          {/* Bước 4: Bật/tắt lớp chữ dịch & Xem Gốc */}
          <button
            onClick={() => setShowTextLayer((s) => !s)}
            className={`px-2 py-1.5 rounded-lg border flex items-center gap-1 ${
              showTextLayer ? 'bg-sky-600/25 border-sky-500/50 text-sky-200' : 'bg-zinc-800 border-zinc-700 text-zinc-400'
            }`}
            title="Bật/tắt hiển thị các ô thoại đã dịch lên tranh"
          >
            <MessageSquare className="w-3.5 h-3.5" /> {showTextLayer ? 'Đang hiện chữ' : 'Hiện chữ dịch'}
          </button>

          <button
            onClick={() => setShowOriginal((s) => !s)}
            className={`px-2 py-1.5 rounded-lg border flex items-center gap-1 ${
              showOriginal ? 'bg-amber-500 text-zinc-950 border-amber-400 font-semibold' : 'bg-zinc-800 border-zinc-700 text-zinc-200'
            }`}
            title="Giữ phím Space để xem bản gốc"
          >
            <Eye className="w-3.5 h-3.5" /> Gốc
          </button>

          {page.cleanedDataUrl && (
            <button
              onClick={() => {
                pushUndo(page.cleanedDataUrl);
                onUpdateCleanedImage(page.id, undefined);
              }}
              className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200"
              title="Reset về ảnh gốc hoàn toàn"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Thanh duyệt vùng xóa ô thoại (chỉ hiện sau khi bấm "Xác định ô thoại") */}
        {previewRegions.length > 0 && (
          <div
            className="mb-3 w-full max-w-4xl bg-emerald-950/60 border border-emerald-500/50 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-emerald-300">
                Duyệt vùng xóa ({approvedCount}/{previewRegions.length} ô):
              </span>
              <label className="flex items-center gap-1.5 text-zinc-200">
                Né viền ({insetPx}px):
                <input
                  type="range"
                  min={1}
                  max={12}
                  value={insetPx}
                  onChange={(e) => setInsetPx(Number(e.target.value))}
                  className="w-20 accent-emerald-400"
                />
              </label>
              <div className="flex flex-wrap gap-1">
                {previewRegions.map((r) => (
                  <button
                    key={r.blockId}
                    onClick={() =>
                      setPreviewRegions((prev) =>
                        prev.map((x) => (x.blockId === r.blockId ? { ...x, selected: !x.selected } : x))
                      )
                    }
                    className={`px-2 py-0.5 rounded text-[11px] border ${
                      r.selected
                        ? 'bg-emerald-600 border-emerald-400 text-white font-semibold'
                        : 'bg-zinc-900 border-zinc-700 text-zinc-500 line-through'
                    }`}
                  >
                    #{r.labelIndex}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => {
                  setPreviewRegions([]);
                  setShowTextLayer(true);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
              >
                Hủy
              </button>
              <button
                onClick={() => void handleApproveAndClean()}
                disabled={isBusy || approvedCount === 0}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold flex items-center gap-1 shadow"
              >
                <Check className="w-3.5 h-3.5" /> Đồng ý &amp; Xóa {approvedCount} ô thoại
              </button>
            </div>
          </div>
        )}

        {/* Khung trang truyện */}
        <div
          className="relative shadow-2xl ring-1 ring-black/40 bg-zinc-900 select-none"
          style={{ width: `${displayWidth}px`, height: `${displayHeight}px` }}
          onClick={(e) => {
            e.stopPropagation();
            if (tool === 'select') setSelectedId(null);
          }}
        >
          {showOriginal && (
            <div className="absolute top-3 left-3 z-40 px-3 py-1 rounded-full bg-amber-500 text-zinc-950 text-xs font-bold shadow pointer-events-none">
              ĐANG XEM BẢN GỐC (Thả Space để quay lại)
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

          {/* Lớp xem trước vùng ô thoại né viền (màu xanh bán trong suốt) */}
          <canvas
            ref={previewCanvasRef}
            width={displayWidth}
            height={displayHeight}
            className="absolute inset-0 pointer-events-none z-10"
          />

          {/* Lớp chữ dịch kéo thả di chuyển & kéo góc thay đổi kích thước khung */}
          {!showOriginal &&
            showTextLayer &&
            blocks.map((b) => {
              const [ymin, xmin, ymax, xmax] = b.box;
              const cxNorm = b.typesetCenter ? b.typesetCenter.xNorm : (xmin + xmax) / 2;
              const cyNorm = b.typesetCenter ? b.typesetCenter.yNorm : (ymin + ymax) / 2;
              const defaultNatW = Math.max(
                40,
                b.typesetCenter ? (b.typesetCenter.wNorm / 1000) * naturalSize.w : ((xmax - xmin) / 1000) * naturalSize.w
              );
              const defaultNatH = Math.max(
                30,
                b.typesetCenter ? (b.typesetCenter.hNorm / 1000) * naturalSize.h : ((ymax - ymin) / 1000) * naturalSize.h
              );

              const natBoxW = b.typesetSize?.w || defaultNatW;
              const natBoxH = b.typesetSize?.h || defaultNatH;

              const fontFamily = b.fontFamily || settings.defaultTypesetFont || 'Patrick Hand';
              const fontSizeNat = b.fontSize || 24;
              const fontWeight = b.fontWeight || (b.isBackgroundText ? 'bold' : 'normal');
              const fontStyle = b.fontStyle || 'normal';
              const lineHeight = b.lineHeight || 1.18;
              const textAlign = b.textAlign || 'center';

              const shapedText = formatDialogue(b, natBoxW, natBoxH, fontFamily, fontSizeNat, fontWeight, lineHeight);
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
                    if (tool !== 'select') return;
                    e.stopPropagation();
                    setSelectedId(b.id);
                  }}
                  onPointerDown={(e) => {
                    if (tool !== 'select') return;
                    e.stopPropagation();
                    setSelectedId(b.id);
                    blockDragRef.current = {
                      blockId: b.id,
                      sx: e.clientX,
                      sy: e.clientY,
                      origDx: dx,
                      origDy: dy,
                      scale,
                    };
                  }}
                  style={{
                    position: 'absolute',
                    left: `${leftPx}px`,
                    top: `${topPx}px`,
                    width: b.typesetSize?.w ? `${b.typesetSize.w * scale}px` : undefined,
                    minHeight: b.typesetSize?.h ? `${b.typesetSize.h * scale}px` : undefined,
                    transform: 'translate(-50%, -50%)',
                    fontFamily: `"${fontFamily}", sans-serif`,
                    fontSize: `${fontPx}px`,
                    fontWeight,
                    fontStyle,
                    lineHeight,
                    textAlign,
                    color: b.textColor || '#111111',
                    whiteSpace: 'pre-wrap',
                    WebkitTextStroke:
                      strokePx > 0 && b.strokeColor && b.strokeColor !== 'transparent'
                        ? `${strokePx * 2}px ${b.strokeColor}`
                        : undefined,
                    paintOrder: 'stroke fill',
                    zIndex: isSelected ? 30 : 20,
                    pointerEvents: tool === 'select' ? 'auto' : 'none',
                  }}
                  className={`flex items-center justify-center px-1.5 py-0.5 rounded transition ${
                    tool === 'select' ? 'cursor-grab active:cursor-grabbing' : ''
                  } ${
                    isSelected
                      ? 'ring-2 ring-sky-400 bg-sky-500/10'
                      : tool === 'select'
                        ? 'hover:ring-1 hover:ring-sky-400/60'
                        : ''
                  }`}
                >
                  <span className="w-full">{shapedText}</span>

                  {/* Tay nắm góc dưới phải để kéo thả thay đổi kích thước ô thoại */}
                  {isSelected && tool === 'select' && (
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        blockResizeRef.current = {
                          blockId: b.id,
                          sx: e.clientX,
                          sy: e.clientY,
                          origW: natBoxW,
                          origH: natBoxH,
                          scale,
                        };
                      }}
                      title="Kéo góc để thay đổi kích thước ô thoại"
                      className="absolute -right-1.5 -bottom-1.5 w-3.5 h-3.5 rounded-full bg-sky-500 border-2 border-white cursor-nwse-resize shadow"
                    />
                  )}
                </div>
              );
            })}

          {/* Lớp Canvas tương tác chuột cho Redraw Chữ nhật / Khoanh vùng / Tẩy tay / Hút màu */}
          <canvas
            ref={drawCanvasRef}
            width={displayWidth}
            height={displayHeight}
            onPointerDown={(e) => void handleCanvasPointerDown(e)}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={(e) => void handleCanvasPointerUp(e)}
            style={{
              pointerEvents: tool === 'select' || showOriginal ? 'none' : 'auto',
              cursor: tool === 'eyedropper' ? 'copy' : 'crosshair',
            }}
            className="absolute inset-0 z-35"
          />
        </div>
      </div>

      {/* Bảng biên tập bên phải */}
      <aside className="w-80 bg-zinc-900/95 border-l border-zinc-800 flex flex-col shrink-0 overflow-hidden">
        <div className="p-3 border-b border-zinc-800 overflow-y-auto max-h-[64%] space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="font-bold uppercase tracking-wider text-sky-400">Biên tập ô thoại &amp; Font</h3>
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

          {/* Quản lý Font riêng của người dùng */}
          <div className="p-2.5 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-amber-300 text-[11px]">
                Font chữ riêng ({customFonts.length})
              </span>
              <button
                type="button"
                onClick={() => fontInputRef.current?.click()}
                className="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold flex items-center gap-1"
              >
                <Plus className="w-3 h-3" /> Thêm Font (.ttf/.otf)
              </button>
            </div>
            {customFonts.length > 0 && (
              <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto">
                {customFonts.map((f) => (
                  <span
                    key={f.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-[10.5px] text-zinc-200"
                  >
                    {f.name}
                    <button
                      onClick={() => void onDeleteCustomFont(f.id)}
                      className="text-zinc-500 hover:text-rose-400"
                      title="Xóa font này"
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {!selectedBlock ? (
            <div className="text-zinc-500 py-4 text-center bg-zinc-950/60 rounded-xl border border-dashed border-zinc-800 px-3 leading-relaxed">
              Chọn công cụ <b>Chọn chữ</b> rồi bấm vào ô thoại trên tranh (hoặc bên dưới) để chỉnh sửa, kéo góc thay đổi kích thước, xuống hàng và đổi font!
            </div>
          ) : (
            <div className="space-y-2.5">
              {selectedBlock.originalText && (
                <div className="px-2 py-1.5 rounded bg-zinc-950 border border-zinc-800 text-[11px] text-amber-200/80">
                  <span className="text-zinc-500">Gốc:</span> {selectedBlock.originalText}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-sky-300 font-medium">
                    Lời thoại (Enter để tự xuống hàng)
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
                  onChange={(e) => onUpdateBlock(page.id, selectedBlock.id, { translatedText: e.target.value })}
                  className="w-full px-2 py-1.5 bg-zinc-950 border border-sky-500/50 rounded text-zinc-100 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">Font chữ</label>
                <select
                  value={selectedBlock.fontFamily || settings.defaultTypesetFont || 'Patrick Hand'}
                  onChange={(e) => onUpdateBlock(page.id, selectedBlock.id, { fontFamily: e.target.value })}
                  className="w-full px-2 py-1.5 bg-zinc-950 border border-zinc-700 rounded text-zinc-100"
                >
                  {allFontOptions.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-1 bg-zinc-950 p-0.5 rounded-lg border border-zinc-800">
                {(
                  [
                    ['ellipse', 'Bầu dục'],
                    ['diamond', 'Hình thoi'],
                    ['block', 'Khối vuông'],
                  ] as Array<[DialogueShape, string]>
                ).map(([val, lbl]) => {
                  const active = (selectedBlock.textShape || (selectedBlock.shape === 'rect' ? 'block' : 'ellipse')) === val;
                  return (
                    <button
                      key={val}
                      onClick={() => onUpdateBlock(page.id, selectedBlock.id, { textShape: val })}
                      className={`py-1 rounded text-[11px] font-medium ${active ? 'bg-sky-600 text-white' : 'text-zinc-400 hover:text-zinc-200'}`}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Cỡ chữ (px)</label>
                  <input
                    type="number"
                    min={8}
                    max={140}
                    value={selectedBlock.fontSize || 24}
                    onChange={(e) => onUpdateBlock(page.id, selectedBlock.id, { fontSize: Math.max(8, Number(e.target.value) || 18) })}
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
                    onChange={(e) => onUpdateBlock(page.id, selectedBlock.id, { lineHeight: Math.max(0.8, Number(e.target.value) || 1.18) })}
                    className="w-full px-2 py-1 bg-zinc-950 border border-zinc-700 rounded"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-1">
                <div className="flex bg-zinc-950 p-0.5 rounded border border-zinc-800">
                  {(['left', 'center', 'right'] as const).map((al) => {
                    const Icon = al === 'left' ? AlignLeft : al === 'center' ? AlignCenter : AlignRight;
                    return (
                      <button
                        key={al}
                        onClick={() => onUpdateBlock(page.id, selectedBlock.id, { textAlign: al })}
                        className={`p-1.5 rounded ${(selectedBlock.textAlign || 'center') === al ? 'bg-sky-600 text-white' : 'text-zinc-400'}`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    );
                  })}
                </div>
                <div className="flex bg-zinc-950 p-0.5 rounded border border-zinc-800">
                  <button
                    onClick={() =>
                      onUpdateBlock(page.id, selectedBlock.id, {
                        fontWeight: selectedBlock.fontWeight === 'bold' ? 'normal' : 'bold',
                      })
                    }
                    className={`p-1.5 rounded ${selectedBlock.fontWeight === 'bold' ? 'bg-sky-600 text-white' : 'text-zinc-400'}`}
                  >
                    <Bold className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() =>
                      onUpdateBlock(page.id, selectedBlock.id, {
                        fontStyle: selectedBlock.fontStyle === 'italic' ? 'normal' : 'italic',
                      })
                    }
                    className={`p-1.5 rounded ${selectedBlock.fontStyle === 'italic' ? 'bg-sky-600 text-white' : 'text-zinc-400'}`}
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
                    onChange={(e) => onUpdateBlock(page.id, selectedBlock.id, { strokeWidth: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full h-7 px-2 bg-zinc-950 border border-zinc-700 rounded"
                  />
                </div>
              </div>

              {(selectedBlock.typesetOffset || selectedBlock.typesetSize) && (
                <button
                  onClick={() =>
                    onUpdateBlock(page.id, selectedBlock.id, {
                      typesetOffset: undefined,
                      typesetSize: undefined,
                    })
                  }
                  className="w-full py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px]"
                >
                  ↺ Đặt lại vị trí &amp; kích thước ô thoại
                </button>
              )}
            </div>
          )}
        </div>

        {/* Danh sách các ô thoại trên trang */}
        <div className="flex-1 flex flex-col min-h-0 p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold uppercase tracking-wider text-zinc-400">
              Ô thoại đã dịch ({blocks.length})
            </span>
            {tool !== 'select' && (
              <span className="text-[10px] text-amber-300 flex items-center gap-1">
                <Paintbrush className="w-3 h-3" /> Đang vẽ...
              </span>
            )}
          </div>
          <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
            {blocks.length === 0 ? (
              <div className="text-xs text-zinc-500 text-center py-6">
                Bấm <b>1. Dịch trang</b> để AI quét &amp; dịch toàn bộ lời thoại.
              </div>
            ) : (
              blocks.map((b, i) => (
                <button
                  key={b.id}
                  onClick={() => {
                    setSelectedId(b.id);
                    setTool('select');
                    setShowTextLayer(true);
                  }}
                  className={`w-full text-left p-2 rounded-lg border text-xs transition ${
                    b.id === selectedId
                      ? 'bg-sky-600/20 border-sky-500'
                      : 'bg-zinc-950/70 border-zinc-800 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="font-bold text-[10px] text-zinc-400">#{i + 1}</span>
                    {b.shape === 'bg' && (
                      <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                        Nền tranh
                      </span>
                    )}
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
