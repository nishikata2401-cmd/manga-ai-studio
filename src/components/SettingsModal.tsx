import React, { useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Paintbrush,
  Palette,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { getGenrePreset, MANGA_GENRES, MangaGenreId, READER_THEMES } from '../data/mangaGenres';
import { getAllApiKeys, maskApiKey } from '../services/geminiService';
import { AppSettings, TYPESET_FONTS } from '../types/manga';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onClose: () => void;
}

const PRESET_MODELS = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
  'gemini-4-neon',
  'gemini-4-carbon',
];

const REDRAW_MODELS = [
  'gemini-nano-banana-3',
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-lite-image',
  'gemini-3-pro-image',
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
  const [newKeyInput, setNewKeyInput] = useState('');
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelMsg, setModelMsg] = useState('');

  if (!open) return null;

  const keys = getAllApiKeys(settings);
  const activeIdx = keys.length > 0 ? Math.min(settings.activeApiKeyIndex || 0, keys.length - 1) : 0;

  const updateKeyList = (nextKeys: string[], nextActiveIdx: number) => {
    const clamped = nextKeys.length > 0 ? Math.max(0, Math.min(nextKeys.length - 1, nextActiveIdx)) : 0;
    onChange({
      ...settings,
      geminiApiKeys: nextKeys,
      activeApiKeyIndex: clamped,
      geminiApiKey: nextKeys[clamped] || '',
    });
  };

  const handleAddKeys = () => {
    const parsed = newKeyInput
      .split(/[\n,\s]+/)
      .map((k) => k.trim())
      .filter((k) => k.length >= 10);
    if (parsed.length === 0) return;
    const merged = Array.from(new Set([...keys, ...parsed]));
    updateKeyList(merged, keys.length === 0 ? 0 : activeIdx);
    setNewKeyInput('');
  };

  const handleRemoveKey = (idx: number) => {
    const next = keys.filter((_, i) => i !== idx);
    const nextActive = idx < activeIdx ? activeIdx - 1 : activeIdx;
    updateKeyList(next, nextActive);
  };

  const fetchLiveModels = async () => {
    const key = keys[activeIdx];
    if (!key) {
      setModelMsg('Vui lòng thêm ít nhất 1 API Key trước.');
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
      setModelMsg(`Tìm thấy ${list.length} model khả dụng từ Key #${activeIdx + 1}.`);
    } catch (err) {
      setModelMsg(`Lỗi tải model: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoadingModels(false);
    }
  };

  const allModels = Array.from(new Set([...PRESET_MODELS, ...fetchedModels]));
  const activeGenre = getGenrePreset(settings.genre);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-zinc-900 border border-zinc-700 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800">
          <h2 className="text-base font-bold text-zinc-100">Cài đặt API, Redraw, Thể loại &amp; Giao diện</h2>
          <button onClick={onClose} className="p-1 text-zinc-400 hover:text-white rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[78vh] overflow-y-auto text-sm">
          {/* Danh sách Nhiều Gemini API Key */}
          <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sky-300 flex items-center gap-1.5">
                <KeyRound className="w-4 h-4" /> Danh sách Gemini API Key ({keys.length})
              </span>
              <span className="text-[11px] text-emerald-400">
                Tự đổi Key khác khi lỗi 429 / hết quota
              </span>
            </div>

            <div className="flex gap-2 items-start">
              <textarea
                rows={2}
                value={newKeyInput}
                onChange={(e) => setNewKeyInput(e.target.value)}
                placeholder="Dán 1 hoặc nhiều API Key (mỗi dòng 1 key AIzaSy...) rồi bấm Thêm"
                className="flex-1 px-2.5 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-zinc-100 font-mono text-[11px] focus:outline-none focus:border-sky-500 resize-none"
              />
              <button
                type="button"
                onClick={handleAddKeys}
                disabled={!newKeyInput.trim()}
                className="px-3 py-2 bg-sky-600 hover:bg-sky-500 disabled:opacity-40 rounded-lg font-semibold text-white flex items-center gap-1 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" /> Thêm Key
              </button>
            </div>

            {keys.length === 0 ? (
              <p className="text-[11px] text-amber-400">Chưa có API Key nào. Hãy dán Key vào ô trên và bấm Thêm Key.</p>
            ) : (
              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {keys.map((k, idx) => {
                  const isActive = idx === activeIdx;
                  return (
                    <div
                      key={`${k}-${idx}`}
                      className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg border ${
                        isActive
                          ? 'bg-emerald-950/40 border-emerald-500/50'
                          : 'bg-zinc-900/70 border-zinc-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => updateKeyList(keys, idx)}
                        className="flex items-center gap-2 text-left flex-1 min-w-0"
                      >
                        <span className="font-bold text-zinc-400">#{idx + 1}</span>
                        <span className="font-mono text-zinc-100 truncate">{maskApiKey(k)}</span>
                        {isActive && (
                          <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-semibold flex items-center gap-1 shrink-0">
                            <CheckCircle2 className="w-3 h-3" /> Đang dùng
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveKey(idx)}
                        className="p-1 text-zinc-500 hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Model OCR / Dịch */}
          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <label className="font-semibold text-zinc-300">Model Gemini (OCR &amp; Dịch thoại)</label>
              <button
                type="button"
                onClick={fetchLiveModels}
                disabled={loadingModels || keys.length === 0}
                className="text-[11px] px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/30 disabled:opacity-40 flex items-center gap-1"
              >
                {loadingModels ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                Lấy model từ Key
              </button>
            </div>
            <input
              type="text"
              list="gemini-models-list"
              value={settings.geminiModel}
              onChange={(e) => onChange({ ...settings, geminiModel: e.target.value })}
              className="w-full px-3 py-2 bg-zinc-950 border border-zinc-700 rounded-lg text-zinc-100 focus:outline-none focus:border-sky-500"
            />
            <datalist id="gemini-models-list">
              {allModels.map((id) => (
                <option key={id} value={id} />
              ))}
            </datalist>
            <div className="flex flex-wrap gap-1.5">
              {(fetchedModels.length > 0
                ? Array.from(new Set(['gemini-helium', 'gemini-4-hydrogen', ...fetchedModels])).slice(0, 9)
                : PRESET_MODELS
              ).map((id) => (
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
            </div>
            {modelMsg && <p className="text-[11px] text-emerald-400">{modelMsg}</p>}
          </div>

          {/* Model AI Redraw nền tranh & Font Typeset */}
          <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-amber-500/30 space-y-2.5 text-xs">
            <span className="font-bold text-amber-300 flex items-center gap-1.5">
              <Paintbrush className="w-4 h-4" /> Model Gemini AI Redraw (Vẽ lại vùng chọn khớp nền)
            </span>
            <input
              type="text"
              value={settings.redrawModel}
              onChange={(e) => onChange({ ...settings, redrawModel: e.target.value })}
              placeholder="gemini-nano-banana-3"
              className="w-full px-3 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-zinc-100 focus:outline-none focus:border-amber-500"
            />
            <div className="flex flex-wrap gap-1.5">
              {REDRAW_MODELS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChange({ ...settings, redrawModel: id })}
                  className={`px-2 py-0.5 rounded text-[11px] border transition ${
                    settings.redrawModel === id
                      ? 'bg-amber-500 border-amber-400 text-zinc-950 font-semibold'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {id}
                </button>
              ))}
            </div>
            <div className="pt-1">
              <label className="block text-[11px] text-zinc-400 mb-1">Font chữ Typeset mặc định</label>
              <select
                value={settings.defaultTypesetFont}
                onChange={(e) => onChange({ ...settings, defaultTypesetFont: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-zinc-100"
              >
                {TYPESET_FONTS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>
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

          {/* Khung sáng bóng thoại */}
          <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sky-300">Khung sáng bóng thoại gốc (chế độ Thẻ 2 lề)</span>
              <svg width="76" height="32" className="overflow-visible">
                <ellipse
                  cx="38"
                  cy="16"
                  rx="32"
                  ry="12"
                  fill={hexToRgba(settings.highlightFillColor, settings.highlightFillOpacity)}
                  stroke={settings.highlightBorderColor}
                  strokeWidth={settings.highlightBorderWidth}
                  style={{ filter: `drop-shadow(0 0 5px ${hexToRgba(settings.highlightBorderColor, 0.7)})` }}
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
                <label className="block text-[11px] text-zinc-400 mb-1">Độ dày ({settings.highlightBorderWidth}px)</label>
                <input
                  type="range"
                  min={1}
                  max={8}
                  step={0.5}
                  value={settings.highlightBorderWidth}
                  onChange={(e) => onChange({ ...settings, highlightBorderWidth: Number(e.target.value) })}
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
                  Độ sáng ({Math.round(settings.highlightFillOpacity * 100)}%)
                </label>
                <input
                  type="range"
                  min={0}
                  max={60}
                  value={Math.round(settings.highlightFillOpacity * 100)}
                  onChange={(e) => onChange({ ...settings, highlightFillOpacity: Number(e.target.value) / 100 })}
                  className="w-full accent-sky-500 mt-1.5"
                />
              </div>
            </div>
          </div>

          {/* Màu nền đọc truyện */}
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
                  <span className="w-3.5 h-3.5 rounded-full border border-white/25" style={{ backgroundColor: t.swatch }} />
                  {t.label}
                </button>
              ))}
              <label className="px-2.5 py-1.5 rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 flex items-center gap-1.5 cursor-pointer">
                <input
                  type="color"
                  value={settings.customBgColor}
                  onChange={(e) => onChange({ ...settings, readerThemeId: 'custom', customBgColor: e.target.value })}
                  className="w-4 h-4 rounded bg-transparent cursor-pointer"
                />
                Màu tự chọn
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-zinc-300 mb-1">Cỡ chữ thẻ ({settings.cardFontSize}px)</label>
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
                Độ đậm thẻ ({Math.round(settings.cardOpacity * 100)}%)
              </label>
              <input
                type="range"
                min={55}
                max={100}
                value={Math.round(settings.cardOpacity * 100)}
                onChange={(e) => onChange({ ...settings, cardOpacity: Number(e.target.value) / 100 })}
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
              Tạo phiên âm (Hiragana / Pinyin) &amp; ghi chú ngữ pháp
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
              <input
                type="checkbox"
                checked={settings.autoPrefetchNext}
                onChange={(e) => onChange({ ...settings, autoPrefetchNext: e.target.checked })}
                className="accent-sky-500"
              />
              Tự động dịch ngầm trang kế tiếp
            </label>
            <div>
              <label className="block font-semibold text-zinc-300 mb-1 mt-2">Đường dẫn thư mục lưu mặc định</label>
              <input
                type="text"
                value={settings.defaultExportRoot}
                onChange={(e) => onChange({ ...settings, defaultExportRoot: e.target.value })}
                className="w-full px-3 py-1.5 bg-zinc-950 border border-zinc-700 rounded-lg font-mono text-[11px] text-emerald-300"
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
