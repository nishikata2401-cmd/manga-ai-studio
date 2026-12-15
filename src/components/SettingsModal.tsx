import React, { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, RefreshCw, Server, X, XCircle } from 'lucide-react';
import { AppSettings, MANGA_FONTS } from '../types/manga';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onClose: () => void;
}

const PRESET_MODELS = [
  { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen (Mặc định - Nhanh, có Free)' },
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (Siêu nhanh, có Free)' },
  { id: 'gemini-3.6-flash', label: 'gemini-3.6-flash' },
  { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash' },
  { id: 'gemini-4-neon', label: 'gemini-4-neon (Dịch mượt, suy luận sâu)' },
  { id: 'gemini-4-carbon', label: 'gemini-4-carbon (Mạnh nhất)' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  onChange,
  onClose,
}) => {
  const [showKey, setShowKey] = useState(false);
  const [colabStatus, setColabStatus] = useState<'idle' | 'testing' | 'ok' | 'fail'>('idle');
  const [colabMsg, setColabMsg] = useState('');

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
      setModelMsg(`Đã tìm thấy ${list.length} model khả dụng từ Key của bạn.`);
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

  const testColab = async () => {
    const url = settings.colabUrl.trim().replace(/\/+$/, '');
    if (!url) return;
    setColabStatus('testing');
    setColabMsg('');
    try {
      const res = await fetch(`${url}/health`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setColabStatus('ok');
      setColabMsg(
        `Kết nối tốt! Model: ${data.model || 'LaMa'} (${String(data.device || 'GPU').toUpperCase()})`
      );
    } catch (err) {
      setColabStatus('fail');
      setColabMsg(err instanceof Error ? err.message : 'Không thể kết nối tới Colab.');
    }
  };

  const allModelIds = Array.from(
    new Set([...fetchedModels, ...PRESET_MODELS.map((m) => m.id)])
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-zinc-900 border border-zinc-700 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800">
          <h2 className="text-base font-bold text-zinc-100">Cài đặt API &amp; AI Backend</h2>
          <button onClick={onClose} className="p-1 text-zinc-400 hover:text-white rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-sm">
          {/* Gemini API Key */}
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
                className="w-full px-3 py-2 pr-10 bg-zinc-950 border border-zinc-700 rounded-lg text-zinc-100 focus:outline-none focus:border-indigo-500"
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
              Key chỉ lưu cục bộ trong trình duyệt của bạn (localStorage), gửi trực tiếp tới Google API.
            </p>
          </div>

          {/* Gemini Model */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-zinc-300">Model Gemini</label>
              <button
                type="button"
                onClick={fetchLiveModels}
                disabled={loadingModels || !settings.geminiApiKey.trim()}
                className="text-[11px] px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 disabled:opacity-40 flex items-center gap-1"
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
              list="gemini-models"
              value={settings.geminiModel}
              onChange={(e) => onChange({ ...settings, geminiModel: e.target.value })}
              placeholder="VD: gemini-4-hydrogen"
              className="w-full px-3 py-2 bg-zinc-950 border border-zinc-700 rounded-lg text-zinc-100 focus:outline-none focus:border-indigo-500"
            />
            <datalist id="gemini-models">
              {allModelIds.map((id) => (
                <option key={id} value={id} />
              ))}
            </datalist>

            {/* Nút chọn nhanh model mới nhất */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {(fetchedModels.length > 0 ? fetchedModels.slice(0, 8) : PRESET_MODELS.map((m) => m.id)).map(
                (id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onChange({ ...settings, geminiModel: id })}
                    className={`px-2 py-0.5 rounded text-[11px] border transition ${
                      settings.geminiModel === id
                        ? 'bg-indigo-600 border-indigo-500 text-white font-medium'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-600'
                    }`}
                  >
                    {id}
                  </button>
                )
              )}
            </div>

            {modelMsg && <p className="text-[11px] text-emerald-400">{modelMsg}</p>}
          </div>

          {/* Google Colab URL */}
          <div className="p-3.5 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                <Server className="w-4 h-4" /> Google Colab LaMa AI (Vẽ lại nền tranh)
              </label>
              <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.autoInpaintBgWithColab}
                  onChange={(e) => onChange({ ...settings, autoInpaintBgWithColab: e.target.checked })}
                  className="accent-indigo-500"
                />
                Tự động dùng
              </label>
            </div>
            <div className="flex gap-2">
              <input
                type="url"
                value={settings.colabUrl}
                onChange={(e) => {
                  onChange({ ...settings, colabUrl: e.target.value });
                  setColabStatus('idle');
                }}
                placeholder="https://xxxxx.trycloudflare.com"
                className="flex-1 px-3 py-1.5 text-xs bg-zinc-900 border border-zinc-700 rounded-lg text-zinc-100 focus:outline-none focus:border-amber-500"
              />
              <button
                type="button"
                onClick={testColab}
                disabled={!settings.colabUrl.trim() || colabStatus === 'testing'}
                className="px-3 py-1.5 text-xs bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 rounded-lg font-medium"
              >
                {colabStatus === 'testing' ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Kiểm tra'}
              </button>
            </div>
            {colabStatus === 'ok' && (
              <p className="text-xs text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> {colabMsg}
              </p>
            )}
            {colabStatus === 'fail' && (
              <p className="text-xs text-rose-400 flex items-center gap-1">
                <XCircle className="w-3.5 h-3.5" /> {colabMsg}
              </p>
            )}
            <p className="text-[11px] text-zinc-500">
              Chạy file <code className="text-zinc-300">colab/Manga_AI_Backend.py</code> trên Google Colab (T4 GPU) để lấy link. Không bắt buộc nếu truyện chỉ có bóng thoại nền trắng.
            </p>
          </div>

          {/* Ngôn ngữ & Phong cách dịch */}
          <div className="grid grid-cols-2 gap-3">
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
              <label className="block text-xs font-semibold text-zinc-300 mb-1">Font mặc định</label>
              <select
                value={settings.defaultFont}
                onChange={(e) => onChange({ ...settings, defaultFont: e.target.value })}
                className="w-full px-3 py-1.5 text-xs bg-zinc-950 border border-zinc-700 rounded-lg"
              >
                {MANGA_FONTS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-1">Phong cách dịch thuật</label>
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
            className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-sm font-semibold text-white"
          >
            Lưu &amp; Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
