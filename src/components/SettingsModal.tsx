import React, { useState } from 'react';
import { Eye, EyeOff, Loader2, Palette, RefreshCw, ShieldCheck, Sparkles, X } from 'lucide-react';
import { getGenrePreset, MANGA_GENRES, MangaGenreId, READER_THEMES } from '../data/mangaGenres';
import { AppSettings } from '../types/manga';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onClose: () => void;
}

const PRESET_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
  'gemini-4-neon',
  'gemini-4-carbon',
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(56, 189, 248, ${alpha})`;
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  onChange,
  onClose,
}) => {
  const [showKey, setShowKey] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelMsg, setModelMsg] = useState('');

  if (!open) return null;

  const fetchLiveModels = async () => {
    const key = settings.geminiApiKey.trim();
    if (!key) {
      setModelMsg('Vui lòng nhập API Key trước.');
      return;
    }
    setLoadingModels(true);
    setModelMsg('');
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list: string[] = (data.models || [])
        .filter((m: { supportedGenerationMethods?: string[] }) =>
          m.supportedGenerationMethods?.includes('generateContent')
        )
        .map((m: { name: string }) => m.name.replace(/^models\//, ''))
        .filter((id: string) => id.includes('gemini'));

      setFetchedModels(list);
      setModelMsg(`Tìm thấy ${list.length} model khả dụng từ Key của bạn.`);
      if (list.length > 0 && !list.includes(settings.geminiModel)) {
        const preferred =
          list.find((m) => m === 'gemini-4-hydrogen') ||
          list.find((m) => m === 'gemini-3.5-flash-lite') ||
          list[0];
        onChange({ ...settings, geminiModel: preferred });
      }
    } catch (err) {
      setModelMsg(`Lỗi tải model: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoadingModels(false);
    }
  };

  const allModels = Array.from(new Set([...fetchedModels, ...PRESET_MODELS]));
  const activeGenre = getGenrePreset(settings.genre);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-zinc-900 border border-zinc-700 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800">
          <h2 className="text-base font-bold text-zinc-100">Cài đặt API, Thể loại &amp; Giao diện</h2>
          <button onClick={onClose} className="p-1 text-zinc-400 hover:text-white rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[78vh] overflow-y-auto text-sm">
          {/* API Key & Model */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1">
                Gemini API Key <span className="text-rose-400">*</span>
              </label>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={settings.geminiApiKey}
                  onChange={(e) => onChange({ ...settings, geminiApiKey: e.target.value })}
                  placeholder="AIzaSy..."
                  className="w-full px-3 py-2 pr-10 bg-zinc-950 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  className="absolute right-2.5 top-2 text-zinc-400 hover:text-zinc-200"
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-zinc-300">Model Gemini</label>
                <button
                  type="button"
                  onClick={fetchLiveModels}
                  disabled={loadingModels || !settings.geminiApiKey.trim()}
                  className="text-[11px] px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/30 disabled:opacity-40 flex items-center gap-1"
                >
                  {loadingModels ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3 h-3" />
                  )}
                  Lấy model
                </button>
              </div>
              <input
                type="text"
                list="gemini-models-list"
                value={settings.geminiModel}
                onChange={(e) => onChange({ ...settings, geminiModel: e.target.value })}
                className="w-full px-3 py-2 bg-zinc-950 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-sky-500"
              />
              <datalist id="gemini-models-list">
                {allModels.map((id) => (
                  <option key={id} value={id} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 -mt-2">
            {(fetchedModels.length > 0 ? fetchedModels.slice(0, 8) : PRESET_MODELS).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => onChange({ ...settings, geminiModel: id })}
                className={`px-2 py-0.5 rounded text-[11px] border transition ${
                  settings.geminiModel === id
                    ? 'bg-sky-600 border-sky-500 text-white font-medium'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {id}
              </button>
            ))}
            {modelMsg && <span className="text-[11px] text-emerald-400 w-full">{modelMsg}</span>}
          </div>

          {/* Thể loại truyện & Chặn mày-tao */}
          <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <label className="font-bold text-amber-300 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4" /> Thể loại truyện đang dịch
              </label>
              <select
                value={settings.genre}
                onChange={(e) => onChange({ ...settings, genre: e.target.value as MangaGenreId })}
                className="px-2.5 py-1.5 bg-zinc-900 border border-amber-500/40 rounded-lg text-amber-200 font-medium"
              >
                {MANGA_GENRES.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed bg-zinc-900/70 p-2 rounded-lg border border-zinc-800">
              {activeGenre.promptGuide}
            </p>

            <label className="flex items-center gap-2 cursor-pointer text-emerald-300 font-medium">
              <input
                type="checkbox"
                checked={settings.strictNoMayTao}
                onChange={(e) => onChange({ ...settings, strictNoMayTao: e.target.checked })}
                className="accent-emerald-500"
              />
              <ShieldCheck className="w-4 h-4 shrink-0" />
              Khóa cứng: Tuyệt đối cấm xưng &quot;mày - tao&quot; giữa nhân vật Nam và Nữ
            </label>
          </div>

          {/* Tùy chỉnh khung sáng bóng thoại khi bấm vào thẻ dịch */}
          <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sky-300">Khung sáng bóng thoại gốc (khi bấm thẻ dịch)</span>
              {/* Ô xem trước trực quan */}
              <svg width="76" height="32" className="overflow-visible">
                <ellipse
                  cx="38"
                  cy="16"
                  rx="32"
                  ry="12"
                  fill={hexToRgba(settings.highlightFillColor, settings.highlightFillOpacity)}
                  stroke={settings.highlightBorderColor}
                  strokeWidth={settings.highlightBorderWidth}
                  style={{
                    filter: `drop-shadow(0 0 5px ${hexToRgba(settings.highlightBorderColor, 0.7)})`,
                  }}
                />
              </svg>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Màu viền</label>
                <input
                  type="color"
                  value={settings.highlightBorderColor}
                  onChange={(e) => onChange({ ...settings, highlightBorderColor: e.target.value })}
                  className="w-full h-8 rounded bg-zinc-900 border border-zinc-700 cursor-pointer"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Độ dày viền ({settings.highlightBorderWidth}px)
                </label>
                <input
                  type="range"
                  min={1}
                  max={8}
                  step={0.5}
                  value={settings.highlightBorderWidth}
                  onChange={(e) =>
                    onChange({ ...settings, highlightBorderWidth: Number(e.target.value) })
                  }
                  className="w-full accent-sky-500 mt-1.5"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Màu nền viền</label>
                <input
                  type="color"
                  value={settings.highlightFillColor}
                  onChange={(e) => onChange({ ...settings, highlightFillColor: e.target.value })}
                  className="w-full h-8 rounded bg-zinc-900 border border-zinc-700 cursor-pointer"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Độ sáng nền ({Math.round(settings.highlightFillOpacity * 100)}%)
                </label>
                <input
                  type="range"
                  min={0}
                  max={60}
                  value={Math.round(settings.highlightFillOpacity * 100)}
                  onChange={(e) =>
                    onChange({ ...settings, highlightFillOpacity: Number(e.target.value) / 100 })
                  }
                  className="w-full accent-sky-500 mt-1.5"
                />
              </div>
            </div>
          </div>

          {/* Đổi màu nền đọc truyện */}
          <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-2.5 text-xs">
            <span className="font-bold text-zinc-200 flex items-center gap-1.5">
              <Palette className="w-4 h-4 text-sky-400" /> Màu nền đọc truyện
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {READER_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onChange({ ...settings, readerThemeId: t.id })}
                  className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 transition ${
                    settings.readerThemeId === t.id
                      ? 'border-sky-400 bg-sky-500/15 text-white font-semibold'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <span
                    className="w-3.5 h-3.5 rounded-full border border-white/25"
                    style={{ backgroundColor: t.swatch }}
                  />
                  {t.label}
                </button>
              ))}
              <label
                className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer ${
                  settings.readerThemeId === 'custom'
                    ? 'border-sky-400 bg-sky-500/15 text-white font-semibold'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                }`}
              >
                <input
                  type="color"
                  value={settings.customBgColor}
                  onChange={(e) =>
                    onChange({
                      ...settings,
                      readerThemeId: 'custom',
                      customBgColor: e.target.value,
                    })
                  }
                  className="w-4 h-4 rounded bg-transparent cursor-pointer"
                />
                Màu tự chọn
              </label>
            </div>
          </div>

          {/* Cỡ chữ thẻ, Độ đậm thẻ, Học tập & Đường dẫn lưu mặc định */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-zinc-300 mb-1">
                Cỡ chữ thẻ dịch ({settings.cardFontSize}px)
              </label>
              <input
                type="range"
                min={11}
                max={20}
                value={settings.cardFontSize}
                onChange={(e) => onChange({ ...settings, cardFontSize: Number(e.target.value) })}
                className="w-full accent-sky-500"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-300 mb-1">
                Độ đậm nền thẻ ({Math.round(settings.cardOpacity * 100)}%)
              </label>
              <input
                type="range"
                min={55}
                max={100}
                value={Math.round(settings.cardOpacity * 100)}
                onChange={(e) =>
                  onChange({ ...settings, cardOpacity: Number(e.target.value) / 100 })
                }
                className="w-full accent-sky-500"
              />
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
              <input
                type="checkbox"
                checked={settings.includeStudyNotes}
                onChange={(e) => onChange({ ...settings, includeStudyNotes: e.target.checked })}
                className="accent-sky-500"
              />
              Tạo phiên âm (Hiragana / Pinyin) &amp; ghi chú ngữ pháp học ngoại ngữ
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
              <input
                type="checkbox"
                checked={settings.autoPrefetchNext}
                onChange={(e) => onChange({ ...settings, autoPrefetchNext: e.target.checked })}
                className="accent-sky-500"
              />
              Tự động dịch ngầm trang kế tiếp trong lúc đọc
            </label>
          </div>

          <div className="space-y-2 text-xs">
            <div>
              <label className="block font-semibold text-zinc-300 mb-1">
                Đường dẫn thư mục lưu mặc định
              </label>
              <input
                type="text"
                value={settings.defaultExportRoot}
                onChange={(e) => onChange({ ...settings, defaultExportRoot: e.target.value })}
                className="w-full px-3 py-1.5 bg-zinc-950 border border-zinc-700 rounded-lg font-mono text-[11px] text-emerald-300"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-300 mb-1">Phong cách dịch bổ sung</label>
              <textarea
                rows={2}
                value={settings.translationStyle}
                onChange={(e) => onChange({ ...settings, translationStyle: e.target.value })}
                className="w-full px-3 py-1.5 bg-zinc-950 border border-zinc-700 rounded-lg"
              />
            </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-zinc-800 flex justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2 bg-sky-600 hover:bg-sky-500 rounded-lg text-sm font-semibold text-white"
          >
            Lưu &amp; Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
