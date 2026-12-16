import React, { useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  CheckCircle2,
  Clock,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  getRelationshipPresetById,
  JP_RELATIONSHIP_PRESETS,
} from '../data/jpRelationships';
import { extractChapters } from '../services/fileLoader';
import { scanMangaContextWithGemini } from '../services/geminiService';
import {
  AppSettings,
  DEFAULT_CUSTOM_RULES,
  MangaPage,
  RelationshipEntry,
  StoryContext,
} from '../types/manga';

interface ContextModalProps {
  open: boolean;
  pages: MangaPage[];
  settings: AppSettings;
  context: StoryContext | null;
  isSavedPermanently: boolean;
  onUpdateTempContext: (next: StoryContext | null) => void;
  onSavePermanentContext: (ctx: StoryContext) => Promise<void>;
  onDeletePermanentContext: () => Promise<void>;
  onClose: () => void;
}

type ScanScope = 'range' | 'chapter' | 'all';
type ModalTab = 'overview' | 'details';

export const ContextModal: React.FC<ContextModalProps> = ({
  open,
  pages,
  settings,
  context,
  isSavedPermanently,
  onUpdateTempContext,
  onSavePermanentContext,
  onDeletePermanentContext,
  onClose,
}) => {
  const chapters = useMemo(() => extractChapters(pages), [pages]);

  const [activeTab, setActiveTab] = useState<ModalTab>('overview');
  const [scope, setScope] = useState<ScanScope>(chapters.length > 1 ? 'chapter' : 'range');
  const [fromPage, setFromPage] = useState(1);
  const [toPage, setToPage] = useState(Math.min(20, Math.max(1, pages.length)));
  const [selectedChapterIdx, setSelectedChapterIdx] = useState(0);

  const [scanning, setScanning] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const stopRef = useRef(false);

  if (!open) return null;

  const handleStartScan = async () => {
    if (pages.length === 0 || scanning) return;
    setErrorMsg('');
    stopRef.current = false;

    let targetPages: MangaPage[] = [];
    let rangeLabel = '';

    if (scope === 'all') {
      targetPages = pages;
      rangeLabel = `Toàn bộ file (${pages.length} trang)`;
    } else if (scope === 'chapter') {
      const ch = chapters[selectedChapterIdx] || chapters[0];
      if (ch) {
        targetPages = pages.slice(ch.startIndex, ch.endIndex + 1);
        rangeLabel = `Chương: ${ch.name} (Trang ${ch.startIndex + 1} - ${ch.endIndex + 1})`;
      }
    } else {
      const s = Math.max(1, Math.min(pages.length, fromPage));
      const e = Math.max(s, Math.min(pages.length, toPage));
      targetPages = pages.slice(s - 1, e);
      rangeLabel = `Trang ${s} đến trang ${e}`;
    }

    if (targetPages.length === 0) {
      setErrorMsg('Phạm vi chọn không hợp lệ.');
      return;
    }

    setScanning(true);
    setProgressPct(5);
    setProgressText(`Đang chuẩn bị quét ${targetPages.length} trang...`);

    try {
      const result = await scanMangaContextWithGemini(
        targetPages,
        rangeLabel,
        settings,
        context,
        (done, total, msg) => {
          setProgressPct(Math.max(8, Math.round((done / Math.max(1, total)) * 100)));
          setProgressText(msg);
        },
        () => stopRef.current
      );
      // Mặc định sau khi quét là LƯU TẠM (thoát app sẽ mất trừ khi người dùng bấm Lưu vĩnh viễn)
      onUpdateTempContext(result);
      setActiveTab('overview');
      setProgressText('Hoàn tất quét ngữ cảnh! (Đang ở chế độ Lưu tạm — bấm nút "Lưu vĩnh viễn" nếu muốn giữ lại)');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setScanning(false);
    }
  };

  const ensureContext = (): StoryContext =>
    context || {
      summary: '',
      progressionSummary: '',
      characters: [],
      relationships: [],
      glossary: [],
      customRules: DEFAULT_CUSTOM_RULES,
      scannedRangeLabel: 'Tạo thủ công',
      updatedAt: Date.now(),
    };

  const patchContext = (patch: Partial<StoryContext>) => {
    onUpdateTempContext({ ...ensureContext(), ...patch, updatedAt: Date.now() });
  };

  const updateRelationship = (id: string, patch: Partial<RelationshipEntry>) => {
    const ctx = ensureContext();
    patchContext({
      relationships: ctx.relationships.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  };

  const handlePresetChange = (relId: string, presetId: string) => {
    const preset = getRelationshipPresetById(presetId);
    updateRelationship(relId, {
      presetId: preset.id,
      aSelf: preset.aSelf,
      aCallsB: preset.aCallsB,
      bSelf: preset.bSelf,
      bCallsA: preset.bCallsA,
      tone: preset.tone,
    });
  };

  const handleAddRelationship = () => {
    const ctx = ensureContext();
    const preset = getRelationshipPresetById('classmates_mf');
    const newRel: RelationshipEntry = {
      id: `rel-${Date.now()}`,
      charA: ctx.characters[0]?.name || 'Nhân vật A',
      charB: ctx.characters[1]?.name || 'Nhân vật B',
      presetId: preset.id,
      aSelf: preset.aSelf,
      aCallsB: preset.aCallsB,
      bSelf: preset.bSelf,
      bCallsA: preset.bCallsA,
      tone: preset.tone,
      progression: '',
    };
    patchContext({ relationships: [...ctx.relationships, newRel] });
  };

  const handleAddGlossary = () => {
    const ctx = ensureContext();
    patchContext({
      glossary: [
        ...ctx.glossary,
        { id: `gl-${Date.now()}`, term: '', translation: '', note: '' },
      ],
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-zinc-900 border border-zinc-700 rounded-2xl w-full max-w-4xl max-h-[88vh] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <BookMarked className="w-5 h-5 text-sky-400" />
            <h2 className="text-base font-bold text-zinc-100">Quét &amp; Quản lý Ngữ cảnh Truyện</h2>

            {context && (
              isSavedPermanently ? (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> Đã lưu vĩnh viễn cho file này
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/20 border border-amber-500/40 text-amber-300 flex items-center gap-1">
                  <Clock className="w-3 h-3" /> Đang lưu tạm (thoát sẽ tự xóa)
                </span>
              )
            )}
          </div>

          <button onClick={onClose} className="p-1 text-zinc-400 hover:text-white rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Khu vực chọn phạm vi & bấm Quét */}
        <div className="px-5 py-3 bg-zinc-950/70 border-b border-zinc-800 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex bg-zinc-900 rounded-lg p-0.5 border border-zinc-800">
              <button
                onClick={() => setScope('range')}
                className={`px-2.5 py-1 rounded-md ${
                  scope === 'range' ? 'bg-sky-600 text-white font-semibold' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Từ trang → trang
              </button>
              <button
                onClick={() => setScope('chapter')}
                className={`px-2.5 py-1 rounded-md ${
                  scope === 'chapter' ? 'bg-sky-600 text-white font-semibold' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Theo Chương ({chapters.length})
              </button>
              <button
                onClick={() => setScope('all')}
                className={`px-2.5 py-1 rounded-md ${
                  scope === 'all' ? 'bg-sky-600 text-white font-semibold' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Cả file ({pages.length} trang)
              </button>
            </div>

            {scope === 'range' && (
              <div className="flex items-center gap-1.5">
                <span className="text-zinc-400">Trang</span>
                <input
                  type="number"
                  min={1}
                  max={pages.length}
                  value={fromPage}
                  onChange={(e) => setFromPage(Number(e.target.value) || 1)}
                  className="w-16 px-2 py-1 bg-zinc-900 border border-zinc-700 rounded text-center"
                />
                <span className="text-zinc-400">→</span>
                <input
                  type="number"
                  min={1}
                  max={pages.length}
                  value={toPage}
                  onChange={(e) => setToPage(Number(e.target.value) || 1)}
                  className="w-16 px-2 py-1 bg-zinc-900 border border-zinc-700 rounded text-center"
                />
              </div>
            )}

            {scope === 'chapter' && (
              <select
                value={selectedChapterIdx}
                onChange={(e) => setSelectedChapterIdx(Number(e.target.value))}
                className="px-2.5 py-1 bg-zinc-900 border border-zinc-700 rounded-lg max-w-xs"
              >
                {chapters.map((ch, idx) => (
                  <option key={`${ch.name}-${idx}`} value={idx}>
                    {ch.name} (Trang {ch.startIndex + 1} - {ch.endIndex + 1} • {ch.count} trang)
                  </option>
                ))}
              </select>
            )}

            <div className="ml-auto flex items-center gap-2">
              {!scanning ? (
                <button
                  onClick={handleStartScan}
                  disabled={pages.length === 0}
                  className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-40 rounded-lg text-xs font-semibold text-white flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Quét ngữ cảnh
                </button>
              ) : (
                <button
                  onClick={() => {
                    stopRef.current = true;
                  }}
                  className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-500 rounded-lg text-xs font-semibold text-white flex items-center gap-1.5"
                >
                  <Square className="w-3.5 h-3.5" /> Dừng quét
                </button>
              )}
            </div>
          </div>

          {scanning && (
            <div className="space-y-1">
              <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-sky-500 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <p className="text-[11px] text-sky-300 flex items-center gap-1.5">
                <Loader2 className="w-3 h-3 animate-spin" /> {progressText}
              </p>
            </div>
          )}

          {!scanning && progressText && !errorMsg && (
            <p className="text-[11px] text-emerald-400">{progressText}</p>
          )}
          {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}
        </div>

        {/* Thanh chuyển Tab: Tổng quan vs Chi tiết */}
        <div className="px-5 pt-2.5 border-b border-zinc-800 flex items-center justify-between shrink-0">
          <div className="flex gap-2 text-xs">
            <button
              onClick={() => setActiveTab('overview')}
              className={`px-3 py-2 border-b-2 font-semibold transition ${
                activeTab === 'overview'
                  ? 'border-sky-500 text-sky-300'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Tổng quan (Cốt truyện • Nhân vật • Tiến triển)
            </button>
            <button
              onClick={() => setActiveTab('details')}
              className={`px-3 py-2 border-b-2 font-semibold transition flex items-center gap-1.5 ${
                activeTab === 'details'
                  ? 'border-amber-400 text-amber-300'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Chi tiết (Quan hệ • Xưng hô • Dùng từ)
              {context && context.relationships.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-zinc-800 text-[10px]">
                  {context.relationships.length}
                </span>
              )}
            </button>
          </div>

          {context?.scannedRangeLabel && (
            <span className="text-[11px] text-zinc-500 hidden sm:inline">
              Phạm vi: {context.scannedRangeLabel}
            </span>
          )}
        </div>

        {/* Nội dung Tab */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-sm">
          {!context ? (
            <div className="text-center py-12 text-zinc-500 space-y-2">
              <p className="text-sm text-zinc-300 font-medium">Chưa có dữ liệu ngữ cảnh cho bộ truyện này</p>
              <p className="text-xs max-w-md mx-auto">
                Chọn phạm vi (từ trang → trang, theo Chương, hoặc cả file) rồi bấm <b>Quét ngữ cảnh</b>. Hệ thống
                sẽ tự nhận diện cốt truyện, nhân vật và gán sẵn bảng xưng hô chuẩn truyện Nhật (tuyệt đối không
                dùng mày-tao giữa nam và nữ).
              </p>
            </div>
          ) : activeTab === 'overview' ? (
            /* TAB 1: TỔNG QUAN — Chỉ hiển thị Cốt truyện, Nhân vật và Tiến triển */
            <div className="space-y-5">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-sky-400 mb-1.5">
                  Tóm tắt cốt truyện
                </h3>
                <textarea
                  rows={4}
                  value={context.summary}
                  onChange={(e) => patchContext({ summary: e.target.value })}
                  placeholder="Chưa có tóm tắt cốt truyện..."
                  className="w-full px-3 py-2 text-sm bg-zinc-950 border border-zinc-800 rounded-xl text-zinc-100 leading-relaxed focus:outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-sky-400">
                    Nhân vật ({context.characters.length})
                  </h3>
                  <button
                    onClick={() =>
                      patchContext({
                        characters: [
                          ...context.characters,
                          { id: `c-${Date.now()}`, name: 'Tên mới', gender: 'Không rõ', role: '' },
                        ],
                      })
                    }
                    className="text-xs px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Thêm nhân vật
                  </button>
                </div>

                {context.characters.length === 0 ? (
                  <p className="text-xs text-zinc-500">Chưa phát hiện nhân vật.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {context.characters.map((c) => (
                      <div
                        key={c.id}
                        className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1.5"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={c.name}
                            onChange={(e) =>
                              patchContext({
                                characters: context.characters.map((x) =>
                                  x.id === c.id ? { ...x, name: e.target.value } : x
                                ),
                              })
                            }
                            className="flex-1 px-2 py-1 text-xs font-bold bg-zinc-900 border border-zinc-800 rounded text-zinc-100"
                          />
                          <select
                            value={c.gender}
                            onChange={(e) =>
                              patchContext({
                                characters: context.characters.map((x) =>
                                  x.id === c.id
                                    ? { ...x, gender: e.target.value as 'Nam' | 'Nữ' | 'Không rõ' }
                                    : x
                                ),
                              })
                            }
                            className="px-2 py-1 text-xs bg-zinc-900 border border-zinc-800 rounded text-amber-300"
                          >
                            <option value="Nam">Nam</option>
                            <option value="Nữ">Nữ</option>
                            <option value="Không rõ">Không rõ</option>
                          </select>
                          <button
                            onClick={() =>
                              patchContext({
                                characters: context.characters.filter((x) => x.id !== c.id),
                              })
                            }
                            className="p-1 text-zinc-500 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <input
                          type="text"
                          value={c.role}
                          onChange={(e) =>
                            patchContext({
                              characters: context.characters.map((x) =>
                                x.id === c.id ? { ...x, role: e.target.value } : x
                              ),
                            })
                          }
                          placeholder="Vai trò, tính cách..."
                          className="w-full px-2 py-1 text-xs bg-zinc-900/60 border border-zinc-800/80 rounded text-zinc-300"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-sky-400 mb-1.5">
                  Tiến triển mối quan hệ
                </h3>
                <textarea
                  rows={3}
                  value={context.progressionSummary}
                  onChange={(e) => patchContext({ progressionSummary: e.target.value })}
                  placeholder="Chưa ghi nhận tiến triển rõ rệt..."
                  className="w-full px-3 py-2 text-sm bg-zinc-950 border border-zinc-800 rounded-xl text-zinc-100 leading-relaxed focus:outline-none focus:border-sky-500"
                />
                {context.relationships.some((r) => r.progression) && (
                  <ul className="mt-2 space-y-1 text-xs text-zinc-300 bg-zinc-950/60 border border-zinc-800/80 rounded-xl p-3">
                    {context.relationships
                      .filter((r) => r.progression)
                      .map((r) => (
                        <li key={`prog-${r.id}`}>
                          <span className="text-sky-300 font-semibold">
                            {r.charA} ↔ {r.charB}:
                          </span>{' '}
                          {r.progression}
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            </div>
          ) : (
            /* TAB 2: CHI TIẾT — Mối quan hệ (File hệ thống), Xưng hô, Dùng từ & Quy tắc */
            <div className="space-y-6">
              {/* Quy tắc dùng từ cứng */}
              <div className="p-3.5 rounded-xl bg-amber-950/25 border border-amber-500/30 space-y-1.5">
                <label className="text-xs font-bold text-amber-300 block">
                  Quy tắc xưng hô &amp; dùng từ bắt buộc
                </label>
                <textarea
                  rows={2}
                  value={context.customRules}
                  onChange={(e) => patchContext({ customRules: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100"
                />
              </div>

              {/* Bảng mối quan hệ & xưng hô tự động gán từ hệ thống */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                      Mối quan hệ &amp; Xưng hô ({context.relationships.length})
                    </h3>
                    <p className="text-[11px] text-zinc-500">
                      Đổi loại quan hệ trong danh sách hệ thống để tự động gán xưng hô chuẩn Nhật, hoặc chỉnh tay từng ô.
                    </p>
                  </div>
                  <button
                    onClick={handleAddRelationship}
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs flex items-center gap-1 text-zinc-100"
                  >
                    <Plus className="w-3.5 h-3.5" /> Thêm cặp quan hệ
                  </button>
                </div>

                {context.relationships.length === 0 ? (
                  <p className="text-xs text-zinc-500 py-3 text-center bg-zinc-950 rounded-xl border border-zinc-800">
                    Chưa có cặp quan hệ nào.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {context.relationships.map((rel) => (
                      <div
                        key={rel.id}
                        className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={rel.charA}
                            onChange={(e) => updateRelationship(rel.id, { charA: e.target.value })}
                            className="w-32 px-2 py-1 font-bold bg-zinc-900 border border-zinc-700 rounded text-sky-300"
                            placeholder="Nhân vật A"
                          />
                          <span className="text-zinc-500 font-bold">↔</span>
                          <input
                            type="text"
                            value={rel.charB}
                            onChange={(e) => updateRelationship(rel.id, { charB: e.target.value })}
                            className="w-32 px-2 py-1 font-bold bg-zinc-900 border border-zinc-700 rounded text-emerald-300"
                            placeholder="Nhân vật B"
                          />

                          <select
                            value={rel.presetId}
                            onChange={(e) => handlePresetChange(rel.id, e.target.value)}
                            className="flex-1 min-w-[200px] px-2 py-1 bg-zinc-900 border border-amber-500/40 rounded text-amber-200"
                          >
                            {JP_RELATIONSHIP_PRESETS.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.label}
                              </option>
                            ))}
                          </select>

                          <button
                            onClick={() =>
                              patchContext({
                                relationships: context.relationships.filter((x) => x.id !== rel.id),
                              })
                            }
                            className="p-1 text-zinc-500 hover:text-rose-400"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <div>
                            <label className="text-[10px] text-zinc-400 block mb-0.5">
                              {rel.charA} tự xưng
                            </label>
                            <input
                              type="text"
                              value={rel.aSelf}
                              onChange={(e) => updateRelationship(rel.id, { aSelf: e.target.value })}
                              className="w-full px-2 py-1 bg-zinc-900 border border-zinc-800 rounded"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-zinc-400 block mb-0.5">
                              {rel.charA} gọi {rel.charB}
                            </label>
                            <input
                              type="text"
                              value={rel.aCallsB}
                              onChange={(e) => updateRelationship(rel.id, { aCallsB: e.target.value })}
                              className="w-full px-2 py-1 bg-zinc-900 border border-zinc-800 rounded"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-zinc-400 block mb-0.5">
                              {rel.charB} tự xưng
                            </label>
                            <input
                              type="text"
                              value={rel.bSelf}
                              onChange={(e) => updateRelationship(rel.id, { bSelf: e.target.value })}
                              className="w-full px-2 py-1 bg-zinc-900 border border-zinc-800 rounded"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-zinc-400 block mb-0.5">
                              {rel.charB} gọi {rel.charA}
                            </label>
                            <input
                              type="text"
                              value={rel.bCallsA}
                              onChange={(e) => updateRelationship(rel.id, { bCallsA: e.target.value })}
                              className="w-full px-2 py-1 bg-zinc-900 border border-zinc-800 rounded"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={rel.tone}
                            onChange={(e) => updateRelationship(rel.id, { tone: e.target.value })}
                            placeholder="Sắc thái giao tiếp..."
                            className="px-2 py-1 bg-zinc-900/70 border border-zinc-800 rounded text-zinc-300"
                          />
                          <input
                            type="text"
                            value={rel.progression}
                            onChange={(e) => updateRelationship(rel.id, { progression: e.target.value })}
                            placeholder="Tiến triển mối quan hệ..."
                            className="px-2 py-1 bg-zinc-900/70 border border-zinc-800 rounded text-zinc-300"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Từ điển dùng từ / Thuật ngữ */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                    Từ điển / Cách dùng từ riêng ({context.glossary.length})
                  </h3>
                  <button
                    onClick={handleAddGlossary}
                    className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Thêm từ
                  </button>
                </div>

                {context.glossary.length > 0 && (
                  <div className="space-y-1.5">
                    {context.glossary.map((g) => (
                      <div key={g.id} className="grid grid-cols-12 gap-1.5 text-xs items-center">
                        <input
                          type="text"
                          value={g.term}
                          onChange={(e) =>
                            patchContext({
                              glossary: context.glossary.map((x) =>
                                x.id === g.id ? { ...x, term: e.target.value } : x
                              ),
                            })
                          }
                          placeholder="Từ gốc"
                          className="col-span-4 px-2 py-1 bg-zinc-950 border border-zinc-800 rounded"
                        />
                        <input
                          type="text"
                          value={g.translation}
                          onChange={(e) =>
                            patchContext({
                              glossary: context.glossary.map((x) =>
                                x.id === g.id ? { ...x, translation: e.target.value } : x
                              ),
                            })
                          }
                          placeholder="Dịch thống nhất"
                          className="col-span-4 px-2 py-1 bg-zinc-950 border border-zinc-800 rounded text-emerald-300"
                        />
                        <input
                          type="text"
                          value={g.note}
                          onChange={(e) =>
                            patchContext({
                              glossary: context.glossary.map((x) =>
                                x.id === g.id ? { ...x, note: e.target.value } : x
                              ),
                            })
                          }
                          placeholder="Ghi chú"
                          className="col-span-3 px-2 py-1 bg-zinc-950 border border-zinc-800 rounded text-zinc-400"
                        />
                        <button
                          onClick={() =>
                            patchContext({
                              glossary: context.glossary.filter((x) => x.id !== g.id),
                            })
                          }
                          className="col-span-1 p-1 text-zinc-500 hover:text-rose-400 flex justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer: Xóa / Lưu vĩnh viễn / Đóng */}
        <div className="px-5 py-3 border-t border-zinc-800 flex items-center justify-between gap-2 shrink-0 bg-zinc-900">
          <div>
            {context && (
              <button
                onClick={async () => {
                  await onDeletePermanentContext();
                  onUpdateTempContext(null);
                }}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-rose-600/30 text-xs text-rose-300 flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Xóa ngữ cảnh
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {context && (
              <button
                onClick={() => void onSavePermanentContext(context)}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-1.5 shadow"
              >
                <Save className="w-3.5 h-3.5" />
                {isSavedPermanently ? 'Cập nhật bản đã lưu' : 'Lưu vĩnh viễn cho file này'}
              </button>
            )}
            <button
              onClick={onClose}
              className="px-4 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
