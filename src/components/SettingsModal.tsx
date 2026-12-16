import React, { useState } from 'react';
import { Eye, EyeOff, Loader2, RefreshCw, X } from 'lucide-react';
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

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-zinc-900 border border-zinc-700 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800">
          <h2 className="text-base font-bold text-zinc-100">Cài đặt Gemini API &amp; Hiển thị</h2>
          <button onClick={onClose} className="p-1 text-zinc-400 hover:text-white rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto text-sm">
          {/* API Key */}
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
                className="w-full px-3 py-2 pr-10 bg-zinc-950 border border-zinc-700 rounded-lg text-zinc-100 focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                className="absolute right-2.5 top-2.5 text-zinc-400 hover:text-zinc-200"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[11px] text-zinc-500 mt-1">
              Lưu cục bộ trên trình duyệt của bạn, gửi thẳng tới Google API.
            </p>
          </div>

          {/* Model */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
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

            <div className="flex flex-wrap gap-1.5 pt-1">
              {(fetchedModels.length > 0 ? fetchedModels.slice(0, 8) : PRESET_MODELS).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChange({ ...settings, geminiModel: id })}
                  className={`px-2 py-0.5 rounded text-[11px] border transition ${
                    settings.geminiModel === id
                      ? 'bg-sky-600 border-sky-500 text-white font-medium'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-600'
                  }`}
                >
                  {id}
                </button>
              ))}
            </div>
            {modelMsg && <p className="text-[11px] text-emerald-400">{modelMsg}</p>}
          </div>

          {/* Tùy chọn học tập & Dịch ngầm */}
          <div className="p-3 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-2.5 text-xs">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.includeStudyNotes}
                onChange={(e) => onChange({ ...settings, includeStudyNotes: e.target.checked })}
                className="mt-0.5 accent-sky-500"
              />
              <span>
                <b className="text-zinc-200 block">Tạo phiên âm &amp; ghi chú học ngoại ngữ</b>
                <span className="text-zinc-500">
                  Tự động kèm cách đọc Hiragana (tiếng Nhật) và giải thích nhanh ngữ pháp / từ mới.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoPrefetchNext}
                onChange={(e) => onChange({ ...settings, autoPrefetchNext: e.target.checked })}
                className="mt-0.5 accent-sky-500"
              />
              <span>
                <b className="text-zinc-200 block">Tự động dịch ngầm trang kế tiếp</b>
                <span className="text-zinc-500">
                  Trong lúc bạn đọc trang hiện tại, app tự dịch sẵn trang sau và lưu cache để lật trang là xem ngay.
                </span>
              </span>
            </label>
          </div>

          {/* Giao diện thẻ dịch */}
          <div className="grid grid-cols-2 gap-3 text-xs">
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
                onChange={(e) => onChange({ ...settings, cardOpacity: Number(e.target.value) / 100 })}
                className="w-full accent-sky-500"
              />
            </div>
          </div>

          {/* Ngôn ngữ & Phong cách */}
          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-1">Ngôn ngữ đích</label>
            <input
              type="text"
              value={settings.targetLang}
              onChange={(e) => onChange({ ...settings, targetLang: e.target.value })}
              className="w-full px-3 py-1.5 text-xs bg-zinc-950 border border-zinc-700 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-1">Phong cách dịch</label>
            <textarea
              rows={2}
              value={settings.translationStyle}
              onChange={(e) => onChange({ ...settings, translationStyle: e.target.value })}
              className="w-full px-3 py-2 text-xs bg-zinc-950 border border-zinc-700 rounded-lg"
            />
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
