import { compressUrlForAI, extractChapters, loadLocalMangaFiles } from './zipReader.js';

const ITEM_H = 276;
const CARD_GAP = 14;
const MARGIN_GAP = 14;

const THEMES = [
  { id: 'pitch', label: 'Đen tuyền', bg: '#09090b' },
  { id: 'charcoal', label: 'Xám than', bg: '#18181b' },
  { id: 'midnight', label: 'Xanh đêm', bg: '#0f172a' },
  { id: 'slate', label: 'Xám dịu', bg: '#27272a' },
  { id: 'sepia', label: 'Nâu giấy', bg: '#261e17' },
  { id: 'forest', label: 'Xanh rêu', bg: '#101d18' },
  { id: 'plum', label: 'Tím than', bg: '#1a1324' },
  { id: 'light', label: 'Sáng', bg: '#e4e4e7' },
];

const $ = (id) => document.getElementById(id);

let settings = {}, genres = [], presets = [];
let bookKey = '', bookTitle = '';
let pages = [], chapters = [];
let activeIndex = 0;
let sbTab = 'pages'; // 'pages' | 'chapters'
let layoutMode = 'scroll'; // 'scroll' | 'single'
let zoom = 1;
let readerBg = localStorage.getItem('mangaai_cbz_bg') || '#09090b';

let storyContext = null, contextSaved = false;
let vocabList = [];
let selectedKey = null, hoveredKey = null;
let isBusy = false, batchRunning = false, batchStop = false;
let ignoreObsUntil = 0;
let isHoverSidebar = false;
let selectionPop = null;

const sendBg = (msg) =>
  new Promise((resolve) => chrome.runtime.sendMessage(msg, (r) => resolve(r || { ok: false, error: 'No response' })));

const esc = (s) =>
  String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const hexRgba = (hex, a) => {
  const c = String(hex || '#38bdf8').replace('#', '');
  const f = c.length === 3 ? c.split('').map((x) => x + x).join('') : c;
  const n = parseInt(f, 16);
  return Number.isNaN(n) ? `rgba(56,189,248,${a})` : `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

const pageCacheKey = (p) => `${bookKey}::${p.name}`;
const setStatus = (t) => { $('statusMsg').textContent = t; };

function speakText(text) {
  if (!text || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = /[\u3040-\u30ff\u4e00-\u9faf]/.test(text) ? 'ja-JP' : /[\uac00-\ud7af]/.test(text) ? 'ko-KR' : 'en-US';
  u.rate = 0.95;
  window.speechSynthesis.speak(u);
}

function openDict(text) {
  const q = encodeURIComponent(text.trim());
  if (!q) return;
  const isJa = /[\u3040-\u30ff\u4e00-\u9faf]/.test(text);
  window.open(isJa ? `https://jisho.org/search/${q}` : `https://translate.google.com/?sl=auto&tl=vi&text=${q}&op=translate`, '_blank');
}

/* ================= Hình dạng bóng thoại SVG ================= */
function buildCloudPath(x, y, w, h) {
  const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2, n = 14, pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(a) * rx * 0.96, y: cy + Math.sin(a) * ry * 0.96 });
  }
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const nx = pts[(i + 1) % n], mid = ((i + 0.5) / n) * Math.PI * 2;
    d += ` Q ${(cx + Math.cos(mid) * rx * 1.12).toFixed(1)} ${(cy + Math.sin(mid) * ry * 1.12).toFixed(1)} ${nx.x.toFixed(1)} ${nx.y.toFixed(1)}`;
  }
  return `${d} Z`;
}

function buildSpikyPath(x, y, w, h) {
  const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2, s = 16, p = [];
  for (let i = 0; i < s * 2; i++) {
    const a = (i / (s * 2)) * Math.PI * 2, m = i % 2 === 0 ? 1.08 : 0.88;
    p.push(`${i === 0 ? 'M' : 'L'} ${(cx + Math.cos(a) * rx * m).toFixed(1)} ${(cy + Math.sin(a) * ry * m).toFixed(1)}`);
  }
  return `${p.join(' ')} Z`;
}

function shapeSvg(shape, x, y, w, h) {
  const bc = settings.highlightBorderColor || '#38bdf8';
  const bw = settings.highlightBorderWidth ?? 2.5;
  const fill = hexRgba(settings.highlightFillColor || '#38bdf8', settings.highlightFillOpacity ?? 0.2);
  const st = `filter:drop-shadow(0 0 8px ${hexRgba(bc, 0.78)});`;
  const k = shape || 'oval';
  if (k === 'oval') return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${Math.max(8, w / 2 + 2)}" ry="${Math.max(8, h / 2 + 2)}" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${st}" />`;
  if (k === 'cloud') return `<path d="${buildCloudPath(x, y, w, h)}" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${st}" />`;
  if (k === 'spiky') return `<path d="${buildSpikyPath(x, y, w, h)}" fill="${fill}" stroke="${bc}" stroke-width="${bw}" stroke-linejoin="round" style="${st}" />`;
  if (k === 'bg') return `<rect x="${x - 3}" y="${y - 3}" width="${w + 6}" height="${h + 6}" rx="8" stroke-dasharray="6 3" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${st}" />`;
  return `<rect x="${x - 2}" y="${y - 2}" width="${w + 4}" height="${h + 4}" rx="4" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${st}" />`;
}

/* ================= Lưu Từ Vựng + Tô Đen Chữ ================= */
async function saveVocab(entry, useAi = false) {
  let { reading = '', meaning = '', note = '' } = entry;
  if (useAi) {
    setStatus(`✨ AI đang giải nghĩa "${entry.word}"...`);
    const exp = await sendBg({ type: 'EXPLAIN_WORD_IN_CONTEXT', word: entry.word, contextOriginal: entry.contextOriginal, contextTranslated: entry.contextTranslated });
    if (exp?.ok && exp.explanation) {
      reading = exp.explanation.reading || reading;
      meaning = exp.explanation.meaning || meaning;
      note = exp.explanation.note || note;
    }
  }
  const res = await sendBg({
    type: 'SAVE_VOCAB_ITEM',
    item: { word: entry.word, reading, meaning, note, contextOriginal: entry.contextOriginal || '', contextTranslated: entry.contextTranslated || '', sourceTitle: bookTitle || 'CBZ', sourceUrl: '' },
  });
  if (res?.ok) {
    vocabList = res.vocab || [];
    $('lblVocabCount').textContent = String(vocabList.length);
    setStatus(`⭐ Đã lưu "${entry.word}" vào Sổ từ (${vocabList.length} mục).`);
  }
}

function renderSelPop() {
  const host = $('selPopHost');
  if (!selectionPop) { host.innerHTML = ''; return; }
  const { word, x, y } = selectionPop;
  host.innerHTML = `
    <div class="sel-pop" style="left:${Math.round(Math.max(10, Math.min(window.innerWidth - 260, x)))}px;top:${Math.round(Math.max(10, y - 42))}px;">
      <button class="btn green" id="spQ" style="padding:4px 8px;font-size:11px;">⭐ Lưu "${esc(word.length > 14 ? word.slice(0, 14) + '…' : word)}"</button>
      <button class="btn primary" id="spA" style="padding:4px 8px;font-size:11px;">✨ Giải nghĩa + Lưu</button>
    </div>`;
  const qBtn = $('spQ'), aBtn = $('spA');
  qBtn.onpointerdown = aBtn.onpointerdown = (e) => e.stopPropagation();
  qBtn.onclick = (e) => {
    e.stopPropagation();
    const c = selectionPop; selectionPop = null; renderSelPop();
    if (c) void saveVocab({ word: c.word, reading: c.word === c.contextOriginal ? c.reading : '', meaning: c.contextTranslated, note: c.word === c.contextOriginal ? c.notes : '', contextOriginal: c.contextOriginal, contextTranslated: c.contextTranslated });
  };
  aBtn.onclick = (e) => {
    e.stopPropagation();
    const c = selectionPop; selectionPop = null; renderSelPop();
    if (c) void saveVocab({ word: c.word, contextOriginal: c.contextOriginal, contextTranslated: c.contextTranslated }, true);
  };
}

/* ================= Drag + Resize Thẻ Dịch ================= */
let cardDrag = null, cardResize = null;

window.addEventListener('pointermove', (e) => {
  if (cardDrag) {
    const dx = Math.round(cardDrag.origDx + (e.clientX - cardDrag.sx));
    const dy = Math.round(cardDrag.origDy + (e.clientY - cardDrag.sy));
    cardDrag.block.customOffset = { dx, dy };
    cardDrag.el.style.left = `${cardDrag.baseL + dx}px`;
    cardDrag.el.style.top = `${cardDrag.baseT + dy}px`;
  }
  if (cardResize) {
    const w = Math.max(200, Math.min(820, Math.round(cardResize.origW + (e.clientX - cardResize.sx))));
    const h = Math.max(70, Math.min(900, Math.round(cardResize.origH + (e.clientY - cardResize.sy))));
    cardResize.block.customSize = { w, h };
    cardResize.el.style.width = `${w}px`;
    cardResize.el.style.minHeight = `${h}px`;
  }
});

window.addEventListener('pointerup', () => {
  if (cardDrag) {
    const { page } = cardDrag; cardDrag = null;
    void sendBg({ type: 'SAVE_IMG_CACHE', cacheKey: pageCacheKey(page), blocks: page.blocks });
    renderPageOverlay(page);
  }
  if (cardResize) {
    const { page } = cardResize; cardResize = null;
    void sendBg({ type: 'SAVE_IMG_CACHE', cacheKey: pageCacheKey(page), blocks: page.blocks });
    renderPageOverlay(page);
  }
});

/* ================= Virtual Sidebar (Trang & Mục Lục Chương) ================= */
function updateSidebarHeader() {
  const doneCount = pages.filter((p) => p.status === 'done' || p.blocks.length > 0).length;
  $('sbTotal').textContent = `Trang (${pages.length})`;
  $('sbDone').textContent = `Đã dịch: ${doneCount}`;

  const hasCh = chapters.length > 1;
  $('sbTabs').style.display = hasCh ? 'grid' : 'none';
  $('tabChapters').textContent = `Chương (${chapters.length})`;
  $('tabPages').className = `sb-tab ${sbTab === 'pages' ? 'on' : ''}`;
  $('tabChapters').className = `sb-tab ${sbTab === 'chapters' ? 'on-ch' : ''}`;

  $('jumpForm').style.display = pages.length > 1 ? 'flex' : 'none';
  $('inpJump').max = String(Math.max(1, pages.length));
  $('inpJump').placeholder = `1 - ${pages.length}`;

  $('lblPagePos').textContent = pages.length ? `Trang ${activeIndex + 1} / ${pages.length}` : 'Trang 0 / 0';
  $('btnPrevPage').disabled = activeIndex <= 0;
  $('btnNextPage').disabled = activeIndex >= pages.length - 1;
}

function renderSidebarVirtual() {
  updateSidebarHeader();
  const sc = $('sbScroll');
  if (!pages.length) {
    sc.innerHTML = '<div style="text-align:center;color:#71717a;font-size:11.5px;padding:30px 8px;">Mở file .CBZ hoặc ảnh để bắt đầu</div>';
    return;
  }

  const totalItems = sbTab === 'chapters' ? chapters.length : pages.length;
  const totalH = totalItems * ITEM_H;
  const st = sc.scrollTop;
  const vh = sc.clientHeight || 600;
  const start = Math.max(0, Math.floor(st / ITEM_H) - 3);
  const end = Math.min(totalItems - 1, Math.ceil((st + vh) / ITEM_H) + 3);

  let holder = sc.querySelector('.sb-holder');
  if (!holder) {
    sc.innerHTML = '';
    holder = document.createElement('div');
    holder.className = 'sb-holder';
    holder.style.position = 'relative';
    sc.appendChild(holder);
  }
  holder.style.height = `${totalH}px`;
  holder.innerHTML = '';

  for (let i = start; i <= end; i++) {
    const wrap = document.createElement('div');
    wrap.style.cssText = `position:absolute;top:${i * ITEM_H}px;left:0;right:0;height:${ITEM_H}px;`;

    if (sbTab === 'pages') {
      const p = pages[i];
      const short = p.name.split('/').pop() || p.name;
      const btn = document.createElement('button');
      btn.className = `thumb-card ${i === activeIndex ? 'active' : ''}`;
      const statusIcon = p.status === 'processing' ? '⏳' : p.status === 'done' ? '✓' : p.status === 'error' ? '⚠' : '';
      btn.innerHTML = `
        <div class="thumb-img-box">
          <img alt="" loading="lazy" />
          <span class="t-tag tl">#${p.index + 1}</span>
          ${statusIcon ? `<span class="t-tag tr" style="color:${p.status === 'error' ? '#fb7185' : p.status === 'done' ? '#34d399' : '#fbbf24'};" title="${esc(p.error)}">${statusIcon}</span>` : ''}
          ${p.chapterName && p.chapterName !== 'Mặc định' && p.chapterName !== 'Ảnh rời' ? `<span class="t-tag bl">${esc(p.chapterName)}</span>` : ''}
        </div>
        <div class="thumb-meta">
          <span class="thumb-name" title="${esc(p.name)}">${esc(short)}</span>
          ${p.blocks.length ? `<span style="color:#6ee7b7;font-size:10px;flex-shrink:0;">${p.blocks.length} ô</span>` : ''}
        </div>`;
      const imgEl = btn.querySelector('img');
      void p.getThumbUrl().then((u) => { imgEl.src = u; });
      btn.onclick = () => jumpToPage(p.index);
      wrap.appendChild(btn);
    } else {
      const ch = chapters[i];
      const firstPage = pages[ch.startIndex];
      let doneInCh = 0;
      for (let k = ch.startIndex; k <= ch.endIndex; k++) {
        if (pages[k] && (pages[k].status === 'done' || pages[k].blocks.length > 0)) doneInCh++;
      }
      const isCur = activeIndex >= ch.startIndex && activeIndex <= ch.endIndex;
      const btn = document.createElement('button');
      btn.className = `thumb-card ${isCur ? 'active-ch' : ''}`;
      btn.innerHTML = `
        <div class="thumb-img-box">
          <img alt="" loading="lazy" />
          <span class="t-tag tl" style="color:#fcd34d;">Ch.${i + 1}</span>
          <span class="t-tag tr">Tr.${ch.startIndex + 1}-${ch.endIndex + 1}</span>
          ${doneInCh > 0 ? `<span class="t-tag br">${doneInCh}/${ch.count}</span>` : ''}
        </div>
        <div style="width:100%;">
          <div class="thumb-name" style="font-size:11px;" title="${esc(ch.name)}">${esc(ch.name)}</div>
          <div style="display:flex;justify-content:space-between;font-size:10px;color:#71717a;">
            <span>${ch.count} trang</span><span>Đầu #${ch.startIndex + 1}</span>
          </div>
        </div>`;
      const imgEl = btn.querySelector('img');
      void firstPage.getThumbUrl().then((u) => { imgEl.src = u; });
      btn.onclick = () => jumpToPage(ch.startIndex);
      wrap.appendChild(btn);
    }
    holder.appendChild(wrap);
  }
}

/* ================= Dựng Sân Khấu Đọc (Cuộn Dọc Lazy + Lề Phải -> Lề Trái) ================= */
const pageDomMap = new Map(); // page.id -> { slotEl, frameEl, imgEl, barEl, errEl, overlayHost, natW, natH }
let loadObs = null, activeObs = null;

function getDisplayDims(natW = 800, natH = 1150) {
  const w = Math.max(260, Math.round(660 * zoom));
  const h = Math.max(260, Math.round(w * (natH / Math.max(1, natW))));
  return { w, h };
}

function getBaseCardW() {
  const base = Number(settings.defaultCardWidth) || 420;
  return settings.viewMode === 'bilingual' ? base + 30 : base;
}

/** Xếp thẻ của 1 trang: Khung #1 đỉnh lề PHẢI nối xuống -> hết chiều cao trang tràn sang đỉnh lề TRÁI! */
function renderPageOverlay(page) {
  const dom = pageDomMap.get(page.id);
  if (!dom) return;

  // Cập nhật thanh tiêu đề & báo lỗi
  const short = page.name.split('/').pop() || page.name;
  dom.barEl.innerHTML = `
    <div style="display:flex;align-items:center;gap:6px;min-width:0;">
      <span style="padding:2px 7px;border-radius:5px;background:#18181b;border:1px solid #27272a;color:#e4e4e7;font-weight:700;">Trang #${page.index + 1}</span>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(short)}</span>
      ${page.fromCache && page.blocks.length ? `<span style="font-size:10px;padding:1px 7px;border-radius:999px;background:rgba(16,185,129,0.18);color:#6ee7b7;">⚡ Đã lưu (${page.blocks.length} ô)</span>` : ''}
    </div>
    <button class="btn ${page.blocks.length ? '' : 'primary'} p-trans-btn" style="padding:3px 10px;font-size:11px;" ${isBusy || page.status === 'processing' ? 'disabled' : ''}>
      ${page.status === 'processing' ? '⏳ Đang dịch...' : page.blocks.length ? '↻ Dịch lại' : '✨ Dịch trang này'}
    </button>`;
  dom.barEl.querySelector('.p-trans-btn').onclick = (e) => { e.stopPropagation(); void handleTranslateOne(page); };

  if (page.status === 'error' && page.error) {
    dom.errEl.style.display = 'flex';
    dom.errEl.innerHTML = `<span>⚠ ${esc(page.error)}</span><button class="btn danger p-retry" style="padding:3px 8px;font-size:11px;">Thử lại</button>`;
    dom.errEl.querySelector('.p-retry').onclick = (e) => { e.stopPropagation(); void handleTranslateOne(page); };
  } else {
    dom.errEl.style.display = 'none';
  }

  dom.overlayHost.innerHTML = '';
  if (!page.blocks.length) {
    dom.slotEl.style.marginBottom = '30px';
    return;
  }

  const { w: pageW, h: pageH } = getDisplayDims(dom.natW, dom.natH);
  const vm = settings.viewMode || 'vi';
  const bc = settings.highlightBorderColor || '#38bdf8';
  const defaultW = getBaseCardW();

  // SVG chỉ hiện hình bóng thoại sáng khi click thẻ (hoặc hover chế độ Luyện đọc)
  const svgPieces = [];
  const cardEntries = [];

  page.blocks.forEach((b, idx) => {
    const [ymin, xmin, ymax, xmax] = b.box;
    const bx = (xmin / 1000) * pageW, by = (ymin / 1000) * pageH;
    const bw = Math.max(16, ((xmax - xmin) / 1000) * pageW), bh = Math.max(16, ((ymax - ymin) / 1000) * pageH);
    const bKey = `${page.id}::${b.id}`;
    const isSel = selectedKey === bKey;
    const isHov = vm === 'hover' && hoveredKey === bKey;

    if (isSel || isHov) svgPieces.push(shapeSvg(b.shape, bx, by, bw, bh));

    const hit = document.createElement('div');
    hit.className = 'page-hit';
    hit.style.cssText = `left:${Math.round(bx)}px;top:${Math.round(by)}px;width:${Math.round(bw)}px;height:${Math.round(bh)}px;`;
    hit.onmouseenter = () => { if (vm === 'hover') { hoveredKey = bKey; renderPageOverlay(page); } };
    hit.onmouseleave = () => { if (vm === 'hover' && hoveredKey === bKey) { hoveredKey = null; renderPageOverlay(page); } };
    hit.onclick = (e) => { e.stopPropagation(); selectedKey = isSel ? null : bKey; renderPageOverlay(page); };
    dom.overlayHost.appendChild(hit);

    if (vm === 'hover' && !isSel && !isHov) return;

    const showOrig = vm === 'bilingual' || Boolean(page.expanded[b.id]);
    const hasCustom = Boolean(b.customOffset || b.customSize);
    const card = document.createElement('div');
    card.className = 'm-card';
    card.style.width = `${b.customSize?.w || defaultW}px`;
    if (b.customSize?.h) card.style.minHeight = `${b.customSize.h}px`;
    card.style.zIndex = String(isSel ? 50 : 25 + idx);
    card.style.fontSize = `${settings.cardFontSize || 16}px`;
    card.style.backgroundColor = `rgba(15, 23, 42, ${settings.cardOpacity ?? 0.93})`;
    card.style.borderColor = isSel ? bc : 'rgba(148,163,184,0.38)';
    card.style.boxShadow = isSel ? `0 0 18px ${hexRgba(bc, 0.45)}` : '0 8px 22px rgba(0,0,0,0.45)';

    card.innerHTML = `
      <div class="m-card-head">
        <span style="color:${isSel ? bc : '#38bdf8'};font-weight:700;">⋮⋮ #${idx + 1}${b.shape === 'bg' ? ' · nền' : ''}</span>
        <div class="m-tools">
          ${vm !== 'bilingual' && b.originalText ? `<button class="tbtn ${showOrig ? 'on' : ''}" data-act="toggle" title="Bật/tắt câu gốc">文</button>` : ''}
          <button class="tbtn" data-act="save" title="Lưu câu này (hoặc tô đen 1 từ)" style="color:#fbbf24;">⭐</button>
          ${b.originalText ? `<button class="tbtn" data-act="speak">🔊</button><button class="tbtn" data-act="dict">🔍</button><button class="tbtn" data-act="copy">📋</button>` : ''}
          ${hasCustom ? `<button class="tbtn" data-act="reset" title="Đặt lại vị trí & cỡ">↺</button>` : ''}
        </div>
      </div>
      <div class="m-card-body">
        ${showOrig && b.originalText ? `<div class="m-orig">${esc(b.originalText)}${b.reading ? `<div class="m-read">${esc(b.reading)}</div>` : ''}</div>` : ''}
        <div class="m-trans">${esc(b.translatedText)}</div>
        ${showOrig && b.notes ? `<div class="m-note">💡 ${esc(b.notes)}</div>` : ''}
      </div>
      <div class="resize-h" title="Kéo góc để phóng to/thu nhỏ"></div>`;

    card.onclick = (e) => {
      e.stopPropagation();
      if (window.getSelection()?.toString().trim()) return;
      selectedKey = isSel ? null : bKey;
      renderPageOverlay(page);
    };

    card.querySelector('.m-card-body').addEventListener('mouseup', (e) => {
      if (cardDrag || cardResize) return;
      setTimeout(() => {
        const sel = window.getSelection();
        const txt = sel ? sel.toString().trim() : '';
        if (!txt || txt.length > 260) { selectionPop = null; renderSelPop(); return; }
        let x = e.clientX, y = e.clientY;
        try { const r = sel.getRangeAt(0).getBoundingClientRect(); if (r.width || r.height) { x = r.left; y = r.top; } } catch {}
        selectionPop = { word: txt, x, y, contextOriginal: b.originalText, contextTranslated: b.translatedText, reading: b.reading, notes: b.notes };
        renderSelPop();
      }, 10);
    });

    card.querySelector('.m-card-head').onpointerdown = (e) => {
      if (e.target.closest('.tbtn')) return;
      e.stopPropagation();
      const curL = parseInt(card.style.left, 10) || 0, curT = parseInt(card.style.top, 10) || 0;
      const dx = b.customOffset?.dx || 0, dy = b.customOffset?.dy || 0;
      cardDrag = { page, block: b, el: card, sx: e.clientX, sy: e.clientY, origDx: dx, origDy: dy, baseL: curL - dx, baseT: curT - dy };
    };

    card.querySelector('.resize-h').onpointerdown = (e) => {
      e.stopPropagation(); e.preventDefault();
      cardResize = { page, block: b, el: card, sx: e.clientX, sy: e.clientY, origW: card.offsetWidth, origH: card.offsetHeight };
    };

    card.querySelectorAll('.tbtn').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const act = btn.getAttribute('data-act');
        if (act === 'toggle') { page.expanded[b.id] = !page.expanded[b.id]; renderPageOverlay(page); }
        else if (act === 'save') void saveVocab({ word: b.originalText || b.translatedText, reading: b.reading, meaning: b.translatedText, note: b.notes, contextOriginal: b.originalText, contextTranslated: b.translatedText });
        else if (act === 'speak') speakText(b.originalText || b.translatedText);
        else if (act === 'dict') openDict(b.originalText || b.translatedText);
        else if (act === 'copy') { void navigator.clipboard?.writeText(b.originalText || b.translatedText); btn.textContent = '✓'; setTimeout(() => (btn.textContent = '📋'), 1000); }
        else if (act === 'reset') { delete b.customOffset; delete b.customSize; void sendBg({ type: 'SAVE_IMG_CACHE', cacheKey: pageCacheKey(page), blocks: page.blocks }); renderPageOverlay(page); }
      };
    });

    dom.overlayHost.appendChild(card);
    cardEntries.push({ el: card, block: b });
  });

  if (svgPieces.length) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'page-svg');
    svg.setAttribute('width', String(pageW));
    svg.setAttribute('height', String(pageH));
    svg.innerHTML = svgPieces.join('');
    dom.overlayHost.appendChild(svg);
  }

  // Xếp toàn bộ thẻ của trang này: Lề PHẢI từ đỉnh xuống → hết chiều cao trang tự tràn sang lề TRÁI!
  let rightY = 0, leftY = 0, rightCount = 0, toLeft = false;
  cardEntries.forEach(({ el, block }) => {
    const w = block.customSize?.w || defaultW;
    el.style.width = `${w}px`;
    const h = Math.max(52, Math.ceil(el.offsetHeight));
    const dx = block.customOffset?.dx || 0, dy = block.customOffset?.dy || 0;

    if (!toLeft && rightCount > 0 && rightY + h > pageH) toLeft = true;

    if (!toLeft) {
      el.style.left = `${Math.round(pageW + MARGIN_GAP + dx)}px`;
      el.style.top = `${Math.round(rightY + dy)}px`;
      rightY += h + CARD_GAP;
      rightCount += 1;
    } else {
      el.style.left = `${Math.round(-(w + MARGIN_GAP) + dx)}px`;
      el.style.top = `${Math.round(leftY + dy)}px`;
      leftY += h + CARD_GAP;
    }
  });

  const extraBottom = Math.max(0, Math.max(rightY, leftY) - pageH);
  dom.slotEl.style.marginBottom = `${30 + extraBottom}px`;
}

function rebuildStage() {
  if (loadObs) loadObs.disconnect();
  if (activeObs) activeObs.disconnect();
  pageDomMap.clear();

  const col = $('pagesCol');
  if (!pages.length) {
    $('emptyState').style.display = 'flex';
    col.style.display = 'none';
    col.innerHTML = '';
    return;
  }

  $('emptyState').style.display = 'none';
  col.style.display = 'flex';
  col.innerHTML = '';

  const sidePad = getBaseCardW() + MARGIN_GAP + 28;
  const { w: defW } = getDisplayDims();
  col.style.minWidth = `${defW + sidePad * 2}px`;
  col.style.paddingLeft = `${sidePad}px`;
  col.style.paddingRight = `${sidePad}px`;

  const stageEl = $('stage');
  loadObs = new IntersectionObserver(
    (entries) => {
      entries.forEach((en) => {
        const idx = Number(en.target.dataset.idx);
        const p = pages[idx];
        const dom = p && pageDomMap.get(p.id);
        if (!dom) return;
        if (en.isIntersecting) {
          void p.getImageUrl().then((url) => {
            if (dom.imgEl.src !== url) dom.imgEl.src = url;
          });
          renderPageOverlay(p);
        } else if (layoutMode === 'scroll') {
          dom.imgEl.removeAttribute('src');
          dom.overlayHost.innerHTML = '';
        }
      });
    },
    { root: stageEl, rootMargin: '1300px 0px 1300px 0px' }
  );

  activeObs = new IntersectionObserver(
    (entries) => {
      if (performance.now() < ignoreObsUntil) return;
      entries.forEach((en) => {
        if (en.isIntersecting) {
          activeIndex = Number(en.target.dataset.idx);
          updateSidebarHeader();
          if (!isHoverSidebar && sbTab === 'pages') {
            const sc = $('sbScroll');
            const top = activeIndex * ITEM_H;
            if (top < sc.scrollTop || top + ITEM_H > sc.scrollTop + sc.clientHeight) {
              sc.scrollTop = Math.max(0, top - sc.clientHeight / 4);
            }
          }
          renderSidebarVirtual();
        }
      });
    },
    { root: stageEl, rootMargin: '-40% 0px -45% 0px' }
  );

  const list = layoutMode === 'scroll' ? pages : pages[activeIndex] ? [pages[activeIndex]] : [];
  list.forEach((p) => {
    const { w, h } = getDisplayDims(800, 1150);
    const slotEl = document.createElement('div');
    slotEl.className = 'page-slot';
    slotEl.dataset.idx = String(p.index);

    const barEl = document.createElement('div');
    barEl.className = 'page-bar';
    barEl.style.width = `${w}px`;

    const errEl = document.createElement('div');
    errEl.className = 'page-err';
    errEl.style.width = `${w}px`;
    errEl.style.display = 'none';

    const frameEl = document.createElement('div');
    frameEl.className = 'page-frame';
    frameEl.style.width = `${w}px`;
    frameEl.style.height = `${h}px`;
    frameEl.onclick = () => {
      if (selectedKey) {
        selectedKey = null;
        renderPageOverlay(p);
      }
    };

    const imgEl = document.createElement('img');
    imgEl.alt = p.name;
    imgEl.onload = () => {
      const d = pageDomMap.get(p.id);
      if (!d || !imgEl.naturalWidth) return;
      d.natW = imgEl.naturalWidth;
      d.natH = imgEl.naturalHeight;
      const dims = getDisplayDims(d.natW, d.natH);
      frameEl.style.width = `${dims.w}px`;
      frameEl.style.height = `${dims.h}px`;
      barEl.style.width = `${dims.w}px`;
      errEl.style.width = `${dims.w}px`;
      renderPageOverlay(p);
    };

    const overlayHost = document.createElement('div');
    frameEl.appendChild(imgEl);
    frameEl.appendChild(overlayHost);

    slotEl.appendChild(barEl);
    slotEl.appendChild(errEl);
    slotEl.appendChild(frameEl);
    col.appendChild(slotEl);

    pageDomMap.set(p.id, { slotEl, frameEl, imgEl, barEl, errEl, overlayHost, natW: 800, natH: 1150 });
    renderPageOverlay(p);

    if (layoutMode === 'scroll') {
      loadObs.observe(slotEl);
      activeObs.observe(slotEl);
    } else {
      void p.getImageUrl().then((u) => { imgEl.src = u; });
    }
  });
}

function jumpToPage(idx) {
  if (!pages.length) return;
  activeIndex = Math.max(0, Math.min(pages.length - 1, idx));
  updateSidebarHeader();
  renderSidebarVirtual();

  if (layoutMode === 'single') {
    rebuildStage();
    $('stage').scrollTop = 0;
    return;
  }

  ignoreObsUntil = performance.now() + 500;
  const doJump = () => {
    const stageEl = $('stage');
    const target = stageEl.querySelector(`.page-slot[data-idx="${activeIndex}"]`);
    if (!target) return;
    const nextTop = stageEl.scrollTop + (target.getBoundingClientRect().top - stageEl.getBoundingClientRect().top) - 14;
    stageEl.scrollTo({ top: Math.max(0, nextTop), behavior: 'auto' });
  };
  doJump();
  requestAnimationFrame(doJump);
}

/* ================= Mở CBZ & Khôi phục Cache ================= */
async function openFiles(fileList) {
  if (!fileList?.length) return;
  setStatus('Đang mở file CBZ & kiểm tra bản dịch đã lưu...');
  try {
    const loaded = await loadLocalMangaFiles(fileList);
    bookKey = loaded.bookKey;
    bookTitle = loaded.bookTitle;
    pages = loaded.pages;
    chapters = extractChapters(pages);
    activeIndex = 0;
    sbTab = 'pages';
    selectedKey = null;

    // Nạp toàn bộ bản dịch & ngữ cảnh đã lưu từ chrome.storage.local
    const cacheKeys = pages.map(pageCacheKey);
    const cached = await sendBg({ type: 'GET_PAGE_CACHE', cacheKeys, contextKey: bookKey });
    let restored = 0;
    if (cached?.ok) {
      if (cached.images) {
        pages.forEach((p) => {
          const hit = cached.images[pageCacheKey(p)];
          if (hit?.blocks) { p.blocks = hit.blocks; p.status = 'done'; p.fromCache = true; restored++; }
        });
      }
      if (cached.context) { storyContext = cached.context; contextSaved = true; }
      else { storyContext = null; contextSaved = false; }
    }

    $('btnContext').disabled = false;
    $('btnTranslateCur').disabled = false;
    $('btnBatch').disabled = false;
    updateContextButton();
    rebuildStage();
    renderSidebarVirtual();
    document.title = `${bookTitle} — MangaAI CBZ`;

    setStatus(
      restored > 0
        ? `Đã mở "${bookTitle}" (${pages.length} trang, ${chapters.length} chương) — tự khôi phục ${restored} trang đã dịch!`
        : `Đã mở "${bookTitle}" (${pages.length} trang${chapters.length > 1 ? `, ${chapters.length} chương` : ''}).`
    );
  } catch (err) {
    setStatus(`Lỗi mở file: ${err.message || err}`);
  }
}

/* ================= Dịch Trang & Dịch Hàng Loạt ================= */
async function translatePage(p, silent = false) {
  p.status = 'processing'; p.error = '';
  renderPageOverlay(p); renderSidebarVirtual();
  if (!silent) setStatus(`Đang dịch trang #${p.index + 1}...`);

  try {
    const url = await p.getImageUrl();
    const dataUrl = await compressUrlForAI(url, 1280, 0.8);
    const prev = pages[p.index - 1];
    const prevContextLines = (prev?.blocks || []).map((b) => `${b.originalText} -> ${b.translatedText}`);

    const res = await sendBg({
      type: 'TRANSLATE_IMAGE',
      cacheKey: pageCacheKey(p),
      imageDataUrl: dataUrl,
      storyContext,
      prevContextLines,
    });

    if (!res?.ok) throw new Error(res?.error || 'Lỗi dịch trang.');
    p.blocks = res.blocks || [];
    p.status = 'done';
    p.fromCache = false;
    if (res.switchedNotice) setStatus(res.switchedNotice);
    else if (!silent) setStatus(`✓ Đã dịch & tự lưu trang #${p.index + 1} (${p.blocks.length} ô thoại).`);
  } catch (err) {
    p.status = 'error';
    p.error = err.message || String(err);
    if (!silent) setStatus(`Lỗi trang #${p.index + 1}: ${p.error}`);
  }
  renderPageOverlay(p);
  renderSidebarVirtual();
}

async function handleTranslateOne(p) {
  if (isBusy || !p) return;
  isBusy = true;
  try { await translatePage(p, false); } finally { isBusy = false; }
}

async function runBatch(startIdx, endIdx, skipCached, conc) {
  if (batchRunning) return;
  const queue = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const p = pages[i];
    if (!p) continue;
    if (skipCached && p.status === 'done' && p.blocks.length > 0) continue;
    queue.push(p);
  }
  if (!queue.length) { setStatus('Tất cả trang trong phạm vi đều đã có bản dịch lưu sẵn!'); return; }

  batchRunning = true; batchStop = false; isBusy = true;
  $('btnBatch').style.display = 'none';
  $('btnStopBatch').style.display = 'inline-flex';

  const step = Math.max(1, Math.min(3, conc || 2));
  for (let i = 0; i < queue.length; i += step) {
    if (batchStop) { setStatus('Đã dừng dịch hàng loạt.'); break; }
    const chunk = queue.slice(i, i + step);
    setStatus(`⏳ Đang dịch trang ${chunk.map((x) => `#${x.index + 1}`).join(', ')} (${Math.min(queue.length, i + chunk.length)}/${queue.length})...`);
    await Promise.allSettled(chunk.map((p) => translatePage(p, true)));
  }
  if (!batchStop) setStatus(`✓ Hoàn tất dịch hàng loạt ${queue.length} trang!`);
  batchRunning = false; isBusy = false;
  $('btnBatch').style.display = 'inline-flex';
  $('btnStopBatch').style.display = 'none';
}

/* ================= Modals: Hàng Loạt / Ngữ Cảnh (có Quét Chương) / Sổ Từ ================= */
function updateContextButton() {
  const b = $('btnContext');
  b.className = `btn ${storyContext ? (contextSaved ? 'green' : 'amber') : ''}`;
  b.textContent = storyContext ? (contextSaved ? '📖 Ngữ cảnh ✓' : '📖 Ngữ cảnh (Tạm)') : '📖 Ngữ cảnh';
}

function openBatchModal() {
  const host = $('modalHost');
  const total = pages.length;
  let fromP = Math.min(total, activeIndex + 1);
  let toP = Math.min(total, fromP + 19);
  let skip = true, conc = 2;

  const draw = () => {
    const s = Math.max(1, Math.min(total, fromP)), e = Math.max(s, Math.min(total, toP));
    let cached = 0;
    for (let i = s - 1; i <= e - 1; i++) if (pages[i]?.status === 'done' && pages[i].blocks.length) cached++;
    const rangeN = e - s + 1, runN = skip ? rangeN - cached : rangeN;

    host.innerHTML = `
      <div class="modal-bg" id="mbBg"><div class="modal sm">
        <div class="mhead"><b style="color:#34d399;">⚡ Dịch Hàng Loạt</b><button class="btn" id="mbX">✕</button></div>
        <div class="mbody">
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${[10, 20, 30, 50, 100].map((n) => `<button class="btn qbtn" data-n="${n}">+${n} trang</button>`).join('')}
            <button class="btn green" id="qAll">Hết cả file (${total} trang)</button>
          </div>
          <div class="box">
            <div style="display:flex;align-items:center;gap:8px;">
              <label style="flex:1;font-size:11px;color:#a1a1aa;">Từ trang<input type="number" id="mbF" class="inp" min="1" max="${total}" value="${s}" style="margin-top:3px;text-align:center;font-weight:700;" /></label>
              <span style="margin-top:16px;">→</span>
              <label style="flex:1;font-size:11px;color:#a1a1aa;">Đến trang<input type="number" id="mbT" class="inp" min="1" max="${total}" value="${e}" style="margin-top:3px;text-align:center;font-weight:700;" /></label>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:11px;color:#a1a1aa;">
              <span>Phạm vi: <b style="color:#fff;">${rangeN}</b></span><span style="color:#34d399;">Sẽ dịch mới: <b>${runN}</b> trang</span>
            </div>
          </div>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;"><input type="checkbox" id="mbSkip" ${skip ? 'checked' : ''} /> Bỏ qua trang đã dịch lưu sẵn (${cached} trang)</label>
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="color:#a1a1aa;">Song song:</span>
            <div class="pill-group">${[1, 2, 3].map((c) => `<button class="pill cbtn ${conc === c ? 'on' : ''}" data-c="${c}">${c} trang/lượt</button>`).join('')}</div>
          </div>
        </div>
        <div class="mfoot"><button class="btn" id="mbCancel">Hủy</button><button class="btn primary" id="mbGo" ${runN <= 0 ? 'disabled' : ''}>▶ Bắt đầu dịch (${runN} trang)</button></div>
      </div></div>`;

    const close = () => { host.innerHTML = ''; };
    $('mbBg').onclick = (ev) => { if (ev.target.id === 'mbBg') close(); };
    $('mbX').onclick = $('mbCancel').onclick = close;
    host.querySelectorAll('.qbtn').forEach((b) => { b.onclick = () => { fromP = Math.min(total, activeIndex + 1); toP = Math.min(total, fromP + Number(b.dataset.n) - 1); draw(); }; });
    $('qAll').onclick = () => { fromP = 1; toP = total; draw(); };
    $('mbF').onchange = (ev) => { fromP = Number(ev.target.value) || 1; draw(); };
    $('mbT').onchange = (ev) => { toP = Number(ev.target.value) || total; draw(); };
    $('mbSkip').onchange = (ev) => { skip = ev.target.checked; draw(); };
    host.querySelectorAll('.cbtn').forEach((b) => { b.onclick = () => { conc = Number(b.dataset.c); draw(); }; });
    $('mbGo').onclick = () => { close(); void runBatch(s - 1, e - 1, skip, conc); };
  };
  draw();
}

function openContextModal() {
  const host = $('modalHost');
  let tab = 'overview', scope = chapters.length > 1 ? 'chapter' : 'range';
  let fP = 1, tP = Math.min(20, pages.length), chIdx = 0;
  let scanning = false, note = '';

  const draw = () => {
    const badge = storyContext
      ? contextSaved
        ? '<span style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.2);color:#6ee7b7;">✓ Đã lưu vĩnh viễn</span>'
        : '<span style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(245,158,11,0.2);color:#fcd34d;">⏱ Đang lưu tạm</span>'
      : '';

    let body = '';
    if (!storyContext) {
      body = '<div style="text-align:center;color:#a1a1aa;padding:30px 10px;">Chọn phạm vi (Trang → Trang / Chương / Cả file) rồi bấm <b>Quét ngữ cảnh</b> để AI tự trích xuất cốt truyện, nhân vật &amp; xưng hô truyện Nhật!</div>';
    } else if (tab === 'overview') {
      const chars = (storyContext.characters || []).map((c) => `<div class="box"><b style="color:#e0f2fe;">${esc(c.name)} <span style="color:#fcd34d;font-weight:500;">(${esc(c.gender)})</span></b><div style="color:#a1a1aa;font-size:11.5px;">${esc(c.role)}</div></div>`).join('');
      body = `
        <div><div style="font-size:11px;font-weight:700;color:#38bdf8;margin-bottom:4px;">TÓM TẮT CỐT TRUYỆN</div><textarea id="cSum" class="ta" rows="3">${esc(storyContext.summary)}</textarea></div>
        <div><div style="font-size:11px;font-weight:700;color:#38bdf8;margin-bottom:5px;">NHÂN VẬT (${(storyContext.characters || []).length})</div><div class="grid2">${chars || '<span style="color:#71717a;">Chưa có</span>'}</div></div>
        <div><div style="font-size:11px;font-weight:700;color:#38bdf8;margin-bottom:4px;">TIẾN TRIỂN MỐI QUAN HỆ</div><textarea id="cProg" class="ta" rows="3">${esc(storyContext.progressionSummary)}</textarea></div>`;
    } else {
      const rels = (storyContext.relationships || []).map((r, i) => {
        const opts = presets.map((p) => `<option value="${p.id}" ${p.id === r.presetId ? 'selected' : ''}>${esc(p.label)}</option>`).join('');
        return `<div class="box" data-ri="${i}">
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <input class="inp ra" style="width:120px;font-weight:700;color:#7dd3fc;" value="${esc(r.charA)}" /><span>↔</span>
            <input class="inp rb" style="width:120px;font-weight:700;color:#6ee7b7;" value="${esc(r.charB)}" />
            <select class="inp rp" style="flex:1;color:#fde68a;">${opts}</select>
            <button class="btn danger rdel" style="padding:4px 7px;">✕</button>
          </div>
          <div class="grid4">
            <label style="font-size:10px;color:#a1a1aa;">A xưng<input class="inp ras" value="${esc(r.aSelf)}" /></label>
            <label style="font-size:10px;color:#a1a1aa;">A gọi B<input class="inp rab" value="${esc(r.aCallsB)}" /></label>
            <label style="font-size:10px;color:#a1a1aa;">B xưng<input class="inp rbs" value="${esc(r.bSelf)}" /></label>
            <label style="font-size:10px;color:#a1a1aa;">B gọi A<input class="inp rba" value="${esc(r.bCallsA)}" /></label>
          </div></div>`;
      }).join('');
      body = `
        <div class="box" style="border-color:rgba(245,158,11,0.35);"><div style="font-size:11px;font-weight:700;color:#fcd34d;">QUY TẮC XƯNG HÔ &amp; DÙNG TỪ</div><textarea id="cRules" class="ta" rows="2">${esc(storyContext.customRules)}</textarea></div>
        <div style="display:flex;justify-content:space-between;align-items:center;"><b style="font-size:11px;color:#fcd34d;">MỐI QUAN HỆ &amp; XƯNG HÔ (${(storyContext.relationships || []).length})</b><button id="cAddR" class="btn">+ Thêm cặp</button></div>
        ${rels || '<div style="color:#71717a;">Chưa có cặp quan hệ.</div>'}`;
    }

    host.innerHTML = `
      <div class="modal-bg" id="mcBg"><div class="modal">
        <div class="mhead"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><b>📖 Ngữ cảnh bộ truyện</b>${badge}</div><button class="btn" id="mcX">✕</button></div>
        <div style="padding:10px 16px;background:#0f0f13;border-bottom:1px solid #27272a;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;">
          <div class="pill-group">
            <button class="pill scb ${scope === 'range' ? 'on' : ''}" data-sc="range">Trang → Trang</button>
            <button class="pill scb ${scope === 'chapter' ? 'on' : ''}" data-sc="chapter">Chương (${chapters.length})</button>
            <button class="pill scb ${scope === 'all' ? 'on' : ''}" data-sc="all">Cả file</button>
          </div>
          ${scope === 'range' ? `<input type="number" id="scF" class="inp" style="width:62px;" min="1" max="${pages.length}" value="${fP}" /><span>→</span><input type="number" id="scT" class="inp" style="width:62px;" min="1" max="${pages.length}" value="${tP}" />` : ''}
          ${scope === 'chapter' ? `<select id="scCh" class="sel" style="max-width:240px;">${chapters.map((c, i) => `<option value="${i}" ${i === chIdx ? 'selected' : ''}>${esc(c.name)} (${c.count} tr)</option>`).join('')}</select>` : ''}
          <button id="scRun" class="btn primary" style="margin-left:auto;" ${scanning ? 'disabled' : ''}>${scanning ? '⏳ Đang quét...' : '✨ Quét ngữ cảnh'}</button>
          ${note ? `<div style="width:100%;color:#34d399;font-size:11px;">${esc(note)}</div>` : ''}
        </div>
        <div class="mtabs">
          <button class="mtab ${tab === 'overview' ? 'on' : ''}" data-t="overview">Tổng quan (Cốt truyện • Nhân vật • Tiến triển)</button>
          <button class="mtab ${tab === 'details' ? 'on' : ''}" data-t="details">Chi tiết (Quan hệ • Xưng hô • Dùng từ)</button>
        </div>
        <div class="mbody">${body}</div>
        <div class="mfoot">
          <div>${storyContext ? '<button id="cDel" class="btn danger">🗑 Xóa</button>' : ''}</div>
          <div style="display:flex;gap:8px;">${storyContext ? '<button id="cSave" class="btn green">💾 Lưu vĩnh viễn cho file này</button>' : ''}<button id="mcDone" class="btn">Đóng</button></div>
        </div>
      </div></div>`;

    const close = () => { host.innerHTML = ''; };
    $('mcBg').onclick = (e) => { if (e.target.id === 'mcBg') close(); };
    $('mcX').onclick = $('mcDone').onclick = close;
    host.querySelectorAll('.scb').forEach((b) => { b.onclick = () => { scope = b.dataset.sc; draw(); }; });
    host.querySelectorAll('.mtab').forEach((b) => { b.onclick = () => { tab = b.dataset.t; draw(); }; });
    if ($('scF')) $('scF').onchange = (e) => { fP = Number(e.target.value) || 1; };
    if ($('scT')) $('scT').onchange = (e) => { tP = Number(e.target.value) || pages.length; };
    if ($('scCh')) $('scCh').onchange = (e) => { chIdx = Number(e.target.value) || 0; };

    $('scRun').onclick = async () => {
      let targets = pages;
      if (scope === 'range') {
        const s = Math.max(1, Math.min(pages.length, fP)), e = Math.max(s, Math.min(pages.length, tP));
        targets = pages.slice(s - 1, e);
      } else if (scope === 'chapter') {
        const ch = chapters[chIdx] || chapters[0];
        if (ch) targets = pages.slice(ch.startIndex, ch.endIndex + 1);
      }
      if (targets.length > 64) {
        const step = targets.length / 64, sampled = [];
        for (let i = 0; i < 64; i++) sampled.push(targets[Math.floor(i * step)]);
        targets = sampled;
      }
      scanning = true; note = `Đang quét ${targets.length} trang...`; draw();
      try {
        let running = storyContext;
        for (let i = 0; i < targets.length; i += 8) {
          const slice = targets.slice(i, i + 8);
          note = `Đang đọc trang ${slice[0].index + 1} - ${slice[slice.length - 1].index + 1}...`; draw();
          const imgs = [];
          for (const p of slice) {
            const url = await p.getImageUrl();
            imgs.push({ imageDataUrl: await compressUrlForAI(url, 768, 0.65) });
          }
          const res = await sendBg({ type: 'SCAN_CONTEXT_BATCH', images: imgs, existingContext: running });
          if (!res?.ok) throw new Error(res?.error || 'Lỗi quét ngữ cảnh');
          running = res.context;
        }
        storyContext = running; contextSaved = false; tab = 'overview';
        note = '✓ Quét xong! (Đang lưu tạm — bấm "Lưu vĩnh viễn" nếu muốn giữ lại)';
        updateContextButton();
      } catch (err) {
        note = `Lỗi: ${err.message || err}`;
      } finally {
        scanning = false; draw();
      }
    };

    if ($('cSum')) $('cSum').oninput = (e) => { storyContext.summary = e.target.value; contextSaved = false; updateContextButton(); };
    if ($('cProg')) $('cProg').oninput = (e) => { storyContext.progressionSummary = e.target.value; contextSaved = false; updateContextButton(); };
    if ($('cRules')) $('cRules').oninput = (e) => { storyContext.customRules = e.target.value; contextSaved = false; updateContextButton(); };
    if ($('cAddR')) $('cAddR').onclick = () => {
      const p = presets[1] || presets[0];
      storyContext.relationships.push({ id: `r-${Date.now()}`, charA: 'A', charB: 'B', presetId: p.id, aSelf: p.aSelf, aCallsB: p.aCallsB, bSelf: p.bSelf, bCallsA: p.bCallsA, tone: p.tone, progression: '' });
      contextSaved = false; updateContextButton(); draw();
    };
    host.querySelectorAll('[data-ri]').forEach((box) => {
      const i = Number(box.dataset.ri), r = storyContext.relationships[i];
      box.querySelector('.ra').oninput = (e) => { r.charA = e.target.value; contextSaved = false; };
      box.querySelector('.rb').oninput = (e) => { r.charB = e.target.value; contextSaved = false; };
      box.querySelector('.ras').oninput = (e) => { r.aSelf = e.target.value; contextSaved = false; };
      box.querySelector('.rab').oninput = (e) => { r.aCallsB = e.target.value; contextSaved = false; };
      box.querySelector('.rbs').oninput = (e) => { r.bSelf = e.target.value; contextSaved = false; };
      box.querySelector('.rba').oninput = (e) => { r.bCallsA = e.target.value; contextSaved = false; };
      box.querySelector('.rp').onchange = (e) => {
        const p = presets.find((x) => x.id === e.target.value);
        if (p) { r.presetId = p.id; r.aSelf = p.aSelf; r.aCallsB = p.aCallsB; r.bSelf = p.bSelf; r.bCallsA = p.bCallsA; r.tone = p.tone; contextSaved = false; draw(); }
      };
      box.querySelector('.rdel').onclick = () => { storyContext.relationships.splice(i, 1); contextSaved = false; draw(); };
    });
    if ($('cSave')) $('cSave').onclick = async () => {
      await sendBg({ type: 'SAVE_CONTEXT_CACHE', contextKey: bookKey, context: storyContext });
      contextSaved = true; note = '✓ Đã lưu vĩnh viễn cho file CBZ này!'; updateContextButton(); draw();
    };
    if ($('cDel')) $('cDel').onclick = async () => {
      await sendBg({ type: 'DELETE_CONTEXT_CACHE', contextKey: bookKey });
      storyContext = null; contextSaved = false; updateContextButton(); draw();
    };
  };
  draw();
}

async function openVocabModal() {
  const res = await sendBg({ type: 'GET_VOCAB_LIST' });
  vocabList = res?.vocab || [];
  $('lblVocabCount').textContent = String(vocabList.length);
  const host = $('modalHost');
  let q = '';

  const draw = () => {
    const kw = q.trim().toLowerCase();
    const list = kw
      ? vocabList.filter((v) =>
          [v.word, v.reading, v.meaning, v.note, v.contextOriginal, v.contextTranslated]
            .join(' ')
            .toLowerCase()
            .includes(kw)
        )
      : vocabList;

    const rows = !list.length
      ? `<div style="text-align:center;color:#71717a;padding:32px 10px;">
           ${vocabList.length === 0 ? 'Chưa có từ nào được lưu. Tô đen từ hay trên thẻ dịch (hoặc bấm ⭐) để lưu!' : 'Không tìm thấy từ nào khớp từ khóa.'}
         </div>`
      : list
          .map(
            (v) => `
            <div class="box" data-vid="${esc(v.id)}">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                <div>
                  <div style="font-size:15px;font-weight:700;color:#fde68a;">${esc(v.word)}</div>
                  ${v.reading ? `<div style="font-size:11.5px;color:#7dd3fc;">${esc(v.reading)}</div>` : ''}
                </div>
                <div style="display:flex;gap:4px;flex-shrink:0;">
                  <button class="btn vs" style="padding:3px 7px;" title="Phát âm">🔊</button>
                  <button class="btn vd" style="padding:3px 7px;" title="Tra từ điển">🔍</button>
                  <button class="btn vc" style="padding:3px 7px;" title="Copy">📋</button>
                  <button class="btn danger vx" style="padding:3px 7px;" title="Xóa">✕</button>
                </div>
              </div>
              ${v.meaning ? `<div style="color:#f4f4f5;font-size:13px;">${esc(v.meaning)}</div>` : ''}
              ${v.note ? `<div style="color:#6ee7b7;font-size:11.5px;">💡 ${esc(v.note)}</div>` : ''}
              ${
                v.contextOriginal && v.contextOriginal !== v.word
                  ? `<div style="font-size:11.5px;color:#a1a1aa;background:#09090b;border-left:2px solid #38bdf8;padding:5px 8px;border-radius:4px;">
                       <div>${esc(v.contextOriginal)}</div>
                       ${v.contextTranslated ? `<div style="color:#d4d4d8;margin-top:2px;">→ ${esc(v.contextTranslated)}</div>` : ''}
                     </div>`
                  : ''
              }
            </div>`
          )
          .join('');

    host.innerHTML = `
      <div class="modal-bg" id="mvBg"><div class="modal">
        <div class="mhead"><b style="color:#fbbf24;">⭐ Sổ Từ Vựng Đã Lưu (${vocabList.length})</b><button class="btn" id="mvX">✕</button></div>
        <div style="padding:10px 16px;background:#0f0f13;border-bottom:1px solid #27272a;">
          <input type="text" id="mvSearch" class="inp" value="${esc(q)}" placeholder="🔍 Tìm từ gốc, phiên âm hoặc nghĩa tiếng Việt..." />
        </div>
        <div class="mbody">${rows}</div>
        <div class="mfoot">
          <span style="font-size:11px;color:#71717a;">Dùng chung với Sổ Từ Vựng của Extension trên web</span>
          <button class="btn" id="mvDone">Đóng</button>
        </div>
      </div></div>`;

    const close = () => { host.innerHTML = ''; };
    $('mvBg').onclick = (e) => { if (e.target.id === 'mvBg') close(); };
    $('mvX').onclick = $('mvDone').onclick = close;
    $('mvSearch').oninput = (e) => { q = e.target.value; draw(); };

    host.querySelectorAll('[data-vid]').forEach((box) => {
      const id = box.dataset.vid;
      const item = vocabList.find((x) => x.id === id);
      if (!item) return;
      box.querySelector('.vs').onclick = () => speakText(item.word);
      box.querySelector('.vd').onclick = () => openDict(item.word);
      box.querySelector('.vc').onclick = (e) => {
        void navigator.clipboard?.writeText(item.word);
        e.currentTarget.textContent = '✓';
        setTimeout(() => (e.currentTarget.textContent = '📋'), 1000);
      };
      box.querySelector('.vx').onclick = async () => {
        const delRes = await sendBg({ type: 'DELETE_VOCAB_ITEM', id });
        if (delRes?.ok) {
          vocabList = delRes.vocab || [];
          $('lblVocabCount').textContent = String(vocabList.length);
          draw();
        }
      };
    });
  };
  draw();
}

/* ================= Màu nền & Giao diện nút ================= */
function renderThemeBar() {
  const bar = $('themeBar');
  bar.innerHTML = `<span style="color:#a1a1aa;font-weight:700;margin-right:4px;">Màu nền:</span>`;
  THEMES.forEach((t) => {
    const b = document.createElement('button');
    b.className = `btn ${readerBg === t.bg ? 'primary' : ''}`;
    b.style.cssText = 'padding:4px 9px;border-radius:999px;font-size:11px;';
    b.innerHTML = `<span class="swatch" style="background:${t.bg};"></span> ${t.label}`;
    b.onclick = () => {
      readerBg = t.bg;
      localStorage.setItem('mangaai_cbz_bg', readerBg);
      $('stage').style.backgroundColor = readerBg;
      renderThemeBar();
    };
    bar.appendChild(b);
  });

  const lbl = document.createElement('label');
  lbl.className = 'btn';
  lbl.style.cssText = 'padding:3px 9px;border-radius:999px;font-size:11px;cursor:pointer;';
  lbl.innerHTML = `<input type="color" value="${readerBg}" style="width:16px;height:16px;border:none;background:transparent;cursor:pointer;" /> Tự chọn`;
  lbl.querySelector('input').oninput = (e) => {
    readerBg = e.target.value;
    localStorage.setItem('mangaai_cbz_bg', readerBg);
    $('stage').style.backgroundColor = readerBg;
  };
  bar.appendChild(lbl);
}

function syncViewModeButtons() {
  const vm = settings.viewMode || 'vi';
  document.querySelectorAll('.topbar [data-vm]').forEach((b) => {
    const m = b.dataset.vm;
    b.className = `pill ${m === vm ? (m === 'bilingual' ? 'on-amber' : m === 'hover' ? 'on-green' : 'on') : ''}`;
  });
}

function rerenderVisibleOverlays() {
  pages.forEach((p) => {
    if (pageDomMap.has(p.id)) renderPageOverlay(p);
  });
}

/* ================= Khởi tạo & Sự kiện ================= */
async function init() {
  $('stage').style.backgroundColor = readerBg;
  renderThemeBar();

  const initRes = await sendBg({ type: 'GET_INIT_DATA' });
  if (initRes?.ok) {
    settings = initRes.settings || {};
    genres = initRes.genres || [];
    presets = initRes.presets || [];
    $('lblVocabCount').textContent = String(initRes.vocabCount || 0);
  }

  const sel = $('selGenre');
  sel.innerHTML = '';
  genres.forEach((g) => {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.shortLabel;
    sel.appendChild(opt);
  });
  sel.value = settings.genre || 'general';
  syncViewModeButtons();

  // Mở file (click hoặc kéo thả trực tiếp file .cbz vào cửa sổ)
  $('btnOpenFile').onclick = $('btnEmptyOpen').onclick = () => $('inpFile').click();
  $('inpFile').onchange = (e) => {
    void openFiles(e.target.files);
    e.target.value = '';
  };

  document.body.addEventListener('dragover', (e) => e.preventDefault());
  document.body.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.dataTransfer?.files?.length) void openFiles(e.dataTransfer.files);
  });

  // Thanh trên
  $('btnToggleSidebar').onclick = () => $('sidebar').classList.toggle('hidden');
  sel.onchange = async (e) => {
    settings.genre = e.target.value;
    await sendBg({ type: 'SAVE_SETTINGS', settings: { genre: settings.genre } });
  };

  $('btnContext').onclick = () => openContextModal();
  $('btnTranslateCur').onclick = () => { if (pages[activeIndex]) void handleTranslateOne(pages[activeIndex]); };
  $('btnBatch').onclick = () => openBatchModal();
  $('btnStopBatch').onclick = () => { batchStop = true; };
  $('btnVocab').onclick = () => void openVocabModal();
  $('btnTheme').onclick = () => $('themeBar').classList.toggle('hidden');

  document.querySelectorAll('.topbar [data-vm]').forEach((b) => {
    b.onclick = async () => {
      settings.viewMode = b.dataset.vm;
      syncViewModeButtons();
      await sendBg({ type: 'SAVE_SETTINGS', settings: { viewMode: settings.viewMode } });
      rerenderVisibleOverlays();
    };
  });

  $('btnLayout').onclick = () => {
    layoutMode = layoutMode === 'scroll' ? 'single' : 'scroll';
    $('btnLayout').textContent = layoutMode === 'scroll' ? '↕ Dọc' : '📄 Trang';
    rebuildStage();
    if (layoutMode === 'scroll') jumpToPage(activeIndex);
  };

  const applyZoom = (nextZ) => {
    zoom = Math.max(0.5, Math.min(2.0, Number(nextZ.toFixed(2))));
    $('lblZoom').textContent = `${Math.round(zoom * 100)}%`;
    rebuildStage();
    if (layoutMode === 'scroll') jumpToPage(activeIndex);
  };
  $('btnZoomOut').onclick = () => applyZoom(zoom - 0.1);
  $('btnZoomIn').onclick = () => applyZoom(zoom + 0.1);

  // Sidebar Tabs (Trang / Mục lục Chương) & Nhảy trang
  $('tabPages').onclick = () => {
    sbTab = 'pages';
    $('sbScroll').scrollTop = Math.max(0, activeIndex * ITEM_H - 30);
    renderSidebarVirtual();
  };
  $('tabChapters').onclick = () => {
    sbTab = 'chapters';
    $('sbScroll').scrollTop = 0;
    renderSidebarVirtual();
  };

  $('sidebar').onmouseenter = () => { isHoverSidebar = true; };
  $('sidebar').onmouseleave = () => { isHoverSidebar = false; };
  $('sbScroll').addEventListener('scroll', () => renderSidebarVirtual(), { passive: true });

  $('jumpForm').onsubmit = (e) => {
    e.preventDefault();
    const n = parseInt($('inpJump').value.trim(), 10);
    if (!Number.isNaN(n) && pages.length) {
      const idx = Math.max(0, Math.min(pages.length - 1, n - 1));
      $('inpJump').value = '';
      jumpToPage(idx);
      if (sbTab === 'pages') $('sbScroll').scrollTop = Math.max(0, idx * ITEM_H - 20);
    }
  };

  $('btnPrevPage').onclick = () => jumpToPage(Math.max(0, activeIndex - 1));
  $('btnNextPage').onclick = () => jumpToPage(Math.min(pages.length - 1, activeIndex + 1));

  // Click ra ngoài -> bỏ chọn khung sáng & ẩn nút lưu từ
  $('stage').addEventListener('click', (e) => {
    if (e.target === $('stage') || e.target === $('pagesCol')) {
      if (selectedKey) { selectedKey = null; rerenderVisibleOverlays(); }
    }
  });
  document.addEventListener('click', (e) => {
    if (selectionPop && !$('selPopHost').contains(e.target) && !e.target.closest?.('.m-card-body')) {
      selectionPop = null;
      renderSelPop();
    }
  });

  // Phím tắt tiện dụng
  document.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code === 'ArrowRight' && pages.length) jumpToPage(Math.min(pages.length - 1, activeIndex + 1));
    else if (e.code === 'ArrowLeft' && pages.length) jumpToPage(Math.max(0, activeIndex - 1));
    else if (e.key === '1') { settings.viewMode = 'vi'; syncViewModeButtons(); rerenderVisibleOverlays(); }
    else if (e.key === '2') { settings.viewMode = 'bilingual'; syncViewModeButtons(); rerenderVisibleOverlays(); }
    else if (e.key === '3') { settings.viewMode = 'hover'; syncViewModeButtons(); rerenderVisibleOverlays(); }
    else if ((e.key === 't' || e.key === 'T') && pages[activeIndex] && !isBusy) void handleTranslateOne(pages[activeIndex]);
    else if (e.key === 'Escape') {
      if ($('modalHost').innerHTML) $('modalHost').innerHTML = '';
      else if (selectedKey) { selectedKey = null; rerenderVisibleOverlays(); }
    }
  });

  // Tự động cập nhật ngay khi bạn đổi Cài đặt (API Key, cỡ khung, viền sáng...) từ Popup Extension!
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.mangaai_settings?.newValue) {
      settings = { ...settings, ...changes.mangaai_settings.newValue };
      sel.value = settings.genre || 'general';
      syncViewModeButtons();
      rerenderVisibleOverlays();
    }
    if (changes.mangaai_vocab_list?.newValue) {
      vocabList = changes.mangaai_vocab_list.newValue || [];
      $('lblVocabCount').textContent = String(vocabList.length);
    }
  });
}

void init();
