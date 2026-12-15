import React from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Eraser,
  Italic,
  Languages,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { MANGA_FONTS, MangaPage, TextBlock } from '../types/manga';
import { calculateOptimalFontSize } from '../utils/textFit';

interface PropertiesPanelProps {
  page: MangaPage | null;
  selectedBlockId: string | null;
  isBusy: boolean;
  onSelectBlock: (id: string) => void;
  onUpdateBlock: (id: string, patch: Partial<TextBlock>) => void;
  onDeleteBlock: (id: string) => void;
  onRetranslateAll: () => void;
  onReInpaintPage: () => void;
}

export const PropertiesPanel: React.FC<PropertiesPanelProps> = ({
  page,
  selectedBlockId,
  isBusy,
  onSelectBlock,
  onUpdateBlock,
  onDeleteBlock,
  onRetranslateAll,
  onReInpaintPage,
}) => {
  const blocks = page?.blocks || [];
  const selected = blocks.find((b) => b.id === selectedBlockId) || null;

  const handleAutoFit = () => {
    if (!selected) return;
    const optimal = calculateOptimalFontSize(
      selected.translatedText,
      selected.box.width,
      selected.box.height,
      selected.fontFamily,
      selected.fontWeight,
      selected.lineHeight
    );
    onUpdateBlock(selected.id, { fontSize: optimal });
  };

  return (
    <aside className="w-80 bg-zinc-900/95 border-l border-zinc-800 flex flex-col shrink-0 overflow-hidden">
      {/* Phần trên: Chỉnh sửa khung thoại đang chọn */}
      <div className="p-3 border-b border-zinc-800 overflow-y-auto max-h-[58%] space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Biên tập ô thoại
          </h3>
          {selected && (
            <button
              onClick={() => onDeleteBlock(selected.id)}
              className="p-1 text-rose-400 hover:bg-rose-500/10 rounded"
              title="Xóa khung thoại này"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>

        {!selected ? (
          <div className="text-xs text-zinc-500 py-4 text-center bg-zinc-950/60 rounded-lg border border-dashed border-zinc-800 px-3">
            Click vào bất kỳ câu thoại nào trên tranh (hoặc bên dưới) để chỉnh font, cỡ chữ, xuống dòng.
          </div>
        ) : (
          <div className="space-y-2.5 text-xs">
            {/* Thoại gốc lưu trong bộ nhớ tạm */}
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1">
                Thoại gốc (Bộ nhớ tạm OCR)
              </label>
              <textarea
                rows={2}
                value={selected.originalText}
                onChange={(e) => onUpdateBlock(selected.id, { originalText: e.target.value })}
                className="w-full px-2 py-1.5 bg-zinc-950 border border-zinc-800 rounded text-zinc-300 focus:outline-none focus:border-indigo-500 resize-none"
              />
            </div>

            {/* Thoại dịch */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] text-indigo-300 font-medium">
                  Thoại dịch (Enter để xuống dòng)
                </label>
                <button
                  onClick={handleAutoFit}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 flex items-center gap-1"
                  title="Tự động tính cỡ chữ vừa khung thoại"
                >
                  <Sparkles className="w-3 h-3" /> Fit chữ
                </button>
              </div>
              <textarea
                rows={3}
                value={selected.translatedText}
                onChange={(e) => onUpdateBlock(selected.id, { translatedText: e.target.value })}
                className="w-full px-2 py-1.5 bg-zinc-950 border border-indigo-500/50 rounded text-zinc-100 focus:outline-none focus:border-indigo-400"
              />
            </div>

            {/* Font chữ */}
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1">Font chữ Manga</label>
              <select
                value={selected.fontFamily}
                onChange={(e) => onUpdateBlock(selected.id, { fontFamily: e.target.value })}
                className="w-full px-2 py-1.5 bg-zinc-950 border border-zinc-700 rounded text-zinc-100"
              >
                {MANGA_FONTS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Size & Giãn dòng */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">
                  Cỡ chữ ({selected.fontSize}px)
                </label>
                <input
                  type="number"
                  min={8}
                  max={160}
                  value={selected.fontSize}
                  onChange={(e) =>
                    onUpdateBlock(selected.id, { fontSize: Math.max(8, Number(e.target.value) || 14) })
                  }
                  className="w-full px-2 py-1 bg-zinc-950 border border-zinc-700 rounded"
                />
              </div>
              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">
                  Giãn dòng ({selected.lineHeight})
                </label>
                <input
                  type="number"
                  step={0.05}
                  min={0.8}
                  max={2.2}
                  value={selected.lineHeight}
                  onChange={(e) =>
                    onUpdateBlock(selected.id, { lineHeight: Math.max(0.8, Number(e.target.value) || 1.15) })
                  }
                  className="w-full px-2 py-1 bg-zinc-950 border border-zinc-700 rounded"
                />
              </div>
            </div>

            {/* Căn lề + Đậm/Nghiêng */}
            <div className="flex items-center justify-between gap-1 pt-0.5">
              <div className="flex bg-zinc-950 rounded border border-zinc-800 p-0.5">
                {(['left', 'center', 'right'] as const).map((align) => {
                  const Icon = align === 'left' ? AlignLeft : align === 'center' ? AlignCenter : AlignRight;
                  return (
                    <button
                      key={align}
                      onClick={() => onUpdateBlock(selected.id, { textAlign: align })}
                      className={`p-1.5 rounded ${
                        selected.textAlign === align ? 'bg-indigo-600 text-white' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  );
                })}
              </div>

              <div className="flex bg-zinc-950 rounded border border-zinc-800 p-0.5">
                <button
                  onClick={() =>
                    onUpdateBlock(selected.id, {
                      fontWeight: selected.fontWeight === 'bold' ? 'normal' : 'bold',
                    })
                  }
                  className={`p-1.5 rounded ${
                    selected.fontWeight === 'bold' ? 'bg-indigo-600 text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Bold className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() =>
                    onUpdateBlock(selected.id, {
                      fontStyle: selected.fontStyle === 'italic' ? 'normal' : 'italic',
                    })
                  }
                  className={`p-1.5 rounded ${
                    selected.fontStyle === 'italic' ? 'bg-indigo-600 text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Italic className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Màu chữ & Viền chữ */}
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-[10px] text-zinc-400 block mb-1">Màu chữ</label>
                <input
                  type="color"
                  value={selected.textColor.startsWith('#') ? selected.textColor : '#111111'}
                  onChange={(e) => onUpdateBlock(selected.id, { textColor: e.target.value })}
                  className="w-full h-7 rounded bg-zinc-950 border border-zinc-700 cursor-pointer"
                />
              </div>
              <div>
                <label className="text-[10px] text-zinc-400 block mb-1">Màu viền</label>
                <input
                  type="color"
                  value={selected.strokeColor.startsWith('#') ? selected.strokeColor : '#ffffff'}
                  onChange={(e) =>
                    onUpdateBlock(selected.id, {
                      strokeColor: e.target.value,
                      strokeWidth: selected.strokeWidth || 2,
                    })
                  }
                  className="w-full h-7 rounded bg-zinc-950 border border-zinc-700 cursor-pointer"
                />
              </div>
              <div>
                <label className="text-[10px] text-zinc-400 block mb-1">Độ dày viền</label>
                <input
                  type="number"
                  min={0}
                  max={12}
                  value={selected.strokeWidth}
                  onChange={(e) =>
                    onUpdateBlock(selected.id, { strokeWidth: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full h-7 px-2 bg-zinc-950 border border-zinc-700 rounded"
                />
              </div>
            </div>

            {/* Loại thoại nền */}
            <label className="flex items-center gap-2 pt-1 cursor-pointer text-[11px] text-zinc-300">
              <input
                type="checkbox"
                checked={selected.isBackgroundText}
                onChange={(e) => onUpdateBlock(selected.id, { isBackgroundText: e.target.checked })}
                className="rounded accent-indigo-500"
              />
              Thoại đè nền tranh (dùng AI vẽ lại nền)
            </label>
          </div>
        )}
      </div>

      {/* Phần dưới: Bộ nhớ tạm toàn bộ câu thoại trên trang */}
      <div className="flex-1 flex flex-col min-h-0 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Thoại tạm ({blocks.length})
          </h3>
          {blocks.length > 0 && (
            <div className="flex gap-1">
              <button
                disabled={isBusy}
                onClick={onRetranslateAll}
                className="px-2 py-1 text-[11px] bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 rounded flex items-center gap-1 text-zinc-200"
                title="Dịch lại toàn bộ thoại gốc đã lưu"
              >
                <Languages className="w-3 h-3" /> Dịch lại
              </button>
              <button
                disabled={isBusy}
                onClick={onReInpaintPage}
                className="px-2 py-1 text-[11px] bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 rounded flex items-center gap-1 text-zinc-200"
                title="Chạy lại bước xóa nền dựa trên tọa độ khung hiện tại"
              >
                <Eraser className="w-3 h-3" /> Xóa lại
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
          {blocks.length === 0 ? (
            <div className="text-xs text-zinc-500 text-center py-6">
              Chưa có câu thoại nào trên trang này.
            </div>
          ) : (
            blocks.map((b, i) => (
              <button
                key={b.id}
                onClick={() => onSelectBlock(b.id)}
                className={`w-full text-left p-2 rounded-lg border text-xs transition ${
                  b.id === selectedBlockId
                    ? 'bg-indigo-600/20 border-indigo-500'
                    : 'bg-zinc-950/70 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between mb-0.5">
                  <span className="font-bold text-[10px] text-zinc-400">#{i + 1}</span>
                  {b.isBackgroundText && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                      Nền AI
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-zinc-500 line-clamp-1">{b.originalText || '(Thêm thủ công)'}</p>
                <p className="text-zinc-100 line-clamp-2 font-medium mt-0.5">{b.translatedText}</p>
              </button>
            ))
          )}
        </div>
      </div>
    </aside>
  );
};
