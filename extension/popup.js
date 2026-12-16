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

const $ = (id) => document.getElementById(id);

function sendBg(msg) {
  return new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve));
}

async function sendToActiveTab(msg) {
  if (!currentTab?.id) return;
  try {
    await chrome.tabs.sendMessage(currentTab.id, msg);
  } catch {
    // Nếu tab mở trước khi cài Extension -> tiêm script ngay lập tức
    try {
      await chrome.scripting.executeScript({ target: { tabId: currentTab.id }, files: ['content.js'] });
      setTimeout(() => chrome.tabs.sendMessage(currentTab.id, msg).catch(() => {}), 250);
    } catch {
      // Trang hệ thống chrome:// không cho tiêm script
    }
  }
}

function renderModelChips(list) {
  const box = $('modelChips');
  box.innerHTML = '';
  list.slice(0, 8).forEach((id) => {
    const btn = document.createElement('button');
    btn.className = `chip ${currentSettings.geminiModel === id ? 'active' : ''}`;
    btn.textContent = id;
    btn.onclick = () => {
      $('inpModel').value = id;
      savePatch({ geminiModel: id });
      renderModelChips(list);
    };
    box.appendChild(btn);
  });
}

let saveTimer = null;
function savePatch(patch) {
  currentSettings = { ...currentSettings, ...patch };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    await sendBg({ type: 'SAVE_SETTINGS', settings: currentSettings });
    await sendToActiveTab({ type: 'SETTINGS_UPDATED', settings: currentSettings });
    $('saveMsg').textContent = '✓ Đã tự động lưu cài đặt';
    setTimeout(() => {
      $('saveMsg').textContent = '';
    }, 1500);
  }, 150);
}

async function refreshStats() {
  const res = await sendBg({ type: 'GET_STORAGE_STATS' });
  if (res?.ok) {
    $('lblStats').textContent = `${res.imgCount} trang • ${res.ctxCount} ngữ cảnh`;
  }
}

async function init() {
  const [tabs, initRes] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }),
    sendBg({ type: 'GET_INIT_DATA' }),
  ]);

  currentTab = tabs[0] || null;
  try {
    currentHost = currentTab?.url ? new URL(currentTab.url).hostname : '';
  } catch {
    currentHost = '';
  }

  $('hostLabel').textContent = currentHost || 'trang này';
  if (!currentHost) $('chkAutoDomain').disabled = true;

  currentSettings = initRes.settings || {};
  const autoDomains = initRes.autoDomains || [];
  const genres = initRes.genres || [];

  $('chkAutoDomain').checked = Boolean(currentHost && autoDomains.includes(currentHost));

  // Đổ danh sách thể loại
  const selGenre = $('selGenre');
  selGenre.innerHTML = '';
  genres.forEach((g) => {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.label;
    selGenre.appendChild(opt);
  });

  // Gán giá trị hiện tại
  $('inpApiKey').value = currentSettings.geminiApiKey || '';
  $('inpModel').value = currentSettings.geminiModel || 'gemini-4-hydrogen';
  selGenre.value = currentSettings.genre || 'general';
  $('chkNoMayTao').checked = currentSettings.strictNoMayTao !== false;
  $('chkStudyNotes').checked = currentSettings.includeStudyNotes !== false;
  $('chkAutoScroll').checked = Boolean(currentSettings.autoTranslateOnScroll);

  $('inpBorderColor').value = currentSettings.highlightBorderColor || '#38bdf8';
  $('inpFillColor').value = currentSettings.highlightFillColor || '#38bdf8';
  $('rngBorderW').value = currentSettings.highlightBorderWidth ?? 2.5;
  $('lblBorderW').textContent = String(currentSettings.highlightBorderWidth ?? 2.5);
  $('rngFillOp').value = Math.round((currentSettings.highlightFillOpacity ?? 0.2) * 100);
  $('lblFillOp').textContent = String(Math.round((currentSettings.highlightFillOpacity ?? 0.2) * 100));
  $('rngFontSize').value = currentSettings.cardFontSize ?? 13;
  $('lblFontSize').textContent = String(currentSettings.cardFontSize ?? 13);
  $('rngCardOp').value = Math.round((currentSettings.cardOpacity ?? 0.92) * 100);
  $('lblCardOp').textContent = String(Math.round((currentSettings.cardOpacity ?? 0.92) * 100));

  renderModelChips(PRESET_MODELS);
  await refreshStats();

  // Sự kiện
  $('btnToggleHud').onclick = async () => {
    await sendToActiveTab({ type: 'TOGGLE_HUD' });
    window.close();
  };

  $('chkAutoDomain').onchange = async () => {
    if (!currentHost) return;
    const res = await sendBg({ type: 'TOGGLE_AUTO_DOMAIN', hostname: currentHost });
    if (res?.enabled) {
      await sendToActiveTab({ type: 'ACTIVATE_HUD' });
    }
  };

  $('inpApiKey').oninput = (e) => savePatch({ geminiApiKey: e.target.value.trim() });
  $('inpModel').oninput = (e) => savePatch({ geminiModel: e.target.value.trim() });
  selGenre.onchange = (e) => savePatch({ genre: e.target.value });
  $('chkNoMayTao').onchange = (e) => savePatch({ strictNoMayTao: e.target.checked });
  $('chkStudyNotes').onchange = (e) => savePatch({ includeStudyNotes: e.target.checked });
  $('chkAutoScroll').onchange = (e) => savePatch({ autoTranslateOnScroll: e.target.checked });

  $('inpBorderColor').oninput = (e) => savePatch({ highlightBorderColor: e.target.value });
  $('inpFillColor').oninput = (e) => savePatch({ highlightFillColor: e.target.value });
  $('rngBorderW').oninput = (e) => {
    const v = Number(e.target.value);
    $('lblBorderW').textContent = String(v);
    savePatch({ highlightBorderWidth: v });
  };
  $('rngFillOp').oninput = (e) => {
    const v = Number(e.target.value);
    $('lblFillOp').textContent = String(v);
    savePatch({ highlightFillOpacity: v / 100 });
  };
  $('rngFontSize').oninput = (e) => {
    const v = Number(e.target.value);
    $('lblFontSize').textContent = String(v);
    savePatch({ cardFontSize: v });
  };
  $('rngCardOp').oninput = (e) => {
    const v = Number(e.target.value);
    $('lblCardOp').textContent = String(v);
    savePatch({ cardOpacity: v / 100 });
  };

  $('btnFetchModels').onclick = async () => {
    const key = $('inpApiKey').value.trim();
    if (!key) {
      $('modelMsg').className = 'msg err';
      $('modelMsg').textContent = 'Nhập API Key trước!';
      return;
    }
    $('modelMsg').className = 'msg';
    $('modelMsg').textContent = 'Đang quét model từ Google...';
    const res = await sendBg({ type: 'FETCH_MODELS', apiKey: key });
    if (res?.ok && res.models?.length) {
      renderModelChips(res.models);
      $('modelMsg').textContent = `Tìm thấy ${res.models.length} model khả dụng.`;
    } else {
      $('modelMsg').className = 'msg err';
      $('modelMsg').textContent = res?.error || 'Không lấy được danh sách model.';
    }
  };

  $('btnExport').onclick = async () => {
    const res = await sendBg({ type: 'EXPORT_ALL_CACHE' });
    if (!res?.ok) return;
    const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MangaAI_Extension_Backup_${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  $('btnImport').onclick = () => $('inpImportFile').click();
  $('inpImportFile').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      await sendBg({ type: 'IMPORT_ALL_CACHE', data });
      await refreshStats();
      $('saveMsg').textContent = '✓ Đã nạp dữ liệu sao lưu thành công!';
    } catch {
      $('saveMsg').textContent = 'File JSON không hợp lệ.';
    }
    e.target.value = '';
  };

  $('btnClearCache').onclick = async () => {
    if (!confirm('Xóa toàn bộ bản dịch và ngữ cảnh đã lưu trong Extension?')) return;
    await sendBg({ type: 'CLEAR_ALL_CACHE' });
    await refreshStats();
    $('saveMsg').textContent = 'Đã xóa sạch bộ nhớ lưu.';
  };
}

init();
