const PRESET_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
  'gemini-4-neon',
  'gemini-4-carbon',
];

let currentSettings = {};
let currentTab = null;
let currentHost = '';
let vocabItems = [];

const $ = (id) => document.getElementById(id);
const sendBg = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve));
const escapeHtml = (str) =>
  String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const maskKey = (k) => {
  const s = String(k || '').trim();
  return s.length <= 12 ? s : `${s.slice(0, 7)}...${s.slice(-4)}`;
};

function speakText(text) {
  if (!text || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = /[\u3040-\u30ff\u4e00-\u9faf]/.test(text) ? 'ja-JP' : /[\uac00-\ud7af]/.test(text) ? 'ko-KR' : 'en-US';
  u.rate = 0.95;
  window.speechSynthesis.speak(u);
}

function openDictionary(text) {
  const q = encodeURIComponent(text.trim());
  if (!q) return;
  chrome.tabs.create({
    url: /[\u3040-\u30ff\u4e00-\u9faf]/.test(text)
      ? `https://jisho.org/search/${q}`
      : `https://translate.google.com/?sl=auto&tl=vi&text=${q}&op=translate`,
  });
}

async function sendToActiveTab(msg) {
  if (!currentTab?.id) return;
  try {
    await chrome.tabs.sendMessage(currentTab.id, msg);
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId: currentTab.id }, files: ['content.js'] });
      setTimeout(() => chrome.tabs.sendMessage(currentTab.id, msg).catch(() => {}), 250);
    } catch { /* ignore */ }
  }
}

let saveTimer = null;
function savePatch(patch, immediate = false) {
  currentSettings = { ...currentSettings, ...patch };
  clearTimeout(saveTimer);
  const run = async () => {
    const res = await sendBg({ type: 'SAVE_SETTINGS', settings: currentSettings });
    if (res?.settings) currentSettings = res.settings;
    await sendToActiveTab({ type: 'SETTINGS_UPDATED', settings: currentSettings });
    $('saveMsg').textContent = '✓ Đã tự động lưu cài đặt';
    setTimeout(() => { $('saveMsg').textContent = ''; }, 1500);
  };
  if (immediate) void run();
  else saveTimer = setTimeout(() => void run(), 150);
}

function renderKeys() {
  const keys = Array.isArray(currentSettings.geminiApiKeys) ? currentSettings.geminiApiKeys : [];
  const activeIdx = keys.length > 0 ? Math.min(currentSettings.activeApiKeyIndex || 0, keys.length - 1) : 0;
  $('lblKeyCount').textContent = String(keys.length);
  const listEl = $('keyList');
  listEl.innerHTML = '';

  if (!keys.length) {
    listEl.innerHTML = '<div style="font-size:11px;color:#fbbf24;">Chưa có API Key. Dán Key vào ô trên rồi bấm + Thêm.</div>';
    return;
  }

  keys.forEach((k, idx) => {
    const isActive = idx === activeIdx;
    const row = document.createElement('div');
    row.className = `key-item ${isActive ? 'active' : ''}`;
    const mainBtn = document.createElement('button');
    mainBtn.className = 'key-main';
    mainBtn.innerHTML = `<span style="color:#a1a1aa;font-weight:700;">#${idx + 1}</span><span class="key-code">${maskKey(k)}</span>${isActive ? '<span class="key-tag">Đang dùng</span>' : ''}`;
    mainBtn.onclick = () => {
      savePatch({ geminiApiKeys: keys, activeApiKeyIndex: idx, geminiApiKey: keys[idx] }, true);
      renderKeys();
    };
    const delBtn = document.createElement('button');
    delBtn.className = 'key-del';
    delBtn.textContent = '✕';
    delBtn.onclick = () => {
      const next = keys.filter((_, i) => i !== idx);
      const nextIdx = idx < activeIdx ? activeIdx - 1 : Math.min(activeIdx, Math.max(0, next.length - 1));
      savePatch({ geminiApiKeys: next, activeApiKeyIndex: nextIdx, geminiApiKey: next[nextIdx] || '' }, true);
      renderKeys();
    };
    row.append(mainBtn, delBtn);
    listEl.appendChild(row);
  });
}

function renderModelChips(list) {
  const box = $('modelChips');
  box.innerHTML = '';
  list.slice(0, 8).forEach((id) => {
    const btn = document.createElement('button');
    btn.className = `chip ${currentSettings.geminiModel === id ? 'active' : ''}`;
    btn.textContent = id;
    btn.onclick = () => { $('inpModel').value = id; savePatch({ geminiModel: id }); renderModelChips(list); };
    box.appendChild(btn);
  });
}

function renderVocabList() {
  $('lblVocabCount').textContent = String(vocabItems.length);
  const q = ($('inpVocabSearch').value || '').trim().toLowerCase();
  const filtered = q
    ? vocabItems.filter((v) => [v.word, v.reading, v.meaning, v.note, v.contextOriginal, v.contextTranslated].join(' ').toLowerCase().includes(q))
    : vocabItems;
  const box = $('vocabList');
  box.innerHTML = '';
  if (!filtered.length) {
    box.innerHTML = `<div style="text-align:center;color:#71717a;padding:30px 10px;">${vocabItems.length === 0 ? 'Chưa có từ nào được lưu. Tô đen từ trên thẻ dịch hoặc bấm ⭐ để lưu!' : 'Không tìm thấy từ nào.'}</div>`;
    return;
  }
  filtered.forEach((item) => {
    const card = document.createElement('div');
    card.className = 'vocab-card';
    card.innerHTML = `
      <div class="row-between">
        <div class="vocab-word">${escapeHtml(item.word)}</div>
        <div class="vocab-tools">
          <button class="vbtn" data-act="speak">🔊</button>
          <button class="vbtn" data-act="dict">🔍</button>
          <button class="vbtn" data-act="copy">📋</button>
          <button class="vbtn del" data-act="del">✕</button>
        </div>
      </div>
      ${item.reading ? `<div class="vocab-read">${escapeHtml(item.reading)}</div>` : ''}
      ${item.meaning ? `<div class="vocab-mean">${escapeHtml(item.meaning)}</div>` : ''}
      ${item.note ? `<div class="vocab-note">💡 ${escapeHtml(item.note)}</div>` : ''}
      ${item.contextOriginal && item.contextOriginal !== item.word ? `<div class="vocab-ctx"><div>${escapeHtml(item.contextOriginal)}</div>${item.contextTranslated ? `<div style="color:#d4d4d8;margin-top:2px;">→ ${escapeHtml(item.contextTranslated)}</div>` : ''}</div>` : ''}`;
    card.querySelector('[data-act="speak"]').onclick = () => speakText(item.word);
    card.querySelector('[data-act="dict"]').onclick = () => openDictionary(item.word);
    card.querySelector('[data-act="copy"]').onclick = (e) => { void navigator.clipboard?.writeText(item.word); e.currentTarget.textContent = '✓'; setTimeout(() => (e.currentTarget.textContent = '📋'), 1000); };
    card.querySelector('[data-act="del"]').onclick = async () => {
      const res = await sendBg({ type: 'DELETE_VOCAB_ITEM', id: item.id });
      if (res?.ok) { vocabItems = res.vocab || []; renderVocabList(); }
    };
    box.appendChild(card);
  });
}

async function refreshStats() {
  const res = await sendBg({ type: 'GET_STORAGE_STATS' });
  if (res?.ok) $('lblStats').textContent = `${res.imgCount} trang • ${res.ctxCount} ngữ cảnh • ${res.vocabCount} từ`;
}

async function refreshVocab() {
  const res = await sendBg({ type: 'GET_VOCAB_LIST' });
  if (res?.ok) { vocabItems = res.vocab || []; renderVocabList(); }
}

async function init() {
  const [tabs, initRes] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }),
    sendBg({ type: 'GET_INIT_DATA' }),
  ]);

  currentTab = tabs[0] || null;
  try { currentHost = currentTab?.url ? new URL(currentTab.url).hostname : ''; } catch { currentHost = ''; }
  $('hostLabel').textContent = currentHost || 'trang này';
  if (!currentHost) $('chkAutoDomain').disabled = true;

  currentSettings = initRes.settings || {};
  const autoDomains = initRes.autoDomains || [];
  const genres = initRes.genres || [];
  $('chkAutoDomain').checked = Boolean(currentHost && autoDomains.includes(currentHost));

  const selGenre = $('selGenre');
  selGenre.innerHTML = genres.map((g) => `<option value="${g.id}">${escapeHtml(g.label)}</option>`).join('');
  selGenre.value = currentSettings.genre || 'general';

  $('inpModel').value = currentSettings.geminiModel || 'gemini-4-hydrogen';
  $('chkNoMayTao').checked = currentSettings.strictNoMayTao !== false;
  $('chkStudyNotes').checked = currentSettings.includeStudyNotes !== false;
  $('chkAutoScroll').checked = Boolean(currentSettings.autoTranslateOnScroll);

  const cardW = currentSettings.defaultCardWidth ?? 420;
  $('rngCardW').value = cardW; $('lblCardW').textContent = String(cardW);
  $('inpBorderColor').value = currentSettings.highlightBorderColor || '#38bdf8';
  $('inpFillColor').value = currentSettings.highlightFillColor || '#38bdf8';
  $('rngBorderW').value = currentSettings.highlightBorderWidth ?? 2.5; $('lblBorderW').textContent = String(currentSettings.highlightBorderWidth ?? 2.5);
  $('rngFillOp').value = Math.round((currentSettings.highlightFillOpacity ?? 0.2) * 100); $('lblFillOp').textContent = String(Math.round((currentSettings.highlightFillOpacity ?? 0.2) * 100));
  $('rngFontSize').value = currentSettings.cardFontSize ?? 16; $('lblFontSize').textContent = String(currentSettings.cardFontSize ?? 16);
  $('rngCardOp').value = Math.round((currentSettings.cardOpacity ?? 0.93) * 100); $('lblCardOp').textContent = String(Math.round((currentSettings.cardOpacity ?? 0.93) * 100));

  renderKeys();
  renderModelChips(PRESET_MODELS);
  await Promise.all([refreshStats(), refreshVocab()]);

  const flushNewKeysInput = () => {
    const raw = $('inpNewKeys').value || '';
    const parsed = raw.split(/[\n,\s]+/).map((s) => s.trim()).filter((s) => s.length >= 10);
    if (!parsed.length) return false;
    const existing = Array.isArray(currentSettings.geminiApiKeys) ? currentSettings.geminiApiKeys : [];
    const merged = Array.from(new Set([...existing, ...parsed]));
    const nextIdx = existing.length === 0 ? 0 : currentSettings.activeApiKeyIndex || 0;
    $('inpNewKeys').value = '';
    savePatch({ geminiApiKeys: merged, activeApiKeyIndex: nextIdx, geminiApiKey: merged[nextIdx] || '' }, true);
    renderKeys();
    return true;
  };

  $('btnAddKeys').onclick = flushNewKeysInput;
  $('inpNewKeys').onblur = flushNewKeysInput;

  $('btnToggleHud').onclick = async () => {
    flushNewKeysInput();
    await sendToActiveTab({ type: 'TOGGLE_HUD' });
    window.close();
  };

  // Nút mở tab đọc file CBZ / Ảnh như một trang web truyện!
  $('btnOpenCbzReader').onclick = () => {
    flushNewKeysInput();
    chrome.tabs.create({ url: chrome.runtime.getURL('reader.html') });
    window.close();
  };

  $('chkAutoDomain').onchange = async () => {
    flushNewKeysInput();
    if (!currentHost) return;
    const res = await sendBg({ type: 'TOGGLE_AUTO_DOMAIN', hostname: currentHost });
    if (res?.enabled) await sendToActiveTab({ type: 'ACTIVATE_HUD' });
  };

  $('tabBtnSettings').onclick = () => {
    $('tabBtnSettings').classList.add('active'); $('tabBtnVocab').classList.remove('active');
    $('paneSettings').classList.remove('hidden'); $('paneVocab').classList.add('hidden');
  };
  $('tabBtnVocab').onclick = () => {
    $('tabBtnVocab').classList.add('active'); $('tabBtnSettings').classList.remove('active');
    $('paneVocab').classList.remove('hidden'); $('paneSettings').classList.add('hidden');
    void refreshVocab();
  };

  $('inpVocabSearch').oninput = () => renderVocabList();
  $('btnExportVocabCsv').onclick = () => {
    if (!vocabItems.length) return;
    const esc = (s) => `"${String(s || '').replace(/"/g, '""')}"`;
    const rows = [
      ['Tu_Goc', 'Phien_Am', 'Nghia_Tieng_Viet', 'Ghi_Chu', 'Cau_Goc', 'Cau_Dich'].join(','),
      ...vocabItems.map((v) => [v.word, v.reading, v.meaning, v.note, v.contextOriginal, v.contextTranslated].map(esc).join(',')),
    ];
    const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `MangaAI_TuVung_${Date.now()}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };
  $('btnClearVocab').onclick = async () => {
    if (!confirm('Xóa toàn bộ sổ từ vựng đã lưu?')) return;
    const res = await sendBg({ type: 'CLEAR_VOCAB_LIST' });
    if (res?.ok) { vocabItems = []; renderVocabList(); await refreshStats(); }
  };

  $('inpModel').oninput = (e) => savePatch({ geminiModel: e.target.value.trim() });
  selGenre.onchange = (e) => savePatch({ genre: e.target.value });
  $('chkNoMayTao').onchange = (e) => savePatch({ strictNoMayTao: e.target.checked });
  $('chkStudyNotes').onchange = (e) => savePatch({ includeStudyNotes: e.target.checked });
  $('chkAutoScroll').onchange = (e) => savePatch({ autoTranslateOnScroll: e.target.checked });
  $('rngCardW').oninput = (e) => { const v = Number(e.target.value); $('lblCardW').textContent = String(v); savePatch({ defaultCardWidth: v }); };
  $('inpBorderColor').oninput = (e) => savePatch({ highlightBorderColor: e.target.value });
  $('inpFillColor').oninput = (e) => savePatch({ highlightFillColor: e.target.value });
  $('rngBorderW').oninput = (e) => { const v = Number(e.target.value); $('lblBorderW').textContent = String(v); savePatch({ highlightBorderWidth: v }); };
  $('rngFillOp').oninput = (e) => { const v = Number(e.target.value); $('lblFillOp').textContent = String(v); savePatch({ highlightFillOpacity: v / 100 }); };
  $('rngFontSize').oninput = (e) => { const v = Number(e.target.value); $('lblFontSize').textContent = String(v); savePatch({ cardFontSize: v }); };
  $('rngCardOp').oninput = (e) => { const v = Number(e.target.value); $('lblCardOp').textContent = String(v); savePatch({ cardOpacity: v / 100 }); };

  $('btnFetchModels').onclick = async () => {
    flushNewKeysInput();
    if (!currentSettings.geminiApiKeys?.length) { $('modelMsg').className = 'msg err'; $('modelMsg').textContent = 'Hãy dán ít nhất 1 API Key trước!'; return; }
    $('modelMsg').className = 'msg'; $('modelMsg').textContent = 'Đang quét model từ Google...';
    const res = await sendBg({ type: 'FETCH_MODELS' });
    if (res?.ok && res.models?.length) { renderModelChips(res.models); $('modelMsg').textContent = `Tìm thấy ${res.models.length} model khả dụng.`; }
    else { $('modelMsg').className = 'msg err'; $('modelMsg').textContent = res?.error || 'Không lấy được model.'; }
  };

  $('btnExport').onclick = async () => {
    const res = await sendBg({ type: 'EXPORT_ALL_CACHE' });
    if (!res?.ok) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `MangaAI_Extension_Backup_${Date.now()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };
  $('btnImport').onclick = () => $('inpImportFile').click();
  $('inpImportFile').onchange = async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    try { await sendBg({ type: 'IMPORT_ALL_CACHE', data: JSON.parse(await f.text()) }); await Promise.all([refreshStats(), refreshVocab()]); $('saveMsg').textContent = '✓ Đã nạp dữ liệu!'; }
    catch { $('saveMsg').textContent = 'File JSON không hợp lệ.'; }
    e.target.value = '';
  };
  $('btnClearCache').onclick = async () => {
    if (!confirm('Xóa toàn bộ bản dịch trang & ngữ cảnh đã lưu (giữ nguyên sổ từ)?')) return;
    await sendBg({ type: 'CLEAR_ALL_CACHE' });
    await refreshStats();
    $('saveMsg').textContent = 'Đã xóa bộ nhớ đệm trang truyện.';
  };
}

init();
