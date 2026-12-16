(() => {
  if (window.__MANGAAI_EXT_INSTALLED__) return;
  window.__MANGAAI_EXT_INSTALLED__ = true;

  const CARD_GAP = 14;

  let isActive = false;
  let hideOverlays = false;
  let settings = {};
  let genres = [];
  let presets = [];
  let storyContext = null;
  let contextSaved = false;

  const imgRecords = new Map();
  let orderedImages = [];
  let selectedBlockKey = null;
  let hoveredBlockKey = null;

  let batchRunning = false;
  let batchStop = false;
  let contextModalOpen = false;
  let batchModalOpen = false;
  let contextTab = 'overview';
  let contextScanning = false;

  let hostEl = null;
  let shadow = null;
  let overlayLayer = null;
  let hudEl = null;
  let modalEl = null;

  function sendBg(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => resolve(res || { ok: false, error: 'No response' }));
      } catch (err) {
        resolve({ ok: false, error: String(err) });
      }
    });
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function hexToRgba(hex, alpha) {
    const clean = String(hex || '#38bdf8').replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    const num = parseInt(full, 16);
    if (Number.isNaN(num)) return `rgba(56, 189, 248, ${alpha})`;
    return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
  }

  function getSeriesKey() {
    const cleanPath = location.pathname
      .replace(/\/(chapter|chap|ch|episode|ep|page|p)[-_/]?\d+.*$/i, '')
      .replace(/\/+$/, '');
    return `${location.origin}${cleanPath || location.pathname}`;
  }

  function getImageCacheKey(img, fallbackIdx) {
    const src = (img.currentSrc || img.src || '').split('#')[0];
    if (!src || src.startsWith('data:') || src.startsWith('blob:')) {
      return `${location.origin}${location.pathname}::img_${fallbackIdx}`;
    }
    return src;
  }

  function getCurrentViewportImageIndex() {
    if (orderedImages.length === 0) return 0;
    const viewMid = window.innerHeight * 0.35;
    let bestIdx = 0;
    let bestDist = Infinity;
    orderedImages.forEach((img, idx) => {
      const r = img.getBoundingClientRect();
      const dist = Math.abs(r.top - viewMid);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  function tryLocalCompress(img, maxDim = 1280, quality = 0.8) {
    try {
      const w0 = img.naturalWidth;
      const h0 = img.naturalHeight;
      if (!w0 || !h0) return null;
      const longest = Math.max(w0, h0);
      const scale = longest > maxDim ? maxDim / longest : 1;
      const w = Math.max(1, Math.round(w0 * scale));
      const h = Math.max(1, Math.round(h0 * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', quality);
    } catch {
      return null;
    }
  }

  function speakText(text) {
    if (!text || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    if (/[\u3040-\u30ff\u4e00-\u9faf]/.test(text)) u.lang = 'ja-JP';
    else if (/[\uac00-\ud7af]/.test(text)) u.lang = 'ko-KR';
    else u.lang = 'en-US';
    u.rate = 0.95;
    window.speechSynthesis.speak(u);
  }

  function openDictionary(text) {
    const q = encodeURIComponent(text.trim());
    if (!q) return;
    const isJa = /[\u3040-\u30ff\u4e00-\u9faf]/.test(text);
    window.open(
      isJa ? `https://jisho.org/search/${q}` : `https://translate.google.com/?sl=auto&tl=vi&text=${q}&op=translate`,
      '_blank',
      'noopener,noreferrer'
    );
  }

  /* ================= Hình dạng bóng thoại SVG ================= */
  function buildCloudPath(x, y, w, h) {
    const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2, bumps = 14;
    const pts = [];
    for (let i = 0; i < bumps; i++) {
      const a = (i / bumps) * Math.PI * 2;
      pts.push({ x: cx + Math.cos(a) * rx * 0.96, y: cy + Math.sin(a) * ry * 0.96 });
    }
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < bumps; i++) {
      const next = pts[(i + 1) % bumps];
      const mid = ((i + 0.5) / bumps) * Math.PI * 2;
      d += ` Q ${(cx + Math.cos(mid) * rx * 1.12).toFixed(1)} ${(cy + Math.sin(mid) * ry * 1.12).toFixed(1)} ${next.x.toFixed(1)} ${next.y.toFixed(1)}`;
    }
    return `${d} Z`;
  }

  function buildSpikyPath(x, y, w, h) {
    const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2, spikes = 16;
    const parts = [];
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i / (spikes * 2)) * Math.PI * 2;
      const m = i % 2 === 0 ? 1.08 : 0.88;
      parts.push(`${i === 0 ? 'M' : 'L'} ${(cx + Math.cos(a) * rx * m).toFixed(1)} ${(cy + Math.sin(a) * ry * m).toFixed(1)}`);
    }
    return `${parts.join(' ')} Z`;
  }

  function renderHighlightSvgShape(shape, x, y, w, h) {
    const bc = settings.highlightBorderColor || '#38bdf8';
    const bw = settings.highlightBorderWidth ?? 2.5;
    const fill = hexToRgba(settings.highlightFillColor || '#38bdf8', settings.highlightFillOpacity ?? 0.2);
    const style = `filter:drop-shadow(0 0 8px ${hexToRgba(bc, 0.78)});`;
    const k = shape || 'oval';

    if (k === 'oval') {
      return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${Math.max(8, w / 2 + 2)}" ry="${Math.max(8, h / 2 + 2)}" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${style}" />`;
    }
    if (k === 'cloud') {
      return `<path d="${buildCloudPath(x, y, w, h)}" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${style}" />`;
    }
    if (k === 'spiky') {
      return `<path d="${buildSpikyPath(x, y, w, h)}" fill="${fill}" stroke="${bc}" stroke-width="${bw}" stroke-linejoin="round" style="${style}" />`;
    }
    if (k === 'bg') {
      return `<rect x="${x - 3}" y="${y - 3}" width="${w + 6}" height="${h + 6}" rx="8" stroke-dasharray="6 3" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${style}" />`;
    }
    return `<rect x="${x - 2}" y="${y - 2}" width="${w + 4}" height="${h + 4}" rx="4" fill="${fill}" stroke="${bc}" stroke-width="${bw}" style="${style}" />`;
  }

  /* ================= Phân bên trái/phải + Thuật toán tách 14px tuyệt đối theo chiều cao thật ================= */
  function assignSides(blocks, absX, imgW, imgH) {
    const viewMode = settings.viewMode || 'vi';
    const cardW = viewMode === 'bilingual' ? 265 : 235;
    const gap = 14;
    const docW = Math.max(document.documentElement.clientWidth, absX + imgW);

    const items = blocks.map((block, idx) => {
      const [ymin, xmin, ymax, xmax] = block.box;
      const bx = (xmin / 1000) * imgW;
      const by = (ymin / 1000) * imgH;
      const bw = Math.max(16, ((xmax - xmin) / 1000) * imgW);
      const bh = Math.max(16, ((ymax - ymin) / 1000) * imgH);
      const centerXNorm = (xmin + xmax) / 2;
      const side = centerXNorm < 500 ? 'left' : 'right';
      return { block, idx, bx, by, bw, bh, centerXNorm, centerY: by + bh / 2, side, cardW };
    });

    const left = items.filter((i) => i.side === 'left');
    const right = items.filter((i) => i.side === 'right');

    // Cân bằng các ô gần giữa trang nếu 1 bên quá nhiều thoại hơn bên kia
    if (left.length - right.length >= 2) {
      const nearMid = left.filter((i) => i.centerXNorm >= 380).sort((a, b) => b.centerXNorm - a.centerXNorm);
      for (const c of nearMid) {
        if (left.length - right.length <= 1) break;
        left.splice(left.indexOf(c), 1);
        c.side = 'right';
        right.push(c);
      }
    } else if (right.length - left.length >= 2) {
      const nearMid = right.filter((i) => i.centerXNorm <= 620).sort((a, b) => a.centerXNorm - b.centerXNorm);
      for (const c of nearMid) {
        if (right.length - left.length <= 1) break;
        right.splice(right.indexOf(c), 1);
        c.side = 'left';
        left.push(c);
      }
    }

    const rawLeftX = absX - cardW - gap;
    const rawRightX = absX + imgW + gap;

    return [...left, ...right].map((it) => {
      const baseX =
        it.side === 'left'
          ? Math.max(8, rawLeftX)
          : Math.min(Math.max(8, docW - cardW - 8), rawRightX);
      const dx = it.block.customOffset?.dx || 0;
      return { ...it, cardX: Math.round(baseX + dx) };
    });
  }

  /**
   * Chạy sau khi thẻ đã gắn vào DOM -> đọc offsetHeight thật và tách mọi thẻ cách nhau ít nhất 14px!
   */
  function layoutMeasuredCardsOnSide(entries, absY, imgH) {
    if (entries.length === 0) return;

    entries.forEach((e) => {
      e.h = Math.max(44, Math.ceil(e.el.offsetHeight));
      e.idealY = Math.max(0, e.item.centerY - e.h / 2);
      e.y = e.idealY;
    });

    entries.sort((a, b) => a.idealY - b.idealY);

    const needed = entries.reduce((sum, e) => sum + e.h, 0) + (entries.length - 1) * CARD_GAP;

    if (needed >= imgH) {
      let cursor = 0;
      entries.forEach((e) => {
        e.y = cursor;
        cursor += e.h + CARD_GAP;
      });
    } else {
      entries[0].y = Math.max(0, entries[0].idealY);
      for (let i = 1; i < entries.length; i++) {
        const minTop = entries[i - 1].y + entries[i - 1].h + CARD_GAP;
        entries[i].y = Math.max(entries[i].idealY, minTop);
      }

      const last = entries[entries.length - 1];
      const overflow = last.y + last.h - imgH;
      if (overflow > 0) {
        last.y = Math.max(0, last.y - overflow);
        for (let i = entries.length - 2; i >= 0; i--) {
          const maxTop = entries[i + 1].y - CARD_GAP - entries[i].h;
          if (entries[i].y > maxTop) entries[i].y = Math.max(0, maxTop);
        }
      }

      // Lượt khóa bảo vệ cuối từ trên xuống: TUYỆT ĐỐI không bao giờ đè nhau
      for (let i = 1; i < entries.length; i++) {
        const minTop = entries[i - 1].y + entries[i - 1].h + CARD_GAP;
        if (entries[i].y < minTop) entries[i].y = minTop;
      }
    }

    entries.forEach((e) => {
      const dy = e.item.block.customOffset?.dy || 0;
      e.el.style.top = `${Math.round(absY + e.y + dy)}px`;
    });
  }

  /* ================= Shadow DOM ================= */
  function ensureShadowHost() {
    if (hostEl) return;
    hostEl = document.createElement('div');
    hostEl.id = 'mangaai-ext-host';
    hostEl.style.cssText =
      'position:absolute;top:0;left:0;width:0;height:0;overflow:visible;z-index:2147483640;pointer-events:none;';
    shadow = hostEl.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
      .ma-overlay-root { position: absolute; top: 0; left: 0; width: 0; height: 0; overflow: visible; }
      .ma-badge {
        position: absolute; pointer-events: auto; z-index: 30;
        padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700;
        border: 1px solid rgba(56,189,248,0.55); background: rgba(15,23,42,0.9); color: #e0f2fe;
        cursor: pointer; backdrop-filter: blur(6px); box-shadow: 0 4px 12px rgba(0,0,0,0.45);
        display: inline-flex; align-items: center; gap: 5px;
      }
      .ma-badge:hover { background: #0284c7; color: #fff; }
      .ma-badge.done { background: rgba(15,23,42,0.75); border-color: rgba(52,211,153,0.45); color: #6ee7b7; padding: 3px 8px; font-size: 10px; }
      .ma-badge.err { background: rgba(136,19,55,0.92); border-color: #fb7185; color: #ffe4e6; max-width: 280px; }
      .ma-card {
        position: absolute; pointer-events: auto; border-radius: 8px;
        backdrop-filter: blur(10px); border: 1px solid rgba(148,163,184,0.38);
        color: #f8fafc; line-height: 1.42; cursor: pointer; user-select: text;
        transition: box-shadow 0.15s, border-color 0.15s;
      }
      .ma-card-head {
        display: flex; align-items: center; justify-content: space-between;
        padding: 3px 7px; border-bottom: 1px solid rgba(148,163,184,0.2);
        cursor: grab; font-size: 10px; color: #94a3b8;
      }
      .ma-card-head:active { cursor: grabbing; }
      .ma-card-tools { display: flex; align-items: center; gap: 3px; }
      .ma-tbtn {
        background: transparent; border: none; color: #94a3b8; cursor: pointer;
        padding: 2px 4px; border-radius: 4px; font-size: 11px; line-height: 1;
      }
      .ma-tbtn:hover { background: rgba(255,255,255,0.12); color: #fff; }
      .ma-tbtn.on { color: #fcd34d; }
      .ma-card-body { padding: 6px 9px; display: flex; flex-direction: column; gap: 5px; word-break: break-word; }
      .ma-orig { color: #fde68a; font-weight: 600; border-bottom: 1px solid rgba(148,163,184,0.2); padding-bottom: 4px; }
      .ma-read { color: #7dd3fc; font-size: 11px; margin-top: 2px; font-weight: 400; }
      .ma-trans { color: #f8fafc; white-space: pre-wrap; }
      .ma-note {
        font-size: 11px; color: #6ee7b7; background: rgba(6,78,59,0.45);
        border: 1px solid rgba(16,185,129,0.25); border-radius: 5px; padding: 3px 6px;
      }
      .ma-hit { position: absolute; pointer-events: auto; cursor: pointer; z-index: 15; border-radius: 999px; }
      .ma-svg { position: absolute; pointer-events: none; overflow: visible; z-index: 12; }

      .ma-hud {
        position: fixed; right: 16px; bottom: 16px; z-index: 2147483645;
        pointer-events: auto; background: rgba(15, 23, 42, 0.94);
        border: 1px solid rgba(56, 189, 248, 0.4); border-radius: 14px;
        padding: 7px 10px; box-shadow: 0 12px 32px rgba(0,0,0,0.6);
        backdrop-filter: blur(12px); color: #f4f4f5;
        display: flex; align-items: center; gap: 6px; flex-wrap: wrap; max-width: 95vw;
        font-size: 12px;
      }
      .ma-btn {
        border: 1px solid #334155; background: #1e293b; color: #e2e8f0;
        border-radius: 8px; padding: 5px 9px; font-size: 11.5px; font-weight: 600;
        cursor: pointer; display: inline-flex; align-items: center; gap: 4px;
      }
      .ma-btn:hover { background: #334155; }
      .ma-btn.primary { background: #0284c7; border-color: #38bdf8; color: #fff; }
      .ma-btn.primary:hover { background: #0369a1; }
      .ma-btn.danger { background: #be123c; border-color: #fb7185; color: #fff; }
      .ma-btn.saved { background: rgba(16,185,129,0.2); border-color: rgba(52,211,153,0.5); color: #6ee7b7; }
      .ma-btn.temp { background: rgba(245,158,11,0.2); border-color: rgba(251,191,36,0.5); color: #fcd34d; }
      .ma-sel {
        background: #0f172a; color: #fde68a; border: 1px solid #334155;
        border-radius: 8px; padding: 5px 7px; font-size: 11.5px; font-weight: 600; outline: none;
      }
      .ma-pill-group { display: flex; background: #09090b; border: 1px solid #334155; border-radius: 8px; padding: 2px; gap: 2px; }
      .ma-pill {
        border: none; background: transparent; color: #94a3b8; border-radius: 6px;
        padding: 3px 7px; font-size: 11px; font-weight: 600; cursor: pointer;
      }
      .ma-pill.on { background: #0284c7; color: #fff; }
      .ma-status { font-size: 11px; color: #7dd3fc; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

      .ma-modal-bg {
        position: fixed; inset: 0; z-index: 2147483647; pointer-events: auto;
        background: rgba(0,0,0,0.75); backdrop-filter: blur(4px);
        display: flex; align-items: center; justify-content: center; padding: 16px;
      }
      .ma-modal {
        width: 100%; max-width: 760px; max-height: 86vh; background: #18181b;
        border: 1px solid #3f3f46; border-radius: 16px; color: #f4f4f5;
        display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 24px 60px rgba(0,0,0,0.7);
      }
      .ma-modal.sm { max-width: 460px; }
      .ma-mhead {
        padding: 12px 16px; border-bottom: 1px solid #27272a;
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
      }
      .ma-mtabs { display: flex; gap: 8px; padding: 0 16px; border-bottom: 1px solid #27272a; background: #121216; }
      .ma-mtab {
        border: none; border-bottom: 2px solid transparent; background: transparent;
        color: #a1a1aa; padding: 10px 6px; font-size: 12px; font-weight: 700; cursor: pointer;
      }
      .ma-mtab.on { color: #38bdf8; border-bottom-color: #38bdf8; }
      .ma-mbody { padding: 14px 16px; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 12px; font-size: 12.5px; }
      .ma-mfoot {
        padding: 10px 16px; border-top: 1px solid #27272a; background: #18181b;
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
      }
      .ma-input, .ma-textarea {
        width: 100%; background: #09090b; border: 1px solid #3f3f46; color: #f4f4f5;
        border-radius: 8px; padding: 7px 9px; font-size: 12px; outline: none;
      }
      .ma-box { background: #0f0f13; border: 1px solid #27272a; border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 6px; }
      .ma-grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
      .ma-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .ma-quick-row { display: flex; flex-wrap: wrap; gap: 6px; }
    `;
    shadow.appendChild(style);

    overlayLayer = document.createElement('div');
    overlayLayer.className = 'ma-overlay-root';
    shadow.appendChild(overlayLayer);

    hudEl = document.createElement('div');
    shadow.appendChild(hudEl);

    modalEl = document.createElement('div');
    shadow.appendChild(modalEl);

    document.documentElement.appendChild(hostEl);
  }

  /* ================= Tìm ảnh manga & Khôi phục cache ================= */
  function findMangaImages() {
    const imgs = Array.from(document.querySelectorAll('img'));
    const found = [];
    imgs.forEach((img) => {
      if (hostEl && hostEl.contains(img)) return;
      const rect = img.getBoundingClientRect();
      const nw = img.naturalWidth || 0;
      const nh = img.naturalHeight || 0;
      const bigEnough = (nw >= 320 && nh >= 350) || (rect.width >= 300 && rect.height >= 350);
      if (bigEnough && rect.width > 120 && rect.height > 150) found.push(img);
    });
    return found;
  }

  let autoScrollObs = null;
  function setupAutoScrollObserver() {
    if (autoScrollObs) autoScrollObs.disconnect();
    if (!isActive || !settings.autoTranslateOnScroll) return;

    autoScrollObs = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const img = entry.target;
          const rec = imgRecords.get(img);
          if (rec && rec.status === 'idle' && rec.blocks.length === 0) {
            void translateSingleImage(img);
          }
        });
      },
      { rootMargin: '300px 0px' }
    );
    orderedImages.forEach((img) => autoScrollObs.observe(img));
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

    const activeSet = new Set(found);
    for (const img of Array.from(imgRecords.keys())) {
      if (!activeSet.has(img)) imgRecords.delete(img);
    }

    if (newKeys.length > 0 || !storyContext) {
      const res = await sendBg({
        type: 'GET_PAGE_CACHE',
        cacheKeys: newKeys,
        contextKey: !storyContext ? getSeriesKey() : null,
      });

      if (res?.ok) {
        if (res.images) {
          found.forEach((img) => {
            const rec = imgRecords.get(img);
            if (rec && res.images[rec.key]?.blocks) {
              rec.blocks = res.images[rec.key].blocks;
              rec.status = 'done';
            }
          });
        }
        if (res.context && !storyContext) {
          storyContext = res.context;
          contextSaved = true;
        }
      }
    }

    setupAutoScrollObserver();
    renderAll();
  }

  /* ================= Dịch ảnh & Dịch hàng loạt ================= */
  let hudStatusText = '';
  function setHudStatus(txt) {
    hudStatusText = txt;
    renderHud();
  }

  async function translateSingleImage(img, statusCallback) {
    const rec = imgRecords.get(img);
    if (!rec || rec.status === 'processing') return;

    rec.status = 'processing';
    rec.error = '';
    renderAll();

    const idx = orderedImages.indexOf(img);
    const prevImg = idx > 0 ? orderedImages[idx - 1] : null;
    const prevRec = prevImg ? imgRecords.get(prevImg) : null;
    const prevContextLines = (prevRec?.blocks || []).map((b) => `${b.originalText} -> ${b.translatedText}`);

    const localDataUrl = tryLocalCompress(img, 1280, 0.8);
    const res = await sendBg({
      type: 'TRANSLATE_IMAGE',
      cacheKey: rec.key,
      imageDataUrl: localDataUrl,
      imageUrl: localDataUrl ? null : img.currentSrc || img.src,
      storyContext,
      prevContextLines,
    });

    if (res?.ok) {
      rec.blocks = res.blocks || [];
      rec.status = 'done';
      rec.error = '';
      if (res.switchedNotice) {
        setHudStatus(res.switchedNotice);
      } else {
        statusCallback?.(`Đã dịch ảnh #${idx + 1}: ${rec.blocks.length} ô thoại`);
      }
    } else {
      rec.status = 'error';
      rec.error = res?.error || 'Lỗi dịch ảnh.';
      statusCallback?.(`Lỗi ảnh #${idx + 1}: ${rec.error}`);
    }
    renderAll();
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

    if (queue.length === 0) {
      setHudStatus('Tất cả ảnh trong vùng chọn đều đã có bản dịch lưu sẵn!');
      return;
    }

    batchRunning = true;
    batchStop = false;
    renderHud();

    const step = Math.max(1, Math.min(3, concurrency || 2));
    for (let i = 0; i < queue.length; i += step) {
      if (batchStop) {
        setHudStatus('Đã dừng dịch hàng loạt.');
        break;
      }
      const chunk = queue.slice(i, i + step);
      setHudStatus(`Đang dịch ${Math.min(queue.length, i + chunk.length)}/${queue.length} ảnh...`);
      await Promise.allSettled(chunk.map((img) => translateSingleImage(img)));
    }

    if (!batchStop) setHudStatus(`Hoàn tất dịch ${queue.length} ảnh!`);
    batchRunning = false;
    renderHud();
  }

  /* ================= Render Overlay Cards (Đo offsetHeight thật chống chồng 100%) ================= */
  let dragState = null;

  window.addEventListener('pointermove', (e) => {
    if (!dragState) return;
    const dx = Math.round(dragState.origDx + (e.clientX - dragState.startX));
    const dy = Math.round(dragState.origDy + (e.clientY - dragState.startY));
    dragState.block.customOffset = { dx, dy };
    renderOverlays();
  });

  window.addEventListener('pointerup', () => {
    if (!dragState) return;
    const { rec } = dragState;
    dragState = null;
    void sendBg({ type: 'SAVE_IMG_CACHE', cacheKey: rec.key, blocks: rec.blocks });
  });

  function renderOverlays() {
    if (!overlayLayer) return;
    overlayLayer.innerHTML = '';
    if (!isActive) return;

    const viewMode = settings.viewMode || 'vi';
    const bc = settings.highlightBorderColor || '#38bdf8';

    orderedImages.forEach((img, pageIdx) => {
      const rec = imgRecords.get(img);
      if (!rec) return;
      const rect = img.getBoundingClientRect();
      if (rect.width < 100 || rect.height < 100) return;

      const absX = rect.left + window.scrollX;
      const absY = rect.top + window.scrollY;

      // Nút dịch nhỏ ở góc trên phải mỗi trang ảnh
      const badge = document.createElement('button');
      if (rec.status === 'processing') {
        badge.className = 'ma-badge';
        badge.textContent = `⏳ Đang dịch #${pageIdx + 1}...`;
      } else if (rec.status === 'error') {
        badge.className = 'ma-badge err';
        badge.textContent = `⚠ Lỗi #${pageIdx + 1} (Thử lại)`;
        badge.title = rec.error;
        badge.onclick = (e) => {
          e.stopPropagation();
          void translateSingleImage(img, setHudStatus);
        };
      } else if (rec.status === 'done' && rec.blocks.length > 0) {
        badge.className = 'ma-badge done';
        badge.textContent = `✓ #${pageIdx + 1} (${rec.blocks.length}) ↻`;
        badge.title = 'Bấm để dịch lại trang này';
        badge.onclick = (e) => {
          e.stopPropagation();
          void translateSingleImage(img, setHudStatus);
        };
      } else {
        badge.className = 'ma-badge';
        badge.textContent = `✨ Dịch #${pageIdx + 1}`;
        badge.onclick = (e) => {
          e.stopPropagation();
          void translateSingleImage(img, setHudStatus);
        };
      }
      badge.style.left = `${Math.round(absX + rect.width - 115)}px`;
      badge.style.top = `${Math.round(absY + 8)}px`;
      overlayLayer.appendChild(badge);

      if (hideOverlays || rec.blocks.length === 0) return;

      const items = assignSides(rec.blocks, absX, rect.width, rect.height);

      // SVG khung sáng theo đúng hình dạng bóng thoại (CHỈ hiện khi click thẻ hoặc hover chế độ Luyện đọc)
      const svgPieces = [];
      items.forEach((c) => {
        const bKey = `${rec.key}::${c.block.id}`;
        const isSel = selectedBlockKey === bKey;
        const isHov = viewMode === 'hover' && hoveredBlockKey === bKey;
        if (isSel || isHov) {
          svgPieces.push(renderHighlightSvgShape(c.block.shape, c.bx, c.by, c.bw, c.bh));
        }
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

      // Vùng bấm/hover ẩn trên từng bóng thoại gốc
      items.forEach((c) => {
        const bKey = `${rec.key}::${c.block.id}`;
        const hit = document.createElement('div');
        hit.className = 'ma-hit';
        hit.style.left = `${Math.round(absX + c.bx)}px`;
        hit.style.top = `${Math.round(absY + c.by)}px`;
        hit.style.width = `${Math.round(c.bw)}px`;
        hit.style.height = `${Math.round(c.bh)}px`;
        hit.onmouseenter = () => {
          if (viewMode === 'hover') {
            hoveredBlockKey = bKey;
            renderOverlays();
          }
        };
        hit.onmouseleave = () => {
          if (viewMode === 'hover' && hoveredBlockKey === bKey) {
            hoveredBlockKey = null;
            renderOverlays();
          }
        };
        hit.onclick = (e) => {
          e.stopPropagation();
          selectedBlockKey = selectedBlockKey === bKey ? null : bKey;
          renderOverlays();
        };
        overlayLayer.appendChild(hit);
      });

      // Dựng thẻ dịch vào DOM trước -> sau đó đo offsetHeight thật để tách khoảng cách cứng 14px!
      const leftMeasured = [];
      const rightMeasured = [];

      items.forEach((c) => {
        const bKey = `${rec.key}::${c.block.id}`;
        const isSel = selectedBlockKey === bKey;
        const visible = viewMode !== 'hover' || isSel || hoveredBlockKey === bKey;
        if (!visible) return;

        const showOrig = viewMode === 'bilingual' || Boolean(rec.expanded[c.block.id]);
        const card = document.createElement('div');
        card.className = 'ma-card';
        card.style.left = `${c.cardX}px`;
        card.style.top = `${Math.round(absY + c.by)}px`;
        card.style.width = `${c.cardW}px`;
        card.style.zIndex = isSel ? '45' : String(25 + c.idx);
        card.style.fontSize = `${settings.cardFontSize || 13}px`;
        card.style.backgroundColor = `rgba(15, 23, 42, ${settings.cardOpacity ?? 0.92})`;
        if (isSel) {
          card.style.borderColor = bc;
          card.style.boxShadow = `0 0 18px ${hexToRgba(bc, 0.45)}`;
        } else {
          card.style.boxShadow = '0 8px 22px rgba(0,0,0,0.45)';
        }

        const origHtml =
          showOrig && c.block.originalText
            ? `<div class="ma-orig">${escapeHtml(c.block.originalText)}${
                c.block.reading ? `<div class="ma-read">${escapeHtml(c.block.reading)}</div>` : ''
              }</div>`
            : '';

        const noteHtml =
          showOrig && c.block.notes
            ? `<div class="ma-note">💡 ${escapeHtml(c.block.notes)}</div>`
            : '';

        card.innerHTML = `
          <div class="ma-card-head">
            <span style="color:${isSel ? bc : '#38bdf8'};font-weight:700;">⋮⋮ #${c.idx + 1}${
              c.block.shape === 'bg' ? ' · nền' : ''
            }</span>
            <div class="ma-card-tools">
              ${
                viewMode !== 'bilingual'
                  ? `<button class="ma-tbtn ${showOrig ? 'on' : ''}" data-act="toggle" title="Bật/tắt câu gốc">文</button>`
                  : ''
              }
              ${
                c.block.originalText
                  ? `<button class="ma-tbtn" data-act="speak" title="Phát âm câu gốc">🔊</button>
                     <button class="ma-tbtn" data-act="dict" title="Tra từ điển">🔍</button>
                     <button class="ma-tbtn" data-act="copy" title="Copy câu gốc">📋</button>`
                  : ''
              }
              ${
                c.block.customOffset
                  ? `<button class="ma-tbtn" data-act="reset" title="Về vị trí tự động">↺</button>`
                  : ''
              }
            </div>
          </div>
          <div class="ma-card-body">
            ${origHtml}
            <div class="ma-trans">${escapeHtml(c.block.translatedText)}</div>
            ${noteHtml}
          </div>
        `;

        card.onclick = (e) => {
          e.stopPropagation();
          selectedBlockKey = selectedBlockKey === bKey ? null : bKey;
          renderOverlays();
        };

        const head = card.querySelector('.ma-card-head');
        head.onpointerdown = (e) => {
          if (e.target.closest('.ma-tbtn')) return;
          e.stopPropagation();
          dragState = {
            rec,
            block: c.block,
            startX: e.clientX,
            startY: e.clientY,
            origDx: c.block.customOffset?.dx || 0,
            origDy: c.block.customOffset?.dy || 0,
          };
        };

        card.querySelectorAll('.ma-tbtn').forEach((btn) => {
          btn.onclick = (e) => {
            e.stopPropagation();
            const act = btn.getAttribute('data-act');
            if (act === 'toggle') {
              rec.expanded[c.block.id] = !rec.expanded[c.block.id];
              renderOverlays();
            } else if (act === 'speak') {
              speakText(c.block.originalText);
            } else if (act === 'dict') {
              openDictionary(c.block.originalText);
            } else if (act === 'copy') {
              void navigator.clipboard?.writeText(c.block.originalText);
              btn.textContent = '✓';
              setTimeout(() => (btn.textContent = '📋'), 1000);
            } else if (act === 'reset') {
              delete c.block.customOffset;
              void sendBg({ type: 'SAVE_IMG_CACHE', cacheKey: rec.key, blocks: rec.blocks });
              renderOverlays();
            }
          };
        });

        overlayLayer.appendChild(card);

        if (c.side === 'left') leftMeasured.push({ item: c, el: card });
        else rightMeasured.push({ item: c, el: card });
      });

      // Tách mọi thẻ bên trái & bên phải cách nhau CHÍNH XÁC >= 14px theo offsetHeight thật!
      layoutMeasuredCardsOnSide(leftMeasured, absY, rect.height);
      layoutMeasuredCardsOnSide(rightMeasured, absY, rect.height);
    });
  }

  /* ================= Thanh công cụ nổi góc dưới phải ================= */
  function renderHud() {
    if (!hudEl) return;
    if (!isActive) {
      hudEl.innerHTML = '';
      return;
    }

    const vm = settings.viewMode || 'vi';
    const genreOpts = genres
      .map(
        (g) =>
          `<option value="${g.id}" ${settings.genre === g.id ? 'selected' : ''}>${escapeHtml(
            g.shortLabel
          )}</option>`
      )
      .join('');

    const ctxCls = storyContext ? (contextSaved ? 'saved' : 'temp') : '';
    const ctxLabel = storyContext ? (contextSaved ? '📖 Ngữ cảnh ✓' : '📖 Ngữ cảnh (Tạm)') : '📖 Ngữ cảnh';

    hudEl.innerHTML = `
      <div class="ma-hud">
        ${
          batchRunning
            ? `<button class="ma-btn danger" id="hudStop">⏹ Dừng</button>`
            : `<button class="ma-btn primary" id="hudBatch">✨ Dịch hàng loạt (${orderedImages.length})</button>`
        }
        <select class="ma-sel" id="hudGenre" title="Thể loại truyện">${genreOpts}</select>
        <button class="ma-btn ${ctxCls}" id="hudCtx">${ctxLabel}</button>

        <div class="ma-pill-group">
          <button class="ma-pill ${vm === 'vi' ? 'on' : ''}" data-vm="vi">Việt</button>
          <button class="ma-pill ${vm === 'bilingual' ? 'on' : ''}" data-vm="bilingual">Song ngữ</button>
          <button class="ma-pill ${vm === 'hover' ? 'on' : ''}" data-vm="hover">Luyện đọc</button>
        </div>

        <button class="ma-btn" id="hudHide" title="Ẩn/hiện toàn bộ thẻ dịch">${hideOverlays ? '👁 Hiện' : '🙈 Ẩn'}</button>
        ${hudStatusText ? `<span class="ma-status" title="${escapeHtml(hudStatusText)}">${escapeHtml(hudStatusText)}</span>` : ''}
        <button class="ma-btn" id="hudClose" title="Đóng thanh dịch (Alt+M)">✕</button>
      </div>
    `;

    const stopBtn = hudEl.querySelector('#hudStop');
    if (stopBtn) stopBtn.onclick = () => { batchStop = true; };

    const batchBtn = hudEl.querySelector('#hudBatch');
    if (batchBtn) {
      batchBtn.onclick = async () => {
        await scanImagesAndRestoreCache();
        contextModalOpen = false;
        batchModalOpen = true;
        renderBatchModal();
      };
    }

    hudEl.querySelector('#hudGenre').onchange = async (e) => {
      settings.genre = e.target.value;
      await sendBg({ type: 'SAVE_SETTINGS', settings: { genre: settings.genre } });
    };

    hudEl.querySelector('#hudCtx').onclick = () => {
      batchModalOpen = false;
      contextModalOpen = true;
      renderContextModal();
    };

    hudEl.querySelectorAll('.ma-pill').forEach((p) => {
      p.onclick = async () => {
        settings.viewMode = p.getAttribute('data-vm');
        await sendBg({ type: 'SAVE_SETTINGS', settings: { viewMode: settings.viewMode } });
        renderAll();
      };
    });

    hudEl.querySelector('#hudHide').onclick = () => {
      hideOverlays = !hideOverlays;
      renderAll();
    };

    hudEl.querySelector('#hudClose').onclick = () => deactivate();
  }

  /* ================= Hộp thoại Dịch Hàng Loạt (+10, +20, +30, +50, Từ trang->trang, Hết trang web) ================= */
  let batchFrom = 1;
  let batchTo = 20;
  let batchSkipCached = true;
  let batchConcurrency = 2;

  function renderBatchModal(initDefaults = true) {
    if (!modalEl) return;
    if (!batchModalOpen) {
      modalEl.innerHTML = '';
      return;
    }

    const total = orderedImages.length;
    const curIdx = getCurrentViewportImageIndex();
    if (initDefaults) {
      batchFrom = Math.min(Math.max(1, total), curIdx + 1);
      batchTo = Math.min(Math.max(1, total), batchFrom + 19);
    }

    const s = Math.max(1, Math.min(Math.max(1, total), batchFrom));
    const e = Math.max(s, Math.min(Math.max(1, total), batchTo));
    let cachedCount = 0;
    for (let i = s - 1; i <= e - 1; i++) {
      const rec = imgRecords.get(orderedImages[i]);
      if (rec && rec.status === 'done' && rec.blocks.length > 0) cachedCount++;
    }
    const rangeCount = total === 0 ? 0 : e - s + 1;
    const toRunCount = batchSkipCached ? rangeCount - cachedCount : rangeCount;

    modalEl.innerHTML = `
      <div class="ma-modal-bg" id="batchBg">
        <div class="ma-modal sm">
          <div class="ma-mhead">
            <b style="font-size:14px;color:#34d399;">⚡ Dịch Hàng Loạt</b>
            <button class="ma-btn" id="batchClose">✕</button>
          </div>

          <div class="ma-mbody">
            <div>
              <div style="font-size:11px;color:#a1a1aa;margin-bottom:6px;">
                Chọn nhanh (từ ảnh đang xem #${curIdx + 1}):
              </div>
              <div class="ma-quick-row">
                ${[10, 20, 30, 50]
                  .map((n) => `<button class="ma-btn bq-btn" data-n="${n}">+${n} trang</button>`)
                  .join('')}
                <button class="ma-btn saved" id="bqAll">Hết cả trang (${total} ảnh)</button>
              </div>
            </div>

            <div class="ma-box">
              <div style="font-size:11px;color:#a1a1aa;">Hoặc nhập chính xác phạm vi:</div>
              <div style="display:flex;align-items:center;gap:8px;">
                <label style="flex:1;font-size:11px;color:#a1a1aa;">
                  Từ trang
                  <input type="number" id="bFrom" class="ma-input" min="1" max="${Math.max(1, total)}" value="${s}" style="margin-top:3px;text-align:center;font-weight:700;" />
                </label>
                <span style="margin-top:16px;font-weight:700;color:#71717a;">→</span>
                <label style="flex:1;font-size:11px;color:#a1a1aa;">
                  Đến trang
                  <input type="number" id="bTo" class="ma-input" min="1" max="${Math.max(1, total)}" value="${e}" style="margin-top:3px;text-align:center;font-weight:700;" />
                </label>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:11px;padding-top:6px;border-top:1px solid #27272a;">
                <span style="color:#a1a1aa;">Phạm vi: <b style="color:#fff;">${rangeCount}</b> ảnh</span>
                <span style="color:#34d399;">Sẽ dịch mới: <b>${toRunCount}</b> ảnh</span>
              </div>
            </div>

            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12px;">
              <input type="checkbox" id="bSkip" ${batchSkipCached ? 'checked' : ''} style="accent-color:#10b981;" />
              Bỏ qua ảnh đã có bản dịch lưu sẵn (${cachedCount} ảnh)
            </label>

            <div style="display:flex;align-items:center;justify-content:space-between;">
              <span style="font-size:11.5px;color:#a1a1aa;">Tốc độ song song:</span>
              <div class="ma-pill-group">
                ${[1, 2, 3]
                  .map(
                    (c) =>
                      `<button class="ma-pill bc-btn ${batchConcurrency === c ? 'on' : ''}" data-c="${c}">${c} ảnh/lượt</button>`
                  )
                  .join('')}
              </div>
            </div>
          </div>

          <div class="ma-mfoot">
            <button class="ma-btn" id="batchCancel">Hủy</button>
            <button class="ma-btn primary" id="batchGo" ${toRunCount <= 0 ? 'disabled' : ''}>
              ▶ Bắt đầu dịch (${toRunCount} ảnh)
            </button>
          </div>
        </div>
      </div>
    `;

    const close = () => {
      batchModalOpen = false;
      renderBatchModal(false);
    };

    modalEl.querySelector('#batchBg').onclick = (ev) => {
      if (ev.target.id === 'batchBg') close();
    };
    modalEl.querySelector('#batchClose').onclick = close;
    modalEl.querySelector('#batchCancel').onclick = close;

    modalEl.querySelectorAll('.bq-btn').forEach((btn) => {
      btn.onclick = () => {
        const n = Number(btn.getAttribute('data-n'));
        batchFrom = Math.min(Math.max(1, total), curIdx + 1);
        batchTo = Math.min(Math.max(1, total), batchFrom + n - 1);
        renderBatchModal(false);
      };
    });

    modalEl.querySelector('#bqAll').onclick = () => {
      batchFrom = 1;
      batchTo = Math.max(1, total);
      renderBatchModal(false);
    };

    modalEl.querySelector('#bFrom').onchange = (ev) => {
      batchFrom = Number(ev.target.value) || 1;
      renderBatchModal(false);
    };
    modalEl.querySelector('#bTo').onchange = (ev) => {
      batchTo = Number(ev.target.value) || total;
      renderBatchModal(false);
    };
    modalEl.querySelector('#bSkip').onchange = (ev) => {
      batchSkipCached = ev.target.checked;
      renderBatchModal(false);
    };
    modalEl.querySelectorAll('.bc-btn').forEach((btn) => {
      btn.onclick = () => {
        batchConcurrency = Number(btn.getAttribute('data-c')) || 2;
        renderBatchModal(false);
      };
    });

    modalEl.querySelector('#batchGo').onclick = () => {
      if (toRunCount <= 0) return;
      close();
      void runBatchTranslateRange(s - 1, e - 1, batchSkipCached, batchConcurrency);
    };
  }

  /* ================= Cửa sổ Quét Ngữ Cảnh ================= */
  async function runContextScan(fromIdx, toIdx) {
    if (contextScanning) return;
    const slice = orderedImages.slice(fromIdx, toIdx + 1);
    if (slice.length === 0) return;

    contextScanning = true;
    renderContextModal('Đang đọc & phân tích cốt truyện, nhân vật...');

    try {
      let running = storyContext;
      const BATCH = 8;
      for (let i = 0; i < slice.length; i += BATCH) {
        const batchImgs = slice.slice(i, i + BATCH).map((img) => {
          const local = tryLocalCompress(img, 768, 0.65);
          return { imageDataUrl: local, imageUrl: local ? null : img.currentSrc || img.src };
        });

        renderContextModal(
          `Đang quét ảnh ${fromIdx + i + 1} - ${fromIdx + Math.min(slice.length, i + BATCH)}...`
        );
        const res = await sendBg({
          type: 'SCAN_CONTEXT_BATCH',
          images: batchImgs,
          existingContext: running,
        });
        if (!res?.ok) throw new Error(res?.error || 'Lỗi quét ngữ cảnh');
        if (res.switchedNotice) setHudStatus(res.switchedNotice);
        running = res.context;
      }

      storyContext = running;
      contextSaved = false;
      contextTab = 'overview';
      contextScanning = false;
      renderHud();
      renderContextModal('✓ Quét xong! (Đang lưu tạm — bấm "Lưu vĩnh viễn" nếu muốn giữ lại)');
    } catch (err) {
      contextScanning = false;
      renderContextModal(`Lỗi: ${err.message || err}`);
    }
  }

  function renderContextModal(statusNote = '') {
    if (!modalEl) return;
    if (!contextModalOpen) {
      modalEl.innerHTML = '';
      return;
    }

    const total = orderedImages.length;
    const badgeHtml = storyContext
      ? contextSaved
        ? `<span style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.2);color:#6ee7b7;">✓ Đã lưu vĩnh viễn</span>`
        : `<span style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(245,158,11,0.2);color:#fcd34d;">⏱ Đang lưu tạm (thoát sẽ xóa)</span>`
      : '';

    let bodyHtml = '';
    if (!storyContext) {
      bodyHtml = `<div style="text-align:center;padding:30px 10px;color:#a1a1aa;">
        Chưa có ngữ cảnh cho bộ truyện trên trang web này.<br/>Bấm <b>Quét ngữ cảnh</b> ở trên để AI tự đọc và gán xưng hô chuẩn truyện Nhật!
      </div>`;
    } else if (contextTab === 'overview') {
      const charsHtml = (storyContext.characters || [])
        .map(
          (c) =>
            `<div class="ma-box">
              <div style="font-weight:700;color:#e0f2fe;">${escapeHtml(c.name)} <span style="color:#fcd34d;font-weight:500;">(${escapeHtml(c.gender)})</span></div>
              <div style="color:#a1a1aa;font-size:11.5px;">${escapeHtml(c.role)}</div>
            </div>`
        )
        .join('');

      bodyHtml = `
        <div>
          <div style="font-size:11px;font-weight:700;color:#38bdf8;margin-bottom:4px;">TÓM TẮT CỐT TRUYỆN</div>
          <textarea id="ctxSummary" class="ma-textarea" rows="3">${escapeHtml(storyContext.summary)}</textarea>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;color:#38bdf8;margin-bottom:6px;">NHÂN VẬT (${(storyContext.characters || []).length})</div>
          <div class="ma-grid2">${charsHtml || '<span style="color:#71717a;">Chưa rõ nhân vật</span>'}</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;color:#38bdf8;margin-bottom:4px;">TIẾN TRIỂN MỐI QUAN HỆ</div>
          <textarea id="ctxProg" class="ma-textarea" rows="3">${escapeHtml(storyContext.progressionSummary)}</textarea>
        </div>
      `;
    } else {
      const relsHtml = (storyContext.relationships || [])
        .map((r, i) => {
          const presetOpts = presets
            .map((p) => `<option value="${p.id}" ${p.id === r.presetId ? 'selected' : ''}>${escapeHtml(p.label)}</option>`)
            .join('');
          return `
            <div class="ma-box" data-rel-idx="${i}">
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                <input class="ma-input rel-a" style="width:120px;font-weight:700;color:#7dd3fc;" value="${escapeHtml(r.charA)}" />
                <span>↔</span>
                <input class="ma-input rel-b" style="width:120px;font-weight:700;color:#6ee7b7;" value="${escapeHtml(r.charB)}" />
                <select class="ma-input rel-preset" style="flex:1;color:#fde68a;">${presetOpts}</select>
                <button class="ma-btn danger rel-del" style="padding:4px 7px;">✕</button>
              </div>
              <div class="ma-grid4">
                <label style="font-size:10px;color:#a1a1aa;">A xưng<input class="ma-input rel-as" value="${escapeHtml(r.aSelf)}" /></label>
                <label style="font-size:10px;color:#a1a1aa;">A gọi B<input class="ma-input rel-ab" value="${escapeHtml(r.aCallsB)}" /></label>
                <label style="font-size:10px;color:#a1a1aa;">B xưng<input class="ma-input rel-bs" value="${escapeHtml(r.bSelf)}" /></label>
                <label style="font-size:10px;color:#a1a1aa;">B gọi A<input class="ma-input rel-ba" value="${escapeHtml(r.bCallsA)}" /></label>
              </div>
            </div>
          `;
        })
        .join('');

      bodyHtml = `
        <div class="ma-box" style="border-color:rgba(245,158,11,0.35);">
          <div style="font-size:11px;font-weight:700;color:#fcd34d;">QUY TẮC XƯNG HÔ &amp; DÙNG TỪ</div>
          <textarea id="ctxRules" class="ma-textarea" rows="2">${escapeHtml(storyContext.customRules)}</textarea>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span style="font-size:11px;font-weight:700;color:#fcd34d;">MỐI QUAN HỆ &amp; XƯNG HÔ (${(storyContext.relationships || []).length})</span>
          <button id="btnAddRel" class="ma-btn">+ Thêm cặp</button>
        </div>
        ${relsHtml || '<div style="color:#71717a;">Chưa có cặp quan hệ.</div>'}
      `;
    }

    modalEl.innerHTML = `
      <div class="ma-modal-bg" id="ctxBackdrop">
        <div class="ma-modal">
          <div class="ma-mhead">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <b style="font-size:14px;">📖 Ngữ cảnh bộ truyện</b>
              ${badgeHtml}
            </div>
            <button class="ma-btn" id="ctxClose">✕</button>
          </div>

          <div style="padding:10px 16px;background:#0f0f13;border-bottom:1px solid #27272a;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:11.5px;color:#a1a1aa;">Quét ảnh trên trang này: từ</span>
            <input type="number" id="scanFrom" class="ma-input" style="width:62px;" min="1" max="${Math.max(1, total)}" value="1" />
            <span>→</span>
            <input type="number" id="scanTo" class="ma-input" style="width:62px;" min="1" max="${Math.max(1, total)}" value="${Math.max(1, Math.min(20, total))}" />
            <button id="btnRunScan" class="ma-btn primary" ${contextScanning || total === 0 ? 'disabled' : ''}>
              ${contextScanning ? '⏳ Đang quét...' : '✨ Quét ngữ cảnh'}
            </button>
            ${statusNote ? `<span style="font-size:11px;color:#34d399;width:100%;">${escapeHtml(statusNote)}</span>` : ''}
          </div>

          <div class="ma-mtabs">
            <button class="ma-mtab ${contextTab === 'overview' ? 'on' : ''}" data-tab="overview">Tổng quan (Cốt truyện • Nhân vật • Tiến triển)</button>
            <button class="ma-mtab ${contextTab === 'details' ? 'on' : ''}" data-tab="details">Chi tiết (Quan hệ • Xưng hô • Dùng từ)</button>
          </div>

          <div class="ma-mbody">${bodyHtml}</div>

          <div class="ma-mfoot">
            <div>
              ${storyContext ? `<button id="btnDelCtx" class="ma-btn danger">🗑 Xóa ngữ cảnh</button>` : ''}
            </div>
            <div style="display:flex;gap:8px;">
              ${storyContext ? `<button id="btnSaveCtx" class="ma-btn saved">💾 Lưu vĩnh viễn cho truyện này</button>` : ''}
              <button id="ctxDone" class="ma-btn">Đóng</button>
            </div>
          </div>
        </div>
      </div>
    `;

    modalEl.querySelector('#ctxBackdrop').onclick = (e) => {
      if (e.target.id === 'ctxBackdrop') {
        contextModalOpen = false;
        renderContextModal();
      }
    };
    modalEl.querySelector('#ctxClose').onclick = modalEl.querySelector('#ctxDone').onclick = () => {
      contextModalOpen = false;
      renderContextModal();
    };

    modalEl.querySelectorAll('.ma-mtab').forEach((t) => {
      t.onclick = () => {
        contextTab = t.getAttribute('data-tab');
        renderContextModal();
      };
    });

    modalEl.querySelector('#btnRunScan').onclick = () => {
      const f = Math.max(0, (parseInt(modalEl.querySelector('#scanFrom').value, 10) || 1) - 1);
      const t = Math.min(total - 1, (parseInt(modalEl.querySelector('#scanTo').value, 10) || total) - 1);
      void runContextScan(f, Math.max(f, t));
    };

    const sumEl = modalEl.querySelector('#ctxSummary');
    if (sumEl) sumEl.oninput = (e) => { storyContext.summary = e.target.value; contextSaved = false; };
    const progEl = modalEl.querySelector('#ctxProg');
    if (progEl) progEl.oninput = (e) => { storyContext.progressionSummary = e.target.value; contextSaved = false; };
    const rulesEl = modalEl.querySelector('#ctxRules');
    if (rulesEl) rulesEl.oninput = (e) => { storyContext.customRules = e.target.value; contextSaved = false; };

    const addRelBtn = modalEl.querySelector('#btnAddRel');
    if (addRelBtn) {
      addRelBtn.onclick = () => {
        const p = presets[1] || presets[0];
        storyContext.relationships.push({
          id: `r-${Date.now()}`,
          charA: 'Nhân vật A',
          charB: 'Nhân vật B',
          presetId: p.id,
          aSelf: p.aSelf,
          aCallsB: p.aCallsB,
          bSelf: p.bSelf,
          bCallsA: p.bCallsA,
          tone: p.tone,
          progression: '',
        });
        contextSaved = false;
        renderContextModal();
      };
    }

    modalEl.querySelectorAll('[data-rel-idx]').forEach((box) => {
      const idx = Number(box.getAttribute('data-rel-idx'));
      const r = storyContext.relationships[idx];
      box.querySelector('.rel-a').oninput = (e) => { r.charA = e.target.value; contextSaved = false; };
      box.querySelector('.rel-b').oninput = (e) => { r.charB = e.target.value; contextSaved = false; };
      box.querySelector('.rel-as').oninput = (e) => { r.aSelf = e.target.value; contextSaved = false; };
      box.querySelector('.rel-ab').oninput = (e) => { r.aCallsB = e.target.value; contextSaved = false; };
      box.querySelector('.rel-bs').oninput = (e) => { r.bSelf = e.target.value; contextSaved = false; };
      box.querySelector('.rel-ba').oninput = (e) => { r.bCallsA = e.target.value; contextSaved = false; };
      box.querySelector('.rel-preset').onchange = (e) => {
        const p = presets.find((x) => x.id === e.target.value);
        if (p) {
          r.presetId = p.id;
          r.aSelf = p.aSelf;
          r.aCallsB = p.aCallsB;
          r.bSelf = p.bSelf;
          r.bCallsA = p.bCallsA;
          r.tone = p.tone;
          contextSaved = false;
          renderContextModal();
        }
      };
      box.querySelector('.rel-del').onclick = () => {
        storyContext.relationships.splice(idx, 1);
        contextSaved = false;
        renderContextModal();
      };
    });

    const saveBtn = modalEl.querySelector('#btnSaveCtx');
    if (saveBtn) {
      saveBtn.onclick = async () => {
        await sendBg({ type: 'SAVE_CONTEXT_CACHE', contextKey: getSeriesKey(), context: storyContext });
        contextSaved = true;
        renderHud();
        renderContextModal('✓ Đã lưu vĩnh viễn ngữ cảnh cho bộ truyện này!');
      };
    }

    const delBtn = modalEl.querySelector('#btnDelCtx');
    if (delBtn) {
      delBtn.onclick = async () => {
        await sendBg({ type: 'DELETE_CONTEXT_CACHE', contextKey: getSeriesKey() });
        storyContext = null;
        contextSaved = false;
        renderHud();
        renderContextModal();
      };
    }
  }

  function renderAll() {
    renderOverlays();
    renderHud();
  }

  let rafId = null;
  function scheduleReposition() {
    if (!isActive || rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      renderOverlays();
    });
  }

  let domObs = null;
  let scanDebounce = null;

  async function activate() {
    if (isActive) return;
    const initRes = await sendBg({ type: 'GET_INIT_DATA' });
    if (initRes?.ok) {
      settings = initRes.settings || {};
      genres = initRes.genres || [];
      presets = initRes.presets || [];
    }

    isActive = true;
    ensureShadowHost();
    await scanImagesAndRestoreCache();

    domObs = new MutationObserver(() => {
      clearTimeout(scanDebounce);
      scanDebounce = setTimeout(() => void scanImagesAndRestoreCache(), 500);
    });
    domObs.observe(document.body, { childList: true, subtree: true });

    window.addEventListener('resize', scheduleReposition);
    window.addEventListener('scroll', scheduleReposition, { passive: true });
  }

  function deactivate() {
    isActive = false;
    batchStop = true;
    contextModalOpen = false;
    batchModalOpen = false;
    selectedBlockKey = null;
    if (domObs) domObs.disconnect();
    if (autoScrollObs) autoScrollObs.disconnect();
    window.removeEventListener('resize', scheduleReposition);
    window.removeEventListener('scroll', scheduleReposition);
    renderAll();
    if (modalEl) modalEl.innerHTML = '';
  }

  document.addEventListener('click', (e) => {
    if (!isActive || !selectedBlockKey) return;
    const path = e.composedPath ? e.composedPath() : [];
    if (hostEl && path.includes(hostEl)) return;
    selectedBlockKey = null;
    renderOverlays();
  });

  document.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'm' || e.key === 'M')) {
      e.preventDefault();
      if (isActive) deactivate();
      else void activate();
    } else if (e.key === 'Escape' && selectedBlockKey) {
      selectedBlockKey = null;
      renderOverlays();
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'TOGGLE_HUD') {
      if (isActive) deactivate();
      else void activate();
    } else if (msg?.type === 'ACTIVATE_HUD') {
      void activate();
    } else if (msg?.type === 'SETTINGS_UPDATED' && msg.settings) {
      settings = { ...settings, ...msg.settings };
      setupAutoScrollObserver();
      if (isActive) renderAll();
    }
  });

  void (async () => {
    const res = await sendBg({ type: 'GET_INIT_DATA' });
    if (res?.ok && Array.isArray(res.autoDomains) && res.autoDomains.includes(location.hostname)) {
      await activate();
    }
  })();
})();
