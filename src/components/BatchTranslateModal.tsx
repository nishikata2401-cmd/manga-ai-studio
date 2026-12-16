import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Play, X, Zap } from 'lucide-react';
import { MangaPage } from '../types/manga';

interface BatchTranslateModalProps {
  open: boolean;
  pages: MangaPage[];
  currentPageIndex: number;
  onStart: (startIndex: number, endIndex: number, skipCached: boolean, concurrency: number) => void;
  onClose: () => void;
}

const QUICK_COUNTS = [10, 20, 30, 50, 100];

export const BatchTranslateModal: React.FC<BatchTranslateModalProps> = ({
  open,
  pages,
  currentPageIndex,
  onStart,
  onClose,
}) => {
  const total = pages.length;
  const [fromPage, setFromPage] = useState(1);
  const [toPage, setToPage] = useState(10);
  const [skipCached, setSkipCached] = useState(true);
  const [concurrency, setConcurrency] = useState(2);

  useEffect(() => {
    if (!open || total === 0) return;
    const start = Math.min(total, currentPageIndex + 1);
    const end = Math.min(total, start + 19); // mặc định 20 trang từ trang hiện tại
    setFromPage(start);
    setToPage(end);
  }, [open, currentPageIndex, total]);

  const stats = useMemo(() => {
    if (total === 0) return { s: 0, e: 0, rangeCount: 0, cachedCount: 0, toRunCount: 0 };
    const s = Math.max(1, Math.min(total, fromPage));
    const e = Math.max(s, Math.min(total, toPage));
    let cachedCount = 0;
    for (let i = s - 1; i <= e - 1; i++) {
      const p = pages[i];
      if (p && p.status === 'done' && p.blocks.length > 0) cachedCount++;
    }
    const rangeCount = e - s + 1;
    const toRunCount = skipCached ? rangeCount - cachedCount : rangeCount;
    return { s, e, rangeCount, cachedCount, toRunCount };
  }, [pages, total, fromPage, toPage, skipCached]);

  if (!open) return null;

  const applyQuickCount = (count: number) => {
    const start = Math.min(total, currentPageIndex + 1);
    setFromPage(start);
    setToPage(Math.min(total, start + count - 1));
  };

  const applyAllPages = () => {
    setFromPage(1);
    setToPage(total);
  };

  const handleConfirm = () => {
    if (stats.toRunCount <= 0) return;
    onStart(stats.s - 1, stats.e - 1, skipCached, concurrency);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-zinc-900 border border-zinc-700 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-base font-bold text-zinc-100 flex items-center gap-2">
            <Zap className="w-4 h-4 text-emerald-400" /> Dịch Hàng Loạt
          </h2>
          <button onClick={onClose} className="p-1 text-zinc-400 hover:text-white rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {/* Chọn nhanh số trang */}
          <div className="space-y-2">
            <span className="font-semibold text-zinc-300 block">
              Chọn nhanh (từ trang #{currentPageIndex + 1}):
            </span>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_COUNTS.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => applyQuickCount(n)}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-sky-600/25 border border-zinc-700 hover:border-sky-500 text-zinc-200 font-medium transition"
                >
                  +{n} trang
                </button>
              ))}
              <button
                type="button"
                onClick={applyAllPages}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/50 text-emerald-300 font-semibold transition"
              >
                Dịch hết cả file ({total} trang)
              </button>
            </div>
          </div>

          {/* Nhập phạm vi từ trang -> trang */}
          <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-3">
            <span className="font-semibold text-zinc-300 block">Hoặc chọn chính xác phạm vi:</span>
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <label className="text-[11px] text-zinc-400 block mb-1">Từ trang</label>
                <input
                  type="number"
                  min={1}
                  max={total}
                  value={fromPage}
                  onChange={(e) => setFromPage(Number(e.target.value) || 1)}
                  className="w-full px-3 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-sm font-bold text-center text-zinc-100 focus:outline-none focus:border-sky-500"
                />
              </div>
              <span className="text-zinc-500 font-bold mt-4">→</span>
              <div className="flex-1">
                <label className="text-[11px] text-zinc-400 block mb-1">Đến trang</label>
                <input
                  type="number"
                  min={1}
                  max={total}
                  value={toPage}
                  onChange={(e) => setToPage(Number(e.target.value) || total)}
                  className="w-full px-3 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-sm font-bold text-center text-zinc-100 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] pt-1 border-t border-zinc-800/80">
              <span className="text-zinc-400">
                Tổng phạm vi: <b className="text-zinc-200">{stats.rangeCount}</b> trang
              </span>
              <span className="text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Sẽ dịch: <b>{stats.toRunCount}</b> trang
              </span>
            </div>
          </div>

          {/* Tùy chọn bỏ qua trang đã lưu & tốc độ */}
          <div className="space-y-2.5">
            <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
              <input
                type="checkbox"
                checked={skipCached}
                onChange={(e) => setSkipCached(e.target.checked)}
                className="accent-emerald-500"
              />
              Bỏ qua các trang đã dịch lưu sẵn ({stats.cachedCount} trang trong vùng chọn)
            </label>

            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-400">Tốc độ song song:</span>
              <div className="flex bg-zinc-950 rounded-lg p-0.5 border border-zinc-800">
                {[1, 2, 3].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setConcurrency(c)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                      concurrency === c
                        ? 'bg-sky-600 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {c} trang/lượt
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-zinc-800 flex items-center justify-end gap-2 bg-zinc-900">
          <button
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300"
          >
            Hủy
          </button>
          <button
            onClick={handleConfirm}
            disabled={stats.toRunCount <= 0}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 shadow"
          >
            <Play className="w-3.5 h-3.5" /> Bắt đầu dịch ({stats.toRunCount} trang)
          </button>
        </div>
      </div>
    </div>
  );
};
