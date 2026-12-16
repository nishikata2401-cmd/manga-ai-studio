(() => {
  if (window.__MANGAAI_EXT_INSTALLED__) return;
  window.__MANGAAI_EXT_INSTALLED__ = true;

  const CARD_GAP = 14;
  const MARGIN_GAP = 14;
  const LOGO_URL = chrome.runtime.getURL('icon.png');

  let isActive = false, hideOverlays = false, menuOpen = false;
  let selectTool = 'none'; // 'none' | 'rect' | 'lasso'
  let settings = {}, genres = [], presets = [];
  let vocabCount = 0, vocabListCache = [];
  let storyContext = null, contextSaved = false;

  const imgRecords = new Map();
  let orderedImages = [];
  let manualSnips = [];
  let selectedBlockKey = null, hoveredBlockKey = null;

  let batchRunning = false, batchStop = false;
  let activeModal = 'none'; // 'none' | 'context' | 'batch' | 'vocab'
  let contextTab = 'overview', contextScanning = false;
  let dockPos = { x: null, y: 20 };
  let toastState = { text: '', isError: false }, toastTimer = null;
  let selectionPopup = null;

  let hostEl = null, shadow = null, drawCanvasEl = null;
  let overlayLayer = null, selPopEl = null, dockWrapEl = null, modalEl = null;

  const sendBg = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => resolve(res || { ok: false, error: 'Không có phản hồi từ Background.' }));
      } catch (err) {
        resolve({ ok: false, error: String(err) });
      }
    });

  const escapeHtml = (s) =>
    String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const hexToRgba = (hex, a) => {
    const c = String(hex || '#38bdf8').replace('#', '');
    const f = c.length === 3 ? c.split('').map((x) => x + x).join('') : c;
    const n = parseInt(f, 16);
    return Number.isNaN(n) ? `rgba(56,189,248,${a})` : `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };

  function showToast(text, isError = false, duration = 5000) {
    toastState = { text, isError };
    clearTimeout(toastTimer);
    renderDock();
    if (duration > 0) {
      toastTimer = setTimeout(() => {
        toastState = { text: '', isError: false };
        renderDock();
      }, duration);
    }
  }

  const getSeriesKey = () =>
    `${location.origin}${location.pathname.replace(/\/(chapter|chap|ch|episode|ep|page|p)[-_/]?\d+.*$/i, '').replace(/\/+$/, '') || location.pathname}`;

  function resolveBestImageUrl(img) {
    const list = [img.currentSrc, img.src, img.getAttribute('data-src'), img.getAttribute('data-original'), img.getAttribute('data-lazy-src')];
    for (const c of list) if (c && !c.startsWith('data:image/gif')) return c;
    return img.currentSrc || img.src || '';
  }

  function getImageCacheKey(img, fallbackIdx) {
    const customKey = img.getAttribute('data-mangaai-key');
    if (customKey) return customKey;
    const src = resolveBestImageUrl(img).split('#')[0];
    return !src || src.startsWith('data:') || src.startsWith('blob:')
      ? `${location.origin}${location.pathname}::img_${fallbackIdx}`
      : src;
  }

  function getCurrentViewportImageIndex() {
    if (!orderedImages.length) return 0;
    const mid = window.innerHeight * 0.35;
    let best = 0, bestD = Infinity;
    orderedImages.forEach((im, i) => {
      const d = Math.abs(im.getBoundingClientRect().top - mid);
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }

  /** Tự xác định vùng OCR thủ công (absRect) nằm trên trang truyện (<img> hoặc <canvas>) nào */
  function findHostPageElement(absRect) {
    const cx = absRect.x + absRect.w / 2;
    const cy = absRect.y + absRect.h / 2;

    const candidates = new Set(orderedImages);
    document.querySelectorAll('img, canvas').forEach((el) => {
      if (hostEl && hostEl.contains(el)) return;
      const r = el.getBoundingClientRect();
      if (r.width >= 200 && r.height >= 200) candidates.add(el);
    });

    let bestEl = null;
    let bestScore = 0;

    candidates.forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 120 || r.height < 120) return;
      const ex = r.left + window.scrollX;
      const ey = r.top + window.scrollY;
      const ix = Math.max(0, Math.min(absRect.x + absRect.w, ex + r.width) - Math.max(absRect.x, ex));
      const iy = Math.max(0, Math.min(absRect.y + absRect.h, ey + r.height) - Math.max(absRect.y, ey));
      let area = ix * iy;
      if (cx >= ex && cx <= ex + r.width && cy >= ey && cy <= ey + r.height) {
        area += 1000000; // ưu tiên phần tử chứa đúng tâm vùng chọn
      }
      if (area > bestScore) {
        bestScore = area;
        bestEl = el;
      }
    });

    return bestEl;
  }

  function tryLocalCompress(img, maxDim = 1280, quality = 0.8) {
    try {
      const w0 = img.naturalWidth, h0 = img.naturalHeight;
      if (!w0 || !h0) return null;
      const sc = Math.max(w0, h0) > maxDim ? maxDim / Math.max(w0, h0) : 1;
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w0 * sc));
      c.height = Math.max(1, Math.round(h0 * sc));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', quality);
    } catch { return null; }
  }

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
    const isJa = /[\u3040-\u30ff\u4e00-\u9faf]/.test(text);
    window.open(isJa ? `https://jisho.org/search/${q}` : `https://translate.google.com/?sl=auto&tl=vi&text=${q}&op=translate`, '_blank', 'noopener,noreferrer');
  }

  /* ================= Lưu từ vựng & Chọn chữ nổi ================= */
  async function saveVocabEntry(entry, useAiExplain = false) {
    let reading = entry.reading || '', meaning = entry.meaning || '', note = entry.note || '';
    if (useAiExplain) {
      showToast(`✨ AI đang giải nghĩa "${entry.word}"...`, false, 0);
      const exp = await sendBg({
        type: 'EXPLAIN_WORD_IN_CONTEXT',
        word: entry.word,
        contextOriginal: entry.contextOriginal,
        contextTranslated: entry.contextTranslated,
      });
      if (exp?.ok && exp.explanation) {
        reading = exp.explanation.reading || reading;
        meaning = exp.explanation.meaning || meaning;
        note = exp.explanation.note || note;
      } else if (exp?.error) {
        showToast(`Lỗi AI (${exp.error}), đã lưu nguyên từ.`, true, 4000);
      }
    }
    const res = await sendBg({
      type: 'SAVE_VOCAB_ITEM',
      item: {
        word: entry.word, reading, meaning, note,
        contextOriginal: entry.contextOriginal || '',
        contextTranslated: entry.contextTranslated || '',
        sourceTitle: document.title || location.hostname,
        sourceUrl: location.href,
      },
    });
    if (res?.ok) {
      vocabListCache = res.vocab || [];
      vocabCount = vocabListCache.length;
      showToast(`⭐ Đã lưu "${entry.word}" vào Sổ từ (${vocabCount})!`, false, 3000);
      renderDock();
    } else showToast(`Lỗi lưu từ: ${res?.error || ''}`, true, 4000);
  }

  function getShadowSelection() {
    if (shadow && typeof shadow.getSelection === 'function') {
      const s = shadow.getSelection();
      if (s && s.toString().trim()) return s;
    }
    const ws = window.getSelection();
    return ws && ws.toString().trim() ? ws : null;
  }

  function renderSelectionPopup() {
    if (!selPopEl) return;
    if (!selectionPopup) { selPopEl.innerHTML = ''; return; }
    const { word, x, y } = selectionPopup;
    selPopEl.innerHTML = `
      <div class="ma-selpop" style="left:${Math.round(Math.max(10, Math.min(window.innerWidth - 260, x)))}px;top:${Math.round(Math.max(10, y - 42))}px;">
        <button class="ma-btn saved" id="spSaveQuick" style="padding:4px 8px;font-size:11px;">⭐ Lưu "${escapeHtml(word.length > 14 ? word.slice(0, 14) + '…' : word)}"</button>
        <button class="ma-btn primary" id="spSaveAi" style="padding:4px 8px;font-size:11px;">✨ Giải nghĩa + Lưu</button>
      </div>`;
    const qBtn = selPopEl.querySelector('#spSaveQuick');
    const aBtn = selPopEl.querySelector('#spSaveAi');
    qBtn.onpointerdown = aBtn.onpointerdown = (e) => e.stopPropagation();
    qBtn.onclick = (e) => {
      e.stopPropagation();
      const cur = selectionPopup; selectionPopup = null; renderSelectionPopup();
      if (cur) {
        const isWhole = cur.word === cur.contextOriginal || cur.word === cur.contextTranslated;
        void saveVocabEntry({
          word: cur.word,
          reading: isWhole ? cur.reading : '',
          meaning: cur.contextTranslated,
          note: isWhole ? cur.notes : '',
          contextOriginal: cur.contextOriginal,
          contextTranslated: cur.contextTranslated,
        });
      }
    };
    aBtn.onclick = (e) => {
      e.stopPropagation();
      const cur = selectionPopup; selectionPopup = null; renderSelectionPopup();
      if (cur) void saveVocabEntry({ word: cur.word, contextOriginal: cur.contextOriginal, contextTranslated: cur.contextTranslated }, true);
    };
  }

  function handleCardTextSelection(e, meta) {
    if (cardDragState || cardResizeState) return;
    setTimeout(() => {
      const sel = getShadowSelection();
      const text = sel ? sel.toString().trim() : '';
      if (!text || text.length > 260) {
        if (selectionPopup) { selectionPopup = null; renderSelectionPopup(); }
        return;
      }
      let x = e.clientX, y = e.clientY;
      try {
        if (sel.rangeCount > 0) {
          const r = sel.getRangeAt(0).getBoundingClientRect();
          if (r.width > 0 || r.height > 0) { x = r.left; y = r.top; }
        }
      } catch { /* ignore */ }
      selectionPopup = { word: text, x, y, contextOriginal: meta.originalText || '', contextTranslated: meta.translatedText || '', reading: meta.reading || '', notes: meta.notes || '' };
      renderSelectionPopup();
    }, 10);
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

  function renderHighlightSvgShape(shape, x, y, w, h) {
    const bc = settings.highlightBorderColor || '#38bdf8';
    const bw = settings.highlightBorderWidth ?? 2.5;
    const fill = hexToRgba(settings.highlightFillColor || '#38bdf8', settings.highlightFillOpacity ?? 0.2);
    const st = `filter:drop-shadow(0 0 8px ${hexToRgba(bc, 0.78)});`;
    const k = shape || 'oval';
    if (k === 'oval') return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${Math.max(8, w / 2 + 2)}" ry="${Math.max(8, h / 2 + 2)}" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${st}" />`;
    if (k === 'cloud') return `<path d="${buildCloudPath(x, y, w, h)}" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${st}" />`;
    if (k === 'spiky') return `<path d="${buildSpikyPath(x, y, w, h)}" fill="${fill}" stroke="${bc}" stroke-width="${bw}" stroke-linejoin="round" style="${st}" />`;
    if (k === 'bg') return `<rect x="${x - 3}" y="${y - 3}" width="${w + 6}" height="${h + 6}" rx="8" stroke-dasharray="6 3" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${st}" />`;
    return `<rect x="${x - 2}" y="${y - 2}" width="${w + 4}" height="${h + 4}" rx="4" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${st}" />`;
  }

  /* ================= BỘ XẾP KHUNG DỊCH LỀ PHẢI TRƯỚC → TRÀN SANG LỀ TRÁI (KHÔNG ĐÈ TRANG) ================= */
  const getBaseCardWidth = () => {
    const base = Number(settings.defaultCardWidth) || 420;
    return settings.viewMode === 'bilingual' ? base + 30 : base;
  };

  /**
   * Xếp lần lượt các khung dịch (#1, #2, #3...) của CÙNG 1 TRANG:
   * - Khung #1 ở đỉnh mép lề PHẢI trang truyện, khung #2 nối ngay dưới khung #1...
   * - Tự động co vừa khoảng lề trống (nếu màn hình hẹp) để KHÔNG ĐÈ LÊN TRANG TRUYỆN.
   * - Hết chiều dài trang bên phải -> tự động nhảy sang đỉnh mép lề TRÁI trang ấy rồi xếp tiếp xuống dưới!
   */
  function layoutPageCardsRightThenLeft(cardEntries, absX, absY, imgW, imgH) {
    if (!cardEntries.length) return;
    const docW = Math.max(document.documentElement.clientWidth, absX + imgW);
    const defaultW = getBaseCardWidth();

    // Khoảng trống lề phải & lề trái ngoài mép trang truyện (tránh tuyệt đối đè vào trang)
    const availRight = Math.max(0, docW - (absX + imgW) - MARGIN_GAP - 8);
    const availLeft = Math.max(0, absX - MARGIN_GAP - 8);

    const rightFitW = availRight >= 170 ? Math.min(defaultW, availRight) : Math.min(defaultW, Math.max(220, Math.floor(docW * 0.38)));
    const leftFitW = availLeft >= 170 ? Math.min(defaultW, availLeft) : Math.min(defaultW, Math.max(220, Math.floor(docW * 0.38)));

    let rightCursorY = 0;
    let leftCursorY = 0;
    let rightCount = 0;
    let overflowToLeft = false;

    cardEntries.forEach(({ el, targetObj }) => {
      const customW = targetObj.customSize?.w;

      if (!overflowToLeft) {
        const w = customW || rightFitW;
        el.style.width = `${w}px`;
        const h = Math.max(52, Math.ceil(el.offsetHeight));

        // Nếu cột phải đã có ít nhất 1 khung và khung mới vượt chiều cao trang -> chuyển sang lề TRÁI!
        if (rightCount > 0 && rightCursorY + h > imgH) {
          overflowToLeft = true;
        } else {
          const baseX = availRight >= 170 ? absX + imgW + MARGIN_GAP : Math.max(8, docW - w - 8);
          const baseY = absY + rightCursorY;
          const dx = targetObj.customOffset?.dx || 0;
          const dy = targetObj.customOffset?.dy || 0;
          el.style.left = `${Math.round(baseX + dx)}px`;
          el.style.top = `${Math.round(baseY + dy)}px`;
          rightCursorY += h + CARD_GAP;
          rightCount += 1;
          return;
        }
      }

      // Xếp sang đỉnh mép lề TRÁI trang truyện và nối tiếp xuống dưới
      const wL = customW || leftFitW;
      el.style.width = `${wL}px`;
      const hL = Math.max(52, Math.ceil(el.offsetHeight));
      const baseX = availLeft >= 170 ? Math.max(8, absX - wL - MARGIN_GAP) : 8;
      const baseY = absY + leftCursorY;
      const dx = targetObj.customOffset?.dx || 0;
      const dy = targetObj.customOffset?.dy || 0;
      el.style.left = `${Math.round(baseX + dx)}px`;
      el.style.top = `${Math.round(baseY + dy)}px`;
      leftCursorY += hL + CARD_GAP;
    });
  }

  /* ================= Shadow DOM ================= */
  function ensureShadowHost() {
    if (hostEl) return;
    hostEl = document.createElement('div');
    hostEl.id = 'mangaai-ext-host';
    hostEl.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;overflow:visible;z-index:2147483640;pointer-events:none;';
    shadow = hostEl.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
      .ma-overlay-root { position: absolute; top: 0; left: 0; width: 0; height: 0; overflow: visible; z-index: 2147483642; }
      .ma-draw-canvas { position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: 2147483635; pointer-events: none; display: none; cursor: crosshair; touch-action: none; }
      .ma-draw-canvas.active { display: block; pointer-events: auto; }
      .ma-badge { position: absolute; pointer-events: auto; z-index: 30; width: max-content; white-space: nowrap; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; border: 1px solid rgba(56,189,248,0.5); background: rgba(15,23,42,0.88); color: #e0f2fe; cursor: pointer; backdrop-filter: blur(6px); box-shadow: 0 4px 12px rgba(0,0,0,0.45); display: inline-flex; align-items: center; gap: 5px; }
      .ma-badge:hover { background: #0284c7; color: #fff; }
      .ma-badge.done { background: rgba(15,23,42,0.72); border-color: rgba(52,211,153,0.45); color: #6ee7b7; padding: 3px 8px; font-size: 10px; }
      .ma-badge.err { background: rgba(136,19,55,0.95); border-color: #fb7185; color: #ffe4e6; }
      .ma-card { position: absolute; pointer-events: auto; border-radius: 10px; backdrop-filter: blur(10px); border: 1px solid rgba(148,163,184,0.38); color: #f8fafc; line-height: 1.48; cursor: default; user-select: text; display: flex; flex-direction: column; transition: box-shadow 0.15s, border-color 0.15s; }
      .ma-card-head { display: flex; align-items: center; justify-content: space-between; padding: 5px 9px; border-bottom: 1px solid rgba(148,163,184,0.22); cursor: grab; font-size: 11px; color: #94a3b8; user-select: none; flex-shrink: 0; }
      .ma-card-head:active { cursor: grabbing; }
      .ma-card-tools { display: flex; align-items: center; gap: 4px; }
      .ma-tbtn { background: transparent; border: none; color: #94a3b8; cursor: pointer; padding: 2px 5px; border-radius: 5px; font-size: 12px; line-height: 1; }
      .ma-tbtn:hover { background: rgba(255,255,255,0.14); color: #fff; }
      .ma-tbtn.on { color: #fcd34d; }
      .ma-card-body { padding: 9px 12px 14px; display: flex; flex-direction: column; gap: 6px; word-break: break-word; overflow-y: auto; flex: 1; }
      .ma-orig { color: #fde68a; font-weight: 600; border-bottom: 1px solid rgba(148,163,184,0.22); padding-bottom: 5px; }
      .ma-read { color: #7dd3fc; font-size: 0.84em; margin-top: 2px; font-weight: 400; }
      .ma-trans { color: #f8fafc; white-space: pre-wrap; }
      .ma-note { font-size: 0.82em; color: #6ee7b7; background: rgba(6,78,59,0.45); border: 1px solid rgba(16,185,129,0.25); border-radius: 6px; padding: 4px 8px; }
      .ma-resize-handle { position: absolute; right: 0; bottom: 0; width: 18px; height: 18px; cursor: nwse-resize; z-index: 5; user-select: none; background: linear-gradient(135deg, transparent 48%, rgba(148,163,184,0.55) 48%, rgba(148,163,184,0.55) 60%, transparent 60%, transparent 72%, rgba(56,189,248,0.85) 72%, rgba(56,189,248,0.85) 86%, transparent 86%); border-bottom-right-radius: 9px; }
      .ma-resize-handle:hover { background: linear-gradient(135deg, transparent 45%, #38bdf8 45%, #38bdf8 62%, transparent 62%, transparent 72%, #7dd3fc 72%, #7dd3fc 90%, transparent 90%); }
      .ma-selpop { position: fixed; z-index: 2147483646; pointer-events: auto; display: flex; align-items: center; gap: 5px; padding: 4px; border-radius: 10px; background: rgba(9, 9, 11, 0.96); border: 1px solid rgba(251, 191, 36, 0.65); box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65); backdrop-filter: blur(8px); }
      .ma-hit { position: absolute; pointer-events: auto; cursor: pointer; z-index: 15; border-radius: 999px; }
      .ma-svg { position: absolute; pointer-events: none; overflow: visible; z-index: 12; }
      .ma-dock-wrap { position: fixed; z-index: 2147483645; pointer-events: none; display: flex; flex-direction: column; align-items: center; gap: 6px; }
      .ma-dock { pointer-events: auto; background: rgba(15, 23, 42, 0.94); border: 1px solid rgba(56, 189, 248, 0.55); border-radius: 14px; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55); backdrop-filter: blur(12px); overflow: hidden; display: flex; flex-direction: column; width: 78px; user-select: none; }
      .ma-dock-main { border: none; background: transparent; color: #f8fafc; padding: 8px 6px 6px; cursor: grab; display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: 11.5px; font-weight: 700; transition: background 0.15s; }
      .ma-dock-main:hover { background: rgba(56, 189, 248, 0.16); }
      .ma-dock-main:active { cursor: grabbing; }
      .ma-dock-main.stopping { background: rgba(225, 29, 72, 0.85); color: #fff; }
      .ma-dock-logo { width: 34px; height: 34px; border-radius: 9px; object-fit: contain; background: rgba(255,255,255,0.08); pointer-events: none; }
      .ma-dock-dots { border: none; border-top: 1px solid rgba(148, 163, 184, 0.22); background: rgba(2, 6, 23, 0.45); color: #94a3b8; height: 24px; cursor: pointer; font-size: 14px; letter-spacing: 2px; display: flex; align-items: center; justify-content: center; }
      .ma-dock-dots:hover, .ma-dock-dots.open { background: #0284c7; color: #fff; }
      .ma-tool-pill { pointer-events: auto; cursor: pointer; font-size: 10px; font-weight: 700; white-space: nowrap; padding: 3px 8px; border-radius: 999px; background: rgba(2, 132, 199, 0.95); color: #fff; border: 1px solid #7dd3fc; box-shadow: 0 4px 14px rgba(0,0,0,0.45); }
      .ma-tool-pill.lasso { background: rgba(147, 51, 234, 0.95); border-color: #d8b4fe; }
      .ma-menu { position: absolute; top: 0; pointer-events: auto; width: 266px; background: rgba(15, 23, 42, 0.96); border: 1px solid rgba(56, 189, 248, 0.45); border-radius: 14px; padding: 10px; box-shadow: 0 14px 36px rgba(0, 0, 0, 0.65); backdrop-filter: blur(14px); color: #f4f4f5; display: flex; flex-direction: column; gap: 8px; font-size: 12px; }
      .ma-menu.left { right: 86px; }
      .ma-menu.right { left: 86px; }
      .ma-toast { position: absolute; top: 0; pointer-events: auto; width: 290px; padding: 8px 10px; border-radius: 10px; font-size: 11.5px; line-height: 1.4; background: rgba(15, 23, 42, 0.96); border: 1px solid rgba(56, 189, 248, 0.5); color: #e0f2fe; box-shadow: 0 10px 26px rgba(0,0,0,0.6); display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
      .ma-toast.err { background: rgba(76, 5, 25, 0.96); border-color: #fb7185; color: #ffe4e6; }
      .ma-toast.left { right: 86px; }
      .ma-toast.right { left: 86px; }
      .ma-btn { border: 1px solid #334155; background: #1e293b; color: #e2e8f0; border-radius: 8px; padding: 6px 9px; font-size: 11.5px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 5px; }
      .ma-btn:hover { background: #334155; }
      .ma-btn.primary { background: #0284c7; border-color: #38bdf8; color: #fff; }
      .ma-btn.purple { background: #7e22ce; border-color: #c084fc; color: #fff; }
      .ma-btn.danger { background: #be123c; border-color: #fb7185; color: #fff; }
      .ma-btn.saved { background: rgba(16,185,129,0.2); border-color: rgba(52,211,153,0.5); color: #6ee7b7; }
      .ma-btn.temp { background: rgba(245,158,11,0.2); border-color: rgba(251,191,36,0.5); color: #fcd34d; }
      .ma-sel { width: 100%; background: #09090b; color: #fde68a; border: 1px solid #334155; border-radius: 8px; padding: 6px 8px; font-size: 11.5px; font-weight: 600; outline: none; }
      .ma-pill-group { display: flex; background: #09090b; border: 1px solid #334155; border-radius: 8px; padding: 2px; gap: 2px; }
      .ma-pill { flex: 1; border: none; background: transparent; color: #94a3b8; border-radius: 6px; padding: 4px 5px; font-size: 11px; font-weight: 600; cursor: pointer; }
      .ma-pill.on { background: #0284c7; color: #fff; }
      .ma-modal-bg { position: fixed; inset: 0; z-index: 2147483647; pointer-events: auto; background: rgba(0,0,0,0.75); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; padding: 16px; }
      .ma-modal { width: 100%; max-width: 760px; max-height: 86vh; background: #18181b; border: 1px solid #3f3f46; border-radius: 16px; color: #f4f4f5; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 24px 60px rgba(0,0,0,0.7); }
      .ma-modal.sm { max-width: 480px; }
      .ma-mhead { padding: 12px 16px; border-bottom: 1px solid #27272a; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .ma-mtabs { display: flex; gap: 8px; padding: 0 16px; border-bottom: 1px solid #27272a; background: #121216; }
      .ma-mtab { border: none; border-bottom: 2px solid transparent; background: transparent; color: #a1a1aa; padding: 10px 6px; font-size: 12px; font-weight: 700; cursor: pointer; }
      .ma-mtab.on { color: #38bdf8; border-bottom-color: #38bdf8; }
      .ma-mbody { padding: 14px 16px; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 12px; font-size: 12.5px; }
      .ma-mfoot { padding: 10px 16px; border-top: 1px solid #27272a; background: #18181b; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .ma-input, .ma-textarea { width: 100%; background: #09090b; border: 1px solid #3f3f46; color: #f4f4f5; border-radius: 8px; padding: 7px 9px; font-size: 12px; outline: none; }
     .ma-box { background: #0f0f13; border: 1px solid #27272a; border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 6px; }
      .ma-grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
      .ma-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .ma-quick-row { display: flex; flex-wrap: wrap; gap: 6px; }
    `;
    shadow.appendChild(style);

    drawCanvasEl = document.createElement('canvas');
    drawCanvasEl.className = 'ma-draw-canvas';
    shadow.appendChild(drawCanvasEl);
    bindDrawCanvasEvents();

    overlayLayer = document.createElement('div');
    overlayLayer.className = 'ma-overlay-root';
    shadow.appendChild(overlayLayer);

    selPopEl = document.createElement('div');
    shadow.appendChild(selPopEl);

    dockWrapEl = document.createElement('div');
    shadow.appendChild(dockWrapEl);

    modalEl = document.createElement('div');
    shadow.appendChild(modalEl);

    document.documentElement.appendChild(hostEl);
  }

  /* ================= Công cụ Kéo khung chữ nhật & Vẽ khoanh vùng ================= */
  let drawingSession = null;

  function syncDrawCanvasState() {
    if (!drawCanvasEl) return;
    const enabled = isActive && selectTool !== 'none' && activeModal === 'none';
    drawCanvasEl.className = `ma-draw-canvas ${enabled ? 'active' : ''}`;
    if (enabled) { drawCanvasEl.width = window.innerWidth; drawCanvasEl.height = window.innerHeight; }
  }

  function clearDrawCanvas() {
    const ctx = drawCanvasEl?.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, drawCanvasEl.width, drawCanvasEl.height);
  }

  function paintDrawingPreview() {
    if (!drawCanvasEl || !drawingSession) return;
    const ctx = drawCanvasEl.getContext('2d');
    ctx.clearRect(0, 0, drawCanvasEl.width, drawCanvasEl.height);
    const isLasso = drawingSession.mode === 'lasso';
    ctx.save();
    ctx.strokeStyle = isLasso ? '#c084fc' : '#38bdf8';
    ctx.fillStyle = isLasso ? 'rgba(192,132,252,0.16)' : 'rgba(56,189,248,0.16)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 4]);
    if (!isLasso) {
      const x = Math.min(drawingSession.startX, drawingSession.curX);
      const y = Math.min(drawingSession.startY, drawingSession.curY);
      const w = Math.abs(drawingSession.curX - drawingSession.startX);
      const h = Math.abs(drawingSession.curY - drawingSession.startY);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
    } else if (drawingSession.points.length >= 2) {
      ctx.beginPath();
      drawingSession.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  async function finalizeRegionOCR(mode, cropRect, viewportPoints) {
    clearDrawCanvas();
    if (drawCanvasEl) drawCanvasEl.style.visibility = 'hidden';
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const sx = window.scrollX, sy = window.scrollY;
    const snipId = `snip-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const absRect = { x: Math.round(cropRect.x + sx), y: Math.round(cropRect.y + sy), w: Math.round(cropRect.w), h: Math.round(cropRect.h) };
    const absPoints = (viewportPoints || []).map((p) => ({ x: Math.round(p.x + sx), y: Math.round(p.y + sy) }));
    // Tự xác định chính xác trang truyện chứa vùng OCR vừa khoanh!
    const hostPageEl = findHostPageElement(absRect);

    const reqPromise = sendBg({
      type: 'TRANSLATE_REGION',
      mode,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      cropRect,
      points: viewportPoints,
      storyContext,
    });

    setTimeout(() => {
      if (drawCanvasEl) drawCanvasEl.style.visibility = 'visible';
      manualSnips.push({
        id: snipId, mode, absRect, absPoints, hostPageEl,
        status: 'loading', originalText: '', reading: '',
        translatedText: '⏳ Đang OCR & dịch vùng bạn chọn...',
        notes: '', error: '', expanded: false, customOffset: null, customSize: null,
      });
      selectedBlockKey = `snip::${snipId}`;
      renderOverlays();
    }, 90);

    const res = await reqPromise;
    if (drawCanvasEl) drawCanvasEl.style.visibility = 'visible';

    let snip = manualSnips.find((s) => s.id === snipId);
    if (!snip) {
      snip = { id: snipId, mode, absRect, absPoints, hostPageEl, status: 'loading', originalText: '', reading: '', translatedText: '', notes: '', error: '', expanded: false, customOffset: null, customSize: null };
      manualSnips.push(snip);
    }

    if (res?.ok && res.result) {
      snip.status = 'done';
      snip.originalText = res.result.originalText || '';
      snip.reading = res.result.reading || '';
      snip.translatedText = res.result.translatedText || '';
      snip.notes = res.result.notes || '';
      if (res.switchedNotice) showToast(res.switchedNotice, false, 6000);
    } else {
      snip.status = 'error';
      snip.error = res?.error || 'Lỗi OCR vùng chọn.';
      snip.translatedText = `⚠ ${snip.error}`;
      showToast(`Lỗi OCR vùng chọn: ${snip.error}`, true, 7000);
    }
    renderOverlays();
  }

  function bindDrawCanvasEvents() {
    drawCanvasEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || selectTool === 'none') return;
      e.preventDefault(); e.stopPropagation();
      if (menuOpen) { menuOpen = false; renderDock(); }
      drawCanvasEl.width = window.innerWidth; drawCanvasEl.height = window.innerHeight;
      drawCanvasEl.setPointerCapture(e.pointerId);
      drawingSession = { mode: selectTool, startX: e.clientX, startY: e.clientY, curX: e.clientX, curY: e.clientY, points: [{ x: e.clientX, y: e.clientY }] };
    });

    drawCanvasEl.addEventListener('pointermove', (e) => {
      if (!drawingSession) return;
      e.preventDefault();
      drawingSession.curX = e.clientX; drawingSession.curY = e.clientY;
      if (drawingSession.mode === 'lasso') {
        const last = drawingSession.points[drawingSession.points.length - 1];
        if (Math.hypot(e.clientX - last.x, e.clientY - last.y) >= 4) drawingSession.points.push({ x: e.clientX, y: e.clientY });
      }
      paintDrawingPreview();
    });

    drawCanvasEl.addEventListener('pointerup', (e) => {
      if (!drawingSession) return;
      e.preventDefault();
      const sess = drawingSession; drawingSession = null;
      try { drawCanvasEl.releasePointerCapture(e.pointerId); } catch { /* ignore */ }

      let cropRect, pts = [];
      if (sess.mode === 'rect') {
        const x = Math.min(sess.startX, sess.curX), y = Math.min(sess.startY, sess.curY);
        const w = Math.abs(sess.curX - sess.startX), h = Math.abs(sess.curY - sess.startY);
        if (w < 14 || h < 14) { clearDrawCanvas(); if (selectedBlockKey) { selectedBlockKey = null; renderOverlays(); } return; }
        cropRect = { x, y, w, h };
      } else {
        pts = sess.points;
        if (pts.length < 4) { clearDrawCanvas(); if (selectedBlockKey) { selectedBlockKey = null; renderOverlays(); } return; }
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        pts.forEach((p) => { if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y; if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y; });
        if (maxX - minX < 14 || maxY - minY < 14) { clearDrawCanvas(); return; }
        cropRect = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
      }
      void finalizeRegionOCR(sess.mode, cropRect, pts);
    });
  }

  /* ================= Tìm ảnh manga & Dịch ================= */
  function findMangaImages() {
    const found = [];
    document.querySelectorAll('img').forEach((img) => {
      if (hostEl && hostEl.contains(img)) return;
      const r = img.getBoundingClientRect();
      const nw = img.naturalWidth || 0, nh = img.naturalHeight || 0;
      if (((nw >= 320 && nh >= 350) || (r.width >= 300 && r.height >= 350)) && r.width > 120 && r.height > 150) found.push(img);
    });
    return found;
  }

  let autoScrollObs = null;
  function setupAutoScrollObserver() {
    if (autoScrollObs) autoScrollObs.disconnect();
    if (!isActive || !settings.autoTranslateOnScroll) return;
    autoScrollObs = new IntersectionObserver(
      (entries) => entries.forEach((en) => {
        if (!en.isIntersecting) return;
        const rec = imgRecords.get(en.target);
        if (rec && rec.status === 'idle' && rec.blocks.length === 0) void translateSingleImage(en.target, true);
      }),
      { rootMargin: '300px 0px' }
    );
    orderedImages.forEach((im) => autoScrollObs.observe(im));
  }

  async function scanImagesAndRestoreCache() {
    if (!isActive) return;
    const found = findMangaImages();
    orderedImages = found;
    const newKeys = [];
    found.forEach((img, idx) => {
      if (!imgRecords.has(img)) {
        const key = getImageCacheKey(img, idx);
        imgRecords.set(img, { key, blocks: [], status: 'idle', error: '', expanded: {} });
        newKeys.push(key);
      }
    });
    const set = new Set(found);
    for (const im of Array.from(imgRecords.keys())) if (!set.has(im)) imgRecords.delete(im);

    if (newKeys.length > 0 || !storyContext) {
      const res = await sendBg({ type: 'GET_PAGE_CACHE', cacheKeys: newKeys, contextKey: !storyContext ? getSeriesKey() : null });
      if (res?.ok) {
        if (res.images) {
          found.forEach((im) => {
            const rec = imgRecords.get(im);
            if (rec && res.images[rec.key]?.blocks) { rec.blocks = res.images[rec.key].blocks; rec.status = 'done'; }
          });
        }
        if (res.context && !storyContext) { storyContext = res.context; contextSaved = true; }
      }
    }
    setupAutoScrollObserver();
    renderAll();
  }

  async function translateSingleImage(img, silentToast = false) {
    const rec = imgRecords.get(img);
    if (!rec || rec.status === 'processing') return;
    rec.status = 'processing'; rec.error = ''; renderAll();

    const idx = orderedImages.indexOf(img);
    const prevRec = idx > 0 ? imgRecords.get(orderedImages[idx - 1]) : null;
    const prevContextLines = (prevRec?.blocks || []).map((b) => `${b.originalText} -> ${b.translatedText}`);
    const localDataUrl = tryLocalCompress(img, 1280, 0.8);

    const res = await sendBg({
      type: 'TRANSLATE_IMAGE', cacheKey: rec.key, pageUrl: location.href,
      imageDataUrl: localDataUrl, imageUrl: localDataUrl ? null : resolveBestImageUrl(img),
      storyContext, prevContextLines,
    });

    if (res?.ok) {
      rec.blocks = res.blocks || []; rec.status = 'done'; rec.error = '';
      if (res.switchedNotice) showToast(res.switchedNotice, false, 6000);
      else if (!silentToast) showToast(`✓ Đã dịch trang #${idx + 1} (${rec.blocks.length} ô thoại)`, false, 3000);
    } else {
      rec.status = 'error'; rec.error = res?.error || 'Lỗi không xác định.';
      showToast(`Lỗi trang #${idx + 1}: ${rec.error}`, true, 9000);
    }
    renderAll();
  }

  async function translateCurrentViewportImage() {
    await scanImagesAndRestoreCache();
    if (!orderedImages.length) {
      showToast('Không thấy trang truyện tự động. Hãy bấm ••• dùng Kéo khung / Vẽ vùng để OCR bất kỳ chỗ nào!', true, 5500);
      return;
    }
    const cur = getCurrentViewportImageIndex();
    let target = orderedImages[cur];
    const rec = imgRecords.get(target);
    if (rec && rec.status === 'done' && rec.blocks.length > 0) {
      const next = orderedImages.slice(cur + 1).find((im) => { const r = imgRecords.get(im); return r && !(r.status === 'done' && r.blocks.length > 0); });
      if (next) target = next;
    }
    await translateSingleImage(target, false);
  }

  async function runBatchTranslateRange(startIdx, endIdx, skipCached, concurrency) {
    if (batchRunning) return;
    await scanImagesAndRestoreCache();
    const queue = [];
    for (let i = startIdx; i <= endIdx; i++) {
      const img = orderedImages[i];
      if (!img) continue;
      const rec = imgRecords.get(img);
      if (skipCached && rec && rec.status === 'done' && rec.blocks.length > 0) continue;
      queue.push(img);
    }
    if (!queue.length) { showToast('Tất cả ảnh trong vùng chọn đều đã có bản dịch lưu sẵn!', false, 3500); return; }

    batchRunning = true; batchStop = false; renderDock();
    const step = Math.max(1, Math.min(3, concurrency || 2));
    for (let i = 0; i < queue.length; i += step) {
      if (batchStop) { showToast('Đã dừng dịch hàng loạt.', false, 3000); break; }
      const chunk = queue.slice(i, i + step);
      showToast(`⏳ Đang dịch ${Math.min(queue.length, i + chunk.length)}/${queue.length} trang...`, false, 0);
      await Promise.allSettled(chunk.map((im) => translateSingleImage(im, true)));
    }
    if (!batchStop) showToast(`✓ Hoàn tất dịch ${queue.length} trang!`, false, 4000);
    batchRunning = false; renderDock();
  }

  /* ================= Drag + Resize thẻ & Cục nút nổi ================= */
  let cardDragState = null, cardResizeState = null, dockDragState = null, ignoreNextDockClick = false;

  window.addEventListener('pointermove', (e) => {
    if (cardDragState) {
      const dx = Math.round(cardDragState.origDx + (e.clientX - cardDragState.startX));
      const dy = Math.round(cardDragState.origDy + (e.clientY - cardDragState.startY));
      cardDragState.targetObj.customOffset = { dx, dy };
      cardDragState.el.style.left = `${cardDragState.baseLeft + dx}px`;
      cardDragState.el.style.top = `${cardDragState.baseTop + dy}px`;
    }
    if (cardResizeState) {
      const w = Math.max(200, Math.min(820, Math.round(cardResizeState.origW + (e.clientX - cardResizeState.startX))));
      const h = Math.max(70, Math.min(900, Math.round(cardResizeState.origH + (e.clientY - cardResizeState.startY))));
      cardResizeState.targetObj.customSize = { w, h };
      cardResizeState.el.style.width = `${w}px`;
      cardResizeState.el.style.minHeight = `${h}px`;
    }
    if (dockDragState) {
      if (Math.hypot(e.clientX - dockDragState.startX, e.clientY - dockDragState.startY) > 5) dockDragState.moved = true;
      if (dockDragState.moved) {
        dockPos = {
          x: Math.round(Math.max(8, Math.min(window.innerWidth - 88, dockDragState.origX + (e.clientX - dockDragState.startX)))),
          y: Math.round(Math.max(8, Math.min(window.innerHeight - 96, dockDragState.origY + (e.clientY - dockDragState.startY)))),
        };
        const wrap = dockWrapEl?.querySelector('.ma-dock-wrap');
        if (wrap) { wrap.style.left = `${dockPos.x}px`; wrap.style.top = `${dockPos.y}px`; }
      }
    }
  });

  window.addEventListener('pointerup', () => {
    if (cardDragState) {
      const { rec } = cardDragState; cardDragState = null;
      if (rec) void sendBg({ type: 'SAVE_IMG_CACHE', cacheKey: rec.key, blocks: rec.blocks });
      renderOverlays();
    }
    if (cardResizeState) {
      const { rec } = cardResizeState; cardResizeState = null;
      if (rec) void sendBg({ type: 'SAVE_IMG_CACHE', cacheKey: rec.key, blocks: rec.blocks });
      renderOverlays();
    }
    if (dockDragState) {
      const moved = dockDragState.moved; dockDragState = null;
      if (moved) { ignoreNextDockClick = true; setTimeout(() => (ignoreNextDockClick = false), 80); renderDock(); }
    }
  });

  /* ================= Dựng 1 Thẻ Dịch (dùng chung cho cả Tự động & OCR Thủ công) ================= */
  function buildCardElement(opts) {
    const { key, titleHtml, targetObj, rec, showOrig, isSel, zIndex, isManual, onToggleExpand, onCloseManual } = opts;
    const bc = settings.highlightBorderColor || '#38bdf8';
    const viewMode = settings.viewMode || 'vi';
    const hasCustom = Boolean(targetObj.customOffset || targetObj.customSize);

    const card = document.createElement('div');
    card.className = 'ma-card';
    card.style.width = `${targetObj.customSize?.w || getBaseCardWidth()}px`;
    if (targetObj.customSize?.h) card.style.minHeight = `${targetObj.customSize.h}px`;
    card.style.zIndex = String(isSel ? 60 : zIndex);
    card.style.fontSize = `${settings.cardFontSize || 16}px`;
    card.style.backgroundColor = `rgba(15, 23, 42, ${settings.cardOpacity ?? 0.93})`;
    card.style.borderColor = isSel ? bc : isManual ? 'rgba(192,132,252,0.58)' : 'rgba(148,163,184,0.38)';
    card.style.boxShadow = isSel ? `0 0 18px ${hexToRgba(bc, 0.45)}` : '0 8px 22px rgba(0,0,0,0.45)';

    const origHtml =
      showOrig && targetObj.originalText
        ? `<div class="ma-orig">${escapeHtml(targetObj.originalText)}${targetObj.reading ? `<div class="ma-read">${escapeHtml(targetObj.reading)}</div>` : ''}</div>`
        : '';
    const noteHtml = showOrig && targetObj.notes ? `<div class="ma-note">💡 ${escapeHtml(targetObj.notes)}</div>` : '';

    card.innerHTML = `
      <div class="ma-card-head">
        ${titleHtml}
        <div class="ma-card-tools">
          ${viewMode !== 'bilingual' && targetObj.originalText ? `<button class="ma-tbtn ${showOrig ? 'on' : ''}" data-act="toggle" title="Bật/tắt câu gốc">文</button>` : ''}
          ${targetObj.status !== 'loading' ? `<button class="ma-tbtn" data-act="save" title="Lưu câu này (hoặc tô đen từ để lưu riêng)" style="color:#fbbf24;">⭐</button>` : ''}
          ${targetObj.originalText ? `<button class="ma-tbtn" data-act="speak" title="Phát âm">🔊</button><button class="ma-tbtn" data-act="dict" title="Tra từ điển">🔍</button><button class="ma-tbtn" data-act="copy" title="Copy">📋</button>` : ''}
          ${hasCustom ? `<button class="ma-tbtn" data-act="reset" title="Đặt lại vị trí & kích thước">↺</button>` : ''}
          ${isManual ? `<button class="ma-tbtn" data-act="close" title="Đóng thẻ này" style="color:#fb7185;">✕</button>` : ''}
        </div>
      </div>
      <div class="ma-card-body">
        ${origHtml}
        <div class="ma-trans">${escapeHtml(targetObj.translatedText)}</div>
        ${noteHtml}
      </div>
      <div class="ma-resize-handle" title="Kéo góc để phóng to / thu nhỏ khung"></div>
    `;

    card.onclick = (e) => {
      e.stopPropagation();
      if (getShadowSelection()) return;
      selectedBlockKey = isSel ? null : key;
      renderOverlays();
    };

    card.querySelector('.ma-card-body').addEventListener('mouseup', (e) => {
      handleCardTextSelection(e, targetObj);
    });

    card.querySelector('.ma-card-head').onpointerdown = (e) => {
      if (e.target.closest('.ma-tbtn')) return;
      e.stopPropagation();
      const curL = parseInt(card.style.left, 10) || 0, curT = parseInt(card.style.top, 10) || 0;
      const dx = targetObj.customOffset?.dx || 0, dy = targetObj.customOffset?.dy || 0;
      cardDragState = { rec, targetObj, el: card, startX: e.clientX, startY: e.clientY, origDx: dx, origDy: dy, baseLeft: curL - dx, baseTop: curT - dy };
    };

    card.querySelector('.ma-resize-handle').onpointerdown = (e) => {
      e.stopPropagation(); e.preventDefault();
      cardResizeState = { rec, targetObj, el: card, startX: e.clientX, startY: e.clientY, origW: card.offsetWidth, origH: card.offsetHeight };
    };

    card.querySelectorAll('.ma-tbtn').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const act = btn.getAttribute('data-act');
        if (act === 'toggle') onToggleExpand();
        else if (act === 'save') {
          const w = targetObj.originalText || targetObj.translatedText;
          if (w) void saveVocabEntry({ word: w, reading: targetObj.reading || '', meaning: targetObj.translatedText || '', note: targetObj.notes || '', contextOriginal: targetObj.originalText || '', contextTranslated: targetObj.translatedText || '' });
        } else if (act === 'speak') speakText(targetObj.originalText || targetObj.translatedText);
        else if (act === 'dict') openDictionary(targetObj.originalText || targetObj.translatedText);
        else if (act === 'copy') {
          void navigator.clipboard?.writeText(targetObj.originalText || targetObj.translatedText);
          btn.textContent = '✓'; setTimeout(() => (btn.textContent = '📋'), 1000);
        } else if (act === 'reset') {
          delete targetObj.customOffset; delete targetObj.customSize;
          if (rec) void sendBg({ type: 'SAVE_IMG_CACHE', cacheKey: rec.key, blocks: rec.blocks });
          renderOverlays();
        } else if (act === 'close' && isManual) onCloseManual();
      };
    });

    return card;
  }

  function appendSnipHighlight(snip) {
    const r = snip.absRect;
    const bc = settings.highlightBorderColor || '#38bdf8';
    const bw = settings.highlightBorderWidth ?? 2.5;
    const fill = hexToRgba(settings.highlightFillColor || '#38bdf8', settings.highlightFillOpacity ?? 0.2);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ma-svg');
    svg.setAttribute('width', String(r.w + 16));
    svg.setAttribute('height', String(r.h + 16));
    svg.style.left = `${r.x - 8}px`;
    svg.style.top = `${r.y - 8}px`;
    const glow = `filter:drop-shadow(0 0 8px ${hexToRgba(bc, 0.78)});`;
    if (snip.mode === 'lasso' && snip.absPoints.length >= 3) {
      const ptsStr = snip.absPoints.map((p) => `${p.x - (r.x - 8)},${p.y - (r.y - 8)}`).join(' ');
      svg.innerHTML = `<polygon points="${ptsStr}" fill="${fill}" stroke="${bc}" stroke-width="${bw}" stroke-linejoin="round" style="${glow}" />`;
    } else {
      svg.innerHTML = `<rect x="8" y="8" width="${r.w}" height="${r.h}" rx="6" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${glow}" />`;
    }
    overlayLayer.appendChild(svg);
  }

  /* ================= Render Toàn Bộ Overlay (Gom theo TỪNG TRANG -> Lề phải trước, tràn sang lề trái!) ================= */
  function renderOverlays() {
    if (!overlayLayer) return;
    overlayLayer.innerHTML = '';
    if (!isActive) return;

    const viewMode = settings.viewMode || 'vi';
    const bc = settings.highlightBorderColor || '#38bdf8';

    // Gom nhóm manualSnips theo từng trang ảnh chủ (hostPageEl)
    const snipsByHost = new Map();
    const orphanSnips = [];
    manualSnips.forEach((snip) => {
      const host = snip.hostPageEl && document.contains(snip.hostPageEl) ? snip.hostPageEl : findHostPageElement(snip.absRect);
      if (host) {
        snip.hostPageEl = host;
        if (!snipsByHost.has(host)) snipsByHost.set(host, []);
        snipsByHost.get(host).push(snip);
      } else {
        orphanSnips.push(snip);
      }
    });

    // Tập hợp mọi trang ảnh có dữ liệu (ảnh trong orderedImages + bất kỳ <canvas>/<img> nào có manualSnip)
    const renderedHosts = new Set();

    const renderPageGroup = (hostPage, pageIdx, rec) => {
      renderedHosts.add(hostPage);
      const rect = hostPage.getBoundingClientRect();
      if (rect.width < 100 || rect.height < 100) return;

      const absX = rect.left + window.scrollX;
      const absY = rect.top + window.scrollY;

      if (rec && (rec.status === 'processing' || rec.status === 'error' || (rec.status === 'done' && rec.blocks.length > 0))) {
        const badge = document.createElement('button');
        if (rec.status === 'processing') {
          badge.className = 'ma-badge'; badge.textContent = `⏳ Đang dịch #${pageIdx + 1}...`;
        } else if (rec.status === 'error') {
          badge.className = 'ma-badge err'; badge.textContent = `⚠ Lỗi #${pageIdx + 1} — Thử lại`;
          badge.title = rec.error;
          badge.onclick = (e) => { e.stopPropagation(); showToast(`Chi tiết lỗi #${pageIdx + 1}: ${rec.error}`, true, 9000); void translateSingleImage(hostPage, false); };
        } else {
          badge.className = 'ma-badge done'; badge.textContent = `✓ #${pageIdx + 1} (${rec.blocks.length}) ↻`;
          badge.onclick = (e) => { e.stopPropagation(); void translateSingleImage(hostPage, false); };
        }
        badge.style.left = `${Math.round(absX + 10)}px`;
        badge.style.top = `${Math.round(absY + 10)}px`;
        overlayLayer.appendChild(badge);
      }

      if (hideOverlays) return;

      const pageCards = [];

      // 1. Các ô thoại dịch tự động của trang này
      if (rec && rec.blocks.length > 0) {
        const svgPieces = [];
        rec.blocks.forEach((b, idx) => {
          const [ymin, xmin, ymax, xmax] = b.box;
          const bx = (xmin / 1000) * rect.width;
          const by = (ymin / 1000) * rect.height;
          const bw = Math.max(16, ((xmax - xmin) / 1000) * rect.width);
          const bh = Math.max(16, ((ymax - ymin) / 1000) * rect.height);
          const bKey = `${rec.key}::${b.id}`;
          const isSel = selectedBlockKey === bKey;
          const isHov = viewMode === 'hover' && hoveredBlockKey === bKey;

          if (isSel || isHov) svgPieces.push(renderHighlightSvgShape(b.shape, bx, by, bw, bh));

          if (selectTool === 'none') {
            const hit = document.createElement('div');
            hit.className = 'ma-hit';
            hit.style.left = `${Math.round(absX + bx)}px`;
            hit.style.top = `${Math.round(absY + by)}px`;
            hit.style.width = `${Math.round(bw)}px`;
            hit.style.height = `${Math.round(bh)}px`;
            hit.onmouseenter = () => { if (viewMode === 'hover') { hoveredBlockKey = bKey; renderOverlays(); } };
            hit.onmouseleave = () => { if (viewMode === 'hover' && hoveredBlockKey === bKey) { hoveredBlockKey = null; renderOverlays(); } };
            hit.onclick = (e) => { e.stopPropagation(); selectedBlockKey = selectedBlockKey === bKey ? null : bKey; renderOverlays(); };
            overlayLayer.appendChild(hit);
          }

          if (viewMode === 'hover' && !isSel && !isHov) return;

          const card = buildCardElement({
            key: bKey,
            titleHtml: `<span style="color:${isSel ? bc : '#38bdf8'};font-weight:700;">⋮⋮ #${idx + 1}${b.shape === 'bg' ? ' · nền' : ''}</span>`,
            targetObj: b,
            rec,
            showOrig: viewMode === 'bilingual' || Boolean(rec.expanded[b.id]),
            isSel,
            zIndex: 25 + idx,
            isManual: false,
            onToggleExpand: () => { rec.expanded[b.id] = !rec.expanded[b.id]; renderOverlays(); },
          });
          overlayLayer.appendChild(card);
          pageCards.push({ el: card, targetObj: b });
        });

        if (svgPieces.length > 0) {
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('class', 'ma-svg');
          svg.setAttribute('width', String(Math.round(rect.width)));
          svg.setAttribute('height', String(Math.round(rect.height)));
          svg.style.left = `${Math.round(absX)}px`;
          svg.style.top = `${Math.round(absY)}px`;
          svg.innerHTML = svgPieces.join('');
          overlayLayer.appendChild(svg);
        }
      }

      // 2. Các đoạn OCR thủ công (Kéo khung / Vẽ vùng) thuộc đúng trang này
      const hostSnips = snipsByHost.get(hostPage) || [];
      hostSnips.forEach((snip, sIdx) => {
        const sKey = `snip::${snip.id}`;
        const isSel = selectedBlockKey === sKey;
        if (isSel) appendSnipHighlight(snip);

        const card = buildCardElement({
          key: sKey,
          titleHtml: `<span style="color:${snip.mode === 'lasso' ? '#d8b4fe' : '#38bdf8'};font-weight:700;">⋮⋮ ${snip.mode === 'lasso' ? '✎ Vẽ vùng' : '▭ Khung'} #${pageCards.length + 1}</span>`,
          targetObj: snip,
          rec: null,
          showOrig: viewMode === 'bilingual' || Boolean(snip.expanded),
          isSel,
          zIndex: 45 + sIdx,
          isManual: true,
          onToggleExpand: () => { snip.expanded = !snip.expanded; renderOverlays(); },
          onCloseManual: () => {
            manualSnips = manualSnips.filter((x) => x.id !== snip.id);
            if (selectedBlockKey === sKey) selectedBlockKey = null;
            renderOverlays();
          },
        });
        overlayLayer.appendChild(card);
        pageCards.push({ el: card, targetObj: snip });
      });

      // Xếp toàn bộ thẻ của trang này: Lề PHẢI từ đỉnh xuống → hết chiều cao trang tự tràn sang lề TRÁI!
      layoutPageCardsRightThenLeft(pageCards, absX, absY, rect.width, rect.height);
    };

    orderedImages.forEach((img, idx) => renderPageGroup(img, idx, imgRecords.get(img)));
    snipsByHost.forEach((_list, hostPage) => {
      if (!renderedHosts.has(hostPage)) renderPageGroup(hostPage, 0, null);
    });

    // Trường hợp hiếm: khoanh vùng trên trang chữ thuần không có ảnh/canvas -> xếp gọn sát lề phải màn hình
    if (!hideOverlays && orphanSnips.length > 0) {
      const docW = document.documentElement.clientWidth;
      let cursorY = orphanSnips[0].absRect.y;
      orphanSnips.forEach((snip, idx) => {
        const sKey = `snip::${snip.id}`;
        const isSel = selectedBlockKey === sKey;
        if (isSel) appendSnipHighlight(snip);
        const card = buildCardElement({
          key: sKey,
          titleHtml: `<span style="color:${snip.mode === 'lasso' ? '#d8b4fe' : '#38bdf8'};font-weight:700;">⋮⋮ ${snip.mode === 'lasso' ? '✎ Vẽ vùng' : '▭ Khung'} #${idx + 1}</span>`,
          targetObj: snip,
          rec: null,
          showOrig: viewMode === 'bilingual' || Boolean(snip.expanded),
          isSel,
          zIndex: 50 + idx,
          isManual: true,
          onToggleExpand: () => { snip.expanded = !snip.expanded; renderOverlays(); },
          onCloseManual: () => {
            manualSnips = manualSnips.filter((x) => x.id !== snip.id);
            if (selectedBlockKey === sKey) selectedBlockKey = null;
            renderOverlays();
          },
        });
        overlayLayer.appendChild(card);
        const w = snip.customSize?.w || Math.min(getBaseCardWidth(), Math.max(240, docW - 24));
        card.style.width = `${w}px`;
        const dx = snip.customOffset?.dx || 0, dy = snip.customOffset?.dy || 0;
        card.style.left = `${Math.round(Math.max(8, docW - w - 12) + dx)}px`;
        card.style.top = `${Math.round(Math.max(cursorY, snip.absRect.y) + dy)}px`;
        cursorY = Math.max(cursorY, snip.absRect.y) + Math.ceil(card.offsetHeight) + CARD_GAP;
      });
    }
  }

  /* ================= Cục nút nổi góc trên phải + Dấu ba chấm ================= */
  function renderDock() {
    if (!dockWrapEl) return;
    if (!isActive) { dockWrapEl.innerHTML = ''; syncDrawCanvasState(); return; }

    if (dockPos.x === null) dockPos.x = Math.max(12, window.innerWidth - 96);
    const clampedX = Math.max(8, Math.min(window.innerWidth - 88, dockPos.x));
    const clampedY = Math.max(8, Math.min(window.innerHeight - 96, dockPos.y));
    const popSide = clampedX > window.innerWidth * 0.5 ? 'left' : 'right';
    const vm = settings.viewMode || 'vi';
    const genreOpts = genres.map((g) => `<option value="${g.id}" ${settings.genre === g.id ? 'selected' : ''}>${escapeHtml(g.label)}</option>`).join('');
    const ctxCls = storyContext ? (contextSaved ? 'saved' : 'temp') : '';
    const ctxLabel = storyContext ? (contextSaved ? '📖 Ngữ cảnh ✓' : '📖 Ngữ cảnh (Tạm)') : '📖 Quét ngữ cảnh';

    const menuHtml = menuOpen
      ? `<div class="ma-menu ${popSide}">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <span style="font-size:11px;font-weight:700;color:#38bdf8;">CÔNG CỤ DỊCH (${orderedImages.length} trang)</span>
            <button class="ma-tbtn" id="mCloseMenu">✕</button>
          </div>
          <button class="ma-btn primary" id="mBatch">⚡ Dịch hàng loạt (+10, 20, 30...)</button>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;">
            <button class="ma-btn ${ctxCls}" id="mCtx">${ctxLabel}</button>
            <button class="ma-btn temp" id="mVocab">⭐ Sổ từ (${vocabCount})</button>
          </div>
          <div style="border-top:1px solid #27272a;padding-top:7px;display:flex;flex-direction:column;gap:5px;">
            <div style="font-size:10px;color:#94a3b8;font-weight:700;">OCR ĐOẠN THOẠI BẤT KỲ (DÙNG LIÊN TỤC):</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;">
              <button class="ma-btn ${selectTool === 'rect' ? 'primary' : ''}" id="mToolRect">▭ Kéo khung${selectTool === 'rect' ? ' ✓' : ''}</button>
              <button class="ma-btn ${selectTool === 'lasso' ? 'purple' : ''}" id="mToolLasso">✎ Vẽ vùng${selectTool === 'lasso' ? ' ✓' : ''}</button>
            </div>
            ${selectTool !== 'none' ? `<button class="ma-btn danger" id="mToolOff" style="padding:4px 8px;font-size:11px;">⏹ Tắt chế độ chọn vùng</button>` : ''}
            ${manualSnips.length > 0 ? `<button class="ma-btn" id="mClearSnips" style="padding:4px 8px;font-size:11px;">🧹 Xóa ${manualSnips.length} thẻ OCR thủ công</button>` : ''}
          </div>
          <div style="border-top:1px solid #27272a;padding-top:7px;">
            <div style="font-size:10px;color:#94a3b8;margin-bottom:3px;">Thể loại truyện:</div>
            <select class="ma-sel" id="mGenre">${genreOpts}</select>
          </div>
          <div>
            <div style="font-size:10px;color:#94a3b8;margin-bottom:3px;">Chế độ hiển thị:</div>
            <div class="ma-pill-group">
              <button class="ma-pill ${vm === 'vi' ? 'on' : ''}" data-vm="vi">Việt</button>
              <button class="ma-pill ${vm === 'bilingual' ? 'on' : ''}" data-vm="bilingual">Song ngữ</button>
              <button class="ma-pill ${vm === 'hover' ? 'on' : ''}" data-vm="hover">Luyện đọc</button>
            </div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
            <button class="ma-btn" id="mHide">${hideOverlays ? '👁 Hiện thẻ' : '🙈 Ẩn thẻ'}</button>
            <button class="ma-btn danger" id="mDeactivate">✕ Tắt</button>
          </div>
        </div>`
      : '';

    const toastHtml = !menuOpen && toastState.text
      ? `<div class="ma-toast ${popSide} ${toastState.isError ? 'err' : ''}"><span>${escapeHtml(toastState.text)}</span><button class="ma-tbtn" id="mToastClose" style="color:inherit;">✕</button></div>`
      : '';

    const toolPillHtml = selectTool !== 'none'
      ? `<button class="ma-tool-pill ${selectTool === 'lasso' ? 'lasso' : ''}" id="dockToolPill">${selectTool === 'lasso' ? '✎ Vẽ vùng · ✕' : '▭ Kéo khung · ✕'}</button>`
      : '';

    dockWrapEl.innerHTML = `
      <div class="ma-dock-wrap" style="left:${clampedX}px;top:${clampedY}px;">
        <div class="ma-dock">
          <button class="ma-dock-main ${batchRunning ? 'stopping' : ''}" id="dockMainBtn" title="Bấm để dịch · Giữ kéo để di chuyển tự do">
            <img src="${LOGO_URL}" class="ma-dock-logo" id="dockLogoImg" alt="" />
            <span>${batchRunning ? '⏹ Dừng' : 'Dịch'}</span>
          </button>
          <button class="ma-dock-dots ${menuOpen ? 'open' : ''}" id="dockDotsBtn" title="Mở thanh công cụ">•••</button>
        </div>
        ${toolPillHtml}
        ${menuHtml}
        ${toastHtml}
      </div>`;

    syncDrawCanvasState();
    const logoImg = dockWrapEl.querySelector('#dockLogoImg');
    if (logoImg) logoImg.onerror = () => (logoImg.style.display = 'none');

    const mainBtn = dockWrapEl.querySelector('#dockMainBtn');
    mainBtn.onpointerdown = (e) => { e.stopPropagation(); dockDragState = { startX: e.clientX, startY: e.clientY, origX: clampedX, origY: clampedY, moved: false }; };
    mainBtn.onclick = (e) => {
      e.stopPropagation();
      if (ignoreNextDockClick) return;
      if (batchRunning) batchStop = true;
      else void translateCurrentViewportImage();
    };
    dockWrapEl.querySelector('#dockDotsBtn').onclick = (e) => { e.stopPropagation(); menuOpen = !menuOpen; renderDock(); };

    const pill = dockWrapEl.querySelector('#dockToolPill');
    if (pill) pill.onclick = (e) => { e.stopPropagation(); selectTool = 'none'; drawingSession = null; clearDrawCanvas(); renderAll(); };
    const tClose = dockWrapEl.querySelector('#mToastClose');
    if (tClose) tClose.onclick = (e) => { e.stopPropagation(); toastState = { text: '', isError: false }; renderDock(); };

    if (menuOpen) {
      dockWrapEl.querySelector('#mCloseMenu').onclick = () => { menuOpen = false; renderDock(); };
      dockWrapEl.querySelector('#mBatch').onclick = async () => { menuOpen = false; await scanImagesAndRestoreCache(); activeModal = 'batch'; renderDock(); renderBatchModal(true); };
      dockWrapEl.querySelector('#mCtx').onclick = () => { menuOpen = false; activeModal = 'context'; renderDock(); renderContextModal(); };
      dockWrapEl.querySelector('#mVocab').onclick = async () => {
        menuOpen = false;
        const res = await sendBg({ type: 'GET_VOCAB_LIST' });
        vocabListCache = res?.vocab || []; vocabCount = vocabListCache.length;
        activeModal = 'vocab'; renderDock(); renderVocabModal();
      };
      dockWrapEl.querySelector('#mToolRect').onclick = () => {
        selectTool = selectTool === 'rect' ? 'none' : 'rect'; menuOpen = false; drawingSession = null; clearDrawCanvas();
        showToast(selectTool === 'rect' ? '▭ Đã bật Kéo khung chữ nhật! Khung dịch sẽ tự xếp gọn lề phải trang truyện.' : 'Đã tắt Kéo khung.', false, 4000);
        renderAll();
      };
      dockWrapEl.querySelector('#mToolLasso').onclick = () => {
        selectTool = selectTool === 'lasso' ? 'none' : 'lasso'; menuOpen = false; drawingSession = null; clearDrawCanvas();
        showToast(selectTool === 'lasso' ? '✎ Đã bật Vẽ vùng tự do! Khung dịch sẽ tự xếp gọn lề phải trang truyện.' : 'Đã tắt Vẽ vùng.', false, 4000);
        renderAll();
      };
      const offBtn = dockWrapEl.querySelector('#mToolOff');
      if (offBtn) offBtn.onclick = () => { selectTool = 'none'; menuOpen = false; drawingSession = null; clearDrawCanvas(); renderAll(); };
      const clrBtn = dockWrapEl.querySelector('#mClearSnips');
      if (clrBtn) clrBtn.onclick = () => { manualSnips = []; if (selectedBlockKey?.startsWith('snip::')) selectedBlockKey = null; menuOpen = false; renderAll(); };
      dockWrapEl.querySelector('#mGenre').onchange = async (e) => { settings.genre = e.target.value; await sendBg({ type: 'SAVE_SETTINGS', settings: { genre: settings.genre } }); };
      dockWrapEl.querySelectorAll('.ma-pill').forEach((p) => {
        p.onclick = async () => { settings.viewMode = p.getAttribute('data-vm'); await sendBg({ type: 'SAVE_SETTINGS', settings: { viewMode: settings.viewMode } }); renderAll(); };
      });
      dockWrapEl.querySelector('#mHide').onclick = () => { hideOverlays = !hideOverlays; renderAll(); };
      dockWrapEl.querySelector('#mDeactivate').onclick = () => deactivate();
    }
  }

  /* ================= Modal Sổ Từ Vựng ================= */
  let vocabQuery = '';
  function renderVocabModal() {
    if (!modalEl) return;
    syncDrawCanvasState();
    if (activeModal !== 'vocab') { modalEl.innerHTML = ''; return; }
    const q = vocabQuery.trim().toLowerCase();
    const list = q ? vocabListCache.filter((v) => [v.word, v.reading, v.meaning, v.note, v.contextOriginal, v.contextTranslated].join(' ').toLowerCase().includes(q)) : vocabListCache;

    const cardsHtml = !list.length
      ? `<div style="text-align:center;color:#71717a;padding:32px 10px;">${vocabListCache.length === 0 ? 'Chưa có từ nào được lưu. Tô đen từ hay trên thẻ dịch (hoặc bấm ⭐) để lưu!' : 'Không tìm thấy từ nào.'}</div>`
      : list.map((v) => `
          <div class="ma-box" data-vid="${escapeHtml(v.id)}">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
              <div><div style="font-size:15px;font-weight:700;color:#fde68a;">${escapeHtml(v.word)}</div>${v.reading ? `<div style="font-size:11.5px;color:#7dd3fc;">${escapeHtml(v.reading)}</div>` : ''}</div>
              <div style="display:flex;gap:4px;flex-shrink:0;">
                <button class="ma-btn v-speak" style="padding:3px 7px;">🔊</button>
                <button class="ma-btn v-dict" style="padding:3px 7px;">🔍</button>
                <button class="ma-btn v-copy" style="padding:3px 7px;">📋</button>
                <button class="ma-btn danger v-del" style="padding:3px 7px;">✕</button>
              </div>
            </div>
            ${v.meaning ? `<div style="color:#f4f4f5;font-size:13px;">${escapeHtml(v.meaning)}</div>` : ''}
            ${v.note ? `<div style="color:#6ee7b7;font-size:11.5px;">💡 ${escapeHtml(v.note)}</div>` : ''}
            ${v.contextOriginal && v.contextOriginal !== v.word ? `<div style="font-size:11.5px;color:#a1a1aa;background:#09090b;border-left:2px solid #38bdf8;padding:5px 8px;border-radius:4px;"><div>${escapeHtml(v.contextOriginal)}</div>${v.contextTranslated ? `<div style="color:#d4d4d8;margin-top:2px;">→ ${escapeHtml(v.contextTranslated)}</div>` : ''}</div>` : ''}
          </div>`).join('');

    modalEl.innerHTML = `
      <div class="ma-modal-bg" id="vBg"><div class="ma-modal">
        <div class="ma-mhead"><b style="font-size:14px;color:#fbbf24;">⭐ Sổ Từ Vựng Đã Lưu (${vocabListCache.length})</b><button class="ma-btn" id="vClose">✕</button></div>
        <div style="padding:10px 16px;background:#0f0f13;border-bottom:1px solid #27272a;"><input type="text" id="vSearch" class="ma-input" value="${escapeHtml(vocabQuery)}" placeholder="🔍 Tìm từ gốc, phiên âm hoặc nghĩa tiếng Việt..." /></div>
        <div class="ma-mbody">${cardsHtml}</div>
        <div class="ma-mfoot"><span style="font-size:11px;color:#71717a;">Mẹo: Tô đen từ bất kỳ trên thẻ dịch để hiện nút ⭐ Lưu</span><button class="ma-btn" id="vDone">Đóng</button></div>
      </div></div>`;

    const close = () => { activeModal = 'none'; renderVocabModal(); };
    modalEl.querySelector('#vBg').onclick = (e) => { if (e.target.id === 'vBg') close(); };
    modalEl.querySelector('#vClose').onclick = modalEl.querySelector('#vDone').onclick = close;
    modalEl.querySelector('#vSearch').oninput = (e) => { vocabQuery = e.target.value; renderVocabModal(); };
    modalEl.querySelectorAll('[data-vid]').forEach((box) => {
      const id = box.getAttribute('data-vid'), item = vocabListCache.find((x) => x.id === id);
      if (!item) return;
      box.querySelector('.v-speak').onclick = () => speakText(item.word);
      box.querySelector('.v-dict').onclick = () => openDictionary(item.word);
      box.querySelector('.v-copy').onclick = (e) => { void navigator.clipboard?.writeText(item.word); e.currentTarget.textContent = '✓'; setTimeout(() => (e.currentTarget.textContent = '📋'), 1000); };
      box.querySelector('.v-del').onclick = async () => {
        const res = await sendBg({ type: 'DELETE_VOCAB_ITEM', id });
        if (res?.ok) { vocabListCache = res.vocab || []; vocabCount = vocabListCache.length; renderDock(); renderVocabModal(); }
      };
    });
  }

  /* ================= Modal Dịch Hàng Loạt ================= */
  let batchFrom = 1, batchTo = 20, batchSkipCached = true, batchConcurrency = 2;

  function renderBatchModal(initDefaults = true) {
    if (!modalEl) return;
    syncDrawCanvasState();
    if (activeModal !== 'batch') { modalEl.innerHTML = ''; return; }
    const total = orderedImages.length, curIdx = getCurrentViewportImageIndex();
    if (initDefaults) { batchFrom = Math.min(Math.max(1, total), curIdx + 1); batchTo = Math.min(Math.max(1, total), batchFrom + 19); }
    const s = Math.max(1, Math.min(Math.max(1, total), batchFrom)), e = Math.max(s, Math.min(Math.max(1, total), batchTo));
    let cachedCount = 0;
    for (let i = s - 1; i <= e - 1; i++) { const r = imgRecords.get(orderedImages[i]); if (r && r.status === 'done' && r.blocks.length > 0) cachedCount++; }
    const rangeCount = total === 0 ? 0 : e - s + 1, toRunCount = batchSkipCached ? rangeCount - cachedCount : rangeCount;

    modalEl.innerHTML = `
      <div class="ma-modal-bg" id="batchBg"><div class="ma-modal sm">
        <div class="ma-mhead"><b style="font-size:14px;color:#34d399;">⚡ Dịch Hàng Loạt</b><button class="ma-btn" id="batchClose">✕</button></div>
        <div class="ma-mbody">
          <div><div style="font-size:11px;color:#a1a1aa;margin-bottom:6px;">Chọn nhanh (từ ảnh đang xem #${curIdx + 1}):</div>
            <div class="ma-quick-row">${[10, 20, 30, 50].map((n) => `<button class="ma-btn bq-btn" data-n="${n}">+${n} trang</button>`).join('')}<button class="ma-btn saved" id="bqAll">Hết cả trang (${total} ảnh)</button></div>
          </div>
          <div class="ma-box">
            <div style="font-size:11px;color:#a1a1aa;">Hoặc nhập chính xác phạm vi:</div>
            <div style="display:flex;align-items:center;gap:8px;">
              <label style="flex:1;font-size:11px;color:#a1a1aa;">Từ trang<input type="number" id="bFrom" class="ma-input" min="1" max="${Math.max(1, total)}" value="${s}" style="margin-top:3px;text-align:center;font-weight:700;" /></label>
              <span style="margin-top:16px;font-weight:700;color:#71717a;">→</span>
              <label style="flex:1;font-size:11px;color:#a1a1aa;">Đến trang<input type="number" id="bTo" class="ma-input" min="1" max="${Math.max(1, total)}" value="${e}" style="margin-top:3px;text-align:center;font-weight:700;" /></label>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:11px;padding-top:6px;border-top:1px solid #27272a;"><span style="color:#a1a1aa;">Phạm vi: <b style="color:#fff;">${rangeCount}</b> ảnh</span><span style="color:#34d399;">Sẽ dịch mới: <b>${toRunCount}</b> ảnh</span></div>
          </div>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12px;"><input type="checkbox" id="bSkip" ${batchSkipCached ? 'checked' : ''} style="accent-color:#10b981;" />Bỏ qua ảnh đã dịch lưu sẵn (${cachedCount} ảnh)</label>
          <div style="display:flex;align-items:center;justify-content:space-between;"><span style="font-size:11.5px;color:#a1a1aa;">Tốc độ song song:</span><div class="ma-pill-group" style="width:210px;">${[1, 2, 3].map((c) => `<button class="ma-pill bc-btn ${batchConcurrency === c ? 'on' : ''}" data-c="${c}">${c} ảnh/lượt</button>`).join('')}</div></div>
        </div>
        <div class="ma-mfoot"><button class="ma-btn" id="batchCancel">Hủy</button><button class="ma-btn primary" id="batchGo" ${toRunCount <= 0 ? 'disabled' : ''}>▶ Bắt đầu dịch (${toRunCount} ảnh)</button></div>
      </div></div>`;

    const close = () => { activeModal = 'none'; renderBatchModal(false); };
    modalEl.querySelector('#batchBg').onclick = (ev) => { if (ev.target.id === 'batchBg') close(); };
    modalEl.querySelector('#batchClose').onclick = modalEl.querySelector('#batchCancel').onclick = close;
    modalEl.querySelectorAll('.bq-btn').forEach((btn) => { btn.onclick = () => { const n = Number(btn.getAttribute('data-n')); batchFrom = Math.min(Math.max(1, total), curIdx + 1); batchTo = Math.min(Math.max(1, total), batchFrom + n - 1); renderBatchModal(false); }; });
    modalEl.querySelector('#bqAll').onclick = () => { batchFrom = 1; batchTo = Math.max(1, total); renderBatchModal(false); };
    modalEl.querySelector('#bFrom').onchange = (ev) => { batchFrom = Number(ev.target.value) || 1; renderBatchModal(false); };
    modalEl.querySelector('#bTo').onchange = (ev) => { batchTo = Number(ev.target.value) || total; renderBatchModal(false); };
    modalEl.querySelector('#bSkip').onchange = (ev) => { batchSkipCached = ev.target.checked; renderBatchModal(false); };
    modalEl.querySelectorAll('.bc-btn').forEach((btn) => { btn.onclick = () => { batchConcurrency = Number(btn.getAttribute('data-c')) || 2; renderBatchModal(false); }; });
    modalEl.querySelector('#batchGo').onclick = () => { if (toRunCount <= 0) return; close(); void runBatchTranslateRange(s - 1, e - 1, batchSkipCached, batchConcurrency); };
  }

  /* ================= Modal Quét Ngữ Cảnh ================= */
  async function runContextScan(fromIdx, toIdx) {
    if (contextScanning) return;
    const slice = orderedImages.slice(fromIdx, toIdx + 1);
    if (!slice.length) return;
    contextScanning = true;
    renderContextModal('Đang đọc & phân tích cốt truyện, nhân vật...');
    try {
      let running = storyContext;
      for (let i = 0; i < slice.length; i += 8) {
        const batchImgs = slice.slice(i, i + 8).map((im) => { const loc = tryLocalCompress(im, 768, 0.65); return { imageDataUrl: loc, imageUrl: loc ? null : resolveBestImageUrl(im) }; });
        renderContextModal(`Đang quét ảnh ${fromIdx + i + 1} - ${fromIdx + Math.min(slice.length, i + 8)}...`);
        const res = await sendBg({ type: 'SCAN_CONTEXT_BATCH', pageUrl: location.href, images: batchImgs, existingContext: running });
        if (!res?.ok) throw new Error(res?.error || 'Lỗi quét ngữ cảnh');
        if (res.switchedNotice) showToast(res.switchedNotice, false, 6000);
        running = res.context;
      }
      storyContext = running; contextSaved = false; contextTab = 'overview'; contextScanning = false;
      renderDock(); renderContextModal('✓ Quét xong! (Đang lưu tạm — bấm "Lưu vĩnh viễn" nếu muốn giữ lại)');
    } catch (err) {
      contextScanning = false; renderContextModal(`Lỗi: ${err.message || err}`);
    }
  }

  function renderContextModal(statusNote = '') {
    if (!modalEl) return;
    syncDrawCanvasState();
    if (activeModal !== 'context') { modalEl.innerHTML = ''; return; }
    const total = orderedImages.length;
    const badgeHtml = storyContext
      ? contextSaved
        ? `<span style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.2);color:#6ee7b7;">✓ Đã lưu vĩnh viễn</span>`
        : `<span style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(245,158,11,0.2);color:#fcd34d;">⏱ Đang lưu tạm</span>`
      : '';

    let bodyHtml = '';
    if (!storyContext) {
      bodyHtml = `<div style="text-align:center;padding:30px 10px;color:#a1a1aa;">Chưa có ngữ cảnh. Bấm <b>Quét ngữ cảnh</b> để AI đọc và gán xưng hô chuẩn truyện Nhật!</div>`;
    } else if (contextTab === 'overview') {
      const charsHtml = (storyContext.characters || []).map((c) => `<div class="ma-box"><div style="font-weight:700;color:#e0f2fe;">${escapeHtml(c.name)} <span style="color:#fcd34d;font-weight:500;">(${escapeHtml(c.gender)})</span></div><div style="color:#a1a1aa;font-size:11.5px;">${escapeHtml(c.role)}</div></div>`).join('');
      bodyHtml = `
        <div><div style="font-size:11px;font-weight:700;color:#38bdf8;margin-bottom:4px;">TÓM TẮT CỐT TRUYỆN</div><textarea id="ctxSummary" class="ma-textarea" rows="3">${escapeHtml(storyContext.summary)}</textarea></div>
        <div><div style="font-size:11px;font-weight:700;color:#38bdf8;margin-bottom:6px;">NHÂN VẬT (${(storyContext.characters || []).length})</div><div class="ma-grid2">${charsHtml || '<span style="color:#71717a;">Chưa rõ</span>'}</div></div>
        <div><div style="font-size:11px;font-weight:700;color:#38bdf8;margin-bottom:4px;">TIẾN TRIỂN MỐI QUAN HỆ</div><textarea id="ctxProg" class="ma-textarea" rows="3">${escapeHtml(storyContext.progressionSummary)}</textarea></div>`;
    } else {
      const relsHtml = (storyContext.relationships || []).map((r, i) => {
        const opts = presets.map((p) => `<option value="${p.id}" ${p.id === r.presetId ? 'selected' : ''}>${escapeHtml(p.label)}</option>`).join('');
        return `<div class="ma-box" data-rel-idx="${i}">
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <input class="ma-input rel-a" style="width:120px;font-weight:700;color:#7dd3fc;" value="${escapeHtml(r.charA)}" /><span>↔</span>
            <input class="ma-input rel-b" style="width:120px;font-weight:700;color:#6ee7b7;" value="${escapeHtml(r.charB)}" />
            <select class="ma-input rel-preset" style="flex:1;color:#fde68a;">${opts}</select>
            <button class="ma-btn danger rel-del" style="padding:4px 7px;">✕</button>
          </div>
          <div class="ma-grid4">
            <label style="font-size:10px;color:#a1a1aa;">A xưng<input class="ma-input rel-as" value="${escapeHtml(r.aSelf)}" /></label>
            <label style="font-size:10px;color:#a1a1aa;">A gọi B<input class="ma-input rel-ab" value="${escapeHtml(r.aCallsB)}" /></label>
            <label style="font-size:10px;color:#a1a1aa;">B xưng<input class="ma-input rel-bs" value="${escapeHtml(r.bSelf)}" /></label>
            <label style="font-size:10px;color:#a1a1aa;">B gọi A<input class="ma-input rel-ba" value="${escapeHtml(r.bCallsA)}" /></label>
          </div></div>`;
      }).join('');
      bodyHtml = `
        <div class="ma-box" style="border-color:rgba(245,158,11,0.35);"><div style="font-size:11px;font-weight:700;color:#fcd34d;">QUY TẮC XƯNG HÔ &amp; DÙNG TỪ</div><textarea id="ctxRules" class="ma-textarea" rows="2">${escapeHtml(storyContext.customRules)}</textarea></div>
        <div style="display:flex;justify-content:space-between;align-items:center;"><span style="font-size:11px;font-weight:700;color:#fcd34d;">MỐI QUAN HỆ &amp; XƯNG HÔ (${(storyContext.relationships || []).length})</span><button id="btnAddRel" class="ma-btn">+ Thêm cặp</button></div>
        ${relsHtml || '<div style="color:#71717a;">Chưa có cặp quan hệ.</div>'}`;
    }

    modalEl.innerHTML = `
      <div class="ma-modal-bg" id="ctxBackdrop"><div class="ma-modal">
        <div class="ma-mhead"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><b style="font-size:14px;">📖 Ngữ cảnh bộ truyện</b>${badgeHtml}</div><button class="ma-btn" id="ctxClose">✕</button></div>
        <div style="padding:10px 16px;background:#0f0f13;border-bottom:1px solid #27272a;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="font-size:11.5px;color:#a1a1aa;">Quét ảnh: từ</span>
          <input type="number" id="scanFrom" class="ma-input" style="width:62px;" min="1" max="${Math.max(1, total)}" value="1" /><span>→</span>
          <input type="number" id="scanTo" class="ma-input" style="width:62px;" min="1" max="${Math.max(1, total)}" value="${Math.max(1, Math.min(20, total))}" />
          <button id="btnRunScan" class="ma-btn primary" ${contextScanning || total === 0 ? 'disabled' : ''}>${contextScanning ? '⏳ Đang quét...' : '✨ Quét ngữ cảnh'}</button>
          ${statusNote ? `<span style="font-size:11px;color:#34d399;width:100%;">${escapeHtml(statusNote)}</span>` : ''}
        </div>
        <div class="ma-mtabs">
          <button class="ma-mtab ${contextTab === 'overview' ? 'on' : ''}" data-tab="overview">Tổng quan (Cốt truyện • Nhân vật • Tiến triển)</button>
          <button class="ma-mtab ${contextTab === 'details' ? 'on' : ''}" data-tab="details">Chi tiết (Quan hệ • Xưng hô • Dùng từ)</button>
        </div>
        <div class="ma-mbody">${bodyHtml}</div>
        <div class="ma-mfoot">
          <div>${storyContext ? `<button id="btnDelCtx" class="ma-btn danger">🗑 Xóa</button>` : ''}</div>
          <div style="display:flex;gap:8px;">${storyContext ? `<button id="btnSaveCtx" class="ma-btn saved">💾 Lưu vĩnh viễn</button>` : ''}<button id="ctxDone" class="ma-btn">Đóng</button></div>
        </div>
      </div></div>`;

    const close = () => { activeModal = 'none'; renderContextModal(); };
    modalEl.querySelector('#ctxBackdrop').onclick = (e) => { if (e.target.id === 'ctxBackdrop') close(); };
    modalEl.querySelector('#ctxClose').onclick = modalEl.querySelector('#ctxDone').onclick = close;
    modalEl.querySelectorAll('.ma-mtab').forEach((t) => { t.onclick = () => { contextTab = t.getAttribute('data-tab'); renderContextModal(); }; });
    modalEl.querySelector('#btnRunScan').onclick = () => {
      const f = Math.max(0, (parseInt(modalEl.querySelector('#scanFrom').value, 10) || 1) - 1);
      const t = Math.min(total - 1, (parseInt(modalEl.querySelector('#scanTo').value, 10) || total) - 1);
      void runContextScan(f, Math.max(f, t));
    };
    const sEl = modalEl.querySelector('#ctxSummary'); if (sEl) sEl.oninput = (e) => { storyContext.summary = e.target.value; contextSaved = false; };
    const pEl = modalEl.querySelector('#ctxProg'); if (pEl) pEl.oninput = (e) => { storyContext.progressionSummary = e.target.value; contextSaved = false; };
    const rEl = modalEl.querySelector('#ctxRules'); if (rEl) rEl.oninput = (e) => { storyContext.customRules = e.target.value; contextSaved = false; };
    const addBtn = modalEl.querySelector('#btnAddRel');
    if (addBtn) addBtn.onclick = () => {
      const p = presets[1] || presets[0];
      storyContext.relationships.push({ id: `r-${Date.now()}`, charA: 'Nhân vật A', charB: 'Nhân vật B', presetId: p.id, aSelf: p.aSelf, aCallsB: p.aCallsB, bSelf: p.bSelf, bCallsA: p.bCallsA, tone: p.tone, progression: '' });
      contextSaved = false; renderContextModal();
    };
    modalEl.querySelectorAll('[data-rel-idx]').forEach((box) => {
      const idx = Number(box.getAttribute('data-rel-idx')), r = storyContext.relationships[idx];
      box.querySelector('.rel-a').oninput = (e) => { r.charA = e.target.value; contextSaved = false; };
      box.querySelector('.rel-b').oninput = (e) => { r.charB = e.target.value; contextSaved = false; };
      box.querySelector('.rel-as').oninput = (e) => { r.aSelf = e.target.value; contextSaved = false; };
      box.querySelector('.rel-ab').oninput = (e) => { r.aCallsB = e.target.value; contextSaved = false; };
      box.querySelector('.rel-bs').oninput = (e) => { r.bSelf = e.target.value; contextSaved = false; };
      box.querySelector('.rel-ba').oninput = (e) => { r.bCallsA = e.target.value; contextSaved = false; };
      box.querySelector('.rel-preset').onchange = (e) => {
        const p = presets.find((x) => x.id === e.target.value);
        if (p) { r.presetId = p.id; r.aSelf = p.aSelf; r.aCallsB = p.aCallsB; r.bSelf = p.bSelf; r.bCallsA = p.bCallsA; r.tone = p.tone; contextSaved = false; renderContextModal(); }
      };
      box.querySelector('.rel-del').onclick = () => { storyContext.relationships.splice(idx, 1); contextSaved = false; renderContextModal(); };
    });
    const saveBtn = modalEl.querySelector('#btnSaveCtx');
    if (saveBtn) saveBtn.onclick = async () => { await sendBg({ type: 'SAVE_CONTEXT_CACHE', contextKey: getSeriesKey(), context: storyContext }); contextSaved = true; renderDock(); renderContextModal('✓ Đã lưu vĩnh viễn!'); };
    const delBtn = modalEl.querySelector('#btnDelCtx');
    if (delBtn) delBtn.onclick = async () => { await sendBg({ type: 'DELETE_CONTEXT_CACHE', contextKey: getSeriesKey() }); storyContext = null; contextSaved = false; renderDock(); renderContextModal(); };
  }

  function renderAll() { renderOverlays(); renderDock(); }

  let rafId = null;
  function scheduleReposition() {
    if (!isActive || rafId) return;
    rafId = requestAnimationFrame(() => { rafId = null; syncDrawCanvasState(); renderOverlays(); });
  }

  let domObs = null, scanDebounce = null;
  async function activate() {
    if (isActive) return;
    const initRes = await sendBg({ type: 'GET_INIT_DATA' });
    if (initRes?.ok) {
      settings = initRes.settings || {};
      genres = initRes.genres || [];
      presets = initRes.presets || [];
      vocabCount = initRes.vocabCount || 0;
    }
    isActive = true;
    ensureShadowHost();
    await scanImagesAndRestoreCache();
    domObs = new MutationObserver(() => { clearTimeout(scanDebounce); scanDebounce = setTimeout(() => void scanImagesAndRestoreCache(), 500); });
    domObs.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', scheduleReposition);
    window.addEventListener('scroll', scheduleReposition, { passive: true });
  }

  function deactivate() {
    isActive = false; menuOpen = false; selectTool = 'none'; drawingSession = null; clearDrawCanvas();
    batchStop = true; activeModal = 'none'; selectedBlockKey = null; selectionPopup = null; renderSelectionPopup();
    if (domObs) domObs.disconnect();
    if (autoScrollObs) autoScrollObs.disconnect();
    window.removeEventListener('resize', scheduleReposition);
    window.removeEventListener('scroll', scheduleReposition);
    renderAll();
    if (modalEl) modalEl.innerHTML = '';
  }

  document.addEventListener('click', (e) => {
    if (!isActive) return;
    const path = e.composedPath ? e.composedPath() : [];
    if (hostEl && path.includes(hostEl)) return;
    let changed = false;
    if (selectedBlockKey) { selectedBlockKey = null; changed = true; }
    if (menuOpen) { menuOpen = false; changed = true; }
    if (selectionPopup) { selectionPopup = null; renderSelectionPopup(); }
    if (changed) renderAll();
  });

  document.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'm' || e.key === 'M')) {
      e.preventDefault();
      if (isActive) deactivate(); else void activate();
    } else if (e.key === 'Escape') {
      if (drawingSession) { drawingSession = null; clearDrawCanvas(); }
      else if (activeModal !== 'none') { activeModal = 'none'; if (modalEl) modalEl.innerHTML = ''; syncDrawCanvasState(); }
      else if (selectedBlockKey || menuOpen || selectionPopup) { selectedBlockKey = null; menuOpen = false; selectionPopup = null; renderSelectionPopup(); renderAll(); }
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'TOGGLE_HUD') { if (isActive) deactivate(); else void activate(); }
    else if (msg?.type === 'ACTIVATE_HUD') void activate();
    else if (msg?.type === 'SETTINGS_UPDATED' && msg.settings) {
      settings = { ...settings, ...msg.settings };
      setupAutoScrollObserver();
      if (isActive) renderAll();
    }
  });

  void (async () => {
    const res = await sendBg({ type: 'GET_INIT_DATA' });
    if (res?.ok && Array.isArray(res.autoDomains) && res.autoDomains.includes(location.hostname)) await activate();
  })();
})();
