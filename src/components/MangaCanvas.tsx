import React, { useEffect, useRef, useState } from 'react';
import { Canvas, FabricImage, PencilBrush, Textbox } from 'fabric';
import { MangaPage, TextBlock } from '../types/manga';

interface MangaCanvasProps {
  page: MangaPage | null;
  originalUrl: string;
  showOriginal: boolean;
  zoom: number;
  toolMode: 'select' | 'erase';
  brushSize: number;
  brushColor: string;
  selectedBlockId: string | null;
  onSelectBlock: (id: string | null) => void;
  onUpdateBlock: (blockId: string, patch: Partial<TextBlock>) => void;
  onUpdateCleanedImage: (dataUrl: string) => void;
  onAutoFitZoom: (suggestedZoom: number) => void;
}

export const MangaCanvas: React.FC<MangaCanvasProps> = ({
  page,
  originalUrl,
  showOriginal,
  zoom,
  toolMode,
  brushSize,
  brushColor,
  selectedBlockId,
  onSelectBlock,
  onUpdateBlock,
  onUpdateCleanedImage,
  onAutoFitZoom,
}) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasElRef = useRef<HTMLCanvasElement>(null);
  const fabricRef = useRef<Canvas | null>(null);

  const objectToIdRef = useRef<WeakMap<object, string>>(new WeakMap());
  const idToObjectRef = useRef<Map<string, Textbox>>(new Map());
  const isSyncingFromPropsRef = useRef(false);
  const bgSizeRef = useRef<{ width: number; height: number }>({ width: 800, height: 1200 });
  const lastFittedPageIdRef = useRef<string | null>(null);

  const onSelectBlockRef = useRef(onSelectBlock);
  const onUpdateBlockRef = useRef(onUpdateBlock);
  const onUpdateCleanedRef = useRef(onUpdateCleanedImage);
  onSelectBlockRef.current = onSelectBlock;
  onUpdateBlockRef.current = onUpdateBlock;
  onUpdateCleanedRef.current = onUpdateCleanedImage;

  const [bgLoading, setBgLoading] = useState(false);

  // Khởi tạo Fabric Canvas 1 lần duy nhất
  useEffect(() => {
    if (!canvasElRef.current) return;
    const canvas = new Canvas(canvasElRef.current, {
      selection: true,
      preserveObjectStacking: true,
      backgroundColor: '#18181b',
    });
    fabricRef.current = canvas;

    const handleSelection = (selected?: object[]) => {
      if (isSyncingFromPropsRef.current) return;
      const first = selected?.[0];
      const id = first ? objectToIdRef.current.get(first) ?? null : null;
      onSelectBlockRef.current(id);
    };

    canvas.on('selection:created', (e) => handleSelection(e.selected));
    canvas.on('selection:updated', (e) => handleSelection(e.selected));
    canvas.on('selection:cleared', () => {
      if (!isSyncingFromPropsRef.current) onSelectBlockRef.current(null);
    });

    canvas.on('text:changed', (e) => {
      const target = e.target;
      if (!target || !(target instanceof Textbox)) return;
      const id = objectToIdRef.current.get(target);
      if (!id) return;
      onUpdateBlockRef.current(id, { translatedText: target.text || '' });
    });

    canvas.on('object:modified', (e) => {
      const target = e.target;
      if (!target || !(target instanceof Textbox)) return;
      const id = objectToIdRef.current.get(target);
      if (!id) return;

      // Khi người dùng kéo góc phóng to/thu nhỏ, quy đổi tỷ lệ thành width & fontSize sắc nét
      const sx = target.scaleX ?? 1;
      const sy = target.scaleY ?? 1;
      const newWidth = Math.max(24, Math.round((target.width ?? 100) * sx));
      const newFontSize = Math.max(10, Math.round((target.fontSize ?? 20) * sy));

      target.set({ scaleX: 1, scaleY: 1, width: newWidth, fontSize: newFontSize });
      target.setCoords();

      onUpdateBlockRef.current(id, {
        box: {
          x: Math.round(target.left ?? 0),
          y: Math.round(target.top ?? 0),
          width: newWidth,
          height: Math.max(24, Math.round(target.height ?? 40)),
        },
        fontSize: newFontSize,
        angle: Math.round(target.angle ?? 0),
      });
    });

    // Khi vẽ bằng Cọ xóa tay -> gộp nét vẽ thẳng vào ảnh nền đã xóa (cleanedDataUrl)
    canvas.on('path:created', async (e) => {
      const path = e.path;
      const bg = canvas.backgroundImage;
      if (!path || !bg) return;

      const { width, height } = bgSizeRef.current;
      const offscreen = document.createElement('canvas');
      offscreen.width = width;
      offscreen.height = height;
      const octx = offscreen.getContext('2d')!;

      // Vẽ lại nền hiện tại ở kích thước gốc
      const bgEl = (bg as FabricImage).getElement();
      octx.drawImage(bgEl, 0, 0, width, height);

      // Xuất tạm nét vẽ ở zoom = 1
      const prevZoom = canvas.getZoom();
      const prevW = canvas.getWidth();
      const prevH = canvas.getHeight();

      // Ẩn tạm các Textbox & nền để chỉ lấy nét cọ
      const objs = canvas.getObjects();
      objs.forEach((o) => {
        if (o !== path) o.set('visible', false);
      });
      const savedBg = canvas.backgroundImage;
      canvas.backgroundImage = undefined;
      canvas.setZoom(1);
      canvas.setDimensions({ width, height });
      canvas.renderAll();

      const strokeUrl = canvas.toDataURL({ format: 'png', multiplier: 1 });
      const strokeImg = new Image();
      await new Promise<void>((res) => {
        strokeImg.onload = () => res();
        strokeImg.src = strokeUrl;
      });
      octx.drawImage(strokeImg, 0, 0, width, height);

      // Khôi phục canvas
      canvas.remove(path);
      objs.forEach((o) => {
        if (o !== path) o.set('visible', true);
      });
      canvas.backgroundImage = savedBg;
      canvas.setZoom(prevZoom);
      canvas.setDimensions({ width: prevW, height: prevH });
      canvas.renderAll();

      onUpdateCleanedRef.current(offscreen.toDataURL('image/png'));
    });

    return () => {
      void canvas.dispose();
      fabricRef.current = null;
    };
  }, []);

  // Cập nhật ảnh nền (Bản gốc hoặc Bản đã xóa thoại)
  const bgSource = showOriginal ? originalUrl : page?.cleanedDataUrl || originalUrl;

  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas || !bgSource || !page) return;
    let cancelled = false;
    setBgLoading(true);

    FabricImage.fromURL(bgSource, { crossOrigin: 'anonymous' })
      .then((img) => {
        if (cancelled || !fabricRef.current) return;
        const w = img.width || 800;
        const h = img.height || 1200;
        bgSizeRef.current = { width: w, height: h };

        img.set({
          left: 0,
          top: 0,
          originX: 'left',
          originY: 'top',
          scaleX: 1,
          scaleY: 1,
          selectable: false,
          evented: false,
        });

        canvas.backgroundImage = img;

        // Tự động tính zoom vừa màn hình khi mới chuyển sang trang mới
        if (lastFittedPageIdRef.current !== page.id && wrapperRef.current) {
          lastFittedPageIdRef.current = page.id;
          const availW = Math.max(300, wrapperRef.current.clientWidth - 48);
          const availH = Math.max(300, wrapperRef.current.clientHeight - 48);
          const fit = Math.min(availW / w, availH / h, 1.2);
          onAutoFitZoom(Number(Math.max(0.15, fit).toFixed(2)));
        }

        canvas.setDimensions({
          width: Math.max(1, Math.round(w * zoom)),
          height: Math.max(1, Math.round(h * zoom)),
        });
        canvas.setZoom(zoom);
        canvas.requestRenderAll();
      })
      .finally(() => {
        if (!cancelled) setBgLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [bgSource, page?.id]);

  // Cập nhật kích thước & zoom mượt
  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const { width, height } = bgSizeRef.current;
    canvas.setDimensions({
      width: Math.max(1, Math.round(width * zoom)),
      height: Math.max(1, Math.round(height * zoom)),
    });
    canvas.setZoom(zoom);
    canvas.requestRenderAll();
  }, [zoom]);

  // Đồng bộ danh sách TextBlock lên Fabric Canvas
  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;

    isSyncingFromPropsRef.current = true;
    const blocks = page?.blocks || [];
    const activeIds = new Set(blocks.map((b) => b.id));

    // Xóa các textbox không còn tồn tại
    for (const [id, tb] of idToObjectRef.current.entries()) {
      if (!activeIds.has(id)) {
        canvas.remove(tb);
        idToObjectRef.current.delete(id);
      }
    }

    // Thêm mới hoặc cập nhật thuộc tính từng textbox
    for (const b of blocks) {
      let tb = idToObjectRef.current.get(b.id);
      if (!tb) {
        tb = new Textbox(b.translatedText, {
          left: b.box.x,
          top: b.box.y,
          width: Math.max(24, b.box.width),
          fontFamily: b.fontFamily,
          fontSize: b.fontSize,
          fontWeight: b.fontWeight,
          fontStyle: b.fontStyle,
          textAlign: b.textAlign,
          lineHeight: b.lineHeight,
          fill: b.textColor,
          stroke: b.strokeWidth > 0 ? b.strokeColor : undefined,
          strokeWidth: b.strokeWidth,
          paintFirst: 'stroke',
          angle: b.angle,
          originX: 'left',
          originY: 'top',
          editable: true,
          cornerColor: '#6366f1',
          cornerStyle: 'circle',
          borderColor: '#6366f1',
          transparentCorners: false,
          cornerSize: 9,
          padding: 4,
        });
        objectToIdRef.current.set(tb, b.id);
        idToObjectRef.current.set(b.id, tb);
        canvas.add(tb);
      } else {
        // Không ghi đè nội dung text khi người dùng đang gõ trực tiếp trong textbox đó
        if (!tb.isEditing && tb.text !== b.translatedText) {
          tb.set('text', b.translatedText);
        }
        tb.set({
          left: b.box.x,
          top: b.box.y,
          width: Math.max(24, b.box.width),
          fontFamily: b.fontFamily,
          fontSize: b.fontSize,
          fontWeight: b.fontWeight,
          fontStyle: b.fontStyle,
          textAlign: b.textAlign,
          lineHeight: b.lineHeight,
          fill: b.textColor,
          stroke: b.strokeWidth > 0 ? b.strokeColor : undefined,
          strokeWidth: b.strokeWidth,
          angle: b.angle,
        });
        tb.setCoords();
      }

      // Ẩn toàn bộ chữ dịch khi đang bật chế độ xem Bản Gốc
      tb.set({
        visible: !showOriginal,
        selectable: !showOriginal && toolMode === 'select',
        evented: !showOriginal && toolMode === 'select',
      });
    }

    // Đồng bộ trạng thái chọn từ panel bên phải
    if (selectedBlockId && !showOriginal && toolMode === 'select') {
      const target = idToObjectRef.current.get(selectedBlockId);
      if (target && canvas.getActiveObject() !== target) {
        canvas.setActiveObject(target);
      }
    } else if (!selectedBlockId) {
      canvas.discardActiveObject();
    }

    canvas.requestRenderAll();
    isSyncingFromPropsRef.current = false;
  }, [page?.blocks, page?.id, showOriginal, selectedBlockId, toolMode]);

  // Chuyển đổi chế độ Cọ xóa tay
  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    if (toolMode === 'erase' && !showOriginal) {
      const brush = new PencilBrush(canvas);
      brush.color = brushColor;
      brush.width = brushSize;
      canvas.freeDrawingBrush = brush;
      canvas.isDrawingMode = true;
      canvas.discardActiveObject();
    } else {
      canvas.isDrawingMode = false;
    }
    canvas.requestRenderAll();
  }, [toolMode, brushSize, brushColor, showOriginal]);

  return (
    <div
      ref={wrapperRef}
      className="flex-1 bg-zinc-950 overflow-auto relative flex items-start justify-center p-6"
    >
      {!page ? (
        <div className="m-auto text-center max-w-md space-y-3">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center text-3xl">
            📖
          </div>
          <h2 className="text-xl font-bold text-zinc-100">MangaAI Studio</h2>
          <p className="text-sm text-zinc-400">
            Nhấn <b>Mở truyện</b> ở góc trên trái để nạp file ảnh, <b>.CBZ</b> hoặc <b>.PDF</b> (hỗ trợ cả ngàn
            trang mượt mà), sau đó nhập Gemini API Key để tự động xóa thoại &amp; dịch.
          </p>
        </div>
      ) : (
        <div className="relative shadow-2xl ring-1 ring-zinc-800 bg-zinc-900">
          {showOriginal && (
            <div className="absolute top-3 left-3 z-20 px-3 py-1 rounded-full bg-amber-500 text-zinc-950 text-xs font-bold shadow-lg pointer-events-none">
              ĐANG XEM BẢN GỐC (Thả Space để quay lại bản dịch)
            </div>
          )}
          {toolMode === 'erase' && !showOriginal && (
            <div className="absolute top-3 left-3 z-20 px-3 py-1 rounded-full bg-rose-500 text-white text-xs font-bold shadow-lg pointer-events-none">
              CHẾ ĐỘ CỌ XÓA TAY — Kéo chuột lên tranh để xóa thêm
            </div>
          )}
          {bgLoading && (
            <div className="absolute inset-0 z-10 bg-zinc-950/60 flex items-center justify-center text-xs text-zinc-300">
              Đang tải ảnh trang...
            </div>
          )}
          <canvas ref={canvasElRef} />
        </div>
      )}
    </div>
  );
};
