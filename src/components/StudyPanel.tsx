import React, { useState } from 'react';
import { Check, Copy, RotateCcw, Search, Trash2, Volume2 } from 'lucide-react';
import { MangaPage, TextBlock } from '../types/manga';

interface StudyPanelProps {
  page: MangaPage | null;
  selectedBlockId: string | null;
  onSelectBlock: (id: string) => void;
  onUpdateBlock: (id: string, patch: Partial<TextBlock>) => void;
  onDeleteBlock: (id: string) => void;
  onResetAllPositions: () => void;
}

function speakText(text: string) {
  if (!text.trim() || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = /[\u3040-\u30ff\u4e00-\u9faf]/.test(text) ? 'ja-JP' : 'en-US';
  window.speechSynthesis.speak(utter);
}

function openDictionary(text: string) {
  const q = encodeURIComponent(text.trim());
  if (!q) return;
  const isJa = /[\u3040-\u30ff\u4e00-\u9faf]/.test(text);
  window.open(
    isJa
      ? `https://jisho.org/search/${q}`
      : `https://translate.google.com/?sl=auto&tl=vi&text=${q}&op=translate`,
    '_blank',
    'noopener,noreferrer'
  );
}

export const StudyPanel: React.FC<StudyPanelProps> = ({
  page,
  selectedBlockId,
  onSelectBlock,
  onUpdateBlock,
  onDeleteBlock,
  onResetAllPositions,
}) => {
  const [copiedAll, setCopiedAll] = useState(false);
  const blocks = page?.blocks || [];

  const handleCopyAllScript = () => {
    if (blocks.length === 0) return;
    const text = blocks
      .map((b, i) => {
        const lines = [`#${i + 1}: ${b.originalText}`];
        if (b.reading) lines.push(`   (${b.reading})`);
        lines.push(`   => ${b.translatedText}`);
        if (b.notes) lines.push(`   [Ghi chú: ${b.notes}]`);
        return lines.join('\n');
      })
      .join('\n\n');

    void navigator.clipboard?.writeText(text);
    setCopiedAll(true);
    setTimeout(() => setCopiedAll(false), 1500);
  };

  return (
    <aside className="w-80 bg-zinc-900/95 border-l border-zinc-800 flex flex-col shrink-0 overflow-hidden">
      <div className="p-3 border-b border-zinc-800 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
            Hội thoại song ngữ ({blocks.length})
          </h3>
          <p className="text-[11px] text-zinc-500">Mọi chỉnh sửa được tự động lưu</p>
        </div>
        {blocks.length > 0 && (
          <div className="flex items-center gap-1">
            <button
              onClick={handleCopyAllScript}
              className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
              title="Copy toàn bộ thoại song ngữ của trang để học"
            >
              {copiedAll ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={onResetAllPositions}
              className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
              title="Sắp xếp lại vị trí tất cả thẻ dịch"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
        {blocks.length === 0 ? (
          <div className="text-xs text-zinc-500 text-center py-10 px-3">
            Chưa có dữ liệu dịch cho trang này. Bấm <b>Dịch trang này</b> (phím <b>T</b>) để quét thoại song ngữ.
          </div>
        ) : (
          blocks.map((b, idx) => {
            const isSelected = b.id === selectedBlockId;
            return (
              <div
                key={b.id}
                onClick={() => onSelectBlock(b.id)}
                className={`rounded-xl border p-2.5 space-y-2 transition cursor-pointer ${
                  isSelected
                    ? 'bg-sky-950/35 border-sky-500/70'
                    : 'bg-zinc-950/75 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-sky-400">Ô thoại #{idx + 1}</span>
                  <div className="flex items-center gap-1">
                    {b.originalText && (
                      <>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            speakText(b.originalText);
                          }}
                          className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-sky-300"
                          title="Nghe phát âm"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            openDictionary(b.originalText);
                          }}
                          className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-emerald-300"
                          title="Tra từ điển"
                        >
                          <Search className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteBlock(b.id);
                      }}
                      className="p-1 rounded hover:bg-rose-500/20 text-zinc-500 hover:text-rose-400"
                      title="Xóa thẻ dịch này"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Chữ gốc */}
                <div>
                  <label className="text-[10px] text-amber-300/80 block mb-0.5">Bản gốc (Nhật / Anh)</label>
                  <textarea
                    rows={2}
                    value={b.originalText}
                    onChange={(e) => onUpdateBlock(b.id, { originalText: e.target.value })}
                    className="w-full px-2 py-1 text-xs bg-zinc-900 border border-zinc-800 rounded text-amber-100 focus:outline-none focus:border-amber-500/60 resize-none"
                  />
                </div>

                {/* Phiên âm */}
                <div>
                  <label className="text-[10px] text-sky-300/80 block mb-0.5">Phiên âm (Hiragana / Pinyin)</label>
                  <input
                    type="text"
                    value={b.reading}
                    onChange={(e) => onUpdateBlock(b.id, { reading: e.target.value })}
                    placeholder="Tự động tạo cho tiếng Nhật / Trung..."
                    className="w-full px-2 py-1 text-[11px] bg-zinc-900 border border-zinc-800 rounded text-sky-200 focus:outline-none focus:border-sky-500/60"
                  />
                </div>

                {/* Nghĩa Tiếng Việt */}
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-0.5">Tiếng Việt</label>
                  <textarea
                    rows={2}
                    value={b.translatedText}
                    onChange={(e) => onUpdateBlock(b.id, { translatedText: e.target.value })}
                    className="w-full px-2 py-1 text-xs bg-zinc-900 border border-zinc-700 rounded text-zinc-100 focus:outline-none focus:border-sky-500 resize-none"
                  />
                </div>

                {/* Ghi chú từ vựng */}
                {b.notes && (
                  <p className="text-[11px] text-emerald-300/90 bg-emerald-950/40 border border-emerald-500/20 rounded px-2 py-1">
                    💡 {b.notes}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
