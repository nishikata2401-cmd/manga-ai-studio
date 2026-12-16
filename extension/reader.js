import { extractChapters, loadLocalMangaFiles } from './zipReader.js';

const ITEM_H = 276;
const THEMES = [
  { label: 'Đen tuyền', bg: '#09090b' },
  { label: 'Xám than', bg: '#18181b' },
  { label: 'Xanh đêm', bg: '#0f172a' },
  { label: 'Xám dịu', bg: '#27272a' },
  { label: 'Nâu giấy', bg: '#261e17' },
  { label: 'Xanh rêu', bg: '#101d18' },
  { label: 'Tím than', bg: '#1a1324' },
  { label: 'Sáng', bg: '#e4e4e7' },
];

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

let bookKey = '';
let bookTitle = '';
let pages = [];
let chapters = [];
let activeIndex = 0;
let sbTab = 'pages'; // 'pages' | 'chapters'
let layoutMode = 'scroll'; // 'scroll' | 'single'
let zoom = 1;
let readerBg = localStorage.getItem('mangaai_cbz_bg') || '#09090b';

let isHoverSidebar = false;
let ignoreObsUntil = 0;
let loadObs = null;
let activeObs = null;

function applyBgColor(color) {
  readerBg = color;
  localStorage.setItem('mangaai_cbz_bg', color);
  document.documentElement.style.backgroundColor = color;
  document.body.style.backgroundColor = color;
  $('stage').style.backgroundColor = color;
}

function getPageWidthPx() {
  return Math.max(340, Math.round(680 * zoom));
}

function updateHeaderControls() {
  $('sbTotal').textContent = `Trang (${pages.length})`;
  $('sbTabs').style.display = chapters.length > 1 ? 'grid' : 'none';
  $('tabChapters').textContent = `Chương (${chapters.length})`;
  $('tabPages').className = `sb-tab ${sbTab === 'pages' ? 'on' : ''}`;
  $('tabChapters').className = `sb-tab ${sbTab === 'chapters' ? 'on-ch' : ''}`;
  $('jumpForm').style.display = pages.length > 1 ? 'flex' : 'none';
  $('inpJump').max = String(Math.max(1, pages.length));
  $('inpJump').placeholder = `1 - ${pages.length}`;

  $('lblPagePos').textContent = pages.length ? `${activeIndex + 1} / ${pages.length}` : '0 / 0';
  $('btnPrevPage').disabled = activeIndex <= 0;
  $('btnNextPage').disabled = activeIndex >= pages.length - 1;
}

function renderSidebarVirtual() {
  updateHeaderControls();
  const sc = $('sbScroll');
  if (!pages.length) {
    sc.innerHTML = '<div style="text-align:center;color:#71717a;font-size:11.5px;padding:30px 8px;">Mở file .CBZ hoặc ảnh để bắt đầu</div>';
    return;
  }

  const totalItems = sbTab === 'chapters' ? chapters.length : pages.length;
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
  holder.style.height = `${totalItems * ITEM_H}px`;
  holder.innerHTML = '';

  for (let i = start; i <= end; i++) {
    const wrap = document.createElement('div');
    wrap.style.cssText = `position:absolute;top:${i * ITEM_H}px;left:0;right:0;height:${ITEM_H}px;`;

    if (sbTab === 'pages') {
      const p = pages[i];
      const short = p.name.split('/').pop() || p.name;
      const btn = document.createElement('button');
      btn.className = `thumb-card ${i === activeIndex ? 'active' : ''}`;
      btn.innerHTML = `
        <div class="thumb-img-box">
          <img alt="" loading="lazy" />
          <span class="t-tag tl">#${p.index + 1}</span>
          ${p.chapterName && p.chapterName !== 'Mặc định' && p.chapterName !== 'Ảnh rời' ? `<span class="t-tag bl">${esc(p.chapterName)}</span>` : ''}
        </div>
        <div class="thumb-name" title="${esc(p.name)}">${esc(short)}</div>`;
      void p.getThumbUrl().then((u) => {
        const im = btn.querySelector('img');
        if (im) im.src = u;
      });
      btn.onclick = () => jumpToPage(p.index);
      wrap.appendChild(btn);
    } else {
      const ch = chapters[i];
      const fp = pages[ch.startIndex];
      const isCur = activeIndex >= ch.startIndex && activeIndex <= ch.endIndex;
      const btn = document.createElement('button');
      btn.className = `thumb-card ${isCur ? 'active-ch' : ''}`;
      btn.innerHTML = `
        <div class="thumb-img-box">
          <img alt="" loading="lazy" />
          <span class="t-tag tl" style="color:#fcd34d;">Ch.${i + 1}</span>
          <span class="t-tag tr">Tr.${ch.startIndex + 1}-${ch.endIndex + 1}</span>
        </div>
        <div style="width:100%;">
          <div class="thumb-name" title="${esc(ch.name)}">${esc(ch.name)}</div>
          <div style="display:flex;justify-content:space-between;font-size:10px;color:#71717a;">
            <span>${ch.count} trang</span><span>Đầu #${ch.startIndex + 1}</span>
          </div>
        </div>`;
      void fp.getThumbUrl().then((u) => {
        const im = btn.querySelector('img');
        if (im) im.src = u;
      });
      btn.onclick = () => jumpToPage(ch.startIndex);
      wrap.appendChild(btn);
    }
    holder.appendChild(wrap);
  }
}

function rebuildPages() {
  if (loadObs) loadObs.disconnect();
  if (activeObs) activeObs.disconnect();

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

  const pageW = getPageWidthPx();
  const estH = Math.round(pageW * 1.42);

  loadObs = new IntersectionObserver(
    (entries) => {
      entries.forEach((en) => {
        const idx = Number(en.target.dataset.idx);
        const p = pages[idx];
        const img = en.target.querySelector('img.manga-page-img');
        if (!p || !img) return;
        if (en.isIntersecting) {
          if (!img.dataset.loaded) {
            img.dataset.loaded = '1';
            void p.getImageUrl().then((u) => {
              img.src = u;
            });
          }
        } else if (layoutMode === 'scroll' && img.dataset.loaded) {
          // Giữ lại chiều cao đã đo để thanh cuộn không giật khi giải phóng ảnh xa
          if (img.offsetHeight > 100) {
            en.target.querySelector('.page-frame').style.minHeight = `${img.offsetHeight}px`;
          }
          delete img.dataset.loaded;
          img.removeAttribute('src');
        }
      });
    },
    { root: null, rootMargin: '1600px 0px 1600px 0px' }
  );

  activeObs = new IntersectionObserver(
    (entries) => {
      if (performance.now() < ignoreObsUntil) return;
      entries.forEach((en) => {
        if (en.isIntersecting) {
          activeIndex = Number(en.target.dataset.idx);
          updateHeaderControls();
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
    { root: null, rootMargin: '-40% 0px -45% 0px' }
  );

  const list = layoutMode === 'scroll' ? pages : pages[activeIndex] ? [pages[activeIndex]] : [];
  list.forEach((p) => {
    const slot = document.createElement('div');
    slot.className = 'page-slot';
    slot.dataset.idx = String(p.index);

    const short = p.name.split('/').pop() || p.name;
    const label = document.createElement('div');
    label.className = 'page-label';
    label.innerHTML = `<span style="padding:2px 7px;border-radius:5px;background:#18181b;border:1px solid #27272a;color:#e4e4e7;font-weight:700;">Trang #${p.index + 1}</span><span>${esc(short)}</span>`;

    const frame = document.createElement('div');
    frame.className = 'page-frame';
    frame.style.width = `${pageW}px`;
    frame.style.minHeight = `${estH}px`;

    const img = document.createElement('img');
    img.className = 'manga-page-img';
    img.alt = short;
    img.setAttribute('data-mangaai-key', `${bookKey}::${p.name}`);
    img.onload = () => {
      frame.style.minHeight = 'auto';
      // Báo cho content.js định vị lại thẻ dịch nếu chiều cao ảnh vừa thay đổi
      window.dispatchEvent(new Event('resize'));
    };

    frame.appendChild(img);
    slot.append(label, frame);
    col.appendChild(slot);

    if (layoutMode === 'scroll') {
      loadObs.observe(slot);
      activeObs.observe(slot);
    } else {
      img.dataset.loaded = '1';
      void p.getImageUrl().then((u) => {
        img.src = u;
      });
    }
  });
}

function jumpToPage(idx) {
  if (!pages.length) return;
  activeIndex = Math.max(0, Math.min(pages.length - 1, idx));
  updateHeaderControls();
  renderSidebarVirtual();

  if (layoutMode === 'single') {
    rebuildPages();
    window.scrollTo({ top: 0, behavior: 'auto' });
    return;
  }

  ignoreObsUntil = performance.now() + 500;
  const doJump = () => {
    const target = document.querySelector(`.page-slot[data-idx="${activeIndex}"]`);
    if (!target) return;
    const top = window.scrollY + target.getBoundingClientRect().top - 62;
    window.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
  };
  doJump();
  requestAnimationFrame(doJump);
}

/** Tự động kích hoạt công cụ Extension (nút chibi + dấu ••• + kéo khung + vẽ vùng) ngay khi mở CBZ! */
function ensureExtensionHudActive() {
  if (!document.getElementById('mangaai-ext-host')) {
    document.dispatchEvent(new KeyboardEvent('keydown', { altKey: true, key: 'm', bubbles: true }));
  }
}

async function openFiles(fileList) {
  if (!fileList?.length) return;
  $('statusPill').textContent = 'Đang đọc file CBZ...';
  try {
    const loaded = await loadLocalMangaFiles(fileList);
    if (!loaded.pages.length) {
      throw new Error('Không tìm thấy ảnh truyện nào bên trong file này.');
    }

    bookKey = loaded.bookKey;
    bookTitle = loaded.bookTitle;
    pages = loaded.pages;
    chapters = extractChapters(pages);
    activeIndex = 0;
    sbTab = 'pages';

    document.title = `${bookTitle} — MangaAI CBZ`;
    $('statusPill').textContent = `${bookTitle} (${pages.length} trang${chapters.length > 1 ? ` • ${chapters.length} chương` : ''})`;

    rebuildPages();
    renderSidebarVirtual();
    window.scrollTo({ top: 0, behavior: 'auto' });

    // Tự động bật nút chibi Extension ngay sau khi hiển thị trang CBZ!
    setTimeout(ensureExtensionHudActive, 200);
  } catch (err) {
    const msg = err?.message || String(err);
    $('statusPill').textContent = `⚠ ${msg}`;
    alert(`Không thể mở file:\n${msg}`);
  }
}

function renderThemeBar() {
  const bar = $('themeBar');
  bar.innerHTML = '<span style="color:#a1a1aa;font-weight:700;margin-right:4px;">Màu nền:</span>';
  THEMES.forEach((t) => {
    const b = document.createElement('button');
    b.className = `btn ${readerBg === t.bg ? 'primary' : ''}`;
    b.style.cssText = 'padding:4px 9px;border-radius:999px;font-size:11px;';
    b.innerHTML = `<span class="swatch" style="background:${t.bg};"></span> ${t.label}`;
    b.onclick = () => {
      applyBgColor(t.bg);
      renderThemeBar();
    };
    bar.appendChild(b);
  });

  const lbl = document.createElement('label');
  lbl.className = 'btn';
  lbl.style.cssText = 'padding:3px 9px;border-radius:999px;font-size:11px;cursor:pointer;';
  lbl.innerHTML = `<input type="color" value="${readerBg}" style="width:16px;height:16px;border:none;background:transparent;cursor:pointer;" /> Tự chọn`;
  lbl.querySelector('input').oninput = (e) => applyBgColor(e.target.value);
  bar.appendChild(lbl);
}

function init() {
  applyBgColor(readerBg);
  renderThemeBar();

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

  $('btnToggleSidebar').onclick = () => {
    $('sidebar').classList.toggle('hidden');
    $('stage').classList.toggle('full');
    window.dispatchEvent(new Event('resize'));
  };

  $('btnTheme').onclick = () => $('themeBar').classList.toggle('hidden');

  $('btnLayout').onclick = () => {
    layoutMode = layoutMode === 'scroll' ? 'single' : 'scroll';
    $('btnLayout').textContent = layoutMode === 'scroll' ? '↕ Dọc' : '📄 Trang';
    rebuildPages();
    if (layoutMode === 'scroll') jumpToPage(activeIndex);
  };

  const setZoom = (nextZ) => {
    zoom = Math.max(0.5, Math.min(2.0, Number(nextZ.toFixed(2))));
    $('lblZoom').textContent = `${Math.round(zoom * 100)}%`;
    rebuildPages();
    if (layoutMode === 'scroll') jumpToPage(activeIndex);
    window.dispatchEvent(new Event('resize'));
  };
  $('btnZoomOut').onclick = () => setZoom(zoom - 0.1);
  $('btnZoomIn').onclick = () => setZoom(zoom + 0.1);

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

  document.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)) return;
    if (e.code === 'ArrowRight' && pages.length) jumpToPage(Math.min(pages.length - 1, activeIndex + 1));
    else if (e.code === 'ArrowLeft' && pages.length) jumpToPage(Math.max(0, activeIndex - 1));
  });
}

init();
