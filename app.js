(() => {
  // =========================================================================
  // 0. 通用工具 + Toast + 对比弹窗 + 离线 ZIP + 离线 PDF + 窗口导航 + 心跳
  // =========================================================================
  let activeTab = 'compress';
  let sharedSealDataUrl = '';
  let sharedSealImg = null;
  let onWatermarkImportSeal = null;
  let onCertRefresh = null;

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2400);
  }

  function formatBytes(b) {
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function fmtDur(sec) {
    if (!sec || sec <= 0) return '未知时长';
    const m = Math.floor(sec / 60);
    const s = Math.round(sec % 60);
    return m > 0 ? `${m}分${s}秒` : `${s}秒`;
  }

  function stripExt(n) {
    const i = n.lastIndexOf('.');
    return i > 0 ? n.slice(0, i) : n;
  }

  function getExt(n) {
    const i = n.lastIndexOf('.');
    return i > 0 ? n.slice(i + 1).toLowerCase() : 'bin';
  }

  function mimeToExt(mime) {
    if (mime === 'image/webp') return '.webp';
    if (mime === 'image/png') return '.png';
    return '.jpg';
  }

  function timestampStr() {
    const d = new Date();
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({ img, url, w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片解析失败')); };
      img.src = url;
    });
  }

  function loadImageFromUrl(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
  }

  function canvasToBlob(canvas, mime = 'image/jpeg', q = 0.92) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('画布导出失败'))),
        mime,
        mime === 'image/png' ? undefined : q
      );
    });
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function bindDropzone(dropEl, inputEl, onFiles) {
    dropEl.addEventListener('click', () => inputEl.click());
    inputEl.addEventListener('change', () => {
      if (inputEl.files.length) { onFiles(Array.from(inputEl.files)); inputEl.value = ''; }
    });
    ['dragenter', 'dragover'].forEach((ev) => dropEl.addEventListener(ev, (e) => { e.preventDefault(); dropEl.classList.add('dragover'); }));
    ['dragleave', 'drop'].forEach((ev) => dropEl.addEventListener(ev, (e) => { e.preventDefault(); dropEl.classList.remove('dragover'); }));
    dropEl.addEventListener('drop', (e) => {
      if (e.dataTransfer.files && e.dataTransfer.files.length) onFiles(Array.from(e.dataTransfer.files));
    });
  }

  // 原生离线 UTF-8 ZIP 打包器
  const crcTable = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  async function makeZip(entries) {
    const enc = new TextEncoder();
    const locals = [], centrals = [];
    let offset = 0;
    const used = new Set();
    for (const e of entries) {
      let name = e.name;
      if (used.has(name)) {
        const base = stripExt(name), ext = name.slice(base.length);
        let k = 2; while (used.has(`${base}_${k}${ext}`)) k++;
        name = `${base}_${k}${ext}`;
      }
      used.add(name);
      const nb = enc.encode(name);
      const db = new Uint8Array(await e.blob.arrayBuffer());
      const crc = crc32(db), sz = db.length;

      const lh = new ArrayBuffer(30 + nb.length);
      const lv = new DataView(lh);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true);
      lv.setUint32(14, crc, true); lv.setUint32(18, sz, true); lv.setUint32(22, sz, true); lv.setUint16(26, nb.length, true);
      new Uint8Array(lh, 30).set(nb);
      locals.push(new Uint8Array(lh), db);

      const ch = new ArrayBuffer(46 + nb.length);
      const cv = new DataView(ch);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
      cv.setUint32(16, crc, true); cv.setUint32(20, sz, true); cv.setUint32(24, sz, true); cv.setUint16(28, nb.length, true);
      cv.setUint32(42, offset, true);
      new Uint8Array(ch, 46).set(nb);
      centrals.push(new Uint8Array(ch));
      offset += 30 + nb.length + sz;
    }
    const cSize = centrals.reduce((s, p) => s + p.length, 0);
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cSize, true); ev.setUint32(16, offset, true);
    return new Blob([...locals, ...centrals, new Uint8Array(eocd)], { type: 'application/zip' });
  }

  // 原生离线 PDF 1.4 合成器
  function buildPdfFromJpegs(pages) {
    const enc = new TextEncoder();
    const chunks = [];
    let pos = 0;
    const offsets = [0];
    const pushStr = (s) => { const b = enc.encode(s); chunks.push(b); pos += b.length; };
    const pushBytes = (u8) => { chunks.push(u8); pos += u8.length; };

    pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    const n = pages.length;
    const pageIds = Array.from({ length: n }, (_, i) => 3 + i * 3);

    offsets[1] = pos; pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offsets[2] = pos; pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => id + ' 0 R').join(' ')}] /Count ${n} >>\nendobj\n`);

    for (let i = 0; i < n; i++) {
      const p = pages[i], pId = 3 + i * 3, cId = 4 + i * 3, xId = 5 + i * 3;
      offsets[pId] = pos;
      pushStr(`${pId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.pageW.toFixed(2)} ${p.pageH.toFixed(2)}] /Resources << /XObject << /Im0 ${xId} 0 R >> >> /Contents ${cId} 0 R >>\nendobj\n`);
      const st = `q\n${p.drawW.toFixed(2)} 0 0 ${p.drawH.toFixed(2)} ${p.drawX.toFixed(2)} ${p.drawY.toFixed(2)} cm\n/Im0 Do\nQ\n`;
      offsets[cId] = pos;
      pushStr(`${cId} 0 obj\n<< /Length ${st.length} >>\nstream\n${st}endstream\nendobj\n`);
      offsets[xId] = pos;
      pushStr(`${xId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.imgW} /Height ${p.imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>\nstream\n`);
      pushBytes(p.jpegBytes);
      pushStr('\nendstream\nendobj\n');
    }
    const xrefPos = pos, total = 2 + n * 3 + 1;
    pushStr(`xref\n0 ${total}\n0000000000 65535 f \n`);
    for (let i = 1; i < total; i++) pushStr(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
    pushStr(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);
    return new Blob(chunks, { type: 'application/pdf' });
  }

  // 对比弹窗
  const compareModal = document.getElementById('compareModal');
  function openCompare(title, origUrl, origInfo, compUrl, compInfo) {
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalOrigInfo').textContent = origInfo;
    document.getElementById('modalCompInfo').textContent = compInfo;
    document.getElementById('modalOrigImg').src = origUrl;
    document.getElementById('modalCompImg').src = compUrl;
    compareModal.classList.add('open');
  }
  document.getElementById('modalClose').addEventListener('click', () => compareModal.classList.remove('open'));
  compareModal.addEventListener('click', (e) => { if (e.target === compareModal) compareModal.classList.remove('open'); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') compareModal.classList.remove('open'); });

  // 左侧导航切换 + v3.1 真正 iOS 级实时跟手拖拽排序 & 一键置顶 + 永久本地保存
  const sideNavEl = document.getElementById('sideNav');
  const navSearchEl = document.getElementById('navSearch');
  const btnResetNavEl = document.getElementById('btnResetNav');

  // 从初始 HTML 提取全部 19 项功能元数据
  const defaultNavItems = [];
  (() => {
    let curGroup = '';
    for (const child of Array.from(sideNavEl.children)) {
      if (child.classList.contains('nav-group-title')) {
        curGroup = child.textContent.trim();
      } else if (child.classList.contains('nav-item')) {
        const icoEl = child.querySelector('.ico');
        const ico = icoEl ? icoEl.textContent : '';
        const clone = child.cloneNode(true);
        clone.querySelectorAll('.ico,.badge-new').forEach((n) => n.remove());
        const label = clone.textContent.trim();
        defaultNavItems.push({
          tab: child.dataset.tab,
          title: child.dataset.title || label,
          sub: child.dataset.sub || '',
          ico,
          label,
          group: curGroup
        });
      }
    }
  })();

  // 19 项功能全套统一 1.5px 东方极简线框 SVG 图标库（告别杂乱彩色 Emoji）
  const NAV_SVGS = {
    compress:       '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>',
    collage:        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/><line x1="12" y1="12" x2="21" y2="12"/></svg>',
    longimg:        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="6" y1="8" x2="18" y2="8"/><line x1="6" y1="16" x2="18" y2="16"/></svg>',
    crop:           '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/></svg>',
    watermark:      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 16l8-8"/><circle cx="16" cy="16" r="1.5"/></svg>',
    scan:           '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
    pdf:            '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
    rename:         '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="9" y1="14" x2="15" y2="14"/></svg>',
    copybook:       '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="1.5"/><line x1="12" y1="3" x2="12" y2="21" stroke-dasharray="2.5 2.5"/><line x1="3" y1="12" x2="21" y2="12" stroke-dasharray="2.5 2.5"/></svg>',
    seal:           '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="12 7.5 13.3 10.6 16.6 10.8 14 12.9 14.9 16.2 12 14.3 9.1 16.2 10 12.9 7.4 10.8 10.7 10.6 12 7.5"/></svg>',
    cert:           '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11"/></svg>',
    poster:         '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="11" x2="14" y2="11"/><rect x="13" y="15" width="4" height="4" rx="0.5"/></svg>',
    to_mp3:         '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    extract_mp3:    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>',
    to_mp4:         '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><polygon points="10 8.5 16 12 10 15.5 10 8.5"/></svg>',
    compress_video: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>',
    video_edit:     '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>',
    trim:           '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>',
    vframe:         '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="18" rx="2"/><line x1="7" y1="3" x2="7" y2="21"/><line x1="17" y1="3" x2="17" y2="21"/><line x1="2" y1="12" x2="22" y2="12"/></svg>'
  };
  const SVG_PIN = '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1V4H8v2a1 1 0 0 1 1 1z"/></svg>';
  const SVG_PIN_FILLED = '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1V4H8v2a1 1 0 0 1 1 1z"/></svg>';
  const SVG_GRIP = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="5" y1="7" x2="19" y2="7"/><line x1="5" y1="12" x2="19" y2="12"/><line x1="5" y1="17" x2="19" y2="17"/></svg>';

  const navMap = new Map(defaultNavItems.map((it) => [it.tab, it]));
  const defaultGroupNames = Array.from(new Set(defaultNavItems.map((it) => it.group)));
  function makeDefaultCustomGroups() {
    return defaultGroupNames.map((gName, idx) => ({
      id: 'cg_' + (idx + 1),
      name: gName.replace(/\s+/g, ''),
      items: defaultNavItems.filter((it) => it.group === gName).map((it) => it.tab)
    }));
  }

  let navPrefs = {
    pinned: [],
    order: [],
    groupOrders: {},
    customGroups: [],
    navMode: 'grouped',
    collapsed: [],
    compact: false,
    lastTab: '',
    theme: 'celadon'
  };
  let prefsLoaded = false;

  const sidebarEl = document.querySelector('.sidebar');
  const navModeBarEl = document.getElementById('navModeBar');
  const navRoleSelectEl = document.getElementById('navRoleSelect');
  const btnAddCustomGroupEl = document.getElementById('btnAddCustomGroup');
  const btnToggleCompactEl = document.getElementById('btnToggleCompact');

  function applyTheme(themeId, saveNow) {
    const valid = ['celadon', 'xuan', 'ink'].includes(themeId) ? themeId : 'celadon';
    document.body.dataset.theme = valid;
    document.querySelectorAll('#themeSwitcher .theme-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.setTheme === valid);
    });
    if (saveNow) {
      navPrefs.theme = valid;
      saveNavPrefs();
    }
  }

  function applyNavToolbarState() {
    const mode = navPrefs.navMode || 'grouped';
    document.querySelectorAll('#navModeBar .nav-mode-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.nmode === mode);
    });
    if (btnAddCustomGroupEl) btnAddCustomGroupEl.classList.toggle('hidden', mode !== 'custom');
    if (sidebarEl) sidebarEl.classList.toggle('compact', Boolean(navPrefs.compact));
    if (btnToggleCompactEl) {
      btnToggleCompactEl.classList.toggle('active', Boolean(navPrefs.compact));
      btnToggleCompactEl.textContent = navPrefs.compact ? '舒展' : '紧凑';
    }
  }

  document.getElementById('themeSwitcher')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.theme-btn');
    if (!btn) return;
    const t = btn.dataset.setTheme;
    applyTheme(t, true);
    const names = { celadon: '汝窑天青 · 宋瓷美术馆', xuan: '宋韵宣纸 · 线装书房', ink: '松烟墨玉 · 幽静书斋' };
    showToast(`已切换至「${names[t] || t}」雅韵主题`);
  });

  navModeBarEl?.addEventListener('click', async (e) => {
    const b = e.target.closest('.nav-mode-btn');
    if (!b) return;
    const m = b.dataset.nmode;
    navPrefs.navMode = m;
    if (m === 'custom' && (!Array.isArray(navPrefs.customGroups) || navPrefs.customGroups.length === 0)) {
      navPrefs.customGroups = makeDefaultCustomGroups();
    }
    applyNavToolbarState();
    renderSideNav();
    await saveNavPrefs();
    const tips = {
      grouped: '已切换「按原分类排」：保留 4 大分类，组内可自由拖动排序',
      custom: '已切换「自建分组」：可点「+分组」新建分类，并把功能跨组拖入',
      flat: '已切换「扁平直排」：全部功能无分类自由排序'
    };
    showToast(tips[m] || '已切换排序模式');
  });

  btnToggleCompactEl?.addEventListener('click', async () => {
    navPrefs.compact = !navPrefs.compact;
    applyNavToolbarState();
    await saveNavPrefs();
    showToast(navPrefs.compact ? '已切换至「紧凑一屏」视图' : '已切换至「标准舒展」视图');
  });

  btnAddCustomGroupEl?.addEventListener('click', async () => {
    const name = prompt('请输入新建分组名称（例如：招生常用、每天必用）：', '我的专属分组');
    if (!name || !name.trim()) return;
    if (!Array.isArray(navPrefs.customGroups) || navPrefs.customGroups.length === 0) {
      navPrefs.customGroups = makeDefaultCustomGroups();
    }
    navPrefs.customGroups.unshift({
      id: 'cg_' + Date.now(),
      name: name.trim().slice(0, 12),
      items: []
    });
    renderSideNav();
    await saveNavPrefs();
    showToast(`已新建分组「${name.trim()}」，按住 ☰ 即可把功能拖进去！`);
  });

  navRoleSelectEl?.addEventListener('change', async () => {
    const role = navRoleSelectEl.value;
    if (!role) return;
    navRoleSelectEl.value = '';
    if (role === 'all') {
      navPrefs.navMode = 'grouped';
      navPrefs.pinned = [];
      navPrefs.collapsed = [];
      showToast('已切换至「全能默认版」（全部 4 大分类展开）');
    } else if (role === 'promo') {
      navPrefs.navMode = 'grouped';
      navPrefs.pinned = ['poster', 'collage', 'longimg', 'cert', 'watermark'];
      navPrefs.collapsed = ['grp:音 频 处 理', 'grp:影 像 剪 辑'];
      showToast('已切换至「招生宣传版」：已置顶海报/对比/长图/喜报/水印');
    } else if (role === 'teach') {
      navPrefs.navMode = 'grouped';
      navPrefs.pinned = ['copybook', 'seal', 'scan', 'pdf', 'rename'];
      navPrefs.collapsed = ['grp:音 频 处 理', 'grp:影 像 剪 辑'];
      showToast('已切换至「日常教务版」：已置顶字帖/印章/白底黑字/PDF/改名');
    } else if (role === 'media') {
      navPrefs.navMode = 'grouped';
      navPrefs.pinned = ['compress_video', 'video_edit', 'to_mp4', 'vframe', 'to_mp3'];
      navPrefs.collapsed = ['grp:图 像 处 理', 'grp:文 房 教 学'];
      showToast('已切换至「影音剪辑版」：已置顶视频压缩/配乐变速/转MP4/抽帧/转MP3');
    }
    applyNavToolbarState();
    renderSideNav();
    await saveNavPrefs();
  });

  async function saveNavPrefs() {
    const json = JSON.stringify(navPrefs);
    try { localStorage.setItem('sf_nav_prefs_v36', json); } catch {}
    try {
      const r = await fetch('/api/prefs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: json,
        keepalive: true,
        cache: 'no-store'
      });
      return r.ok;
    } catch {
      return false;
    }
  }

  window.addEventListener('pagehide', () => {
    if (!prefsLoaded) return;
    try {
      const blob = new Blob([JSON.stringify(navPrefs)], { type: 'application/json' });
      navigator.sendBeacon('/api/prefs', blob);
    } catch {}
  });

  function ensureCustomGroupsIntegrity() {
    if (!Array.isArray(navPrefs.customGroups) || navPrefs.customGroups.length === 0) {
      navPrefs.customGroups = makeDefaultCustomGroups();
      return;
    }
    const seen = new Set();
    navPrefs.customGroups = navPrefs.customGroups
      .filter((g) => g && g.id && g.name)
      .map((g) => {
        const cleanItems = (Array.isArray(g.items) ? g.items : []).filter((t) => {
          if (!navMap.has(t) || seen.has(t)) return false;
          seen.add(t);
          return true;
        });
        return { id: String(g.id), name: String(g.name), items: cleanItems };
      });
    if (navPrefs.customGroups.length === 0) {
      navPrefs.customGroups = makeDefaultCustomGroups();
      return;
    }
    const lastG = navPrefs.customGroups[navPrefs.customGroups.length - 1];
    for (const it of defaultNavItems) {
      if (!seen.has(it.tab)) lastG.items.push(it.tab);
    }
  }

  async function loadNavPrefs() {
    let loaded = null;
    try {
      const r = await fetch('/api/prefs?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) {
        const d = await r.json();
        if (d && typeof d === 'object') loaded = d;
      }
    } catch {}
    if (!loaded) {
      try {
        loaded = JSON.parse(localStorage.getItem('sf_nav_prefs_v36') || localStorage.getItem('sf_nav_prefs_v31') || 'null');
      } catch {}
    }
    if (loaded) {
      const validPinned = (Array.isArray(loaded.pinned) ? loaded.pinned : []).filter((t) => navMap.has(t));
      const validOrder = (Array.isArray(loaded.order) ? loaded.order : []).filter((t) => navMap.has(t));
      const validLast = (typeof loaded.lastTab === 'string' && navMap.has(loaded.lastTab)) ? loaded.lastTab : '';
      const validTheme = ['celadon', 'xuan', 'ink'].includes(loaded.theme) ? loaded.theme : 'celadon';
      const validMode = ['grouped', 'custom', 'flat'].includes(loaded.navMode) ? loaded.navMode : 'grouped';
      const validGroupOrders = (loaded.groupOrders && typeof loaded.groupOrders === 'object') ? loaded.groupOrders : {};
      const validCollapsed = Array.isArray(loaded.collapsed) ? loaded.collapsed : [];
      navPrefs = {
        pinned: Array.from(new Set(validPinned)),
        order: Array.from(new Set(validOrder)),
        groupOrders: validGroupOrders,
        customGroups: Array.isArray(loaded.customGroups) ? loaded.customGroups : [],
        navMode: validMode,
        collapsed: validCollapsed,
        compact: Boolean(loaded.compact),
        lastTab: validLast,
        theme: validTheme
      };
    }
    applyTheme(navPrefs.theme || 'celadon', false);
    applyNavToolbarState();
    prefsLoaded = true;
    renderSideNav();
    const entryTab = navPrefs.lastTab || (navPrefs.pinned.length > 0 ? navPrefs.pinned[0] : '');
    if (entryTab && entryTab !== activeTab) {
      switchTab(entryTab, true);
    }
  }

  // 自动探查本机已安装的中文字体并填充至 印章 / 字帖 / 喜报 / 海报 下拉菜单
  async function loadSystemFonts() {
    const hintEl = document.getElementById('sealFontCountHint');
    try {
      const r = await fetch('/api/fonts?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error('no api');
      const d = await r.json();
      const fonts = Array.isArray(d.fonts) ? d.fonts : [];
      if (!fonts.length) {
        if (hintEl) hintEl.textContent = '已内置常用宋体/楷体/隶书字体，支持上传 .ttf';
        return;
      }
      document.querySelectorAll('select.sys-font-select').forEach((sel) => {
        const existingLabels = new Set(Array.from(sel.options).map((o) => o.textContent.trim()));
        const group = document.createElement('optgroup');
        group.label = `💻 本机自动探测中文字体 (${fonts.length} 款)`;
        for (const f of fonts) {
          if (existingLabels.has(f.zh)) continue;
          const opt = document.createElement('option');
          opt.value = f.css;
          opt.textContent = f.zh;
          group.appendChild(opt);
        }
        if (group.children.length > 0) sel.appendChild(group);
      });
      if (hintEl) hintEl.textContent = `✅ 已探查本机 ${fonts.length} 款中文字体，下拉即选`;
    } catch {
      if (hintEl) hintEl.textContent = '已内置常用宋体/楷体/隶书，支持上传 .ttf';
    }
  }
  loadSystemFonts();

  function getOrderedUnpinned() {
    const pinnedSet = new Set(navPrefs.pinned);
    if (navPrefs.order.length > 0) {
      const base = navPrefs.order.filter((t) => !pinnedSet.has(t) && navMap.has(t));
      const seen = new Set(base);
      for (const it of defaultNavItems) {
        if (!pinnedSet.has(it.tab) && !seen.has(it.tab)) base.push(it.tab);
      }
      return base;
    }
    return defaultNavItems.filter((it) => !pinnedSet.has(it.tab)).map((it) => it.tab);
  }

  function getItemsInDefaultGroup(gName) {
    const pinnedSet = new Set(navPrefs.pinned);
    const defaultInG = defaultNavItems.filter((it) => it.group === gName && !pinnedSet.has(it.tab)).map((it) => it.tab);
    const saved = navPrefs.groupOrders && Array.isArray(navPrefs.groupOrders[gName]) ? navPrefs.groupOrders[gName] : [];
    const out = saved.filter((t) => defaultInG.includes(t));
    for (const t of defaultInG) if (!out.includes(t)) out.push(t);
    return out;
  }

  // 实时跟手 Pointer 拖拽排序（支持：置顶区、原分类组内排、自建分组跨组拖、扁平直排）
  function startPointerSort(e, tabId, rowEl, isPinned, sourceGroupKey) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const it = navMap.get(tabId);
    const rect = rowEl.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;

    const ghost = document.createElement('div');
    ghost.className = 'nav-drag-ghost';
    ghost.style.width = rect.width + 'px';
    ghost.style.left = rect.left + 'px';
    ghost.style.top = (e.clientY - offsetY) + 'px';
    ghost.innerHTML = `<span class="nav-svg-ico">${NAV_SVGS[it.tab] || ''}</span><span style="flex:1">${it.label}</span><span style="opacity:0.65">${SVG_GRIP}</span>`;
    document.body.appendChild(ghost);

    rowEl.classList.add('dragging-source');
    let changed = false;

    function onMove(ev) {
      ghost.style.top = (ev.clientY - offsetY) + 'px';
      const navRect = sideNavEl.getBoundingClientRect();
      if (ev.clientY < navRect.top + 32) sideNavEl.scrollTop -= 8;
      else if (ev.clientY > navRect.bottom - 32) sideNavEl.scrollTop += 8;

      const mode = navPrefs.navMode || 'grouped';

      sideNavEl.querySelectorAll('.drag-target-grp').forEach((el) => el.classList.remove('drag-target-grp'));
      if (mode === 'custom') {
        const zones = Array.from(sideNavEl.querySelectorAll('.nav-group-dropzone[data-cgid]'));
        for (const z of zones) {
          const zr = z.getBoundingClientRect();
          if (ev.clientY >= zr.top && ev.clientY <= zr.bottom && z.querySelectorAll('.nav-item').length === 0) {
            z.classList.add('drag-target-grp');
            const targetCgId = z.dataset.cgid;
            ensureCustomGroupsIntegrity();
            navPrefs.pinned = navPrefs.pinned.filter((t) => t !== tabId);
            navPrefs.customGroups.forEach((g) => { g.items = g.items.filter((t) => t !== tabId); });
            const tgtG = navPrefs.customGroups.find((g) => g.id === targetCgId);
            if (tgtG) {
              tgtG.items.push(tabId);
              changed = true;
              renderSideNav();
              const newSrc = sideNavEl.querySelector(`.nav-item[data-tab="${tabId}"]`);
              if (newSrc) newSrc.classList.add('dragging-source');
            }
            return;
          }
        }
      }

      const allRows = Array.from(sideNavEl.querySelectorAll('.nav-item'));
      let hitRow = null;
      for (const r of allRows) {
        if (r.dataset.tab === tabId) continue;
        const rr = r.getBoundingClientRect();
        if (ev.clientY >= rr.top && ev.clientY <= rr.bottom) {
          hitRow = { el: r, rect: rr };
          break;
        }
      }
      if (!hitRow) return;

      const targetTab = hitRow.el.dataset.tab;
      const targetPinned = hitRow.el.dataset.pinned === '1';
      const targetGrp = hitRow.el.dataset.grp || '';
      const insertBefore = (ev.clientY - hitRow.rect.top) < hitRow.rect.height / 2;

      if (targetPinned) {
        let nextPinned = navPrefs.pinned.filter((t) => t !== tabId);
        const idx = nextPinned.indexOf(targetTab);
        const pos = idx < 0 ? nextPinned.length : (insertBefore ? idx : idx + 1);
        nextPinned.splice(pos, 0, tabId);
        if (nextPinned.join(',') !== navPrefs.pinned.join(',')) {
          navPrefs.pinned = nextPinned;
          changed = true;
          renderSideNav();
          const newSrc = sideNavEl.querySelector(`.nav-item[data-tab="${tabId}"]`);
          if (newSrc) newSrc.classList.add('dragging-source');
        }
        return;
      }

      if (mode === 'grouped') {
        const ownGroup = it.group;
        if (targetGrp !== ownGroup) return;
        const wasPinned = navPrefs.pinned.includes(tabId);
        if (wasPinned) navPrefs.pinned = navPrefs.pinned.filter((t) => t !== tabId);

        const curList = getItemsInDefaultGroup(ownGroup).filter((t) => t !== tabId);
        const idx = curList.indexOf(targetTab);
        const pos = idx < 0 ? curList.length : (insertBefore ? idx : idx + 1);
        curList.splice(pos, 0, tabId);

        const prevStr = (navPrefs.groupOrders[ownGroup] || getItemsInDefaultGroup(ownGroup)).join(',');
        if (wasPinned || curList.join(',') !== prevStr) {
          navPrefs.groupOrders[ownGroup] = curList;
          changed = true;
          renderSideNav();
          const newSrc = sideNavEl.querySelector(`.nav-item[data-tab="${tabId}"]`);
          if (newSrc) newSrc.classList.add('dragging-source');
        }
      } else if (mode === 'custom') {
        ensureCustomGroupsIntegrity();
        navPrefs.pinned = navPrefs.pinned.filter((t) => t !== tabId);
        const beforeSnap = JSON.stringify(navPrefs.customGroups);
        navPrefs.customGroups.forEach((g) => { g.items = g.items.filter((t) => t !== tabId); });
        const tgtG = navPrefs.customGroups.find((g) => g.id === targetGrp);
        if (tgtG) {
          const idx = tgtG.items.indexOf(targetTab);
          const pos = idx < 0 ? tgtG.items.length : (insertBefore ? idx : idx + 1);
          tgtG.items.splice(pos, 0, tabId);
          if (JSON.stringify(navPrefs.customGroups) !== beforeSnap) {
            changed = true;
            renderSideNav();
            const newSrc = sideNavEl.querySelector(`.nav-item[data-tab="${tabId}"]`);
            if (newSrc) newSrc.classList.add('dragging-source');
          }
        }
      } else {
        navPrefs.pinned = navPrefs.pinned.filter((t) => t !== tabId);
        const nextOrder = getOrderedUnpinned().filter((t) => t !== tabId);
        const idx = nextOrder.indexOf(targetTab);
        const pos = idx < 0 ? nextOrder.length : (insertBefore ? idx : idx + 1);
        nextOrder.splice(pos, 0, tabId);
        const prevStr = (navPrefs.order.length ? navPrefs.order : getOrderedUnpinned()).join(',');
        if (nextOrder.join(',') !== prevStr) {
          navPrefs.order = nextOrder;
          changed = true;
          renderSideNav();
          const newSrc = sideNavEl.querySelector(`.nav-item[data-tab="${tabId}"]`);
          if (newSrc) newSrc.classList.add('dragging-source');
        }
      }
    }

    async function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      ghost.remove();
      sideNavEl.querySelectorAll('.dragging-source,.drag-target-grp').forEach((el) => {
        el.classList.remove('dragging-source', 'drag-target-grp');
      });
      if (changed) {
        const ok = await saveNavPrefs();
        showToast(ok ? `已保存「${it.label}」的新位置` : `已更新「${it.label}」的新位置`);
      }
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function createNavRowEl(tabId, isPinned, groupKey) {
    const it = navMap.get(tabId);
    const row = document.createElement('div');
    row.className = 'nav-item' + (it.tab === activeTab ? ' active' : '');
    row.dataset.tab = it.tab;
    row.dataset.pinned = isPinned ? '1' : '0';
    row.dataset.grp = groupKey || '';
    row.dataset.title = it.title;
    row.dataset.sub = it.sub;
    row.setAttribute('role', 'button');
    row.setAttribute('tabindex', '0');

    row.innerHTML = `
      <span class="nav-svg-ico">${NAV_SVGS[it.tab] || ''}</span>
      <span class="nav-label" title="${it.label}">${it.label}</span>
      <span class="nav-controls">
        <button type="button" class="nav-pin-btn ${isPinned ? 'pinned' : ''}" data-pin="${it.tab}" title="${isPinned ? '取消置顶' : '置顶到常用'}">${isPinned ? SVG_PIN_FILLED : SVG_PIN}</button>
        <span class="nav-drag-handle" title="按住三道杠上下拖动排序">${SVG_GRIP}</span>
      </span>
    `;

    row.querySelector('.nav-drag-handle').addEventListener('pointerdown', (e) => {
      startPointerSort(e, it.tab, row, isPinned, groupKey);
    });

    return row;
  }

  async function togglePin(tabId) {
    const it = navMap.get(tabId);
    if (!it) return;
    if (navPrefs.pinned.includes(tabId)) {
      navPrefs.pinned = navPrefs.pinned.filter((t) => t !== tabId);
      renderSideNav();
      await saveNavPrefs();
      showToast(`已取消置顶「${it.label}」`);
    } else {
      navPrefs.pinned.push(tabId);
      renderSideNav();
      await saveNavPrefs();
      showToast(`已置顶「${it.label}」并自动保存`);
    }
  }

  async function toggleGroupCollapse(collapseKey) {
    const set = new Set(navPrefs.collapsed || []);
    if (set.has(collapseKey)) set.delete(collapseKey); else set.add(collapseKey);
    navPrefs.collapsed = Array.from(set);
    renderSideNav();
    await saveNavPrefs();
  }

  function renderSideNav() {
    const q = (navSearchEl.value || '').trim().toLowerCase();
    sideNavEl.innerHTML = '';

    const matchSearch = (tabId) => {
      if (!q) return true;
      const it = navMap.get(tabId);
      return (it.label + ' ' + it.title + ' ' + it.sub + ' ' + it.group).toLowerCase().includes(q);
    };

    const collapsedSet = new Set(navPrefs.collapsed || []);

    const pinnedVisible = navPrefs.pinned.filter(matchSearch);
    if (pinnedVisible.length > 0) {
      const pKey = 'pinned';
      const isCol = !q && collapsedSet.has(pKey);
      const pTitle = document.createElement('div');
      pTitle.className = 'nav-group-title pinned-title' + (isCol ? ' collapsed' : '');
      pTitle.innerHTML = `<span class="grp-left"><span class="grp-caret">▼</span><span>常 用 置 顶</span></span><span class="grp-line"></span>`;
      pTitle.addEventListener('click', () => toggleGroupCollapse(pKey));
      sideNavEl.appendChild(pTitle);

      if (!isCol) {
        const zone = document.createElement('div');
        zone.className = 'pinned-zone';
        pinnedVisible.forEach((t) => zone.appendChild(createNavRowEl(t, true, 'pinned')));
        sideNavEl.appendChild(zone);
      }
    }

    if (q) {
      const matched = defaultNavItems.map((it) => it.tab).filter((t) => !navPrefs.pinned.includes(t) && matchSearch(t));
      if (!matched.length && !pinnedVisible.length) {
        sideNavEl.innerHTML = '<div style="padding:18px 10px;text-align:center;color:var(--muted);font-size:12px;">未检索到匹配功能</div>';
        return;
      }
      if (matched.length > 0) {
        const gTitle = document.createElement('div');
        gTitle.className = 'nav-group-title';
        gTitle.innerHTML = '<span class="grp-left"><span>检 索 结 果</span></span><span class="grp-line"></span>';
        sideNavEl.appendChild(gTitle);
        matched.forEach((t) => sideNavEl.appendChild(createNavRowEl(t, false, 'search')));
      }
      return;
    }

    const mode = navPrefs.navMode || 'grouped';

    if (mode === 'grouped') {
      for (const gName of defaultGroupNames) {
        const itemsInG = getItemsInDefaultGroup(gName);
        if (itemsInG.length === 0) continue;
        const cKey = 'grp:' + gName;
        const isCol = collapsedSet.has(cKey);

        const gTitle = document.createElement('div');
        gTitle.className = 'nav-group-title' + (isCol ? ' collapsed' : '');
        gTitle.title = '点击折叠或展开此分组';
        gTitle.innerHTML = `<span class="grp-left"><span class="grp-caret">▼</span><span>${gName}</span></span><span class="grp-line"></span>`;
        gTitle.addEventListener('click', () => toggleGroupCollapse(cKey));
        sideNavEl.appendChild(gTitle);

        if (!isCol) {
          const box = document.createElement('div');
          box.className = 'nav-group-dropzone';
          itemsInG.forEach((t) => box.appendChild(createNavRowEl(t, false, gName)));
          sideNavEl.appendChild(box);
        }
      }
      return;
    }

    if (mode === 'custom') {
      ensureCustomGroupsIntegrity();
      const pinnedSet = new Set(navPrefs.pinned);
      for (const grp of navPrefs.customGroups) {
        const visibleTabs = grp.items.filter((t) => !pinnedSet.has(t));
        const cKey = 'cg:' + grp.id;
        const isCol = collapsedSet.has(cKey);

        const gTitle = document.createElement('div');
        gTitle.className = 'nav-group-title' + (isCol ? ' collapsed' : '');
        gTitle.innerHTML = `
          <span class="grp-left"><span class="grp-caret">▼</span><span>${grp.name}</span></span>
          <span class="grp-line"></span>
          <span class="grp-actions">
            <button type="button" class="grp-act-btn" data-cg-ren="${grp.id}" title="重命名此分组">改名</button>
            ${navPrefs.customGroups.length > 1 ? `<button type="button" class="grp-act-btn del" data-cg-del="${grp.id}" title="删除此分组">删</button>` : ''}
          </span>
        `;
        gTitle.addEventListener('click', async (e) => {
          const ren = e.target.closest('[data-cg-ren]');
          if (ren) {
            e.stopPropagation();
            const nn = prompt('输入新的分组名称：', grp.name);
            if (nn && nn.trim()) {
              grp.name = nn.trim().slice(0, 12);
              renderSideNav(); await saveNavPrefs();
              showToast(`分组已更名为「${grp.name}」`);
            }
            return;
          }
          const del = e.target.closest('[data-cg-del]');
          if (del) {
            e.stopPropagation();
            if (!confirm(`确定删除分组「${grp.name}」？（里面的功能会自动移到其他分组，不会丢失）`)) return;
            const leftovers = grp.items.slice();
            navPrefs.customGroups = navPrefs.customGroups.filter((x) => x.id !== grp.id);
            if (navPrefs.customGroups.length > 0) navPrefs.customGroups[0].items.push(...leftovers);
            renderSideNav(); await saveNavPrefs();
            showToast(`已删除分组「${grp.name}」`);
            return;
          }
          toggleGroupCollapse(cKey);
        });
        sideNavEl.appendChild(gTitle);

        if (!isCol) {
          const box = document.createElement('div');
          box.className = 'nav-group-dropzone' + (visibleTabs.length === 0 ? ' empty-grp' : '');
          box.dataset.cgid = grp.id;
          if (visibleTabs.length === 0) {
            box.textContent = '拖入功能到此分组';
          } else {
            visibleTabs.forEach((t) => box.appendChild(createNavRowEl(t, false, grp.id)));
          }
          sideNavEl.appendChild(box);
        }
      }
      return;
    }

    const unpinned = getOrderedUnpinned();
    if (unpinned.length > 0) {
      const gTitle = document.createElement('div');
      gTitle.className = 'nav-group-title';
      gTitle.innerHTML = '<span class="grp-left"><span>全 部 功 能 · 扁 平 排</span></span><span class="grp-line"></span>';
      sideNavEl.appendChild(gTitle);
      unpinned.forEach((t) => sideNavEl.appendChild(createNavRowEl(t, false, 'flat')));
    }
  }

  function switchTab(tabId, skipSave) {
    const it = navMap.get(tabId);
    if (!it) return;
    activeTab = tabId;
    sideNavEl.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
    document.querySelectorAll('.tab-page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + tabId));
    document.getElementById('topTitle').textContent = it.title || it.label;
    document.getElementById('topSub').textContent = it.sub || '';
    document.querySelector('.workspace').scrollTop = 0;
    if (tabId === 'copybook') renderCopybook();
    if (tabId === 'cert' && onCertRefresh) onCertRefresh();
    if (!skipSave && prefsLoaded && navPrefs.lastTab !== tabId) {
      navPrefs.lastTab = tabId;
      saveNavPrefs();
    }
  }

  sideNavEl.addEventListener('click', (e) => {
    const pinBtn = e.target.closest('.nav-pin-btn');
    if (pinBtn) {
      e.stopPropagation();
      togglePin(pinBtn.dataset.pin);
      return;
    }
    if (e.target.closest('.nav-drag-handle')) return;
    const item = e.target.closest('.nav-item');
    if (item) switchTab(item.dataset.tab);
  });

  navSearchEl.addEventListener('input', renderSideNav);

  btnResetNavEl.addEventListener('click', async () => {
    navSearchEl.value = '';
    navPrefs = {
      pinned: [],
      order: [],
      groupOrders: {},
      customGroups: [],
      navMode: 'grouped',
      collapsed: [],
      compact: false,
      lastTab: activeTab,
      theme: navPrefs.theme || 'celadon'
    };
    applyNavToolbarState();
    renderSideNav();
    await saveNavPrefs();
    showToast('已恢复默认 4 大分组与初始顺序');
  });

  loadNavPrefs();

  // 引擎状态检查 + 心跳保活（窗口关闭时后台服务自动静默清理退出）
  async function checkEngine() {
    const badge = document.getElementById('engineBadge');
    try {
      const r = await fetch('/api/status');
      const d = await r.json();
      if (d.ffmpegReady) {
        badge.className = 'engine-pill';
        badge.textContent = '● 本地引擎就绪 · 纯离线';
      } else {
        badge.className = 'engine-pill err';
        badge.textContent = '● 缺少 bin/ffmpeg.exe';
      }
    } catch {
      badge.className = 'engine-pill err';
      badge.textContent = '● 纯网页离线模式';
    }
  }
  checkEngine();

  setInterval(() => {
    fetch('/api/ping').catch(() => {});
  }, 5000);

  document.getElementById('btnExitApp').addEventListener('click', async () => {
    try { await fetch('/api/shutdown', { method: 'POST' }); } catch {}
    window.close();
    document.body.innerHTML = '<div style="display:flex;height:100vh;align-items:center;justify-content:center;flex-direction:column;gap:10px;font-family:sans-serif;"><h2>邵峰练字工具箱已安全关闭</h2><p style="color:#666;">您可以关闭此窗口了。</p></div>';
  });

  // =========================================================================
  // 远程在线热更新模块（静默检测 + SHA-256 校验更新 + 一键回滚 + 源配置）
  // =========================================================================
  (() => {
    const updateModal = document.getElementById('updateModal');
    const btnOpen = document.getElementById('btnOpenUpdate');
    const btnLabel = document.getElementById('updateBtnLabel');
    const elCurVer = document.getElementById('updCurVer');
    const elMirrorHint = document.getElementById('updMirrorHint');
    const elStateTag = document.getElementById('updStateTag');
    const elNotesBox = document.getElementById('updNotesBox');
    const elLatestTitle = document.getElementById('updLatestTitle');
    const elNotesList = document.getElementById('updNotesList');
    const elMsg = document.getElementById('updMsg');
    const btnCheckNow = document.getElementById('btnCheckNow');
    const btnApply = document.getElementById('btnApplyUpdate');
    const btnRollback = document.getElementById('btnRollbackVer');
    const elRepo = document.getElementById('updRepoInput');
    const elBranch = document.getElementById('updBranchInput');
    const elCustomUrl = document.getElementById('updCustomUrlInput');
    const elCfgDrawer = document.getElementById('updConfigDrawer');

    async function loadUpdateConfig() {
      try {
        const r = await fetch('/api/update/config?t=' + Date.now(), { cache: 'no-store' });
        if (!r.ok) return;
        const d = await r.json();
        elCurVer.textContent = 'v' + (d.currentVersion || '3.5');
        elRepo.value = d.githubRepo || '';
        elBranch.value = d.branch || 'main';
        elCustomUrl.value = d.customManifestUrl || '';
        btnRollback.classList.toggle('hidden', !d.hasBackup);
        if (!d.githubRepo && !d.customManifestUrl) {
          elCfgDrawer.open = true;
        }
      } catch {}
    }

    async function checkForUpdate(silent) {
      if (!silent) {
        btnCheckNow.disabled = true;
        elStateTag.className = 'tag tag-amber';
        elStateTag.textContent = '正在连接云端...';
        elMsg.textContent = '正在尝试高速线路检测最新版本，请稍候...';
      }
      try {
        const r = await fetch('/api/update/check?t=' + Date.now(), { cache: 'no-store' });
        const d = await r.json();
        if (d.currentVersion) elCurVer.textContent = 'v' + d.currentVersion;
        btnRollback.classList.toggle('hidden', !d.hasBackup);

        if (!d.ok) {
          btnOpen.classList.remove('has-update');
          btnLabel.textContent = '检查更新';
          if (!silent) {
            if (!d.configured) {
              elStateTag.className = 'tag tag-amber';
              elStateTag.textContent = '尚未绑定仓库';
              elMsg.textContent = '请在下方填入你的 GitHub 仓库地址（如：用户名/shaofeng-toolbox）并保存。';
              elCfgDrawer.open = true;
            } else {
              elStateTag.className = 'tag tag-red';
              elStateTag.textContent = '连接失败';
              elMsg.textContent = d.error || '当前处于离线状态或网络不可达，不影响本地正常使用。';
            }
            elNotesBox.classList.add('hidden');
            btnApply.classList.add('hidden');
          }
          return;
        }

        elMirrorHint.textContent = `已连通：${d.mirrorName || '云端线路'}`;
        if (d.hasUpdate) {
          btnOpen.classList.add('has-update');
          btnLabel.textContent = `新版 v${d.latestVersion}`;
          elStateTag.className = 'tag tag-red';
          elStateTag.textContent = `可升级至 v${d.latestVersion}`;
          elLatestTitle.textContent = `发现新版本 v${d.latestVersion}` + (d.releasedAt ? `（${d.releasedAt}）` : '');
          const notes = Array.isArray(d.notes) && d.notes.length ? d.notes : ['优化功能体验与细节修复'];
          elNotesList.innerHTML = notes.map((n) => `<li>${n}</li>`).join('');
          elNotesBox.classList.remove('hidden');
          btnApply.classList.remove('hidden');
          elMsg.textContent = '点击「立即在线热更新」将在 1~2 秒内自动校验并升级，个人排序与主题偏好完全保留。';
          if (silent) showToast(`发现新版本 v${d.latestVersion}，可点击左下角一键更新`);
        } else {
          btnOpen.classList.remove('has-update');
          btnLabel.textContent = '已是最新';
          elStateTag.className = 'tag tag-green';
          elStateTag.textContent = '已是最新版本';
          elNotesBox.classList.add('hidden');
          btnApply.classList.add('hidden');
          elMsg.textContent = `当前 v${d.currentVersion} 已是最新正式版，无需更新。`;
        }
      } catch {
        if (!silent) {
          elStateTag.className = 'tag tag-amber';
          elStateTag.textContent = '离线模式';
          elMsg.textContent = '未连接到本地更新引擎或网络不可用。';
        }
      } finally {
        btnCheckNow.disabled = false;
      }
    }

    btnOpen.addEventListener('click', async () => {
      updateModal.classList.add('open');
      await loadUpdateConfig();
      checkForUpdate(false);
    });
    document.getElementById('updateModalClose').addEventListener('click', () => updateModal.classList.remove('open'));
    updateModal.addEventListener('click', (e) => { if (e.target === updateModal) updateModal.classList.remove('open'); });
    btnCheckNow.addEventListener('click', () => checkForUpdate(false));

    document.getElementById('btnSaveUpdCfg').addEventListener('click', async () => {
      const payload = {
        githubRepo: elRepo.value.trim(),
        branch: elBranch.value.trim() || 'main',
        customManifestUrl: elCustomUrl.value.trim()
      };
      try {
        const r = await fetch('/api/update/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!r.ok) throw new Error('保存失败');
        showToast('更新源已保存，正在检测云端版本...');
        checkForUpdate(false);
      } catch (err) {
        showToast('保存更新源失败：' + err.message);
      }
    });

    btnApply.addEventListener('click', async () => {
      btnApply.disabled = true;
      btnCheckNow.disabled = true;
      elStateTag.className = 'tag tag-amber';
      elStateTag.textContent = '正在下载校验...';
      elMsg.textContent = '正在拉取新版文件并进行 SHA-256 完整性校验，同时自动备份当前版本...';
      try {
        const r = await fetch('/api/update/apply', { method: 'POST' });
        const d = await r.json();
        if (!d.ok) throw new Error(d.error || '更新失败');
        elStateTag.className = 'tag tag-green';
        elStateTag.textContent = `已升级至 v${d.newVersion}`;
        elMsg.textContent = `升级成功（v${d.previousVersion} → v${d.newVersion}）！正在自动刷新界面生效...`;
        showToast(`已成功升级至 v${d.newVersion}！`);
        setTimeout(() => window.location.reload(), 1100);
      } catch (err) {
        elStateTag.className = 'tag tag-red';
        elStateTag.textContent = '更新中止';
        elMsg.textContent = '❌ ' + err.message;
        btnApply.disabled = false;
        btnCheckNow.disabled = false;
      }
    });

    btnRollback.addEventListener('click', async () => {
      if (!confirm('确定要恢复到更新前的上一个版本备份吗？')) return;
      try {
        const r = await fetch('/api/update/rollback', { method: 'POST' });
        const d = await r.json();
        if (!d.ok) throw new Error(d.error || '恢复失败');
        showToast(`已成功恢复至 v${d.restoredVersion}，正在刷新...`);
        setTimeout(() => window.location.reload(), 900);
      } catch (err) {
        showToast('恢复失败：' + err.message);
      }
    });

    // 软件启动 2.5 秒后在后台静默检查一次更新（断网或未配源时不打扰）
    setTimeout(() => checkForUpdate(true), 2500);
  })();

  // =========================================================================
  // 1. 模块：图片压缩
  // =========================================================================
  (() => {
    let mode = 'target', items = [], nid = 1, busy = false;
    const cTargetSize = document.getElementById('cTargetSize');
    const cTargetUnit = document.getElementById('cTargetUnit');
    const cMinQ = document.getElementById('cMinQ');
    const cKeepSmaller = document.getElementById('cKeepSmaller');
    const cQRange = document.getElementById('cQRange');
    const cMaxDim = document.getElementById('cMaxDim');
    const cCustomDim = document.getElementById('cCustomDim');
    const cFormat = document.getElementById('cFormat');
    const cBgColor = document.getElementById('cBgColor');
    const cStats = document.getElementById('cStats');
    const cList = document.getElementById('cList');
    const cBtnRedo = document.getElementById('cBtnRedo');
    const cBtnZip = document.getElementById('cBtnZip');
    const cBtnClear = document.getElementById('cBtnClear');

    document.getElementById('compModeTabs').addEventListener('click', (e) => {
      const b = e.target.closest('.sub-tab'); if (!b) return;
      mode = b.dataset.cmode;
      document.querySelectorAll('#compModeTabs .sub-tab').forEach((x) => x.classList.toggle('active', x === b));
      document.getElementById('compTargetBox').classList.toggle('hidden', mode !== 'target');
      document.getElementById('compQualityBox').classList.toggle('hidden', mode !== 'quality');
    });
    document.getElementById('cSizePresets').addEventListener('click', (e) => {
      const b = e.target.closest('.preset-btn'); if (!b) return;
      cTargetSize.value = b.dataset.v; cTargetUnit.value = b.dataset.u;
      document.querySelectorAll('#cSizePresets .preset-btn').forEach((x) => x.classList.toggle('active', x === b));
    });
    cMinQ.addEventListener('input', () => { document.getElementById('cMinQVal').textContent = cMinQ.value + '%'; });
    cQRange.addEventListener('input', () => { document.getElementById('cQVal').textContent = cQRange.value + '%'; });
    document.getElementById('cQPresets').addEventListener('click', (e) => {
      const b = e.target.closest('.preset-btn'); if (!b) return;
      cQRange.value = b.dataset.q; document.getElementById('cQVal').textContent = b.dataset.q + '%';
      document.querySelectorAll('#cQPresets .preset-btn').forEach((x) => x.classList.toggle('active', x === b));
    });
    cMaxDim.addEventListener('change', () => cCustomDim.classList.toggle('hidden', cMaxDim.value !== 'custom'));

    async function renderBlob(img, w, h, mime, q, bg) {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
      const ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      if (mime === 'image/jpeg') { ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); }
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return canvasToBlob(c, mime, q);
    }

    async function compressOne(file, img, ow, oh) {
      const mime = cFormat.value, bg = cBgColor.value;
      if (mode === 'quality') {
        const maxD = cMaxDim.value === 'custom' ? Math.max(64, parseInt(cCustomDim.value, 10) || 1600) : parseInt(cMaxDim.value, 10);
        let w = ow, h = oh;
        if (maxD > 0 && Math.max(w, h) > maxD) { const s = maxD / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
        const q = parseInt(cQRange.value, 10) / 100;
        return { blob: await renderBlob(img, w, h, mime, q, bg), w, h, mime, kept: false, note: mime === 'image/png' ? 'PNG无损' : `画质 ${Math.round(q * 100)}%` };
      }
      const rawV = Math.max(1, parseFloat(cTargetSize.value) || 1);
      const targetBytes = cTargetUnit.value === 'MB' ? Math.round(rawV * 1024 * 1024) : Math.round(rawV * 1024);
      if (cKeepSmaller.checked && file.size <= targetBytes) {
        return { blob: file, w: ow, h: oh, mime: file.type, kept: true, note: '原图已小于目标' };
      }
      if (mime === 'image/png') {
        let w = ow, h = oh, blob = await renderBlob(img, w, h, mime, 1, bg);
        for (let i = 0; i < 10 && blob.size > targetBytes && Math.max(w, h) > 64; i++) {
          const r = Math.min(0.88, Math.max(0.45, Math.sqrt(targetBytes / blob.size) * 0.92));
          w = Math.max(32, Math.round(w * r)); h = Math.max(32, Math.round(h * r));
          blob = await renderBlob(img, w, h, mime, 1, bg);
        }
        return { blob, w, h, mime, kept: false, note: 'PNG缩放压缩' };
      }
      let w = ow, h = oh;
      const minQ = parseInt(cMinQ.value, 10) / 100, maxQ = 0.95;
      let highB = await renderBlob(img, w, h, mime, maxQ, bg);
      if (highB.size <= targetBytes) return { blob: highB, w, h, mime, kept: false, note: '画质 95%' };
      let lowB = await renderBlob(img, w, h, mime, minQ, bg), scaled = false;
      for (let i = 0; i < 8 && lowB.size > targetBytes && Math.max(w, h) > 64; i++) {
        const r = Math.min(0.88, Math.max(0.45, Math.sqrt(targetBytes / lowB.size) * 0.92));
        w = Math.max(32, Math.round(w * r)); h = Math.max(32, Math.round(h * r));
        lowB = await renderBlob(img, w, h, mime, minQ, bg); scaled = true;
      }
      if (lowB.size > targetBytes) return { blob: lowB, w, h, mime, kept: false, note: '已尽力压缩' };
      let lo = minQ, hi = maxQ, bestB = lowB, bestQ = minQ;
      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) / 2, b = await renderBlob(img, w, h, mime, mid, bg);
        if (b.size <= targetBytes) { bestB = b; bestQ = mid; lo = mid; } else hi = mid;
      }
      return { blob: bestB, w, h, mime, kept: false, note: `画质 ${Math.round(bestQ * 100)}%${scaled ? ' · 已缩图' : ''}` };
    }

    async function runBatch(list) {
      if (busy) return; busy = true; render();
      for (const it of list) {
        it.status = 'working'; render();
        try {
          const ld = await loadImageFromFile(it.file);
          if (it.origUrl) URL.revokeObjectURL(it.origUrl);
          it.origUrl = ld.url; it.ow = ld.w; it.oh = ld.h;
          const res = await compressOne(it.file, ld.img, ld.w, ld.h);
          if (it.resUrl) URL.revokeObjectURL(it.resUrl);
          it.resBlob = res.blob; it.resUrl = URL.createObjectURL(res.blob);
          it.rw = res.w; it.rh = res.h; it.mime = res.mime; it.kept = res.kept; it.note = res.note;
          it.status = 'done';
        } catch (e) { it.status = 'error'; it.err = e.message; }
        render();
      }
      busy = false; render();
    }

    function render() {
      const done = items.filter((i) => i.status === 'done');
      cBtnRedo.disabled = !items.length || busy; cBtnClear.disabled = !items.length || busy; cBtnZip.disabled = !done.length || busy;
      cBtnZip.textContent = done.length > 1 ? `📦 打包下载 (${done.length}张 ZIP)` : '⬇️ 下载结果';
      if (!items.length) {
        cStats.innerHTML = '<span>尚未添加图片</span>';
        cList.innerHTML = '<div class="empty">拖入图片后自动压缩，点击缩略图可前后对比画质</div>';
        return;
      }
      const oSum = items.reduce((s, i) => s + i.file.size, 0), cSum = done.reduce((s, i) => s + i.resBlob.size, 0);
      const pct = oSum > 0 && done.length === items.length ? Math.round((1 - cSum / oSum) * 100) : null;
      cStats.innerHTML = `<span>共 <strong>${items.length}</strong> 张</span><span>原 <strong>${formatBytes(oSum)}</strong></span>` +
        (done.length ? `<span>压后 <strong>${formatBytes(cSum)}</strong></span>` : '') +
        (pct !== null ? `<span class="tag ${pct >= 0 ? 'tag-green' : 'tag-amber'}">${pct >= 0 ? `减小 ${pct}%` : `+${-pct}%`}</span>` : '');

      cList.innerHTML = items.map((it) => {
        let meta = '<span class="tag tag-teal">等待中</span>';
        if (it.status === 'working') meta = '<span class="tag tag-amber">⏳ 压缩中...</span>';
        else if (it.status === 'error') meta = `<span class="tag tag-red">❌ ${it.err}</span>`;
        else if (it.status === 'done') {
          const p = Math.round((1 - it.resBlob.size / it.file.size) * 100);
          meta = `<strong>${formatBytes(it.file.size)} → ${formatBytes(it.resBlob.size)}</strong><span class="tag ${p >= 0 ? 'tag-green' : 'tag-amber'}">${p >= 0 ? `-${p}%` : `+${-p}%`}</span><span>${it.ow}×${it.oh} → ${it.rw}×${it.rh}</span><span class="tag tag-teal">${it.note}</span>`;
        }
        return `<div class="file-card" data-id="${it.id}">
          <div class="thumb" data-act="cmp">${it.resUrl || it.origUrl ? `<img src="${it.resUrl || it.origUrl}">` : ''}</div>
          <div class="file-info"><div class="file-name">${it.file.name}</div><div class="file-meta">${meta}</div></div>
          <div class="file-actions">
            ${it.status === 'done' ? '<button class="btn btn-outline btn-sm" data-act="cmp">🔍 对比</button><button class="btn btn-primary btn-sm" data-act="dl">⬇️ 下载</button>' : ''}
            <button class="btn btn-outline btn-sm" data-act="del">✕</button>
          </div>
        </div>`;
      }).join('');
    }

    function addFiles(fs) {
      const valid = fs.filter((f) => f.type.startsWith('image/'));
      if (!valid.length) return;
      const added = valid.map((file) => ({ id: nid++, file, status: 'pending' }));
      items.push(...added); render(); runBatch(added);
    }

    bindDropzone(document.getElementById('cDrop'), document.getElementById('cInput'), addFiles);
    window.addEventListener('paste', (e) => {
      if (activeTab !== 'compress') return;
      const fs = [];
      for (const ci of (e.clipboardData?.items || [])) if (ci.type.startsWith('image/')) fs.push(ci.getAsFile());
      if (fs.length) addFiles(fs);
    });
    cList.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const id = parseInt(b.closest('.file-card').dataset.id, 10);
      const it = items.find((x) => x.id === id); if (!it) return;
      if (b.dataset.act === 'dl' && it.status === 'done') downloadBlob(it.resBlob, it.kept ? it.file.name : stripExt(it.file.name) + '_compressed' + mimeToExt(it.mime));
      else if (b.dataset.act === 'cmp' && it.status === 'done') openCompare(it.file.name, it.origUrl, `${formatBytes(it.file.size)} · ${it.ow}×${it.oh}`, it.resUrl, `${formatBytes(it.resBlob.size)} · ${it.rw}×${it.rh} (${it.note})`);
      else if (b.dataset.act === 'del') { if (it.origUrl) URL.revokeObjectURL(it.origUrl); if (it.resUrl) URL.revokeObjectURL(it.resUrl); items = items.filter((x) => x.id !== id); render(); }
    });
    cBtnRedo.addEventListener('click', () => runBatch(items));
    cBtnClear.addEventListener('click', () => { items.forEach((i) => { if (i.origUrl) URL.revokeObjectURL(i.origUrl); if (i.resUrl) URL.revokeObjectURL(i.resUrl); }); items = []; render(); });
    cBtnZip.addEventListener('click', async () => {
      const done = items.filter((i) => i.status === 'done'); if (!done.length) return;
      if (done.length === 1) { const it = done[0]; downloadBlob(it.resBlob, it.kept ? it.file.name : stripExt(it.file.name) + '_compressed' + mimeToExt(it.mime)); return; }
      downloadBlob(await makeZip(done.map((it) => ({ name: it.kept ? it.file.name : stripExt(it.file.name) + '_compressed' + mimeToExt(it.mime), blob: it.resBlob }))), `邵峰练字_压缩图片_${timestampStr()}.zip`);
    });
  })();

  // =========================================================================
  // 2. 模块：练字前后对比 & 优秀作业多宫格拼图
  // =========================================================================
  (() => {
    let colMode = 'compare', beforeImg = null, afterImg = null, gridImgs = [];
    const canvas = document.getElementById('colCanvas'), ctx = canvas.getContext('2d');

    document.getElementById('colModeTabs').addEventListener('click', (e) => {
      const b = e.target.closest('.sub-tab'); if (!b) return;
      colMode = b.dataset.colmode;
      document.querySelectorAll('#colModeTabs .sub-tab').forEach((x) => x.classList.toggle('active', x === b));
      document.getElementById('colCompareBox').classList.toggle('hidden', colMode !== 'compare');
      document.getElementById('colGridBox').classList.toggle('hidden', colMode !== 'grid');
      drawCollage();
    });

    function bindSingle(boxId, inpId, thId, setter) {
      const th = document.getElementById(thId);
      bindDropzone(document.getElementById(boxId), document.getElementById(inpId), async (fs) => {
        const f = fs.find((x) => x.type.startsWith('image/')); if (!f) return;
        const ld = await loadImageFromFile(f);
        th.src = ld.url; th.classList.remove('hidden'); setter(ld.img); drawCollage();
      });
    }
    bindSingle('colBeforeBox', 'colBeforeInput', 'colBeforeThumb', (im) => { beforeImg = im; });
    bindSingle('colAfterBox', 'colAfterInput', 'colAfterThumb', (im) => { afterImg = im; });

    bindDropzone(document.getElementById('colGridDrop'), document.getElementById('colGridInput'), async (fs) => {
      for (const f of fs.filter((x) => x.type.startsWith('image/'))) {
        if (gridImgs.length >= 12) break;
        gridImgs.push((await loadImageFromFile(f)).img);
      }
      document.getElementById('colGridCount').textContent = `已选 ${gridImgs.length} 张作业图`;
      drawCollage();
    });
    document.getElementById('colGridClear').addEventListener('click', () => {
      gridImgs = []; document.getElementById('colGridCount').textContent = '已选 0 张作业图'; drawCollage();
    });

    function drawCover(ctx, img, x, y, w, h) {
      const ir = img.naturalWidth / img.naturalHeight, br = w / h;
      let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
      if (ir > br) { sw = img.naturalHeight * br; sx = (img.naturalWidth - sw) / 2; }
      else { sh = img.naturalWidth / br; sy = (img.naturalHeight - sh) / 2; }
      ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    }
    function drawContain(ctx, img, x, y, w, h) {
      ctx.fillStyle = '#fff'; ctx.fillRect(x, y, w, h);
      const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
      ctx.drawImage(img, x + (w - img.naturalWidth * s) / 2, y + (h - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
    }

    function drawCollage() {
      const theme = document.getElementById('colTheme').value;
      const bg = theme === 'rice' ? '#f7f4ec' : theme === 'ink' ? '#eef4f1' : '#ffffff';
      const titleColor = theme === 'ink' ? '#1e4238' : '#1c1917';
      const accent = theme === 'ink' ? '#2f5d50' : '#b91c1c';

      if (colMode === 'compare') {
        const title = document.getElementById('colTitle').value.trim();
        const footer = document.getElementById('colFooter').value.trim();
        const tag1 = document.getElementById('colTag1').value.trim();
        const tag2 = document.getElementById('colTag2').value.trim();
        const dir = document.getElementById('colDir').value;
        const pad = 48, gap = 32, headH = title ? 92 : 0, footH = footer ? 70 : 0;
        let W, H, b1, b2;
        if (dir === 'horizontal') {
          W = 1800; const cw = (W - pad * 2 - gap) / 2, ch = Math.round(cw * 1.05);
          H = pad * 2 + headH + ch + footH;
          b1 = { x: pad, y: pad + headH, w: cw, h: ch };
          b2 = { x: pad + cw + gap, y: pad + headH, w: cw, h: ch };
        } else {
          W = 1200; const cw = W - pad * 2, ch = Math.round(cw * 0.68);
          H = pad * 2 + headH + ch * 2 + gap + footH;
          b1 = { x: pad, y: pad + headH, w: cw, h: ch };
          b2 = { x: pad, y: pad + headH + ch + gap, w: cw, h: ch };
        }
        canvas.width = W; canvas.height = H;
        ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
        if (title) { ctx.fillStyle = titleColor; ctx.font = 'bold 50px "KaiTi","Microsoft YaHei",sans-serif'; ctx.textAlign = 'center'; ctx.fillText(title, W / 2, pad + 54); }
        const slot = (img, b, tag, ph, tbg) => {
          ctx.fillStyle = '#e7e5df'; ctx.fillRect(b.x, b.y, b.w, b.h);
          if (img) drawCover(ctx, img, b.x, b.y, b.w, b.h);
          else { ctx.fillStyle = '#78716c'; ctx.font = '32px "Microsoft YaHei",sans-serif'; ctx.textAlign = 'center'; ctx.fillText(ph, b.x + b.w / 2, b.y + b.h / 2); }
          ctx.strokeStyle = 'rgba(0,0,0,0.08)'; ctx.lineWidth = 3; ctx.strokeRect(b.x, b.y, b.w, b.h);
          if (tag) {
            ctx.font = 'bold 30px "Microsoft YaHei",sans-serif';
            const tw = ctx.measureText(tag).width + 44;
            ctx.fillStyle = tbg; ctx.fillRect(b.x + 18, b.y + 18, tw, 54);
            ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(tag, b.x + 18 + tw / 2, b.y + 56);
          }
        };
        slot(beforeImg, b1, tag1, '请上传「练字前」作品图', 'rgba(68,64,60,0.88)');
        slot(afterImg, b2, tag2, '请上传「练字后」作品图', accent);
        if (footer) { ctx.fillStyle = '#57534e'; ctx.font = '28px "KaiTi","Microsoft YaHei",sans-serif'; ctx.textAlign = 'center'; ctx.fillText(footer, W / 2, H - pad + 6); }
      } else {
        const cols = parseInt(document.getElementById('colGridCols').value, 10);
        const title = document.getElementById('colGridTitle').value.trim();
        const footer = document.getElementById('colGridFooter').value.trim();
        const fit = document.getElementById('colGridFit').value;
        const pad = 44, gap = 24, headH = title ? 88 : 0, footH = footer ? 68 : 0;
        const W = cols === 1 ? 1200 : 1800;
        const rows = Math.ceil(Math.max(1, gridImgs.length) / cols);
        const cw = (W - pad * 2 - gap * (cols - 1)) / cols;
        const ch = cols === 1 ? Math.round(cw * 0.72) : Math.round(cw);
        const H = pad * 2 + headH + rows * ch + (rows - 1) * gap + footH;
        canvas.width = W; canvas.height = H;
        ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
        if (title) { ctx.fillStyle = titleColor; ctx.font = 'bold 48px "KaiTi","Microsoft YaHei",sans-serif'; ctx.textAlign = 'center'; ctx.fillText(title, W / 2, pad + 52); }
        if (!gridImgs.length) {
          ctx.fillStyle = '#78716c'; ctx.font = '32px "Microsoft YaHei",sans-serif'; ctx.textAlign = 'center';
          ctx.fillText('请先在上方拖入多张优秀作业照片', W / 2, H / 2);
        } else {
          gridImgs.forEach((img, idx) => {
            const r = Math.floor(idx / cols), c = idx % cols;
            const x = pad + c * (cw + gap), y = pad + headH + r * (ch + gap);
            if (fit === 'cover') drawCover(ctx, img, x, y, cw, ch); else drawContain(ctx, img, x, y, cw, ch);
            ctx.strokeStyle = 'rgba(0,0,0,0.08)'; ctx.lineWidth = 2; ctx.strokeRect(x, y, cw, ch);
          });
        }
        if (footer) { ctx.fillStyle = '#57534e'; ctx.font = '26px "KaiTi","Microsoft YaHei",sans-serif'; ctx.textAlign = 'center'; ctx.fillText(footer, W / 2, H - pad + 6); }
      }
    }

    ['colTitle', 'colFooter', 'colTag1', 'colTag2', 'colDir', 'colTheme', 'colGridCols', 'colGridTitle', 'colGridFooter', 'colGridFit']
      .forEach((id) => document.getElementById(id).addEventListener('input', drawCollage));
    document.getElementById('colBtnRefresh').addEventListener('click', drawCollage);
    document.getElementById('colBtnDownload').addEventListener('click', async () => {
      downloadBlob(await canvasToBlob(canvas, 'image/jpeg', 0.93), `邵峰练字_${colMode === 'compare' ? '前后对比图' : '优秀作业拼图'}_${timestampStr()}.jpg`);
    });
    drawCollage();
  })();

  // =========================================================================
  // 3. 模块：批量加水印 / 盖电子印章
  // =========================================================================
  (() => {
    let wmFiles = [], logoImg = null, previewImg = null;
    const wmType = document.getElementById('wmType'), wmText = document.getElementById('wmText');
    const wmLayout = document.getElementById('wmLayout'), wmSize = document.getElementById('wmSize');
    const wmAlpha = document.getElementById('wmAlpha'), wmColor = document.getElementById('wmColor');
    const wmAngle = document.getElementById('wmAngle'), pCanvas = document.getElementById('wmPreviewCanvas');
    const wmStats = document.getElementById('wmStats'), wmList = document.getElementById('wmList');
    const wmBtnExport = document.getElementById('wmBtnExport'), wmBtnClear = document.getElementById('wmBtnClear');

    function syncTypeUi() {
      document.getElementById('wmTextField').classList.toggle('hidden', wmType.value !== 'text');
      document.getElementById('wmLogoField').classList.toggle('hidden', wmType.value !== 'logo');
    }
    wmType.addEventListener('change', () => { syncTypeUi(); drawPreview(); });

    document.getElementById('wmLogoInput').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      logoImg = (await loadImageFromFile(f)).img;
      document.getElementById('wmLogoHint').textContent = `已载入：${f.name}`;
      drawPreview();
    });

    // 接收来自「书法印章生成器」的一键同步
    onWatermarkImportSeal = async (dataUrl, sealName) => {
      logoImg = await loadImageFromUrl(dataUrl);
      wmType.value = 'logo';
      wmLayout.value = 'br';
      wmAlpha.value = '90';
      wmAngle.value = '0';
      wmSize.value = '6';
      syncTypeUi();
      document.getElementById('wmLogoHint').textContent = `✅ 已同步印章：「${sealName}」`;
      drawPreview();
      switchTab('watermark');
      showToast(`已将印章「${sealName}」载入批量盖章！拖入作业即可一键盖章`);
    };

    function applyWm(canvas, img) {
      canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const type = wmType.value, layout = wmLayout.value;
      const sr = parseFloat(wmSize.value) / 100, alpha = parseInt(wmAlpha.value, 10) / 100;
      const ang = (parseFloat(wmAngle.value) || 0) * Math.PI / 180;
      const base = Math.min(canvas.width, canvas.height);

      ctx.save(); ctx.globalAlpha = alpha;
      const drawUnit = (cx, cy) => {
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
        if (type === 'logo' && logoImg) {
          const tw = base * sr * 2.6, th = tw * (logoImg.naturalHeight / logoImg.naturalWidth);
          ctx.drawImage(logoImg, -tw / 2, -th / 2, tw, th);
        } else {
          const txt = wmText.value.trim() || '邵峰练字';
          ctx.font = `bold ${Math.max(16, Math.round(base * sr))}px "KaiTi","Microsoft YaHei",sans-serif`;
          ctx.fillStyle = wmColor.value; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(txt, 0, 0);
        }
        ctx.restore();
      };

      if (layout === 'tile') {
        const sx = Math.max(160, Math.round(base * sr * 9.5)), sy = Math.max(120, Math.round(base * sr * 6.5));
        for (let y = -sy; y < canvas.height + sy; y += sy) {
          for (let x = -sx; x < canvas.width + sx; x += sx) drawUnit(x + ((Math.round(y / sy) % 2) ? sx / 2 : 0), y);
        }
      } else {
        const px = canvas.width * 0.13, py = canvas.height * 0.1;
        if (layout === 'br') drawUnit(canvas.width - px, canvas.height - py);
        else if (layout === 'bl') drawUnit(px, canvas.height - py);
        else if (layout === 'tr') drawUnit(canvas.width - px, py);
        else drawUnit(canvas.width / 2, canvas.height / 2);
      }
      ctx.restore();
    }

    function drawPreview() {
      document.getElementById('wmSizeVal').textContent = wmSize.value + '%';
      document.getElementById('wmAlphaVal').textContent = wmAlpha.value + '%';
      if (!previewImg) {
        pCanvas.width = 500; pCanvas.height = 290;
        const ctx = pCanvas.getContext('2d');
        ctx.fillStyle = '#f5f5f0'; ctx.fillRect(0, 0, 500, 290);
        ctx.fillStyle = '#78716c'; ctx.font = '17px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('请先在上方添加需要加水印/盖章的图片', 250, 150);
        return;
      }
      applyWm(pCanvas, previewImg);
    }

    function renderList() {
      wmStats.innerHTML = `<span>已选 <strong>${wmFiles.length}</strong> 张</span>`;
      wmBtnExport.disabled = !wmFiles.length; wmBtnClear.disabled = !wmFiles.length;
      if (!wmFiles.length) { wmList.innerHTML = '<div class="empty">添加图片后可预览并一键批量导出</div>'; previewImg = null; drawPreview(); return; }
      wmList.innerHTML = wmFiles.map((f, i) => `<div class="file-card" style="grid-template-columns:1fr auto;">
        <div class="file-info"><div class="file-name">${i + 1}. ${f.name}</div><div class="file-meta">${formatBytes(f.size)}</div></div>
        <button class="btn btn-outline btn-sm" data-rm="${i}">✕</button></div>`).join('');
    }

    bindDropzone(document.getElementById('wmDrop'), document.getElementById('wmInput'), async (fs) => {
      const valid = fs.filter((x) => x.type.startsWith('image/')); if (!valid.length) return;
      wmFiles.push(...valid);
      if (!previewImg) previewImg = (await loadImageFromFile(wmFiles[0])).img;
      renderList(); drawPreview();
    });
    wmList.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-rm]'); if (!b) return;
      wmFiles.splice(parseInt(b.dataset.rm, 10), 1);
      previewImg = wmFiles.length ? (await loadImageFromFile(wmFiles[0])).img : null;
      renderList(); drawPreview();
    });
    wmBtnClear.addEventListener('click', () => { wmFiles = []; renderList(); });
    wmBtnExport.addEventListener('click', async () => {
      wmBtnExport.disabled = true; wmBtnExport.textContent = '⏳ 批量处理中...';
      try {
        const out = [], tmp = document.createElement('canvas');
        for (const f of wmFiles) {
          const ld = await loadImageFromFile(f);
          applyWm(tmp, ld.img); URL.revokeObjectURL(ld.url);
          out.push({ name: stripExt(f.name) + '_邵峰练字.jpg', blob: await canvasToBlob(tmp, 'image/jpeg', 0.92) });
        }
        if (out.length === 1) downloadBlob(out[0].blob, out[0].name);
        else downloadBlob(await makeZip(out), `邵峰练字_批量水印盖章_${timestampStr()}.zip`);
      } finally { wmBtnExport.textContent = '📦 批量生成下载'; wmBtnExport.disabled = !wmFiles.length; }
    });
    [wmText, wmLayout, wmSize, wmAlpha, wmColor, wmAngle].forEach((el) => el.addEventListener('input', drawPreview));
    drawPreview();
  })();

  // =========================================================================
  // 4. 模块：拍照变白底黑字
  // =========================================================================
  (() => {
    let items = [], nid = 1, busy = false;
    const scMode = document.getElementById('scMode'), scWhite = document.getElementById('scWhite'), scDark = document.getElementById('scDark');
    const scStats = document.getElementById('scStats'), scList = document.getElementById('scList');
    const scBtnRedo = document.getElementById('scBtnRedo'), scBtnZip = document.getElementById('scBtnZip'), scBtnClear = document.getElementById('scBtnClear');

    scWhite.addEventListener('input', () => { document.getElementById('scWhiteVal').textContent = scWhite.value + '%'; });
    scDark.addEventListener('input', () => { document.getElementById('scDarkVal').textContent = scDark.value + '%'; });

    async function enhance(img) {
      let w = img.naturalWidth, h = img.naturalHeight;
      if (Math.max(w, h) > 2600) { const s = 2600 / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0, w, h);

      const bgC = document.createElement('canvas'); bgC.width = Math.max(16, Math.round(w / 18)); bgC.height = Math.max(16, Math.round(h / 18));
      const bgCtx = bgC.getContext('2d'); bgCtx.filter = 'blur(4px)'; bgCtx.drawImage(c, 0, 0, bgC.width, bgC.height);
      const fullBg = document.createElement('canvas'); fullBg.width = w; fullBg.height = h;
      const fCtx = fullBg.getContext('2d', { willReadFrequently: true }); fCtx.drawImage(bgC, 0, 0, w, h);

      const src = ctx.getImageData(0, 0, w, h), bgD = fCtx.getImageData(0, 0, w, h).data, d = src.data;
      const mode = scMode.value, whiteCut = 255 - (parseInt(scWhite.value, 10) / 100) * 75;
      const blackCut = (parseInt(scDark.value, 10) / 100) * 110, span = Math.max(15, whiteCut - blackCut);

      for (let i = 0; i < d.length; i += 4) {
        let r = Math.min(255, (d[i] / Math.max(40, bgD[i])) * 245);
        let g = Math.min(255, (d[i + 1] / Math.max(40, bgD[i + 1])) * 245);
        let b = Math.min(255, (d[i + 2] / Math.max(40, bgD[i + 2])) * 245);
        if (mode === 'color') {
          d[i] = Math.max(0, Math.min(255, ((r - blackCut) / span) * 255));
          d[i + 1] = Math.max(0, Math.min(255, ((g - blackCut) / span) * 255));
          d[i + 2] = Math.max(0, Math.min(255, ((b - blackCut) / span) * 255));
        } else {
          let lum = Math.max(0, Math.min(255, ((0.299 * r + 0.587 * g + 0.114 * b - blackCut) / span) * 255));
          if (mode === 'bw') lum = lum > 175 ? 255 : (lum < 110 ? 0 : lum);
          d[i] = d[i + 1] = d[i + 2] = lum;
        }
      }
      ctx.putImageData(src, 0, 0);
      return canvasToBlob(c, 'image/jpeg', 0.92);
    }

    async function runScan(list) {
      if (busy) return; busy = true; render();
      for (const it of list) {
        it.status = 'working'; render();
        try {
          const ld = await loadImageFromFile(it.file);
          if (it.origUrl) URL.revokeObjectURL(it.origUrl); it.origUrl = ld.url;
          const b = await enhance(ld.img);
          if (it.resUrl) URL.revokeObjectURL(it.resUrl); it.resBlob = b; it.resUrl = URL.createObjectURL(b);
          it.status = 'done';
        } catch (e) { it.status = 'error'; it.err = e.message; }
        render();
      }
      busy = false; render();
    }

    function render() {
      const done = items.filter((i) => i.status === 'done');
      scBtnRedo.disabled = !items.length || busy; scBtnClear.disabled = !items.length || busy; scBtnZip.disabled = !done.length || busy;
      scStats.innerHTML = items.length ? `<span>已处理 <strong>${done.length}/${items.length}</strong> 张</span>` : '<span>尚未添加照片</span>';
      if (!items.length) { scList.innerHTML = '<div class="empty">拖入照片后自动变白底黑字</div>'; return; }
      scList.innerHTML = items.map((it) => `<div class="file-card" data-id="${it.id}">
        <div class="thumb" data-act="cmp">${it.resUrl || it.origUrl ? `<img src="${it.resUrl || it.origUrl}">` : ''}</div>
        <div class="file-info"><div class="file-name">${it.file.name}</div><div class="file-meta">${it.status === 'done' ? `<span class="tag tag-green">已漂白 · ${formatBytes(it.resBlob.size)}</span>` : '<span class="tag tag-amber">处理中...</span>'}</div></div>
        <div class="file-actions">${it.status === 'done' ? '<button class="btn btn-outline btn-sm" data-act="cmp">🔍 对比</button><button class="btn btn-primary btn-sm" data-act="dl">⬇️ 下载</button>' : ''}<button class="btn btn-outline btn-sm" data-act="del">✕</button></div>
      </div>`).join('');
    }

    bindDropzone(document.getElementById('scDrop'), document.getElementById('scInput'), (fs) => {
      const valid = fs.filter((f) => f.type.startsWith('image/')); if (!valid.length) return;
      const added = valid.map((file) => ({ id: nid++, file, status: 'pending' })); items.push(...added); render(); runScan(added);
    });
    scList.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const id = parseInt(b.closest('.file-card').dataset.id, 10), it = items.find((x) => x.id === id); if (!it) return;
      if (b.dataset.act === 'dl') downloadBlob(it.resBlob, stripExt(it.file.name) + '_白底黑字.jpg');
      else if (b.dataset.act === 'cmp') openCompare(it.file.name, it.origUrl, formatBytes(it.file.size), it.resUrl, formatBytes(it.resBlob.size));
      else if (b.dataset.act === 'del') { if (it.origUrl) URL.revokeObjectURL(it.origUrl); if (it.resUrl) URL.revokeObjectURL(it.resUrl); items = items.filter((x) => x.id !== id); render(); }
    });
    scBtnRedo.addEventListener('click', () => runScan(items));
    scBtnClear.addEventListener('click', () => { items.forEach((i) => { if (i.origUrl) URL.revokeObjectURL(i.origUrl); if (i.resUrl) URL.revokeObjectURL(i.resUrl); }); items = []; render(); });
    scBtnZip.addEventListener('click', async () => {
      const done = items.filter((i) => i.status === 'done'); if (!done.length) return;
      if (done.length === 1) downloadBlob(done[0].resBlob, stripExt(done[0].file.name) + '_白底黑字.jpg');
      else downloadBlob(await makeZip(done.map((i) => ({ name: stripExt(i.file.name) + '_白底黑字.jpg', blob: i.resBlob }))), `邵峰练字_白底黑字_${timestampStr()}.zip`);
    });
  })();

  // =========================================================================
  // 5. 模块：多图合 PDF
  // =========================================================================
  (() => {
    let pdfItems = [];
    const pdfQ = document.getElementById('pdfQ'), pdfStats = document.getElementById('pdfStats'), pdfList = document.getElementById('pdfList');
    const pdfBtnMake = document.getElementById('pdfBtnMake'), pdfBtnClear = document.getElementById('pdfBtnClear');
    pdfQ.addEventListener('input', () => { document.getElementById('pdfQVal').textContent = pdfQ.value + '%'; });

    function render() {
      pdfStats.innerHTML = `<span>已选 <strong>${pdfItems.length}</strong> 页</span>`;
      pdfBtnMake.disabled = !pdfItems.length; pdfBtnClear.disabled = !pdfItems.length;
      if (!pdfItems.length) { pdfList.innerHTML = '<div class="empty">拖入图片后可调整顺序，一键合成 PDF</div>'; return; }
      pdfList.innerHTML = pdfItems.map((it, i) => `<div class="file-card" data-idx="${i}">
        <div class="thumb"><img src="${it.url}"></div>
        <div class="file-info"><div class="file-name">第 ${i + 1} 页 · ${it.file.name}</div><div class="file-meta"><span>${it.w}×${it.h}</span><span>${formatBytes(it.file.size)}</span></div></div>
        <div class="file-actions"><button class="btn btn-outline btn-sm" data-act="up" ${i === 0 ? 'disabled' : ''}>↑</button><button class="btn btn-outline btn-sm" data-act="down" ${i === pdfItems.length - 1 ? 'disabled' : ''}>↓</button><button class="btn btn-outline btn-sm" data-act="del">✕</button></div>
      </div>`).join('');
    }
    bindDropzone(document.getElementById('pdfDrop'), document.getElementById('pdfInput'), async (fs) => {
      for (const f of fs.filter((x) => x.type.startsWith('image/'))) { const ld = await loadImageFromFile(f); pdfItems.push({ file: f, url: ld.url, img: ld.img, w: ld.w, h: ld.h }); }
      render();
    });
    pdfList.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const i = parseInt(b.closest('.file-card').dataset.idx, 10);
      if (b.dataset.act === 'up' && i > 0) [pdfItems[i - 1], pdfItems[i]] = [pdfItems[i], pdfItems[i - 1]];
      else if (b.dataset.act === 'down' && i < pdfItems.length - 1) [pdfItems[i + 1], pdfItems[i]] = [pdfItems[i], pdfItems[i + 1]];
      else if (b.dataset.act === 'del') { URL.revokeObjectURL(pdfItems[i].url); pdfItems.splice(i, 1); }
      render();
    });
    pdfBtnClear.addEventListener('click', () => { pdfItems.forEach((i) => URL.revokeObjectURL(i.url)); pdfItems = []; render(); });
    pdfBtnMake.addEventListener('click', async () => {
      if (!pdfItems.length) return;
      pdfBtnMake.disabled = true; pdfBtnMake.textContent = '⏳ 正在合成 PDF...';
      try {
        const orient = document.getElementById('pdfOrient').value, margin = parseFloat(document.getElementById('pdfMargin').value) || 0;
        const q = parseInt(pdfQ.value, 10) / 100, tmp = document.createElement('canvas'), ctx = tmp.getContext('2d'), pages = [];
        for (const it of pdfItems) {
          let w = it.w, h = it.h;
          if (Math.max(w, h) > 2200) { const s = 2200 / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
          tmp.width = w; tmp.height = h; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(it.img, 0, 0, w, h);
          const jb = await canvasToBlob(tmp, 'image/jpeg', q);
          const isL = orient === 'landscape' || (orient === 'auto' && w > h);
          const pW = isL ? 841.89 : 595.28, pH = isL ? 595.28 : 841.89;
          const sc = Math.min((pW - margin * 2) / w, (pH - margin * 2) / h), dW = w * sc, dH = h * sc;
          pages.push({ jpegBytes: new Uint8Array(await jb.arrayBuffer()), imgW: w, imgH: h, pageW: pW, pageH: pH, drawX: (pW - dW) / 2, drawY: (pH - dH) / 2, drawW: dW, drawH: dH });
        }
        downloadBlob(buildPdfFromJpegs(pages), (document.getElementById('pdfName').value.trim() || '邵峰练字合集') + '.pdf');
      } finally { pdfBtnMake.textContent = '📥 一键生成下载 PDF'; pdfBtnMake.disabled = !pdfItems.length; }
    });
  })();

  // =========================================================================
  // 6. 模块：自定义 A4 练字帖生成器
  // =========================================================================
  let cbCustomFont = null;
  function createGridSvg(type, size, color, ch, cColor, font) {
    const isPy = type === 'pinyin', pyH = isPy ? Math.round(size * 0.42) : 0, totalH = size + pyH, y0 = pyH;
    let lines = '';
    if (isPy) {
      lines += `<rect x="0.5" y="0.5" width="${size - 1}" height="${pyH}" fill="none" stroke="${color}" stroke-width="1"/>` +
        `<line x1="0" y1="${pyH * 0.14}" x2="${size}" y2="${pyH * 0.14}" stroke="${color}" stroke-width="0.6" stroke-opacity="0.5"/>` +
        `<line x1="0" y1="${pyH * 0.4}" x2="${size}" y2="${pyH * 0.4}" stroke="${color}" stroke-width="0.6" stroke-dasharray="3,2" stroke-opacity="0.65"/>` +
        `<line x1="0" y1="${pyH * 0.68}" x2="${size}" y2="${pyH * 0.68}" stroke="${color}" stroke-width="0.6" stroke-dasharray="3,2" stroke-opacity="0.65"/>` +
        `<line x1="0" y1="${pyH * 0.92}" x2="${size}" y2="${pyH * 0.92}" stroke="${color}" stroke-width="0.6" stroke-opacity="0.5"/>`;
    }
    lines += `<rect x="0.5" y="${y0 + 0.5}" width="${size - 1}" height="${size - 1}" fill="none" stroke="${color}" stroke-width="1.3"/>`;
    if (type === 'tian' || type === 'pinyin') {
      lines += `<line x1="${size / 2}" y1="${y0}" x2="${size / 2}" y2="${y0 + size}" stroke="${color}" stroke-width="0.7" stroke-dasharray="3,3" stroke-opacity="0.6"/>` +
        `<line x1="0" y1="${y0 + size / 2}" x2="${size}" y2="${y0 + size / 2}" stroke="${color}" stroke-width="0.7" stroke-dasharray="3,3" stroke-opacity="0.6"/>`;
    } else if (type === 'mi') {
      lines += `<line x1="${size / 2}" y1="${y0}" x2="${size / 2}" y2="${y0 + size}" stroke="${color}" stroke-width="0.7" stroke-dasharray="3,3" stroke-opacity="0.55"/>` +
        `<line x1="0" y1="${y0 + size / 2}" x2="${size}" y2="${y0 + size / 2}" stroke="${color}" stroke-width="0.7" stroke-dasharray="3,3" stroke-opacity="0.55"/>` +
        `<line x1="0" y1="${y0}" x2="${size}" y2="${y0 + size}" stroke="${color}" stroke-width="0.6" stroke-dasharray="3,3" stroke-opacity="0.45"/>` +
        `<line x1="${size}" y1="${y0}" x2="0" y2="${y0 + size}" stroke="${color}" stroke-width="0.6" stroke-dasharray="3,3" stroke-opacity="0.45"/>`;
    } else if (type === 'hui') {
      lines += `<rect x="${size * 0.2}" y="${y0 + size * 0.14}" width="${size * 0.6}" height="${size * 0.72}" fill="none" stroke="${color}" stroke-width="0.8" stroke-dasharray="3,2" stroke-opacity="0.65"/>` +
        `<line x1="${size / 2}" y1="${y0}" x2="${size / 2}" y2="${y0 + size}" stroke="${color}" stroke-width="0.5" stroke-dasharray="2,3" stroke-opacity="0.4"/>` +
        `<line x1="0" y1="${y0 + size / 2}" x2="${size}" y2="${y0 + size / 2}" stroke="${color}" stroke-width="0.5" stroke-dasharray="2,3" stroke-opacity="0.4"/>`;
    }
    const chSvg = ch ? `<text x="${size / 2}" y="${y0 + size * 0.54}" text-anchor="middle" dominant-baseline="central" font-size="${Math.round(size * 0.74)}" fill="${cColor}" font-family="${font}">${ch}</text>` : '';
    return `<svg width="${size}" height="${totalH}" viewBox="0 0 ${size} ${totalH}" style="display:block;flex-shrink:0;margin-left:-1px;">${lines}${chSvg}</svg>`;
  }

  function renderCopybook() {
    const chars = Array.from(document.getElementById('cbText').value.replace(/[\s\r\n]/g, ''));
    const title = document.getElementById('cbTitle').value.trim() || '邵峰练字 · 每日练字';
    const footer = document.getElementById('cbFooter').value.trim();
    const mode = document.getElementById('cbMode').value, gridType = document.getElementById('cbGridType').value;
    const cols = parseInt(document.getElementById('cbCols').value, 10);
    const traceCount = Math.min(cols, parseInt(document.getElementById('cbTraceCount').value, 10));
    const gridColor = document.getElementById('cbGridColor').value;
    const traceAlpha = parseInt(document.getElementById('cbTraceAlpha').value, 10) / 100;
    const font = cbCustomFont || document.getElementById('cbFont').value;

    document.getElementById('cbTraceVal').textContent = `${traceCount} 格`;
    document.getElementById('cbTraceAlphaVal').textContent = `${Math.round(traceAlpha * 100)}%`;
    document.getElementById('cbTraceField').classList.toggle('hidden', mode !== 'row');

    const cellSize = Math.floor(702 / cols);
    const rowH = (gridType === 'pinyin' ? Math.round(cellSize * 1.42) : cellSize) + 12;
    const rowsPerPage = Math.max(4, Math.floor(920 / rowH));

    const allRows = [];
    if (!chars.length) {
      for (let r = 0; r < rowsPerPage; r++) allRows.push(Array.from({ length: cols }, () => ({ ch: '', alpha: 0 })));
    } else if (mode === 'row') {
      for (const ch of chars) allRows.push(Array.from({ length: cols }, (_, c) => ({ ch: c < traceCount ? ch : '', alpha: c === 0 ? 0.92 : (c < traceCount ? traceAlpha : 0) })));
    } else {
      for (let i = 0; i < chars.length; i += cols) allRows.push(Array.from({ length: cols }, (_, c) => { const ch = chars[i + c] || ''; return { ch, alpha: ch ? traceAlpha : 0 }; }));
    }

    const totalPages = Math.max(1, Math.ceil(allRows.length / rowsPerPage));
    const html = [];
    for (let p = 0; p < totalPages; p++) {
      const slice = allRows.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
      while (slice.length < rowsPerPage) slice.push(Array.from({ length: cols }, () => ({ ch: '', alpha: 0 })));
      const rowsHtml = slice.map((row) => '<div class="sheet-row">' + row.map((cell) => createGridSvg(gridType, cellSize, gridColor, cell.ch, cell.alpha > 0.8 ? '#111' : `rgba(17,17,17,${cell.alpha.toFixed(2)})`, font)).join('') + '</div>').join('');
      html.push(`<div class="a4-page" style="color:${gridColor};">
        <div class="sheet-header"><div class="sheet-title">${title}</div><div class="sheet-meta"><span>姓名：__________</span><span>日期：____月____日</span><span>评分：______</span></div></div>
        <div class="sheet-grid-area">${rowsHtml}</div>
        <div class="sheet-footer"><span>${footer}</span><span>第 ${p + 1} / ${totalPages} 页</span></div>
      </div>`);
    }
    document.getElementById('cbPreviewWrap').innerHTML = html.join('');
  }
  ['cbText', 'cbTitle', 'cbFooter', 'cbMode', 'cbGridType', 'cbCols', 'cbTraceCount', 'cbGridColor', 'cbTraceAlpha', 'cbFont']
    .forEach((id) => document.getElementById(id).addEventListener('input', renderCopybook));
  document.getElementById('cbSampleBtns').addEventListener('click', (e) => {
    const b = e.target.closest('.preset-btn'); if (!b) return;
    document.getElementById('cbText').value = b.dataset.txt; renderCopybook();
  });
  document.getElementById('cbCustomFont').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const fn = 'CbFont_' + Date.now(), ff = new FontFace(fn, await f.arrayBuffer());
      await ff.load(); document.fonts.add(ff); cbCustomFont = `'${fn}', serif`;
      document.getElementById('cbFontHint').textContent = `已加载：${f.name}`; renderCopybook();
    } catch { showToast('字体加载失败，请确认是有效的 .ttf / .otf 文件'); }
  });
  document.getElementById('cbBtnPrint').addEventListener('click', () => window.print());

  // =========================================================================
  // 7. 模块：印章与圆形专用章生成器（v3.2：支持中国圆形环绕公章样式 + 传统书法章）
  // =========================================================================
  (() => {
    const canvas = document.getElementById('sealCanvas');
    const ctx = canvas.getContext('2d');
    let sealMode = 'round_official'; // 'round_official' | 'calligraphy'
    let sealCustomFont = null;

    // 圆形/椭圆专用章全套精细控件
    const elOffShape = document.getElementById('offShape');
    const elOffRingStyle = document.getElementById('offRingStyle');
    const elOffInnerGap = document.getElementById('offInnerGap');
    const elOffTop = document.getElementById('offTopText');
    const elOffMargin = document.getElementById('offMargin');
    const elOffFontSize = document.getElementById('offFontSize');
    const elOffStretch = document.getElementById('offStretch');
    const elOffArc = document.getElementById('offArc');
    const elOffRotate = document.getElementById('offRotate');
    const elOffBold = document.getElementById('offBold');
    const elOffCenterType = document.getElementById('offCenterType');
    const elOffCenterChar = document.getElementById('offCenterChar');
    const elOffStarSize = document.getElementById('offStarSize');
    const elOffStarY = document.getElementById('offStarY');
    const elOffMid = document.getElementById('offMidText');
    const elOffMidSize = document.getElementById('offMidSize');
    const elOffMidY = document.getElementById('offMidY');
    const elOffMidSpace = document.getElementById('offMidSpace');
    const elOffBot = document.getElementById('offBotText');
    const elOffBotMargin = document.getElementById('offBotMargin');
    const elOffBotSize = document.getElementById('offBotSize');
    const elOffBotArc = document.getElementById('offBotArc');
    const elOffAutoFit = document.getElementById('offAutoFit');
    const elSealStatusPill = document.getElementById('sealStatusPill');

    // 传统书法章控件
    const elText = document.getElementById('sealText');
    const elStyle = document.getElementById('sealStyle');
    const elShape = document.getElementById('sealShape');
    const elDir = document.getElementById('sealDir');
    const elScale = document.getElementById('sealScale');

    // 通用控件
    const elFont = document.getElementById('sealFont');
    const elColor = document.getElementById('sealColor');
    const elBorder = document.getElementById('sealBorder');
    const elWear = document.getElementById('sealWear');

    function syncStretchPresetHighlight(val) {
      document.querySelectorAll('#offStretchPresets .preset-btn').forEach((b) => {
        b.classList.toggle('active', parseInt(b.dataset.stretch, 10) === parseInt(val, 10));
      });
    }

    function applySmartAutoFit() {
      if (!elOffAutoFit || !elOffAutoFit.checked) return;
      const isEllipse = elOffShape.value === 'ellipse';
      const n = Math.max(1, Array.from(elOffTop.value.trim() || '邵峰练字书法培训中心').length);
      const st = parseInt(elOffStretch.value, 10) / 100;

      // 根据字数和当前是否拉伸，自动算出最舒服且不打架的字号与张角弧度
      let autoSize, autoArc;
      if (isEllipse) {
        autoSize = n <= 8 ? 64 : (n <= 12 ? 56 : Math.max(38, Math.round(56 - (n - 12) * 2.2)));
        autoArc = Math.min(238, Math.max(120, Math.round(70 + n * 14)));
      } else {
        const baseSize = n <= 6 ? 78 : (n <= 10 ? 68 : (n <= 14 ? 58 : Math.max(38, Math.round(58 - (n - 14) * 2.4))));
        // 原字形(100%)较宽，字数较多时自动微调字号避免重叠；瘦长(72%)时可适当更挺拔
        autoSize = Math.round(baseSize * (st >= 0.95 ? 0.94 : (st <= 0.78 ? 1.08 : 1.0)));
        autoArc = Math.min(272, Math.max(130, Math.round(76 + n * 16.5)));
      }
      elOffFontSize.value = String(Math.max(32, Math.min(112, autoSize)));
      elOffArc.value = String(Math.max(110, Math.min(310, autoArc)));
    }

    document.getElementById('sealModeTabs').addEventListener('click', (e) => {
      const b = e.target.closest('.sub-tab'); if (!b) return;
      sealMode = b.dataset.smode;
      document.querySelectorAll('#sealModeTabs .sub-tab').forEach((x) => x.classList.toggle('active', x === b));
      document.getElementById('sealOfficialBox').classList.toggle('hidden', sealMode !== 'round_official');
      document.getElementById('sealCalligBox').classList.toggle('hidden', sealMode !== 'calligraphy');
      drawSeal();
    });

    document.getElementById('offStretchPresets').addEventListener('click', (e) => {
      const b = e.target.closest('.preset-btn'); if (!b) return;
      elOffStretch.value = b.dataset.stretch;
      syncStretchPresetHighlight(b.dataset.stretch);
      applySmartAutoFit();
      drawSeal();
    });

    document.getElementById('offBtnReset').addEventListener('click', () => {
      const isEllipse = elOffShape.value === 'ellipse';
      elOffAutoFit.checked = true;
      elOffStretch.value = '100';
      syncStretchPresetHighlight(100);
      elOffMargin.value = isEllipse ? '14' : '16';
      elOffRotate.value = '0';
      elOffBold.value = '0.5';
      elOffStarSize.value = '90';
      elOffStarY.value = '0';
      elOffMidSize.value = isEllipse ? '40' : '38';
      elOffMidY.value = isEllipse ? '64' : '134';
      elOffMidSpace.value = '3';
      elOffBotMargin.value = '16';
      elOffBotSize.value = '22';
      elOffBotArc.value = '76';
      elBorder.value = '16';
      elWear.value = '10';
      applySmartAutoFit();
      drawSeal();
      showToast('已一键回正为「原字形 · 标准对称比例」');
    });

    document.getElementById('offSealPresets').addEventListener('click', (e) => {
      const b = e.target.closest('.preset-btn'); if (!b) return;
      document.querySelectorAll('#offSealPresets .preset-btn').forEach((x) => x.classList.toggle('active', x === b));
      elOffShape.value = b.dataset.shape || 'circle';
      elOffTop.value = b.dataset.top || '';
      elOffMid.value = b.dataset.mid || '';
      elOffBot.value = b.dataset.bot || '';
      elOffCenterType.value = b.dataset.center || 'star';
      if (b.dataset.cchar) elOffCenterChar.value = b.dataset.cchar;
      elOffRingStyle.value = b.dataset.ring || 'single';
      elOffAutoFit.checked = true;
      if (elOffShape.value === 'ellipse') {
        elOffMidY.value = '64';
        elOffMidSize.value = '40';
        elOffMargin.value = '14';
      } else {
        elOffMidY.value = '134';
        elOffMidSize.value = '38';
        elOffMargin.value = '16';
      }
      elOffCenterChar.classList.toggle('hidden', elOffCenterType.value !== 'char');
      applySmartAutoFit();
      drawSeal();
    });

    elOffCenterType.addEventListener('change', () => {
      elOffCenterChar.classList.toggle('hidden', elOffCenterType.value !== 'char');
      drawSeal();
    });

    // 印泥颜色圆点色块联动
    document.getElementById('sealSwatches').addEventListener('click', (e) => {
      const sw = e.target.closest('.swatch-btn'); if (!sw) return;
      elColor.value = sw.dataset.col;
      document.querySelectorAll('#sealSwatches .swatch-btn').forEach((x) => x.classList.toggle('active', x === sw));
      drawSeal();
    });
    elColor.addEventListener('input', () => {
      document.querySelectorAll('#sealSwatches .swatch-btn').forEach((x) => x.classList.toggle('active', x.dataset.col.toLowerCase() === elColor.value.toLowerCase()));
    });

    // 当用户手动拖动高级字号/弧度滑块时，自动释放智能锁以便自由精调
    [elOffFontSize, elOffArc].forEach((el) => el.addEventListener('input', () => {
      if (elOffAutoFit) elOffAutoFit.checked = false;
    }));
    elOffStretch.addEventListener('input', () => {
      syncStretchPresetHighlight(elOffStretch.value);
      applySmartAutoFit();
    });
    [elOffTop, elOffShape, elOffAutoFit].forEach((el) => el.addEventListener('input', () => {
      applySmartAutoFit();
    }));

    document.getElementById('sealPresets').addEventListener('click', (e) => {
      const b = e.target.closest('.preset-btn'); if (!b) return;
      document.querySelectorAll('#sealPresets .preset-btn').forEach((x) => x.classList.toggle('active', x === b));
      elText.value = b.dataset.txt;
      elStyle.value = b.dataset.style;
      elShape.value = b.dataset.shape;
      drawSeal();
    });

    document.getElementById('sealCustomFont').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const fn = 'SealFont_' + Date.now(), ff = new FontFace(fn, await f.arrayBuffer());
        await ff.load(); document.fonts.add(ff); sealCustomFont = `'${fn}', serif`;
        showToast(`已加载印章字体：${f.name}`); drawSeal();
      } catch { showToast('印章字体加载失败'); }
    });

    function mulberry32(seed) {
      return function () {
        let t = (seed += 0x6d2b79f5);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    function drawRoundedRectPath(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    function drawFivePointStar(ctx, cx, cy, outerR, color) {
      const innerR = outerR * 0.382;
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? outerR : innerR;
        const x = cx + Math.cos(ang) * r;
        const y = cy + Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }

    function applySealWear(W, H, wear, seedBase, isRound, pad, rw, rh) {
      if (wear <= 0.01) return;
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      const rng = mulberry32(seedBase * 997 + W * 13);
      const dotCount = Math.round(wear * 1500);
      for (let i = 0; i < dotCount; i++) {
        const rx = rng() * W, ry = rng() * H;
        const rad = 0.6 + rng() * (2.2 * wear + 0.9);
        ctx.fillStyle = `rgba(0,0,0,${(0.22 + rng() * 0.58).toFixed(2)})`;
        ctx.beginPath();
        ctx.ellipse(rx, ry, rad, rad * (0.4 + rng() * 1.0), rng() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
      const edgeNicks = Math.round(wear * 22);
      for (let i = 0; i < edgeNicks; i++) {
        const ang = rng() * Math.PI * 2;
        const ex = isRound ? W / 2 + Math.cos(ang) * (rw / 2) : (rng() < 0.5 ? (rng() < 0.5 ? pad : W - pad) : pad + rng() * rw);
        const ey = isRound ? H / 2 + Math.sin(ang) * (rh / 2) : (rng() < 0.5 ? pad + rng() * rh : (rng() < 0.5 ? pad : H - pad));
        ctx.fillStyle = 'rgba(0,0,0,0.75)';
        ctx.beginPath();
        ctx.arc(ex, ey, 1.5 + rng() * 3.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 沿椭圆或正圆弧长均匀采样 N 个点（保证椭圆上的公章汉字间距同样均匀、法线角度精准！）
    function sampleEllipseArc(rx, ry, startAng, endAng, count) {
      if (count <= 0) return [];
      if (count === 1) {
        const mid = (startAng + endAng) / 2;
        const tx = -rx * Math.sin(mid), ty = ry * Math.cos(mid);
        return [{ x: rx * Math.cos(mid), y: ry * Math.sin(mid), tangent: Math.atan2(ty, tx) }];
      }
      const steps = 360;
      const pts = [];
      let totalLen = 0;
      let px = rx * Math.cos(startAng), py = ry * Math.sin(startAng);
      pts.push({ t: startAng, len: 0 });
      for (let i = 1; i <= steps; i++) {
        const t = startAng + ((endAng - startAng) * i) / steps;
        const x = rx * Math.cos(t), y = ry * Math.sin(t);
        totalLen += Math.hypot(x - px, y - py);
        pts.push({ t, len: totalLen });
        px = x; py = y;
      }
      const out = [];
      for (let i = 0; i < count; i++) {
        const target = (totalLen * i) / (count - 1);
        let lo = 0, hi = pts.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (pts[mid].len < target) lo = mid + 1; else hi = mid;
        }
        const t = pts[lo].t;
        const tx = -rx * Math.sin(t), ty = ry * Math.cos(t);
        out.push({ x: rx * Math.cos(t), y: ry * Math.sin(t), tangent: Math.atan2(ty, tx) });
      }
      return out;
    }

    function fillCharWithBold(ctx, ch, x, y, boldStroke, color) {
      ctx.fillStyle = color;
      ctx.fillText(ch, x, y);
      if (boldStroke > 0.05) {
        ctx.strokeStyle = color;
        ctx.lineWidth = boldStroke;
        ctx.lineJoin = 'round';
        ctx.strokeText(ch, x, y);
      }
    }

    function drawRoundOfficialSeal(font, color, borderW, wear) {
      const isEllipse = elOffShape.value === 'ellipse';
      const W = isEllipse ? 640 : 600;
      const H = isEllipse ? 480 : 600;
      canvas.width = W; canvas.height = H;
      ctx.clearRect(0, 0, W, H);

      const cx = W / 2, cy = H / 2;
      const pad = 22;
      const outerRx = W / 2 - pad - borderW / 2;
      const outerRy = H / 2 - pad - borderW / 2;

      const ringStyle = elOffRingStyle.value;
      const innerGap = parseInt(elOffInnerGap.value, 10);
      const topText = elOffTop.value.trim() || '邵峰练字书法培训中心';
      const topMargin = parseInt(elOffMargin.value, 10);
      const topFontSize = parseInt(elOffFontSize.value, 10);
      const stretchX = parseInt(elOffStretch.value, 10) / 100;
      const arcDeg = parseInt(elOffArc.value, 10);
      const rotDeg = parseInt(elOffRotate.value, 10);
      const boldStroke = parseFloat(elOffBold.value) || 0;

      const centerType = elOffCenterType.value;
      const starSize = parseInt(elOffStarSize.value, 10);
      const starY = parseInt(elOffStarY.value, 10);

      const midText = elOffMid.value.trim();
      const midSize = parseInt(elOffMidSize.value, 10);
      const midY = parseInt(elOffMidY.value, 10);
      const midSpace = parseInt(elOffMidSpace.value, 10);

      const botText = elOffBot.value.trim();
      const botMargin = parseInt(elOffBotMargin.value, 10);
      const botSize = parseInt(elOffBotSize.value, 10);
      const botArcDeg = parseInt(elOffBotArc.value, 10);

      // 实时刷新滑块数值显示（外圈松紧用大白话中文标示）
      const marginLabel = topMargin <= 8 ? `紧贴 (${topMargin}px)` : (topMargin <= 24 ? `标准 (${topMargin}px)` : `内收 (${topMargin}px)`);
      document.getElementById('offInnerGapVal').textContent = innerGap + ' px';
      document.getElementById('offMarginVal').textContent = marginLabel;
      document.getElementById('offFontSizeVal').textContent = topFontSize + ' px';
      document.getElementById('offStretchVal').textContent = Math.round(stretchX * 100) + '%';
      document.getElementById('offArcVal').textContent = arcDeg + '°';
      document.getElementById('offRotateVal').textContent = rotDeg + '°';
      document.getElementById('offBoldVal').textContent = boldStroke.toFixed(1);
      document.getElementById('offStarSizeVal').textContent = starSize + ' px';
      document.getElementById('offStarYVal').textContent = (starY >= 0 ? '+' : '') + starY + ' px';
      document.getElementById('offMidSizeVal').textContent = midSize + ' px';
      document.getElementById('offMidYVal').textContent = midY + ' px';
      document.getElementById('offMidSpaceVal').textContent = midSpace + ' px';
      document.getElementById('offBotMarginVal').textContent = botMargin + ' px';
      document.getElementById('offBotSizeVal').textContent = botSize + ' px';
      document.getElementById('offBotArcVal').textContent = botArcDeg + '°';

      // 1. 绘制外圆 / 椭圆边框（支持单粗圈 / 外粗内细双圈 / 等宽双圈）
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = borderW;
      ctx.beginPath();
      ctx.ellipse(cx, cy, outerRx, outerRy, 0, 0, Math.PI * 2);
      ctx.stroke();

      let innerInset = borderW / 2;
      if (ringStyle === 'double' || ringStyle === 'double_equal') {
        const innerW = ringStyle === 'double' ? Math.max(3, borderW * 0.32) : borderW * 0.72;
        const innerRx = Math.max(40, outerRx - borderW / 2 - innerGap - innerW / 2);
        const innerRy = Math.max(40, outerRy - borderW / 2 - innerGap - innerW / 2);
        ctx.lineWidth = innerW;
        ctx.beginPath();
        ctx.ellipse(cx, cy, innerRx, innerRy, 0, 0, Math.PI * 2);
        ctx.stroke();
        innerInset = borderW / 2 + innerGap + innerW;
      }

      // 2. 绘制外圈环绕主文字（严格按「离外圈距离 topMargin」内缩，字高舒展挺拔！）
      const topChars = Array.from(topText);
      const textRx = Math.max(40, outerRx - innerInset - topMargin - topFontSize * 0.48);
      const textRy = Math.max(40, outerRy - innerInset - topMargin - topFontSize * 0.48);
      if (topChars.length > 0) {
        const totalRad = (arcDeg * Math.PI) / 180;
        const centerAng = -Math.PI / 2 + (rotDeg * Math.PI) / 180;
        const startAng = centerAng - totalRad / 2;
        const endAng = centerAng + totalRad / 2;
        const pts = sampleEllipseArc(textRx, textRy, startAng, endAng, topChars.length);

        ctx.font = `bold ${topFontSize}px ${font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (let i = 0; i < topChars.length; i++) {
          const p = pts[i];
          ctx.save();
          ctx.translate(cx + p.x, cy + p.y);
          ctx.rotate(p.tangent);
          ctx.scale(stretchX, 1.0);
          fillCharWithBold(ctx, topChars[i], 0, 0, boldStroke, color);
          ctx.restore();
        }
      }

      // 3. 绘制中心图案（标准 14mm 五角星 或 自定义书法单字）
      if (centerType === 'star') {
        drawFivePointStar(ctx, cx, cy + starY, starSize, color);
      } else if (centerType === 'char') {
        const cch = (elOffCenterChar.value.trim() || '邵').slice(0, 2);
        ctx.font = `bold ${Math.round(starSize * (cch.length > 1 ? 1.05 : 1.45))}px ${font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        fillCharWithBold(ctx, cch, cx, cy + starY, boldStroke * 0.8, color);
      }

      // 4. 绘制中下方横排专用副文字（支持精确字间距与自动防溢出）
      if (midText) {
        const mChars = Array.from(midText);
        const midScaleX = Math.min(1, stretchX + 0.16);
        let curSize = midSize;
        ctx.font = `bold ${curSize}px ${font}`;
        const rawW = mChars.reduce((s, ch) => s + ctx.measureText(ch).width * midScaleX, 0) + midSpace * Math.max(0, mChars.length - 1);
        const maxAllowW = (outerRx - innerInset) * 1.38;
        if (rawW > maxAllowW && rawW > 0) {
          curSize = Math.max(16, Math.floor(curSize * (maxAllowW / rawW)));
          ctx.font = `bold ${curSize}px ${font}`;
        }
        const widths = mChars.map((ch) => ctx.measureText(ch).width * midScaleX);
        const totalMidW = widths.reduce((a, b) => a + b, 0) + midSpace * Math.max(0, mChars.length - 1);

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        let curX = cx - totalMidW / 2;
        for (let i = 0; i < mChars.length; i++) {
          const chCx = curX + widths[i] / 2;
          ctx.save();
          ctx.translate(chCx, cy + midY);
          ctx.scale(midScaleX, 1.04);
          fillCharWithBold(ctx, mChars[i], 0, 0, boldStroke * 0.7, color);
          ctx.restore();
          curX += widths[i] + midSpace;
        }
      }

      // 5. 绘制底部弧形防伪编码 / 小字（紧贴底圈，正向可读）
      if (botText) {
        const botChars = Array.from(botText);
        const botRx = Math.max(40, outerRx - innerInset - botMargin - botSize * 0.45);
        const botRy = Math.max(40, outerRy - innerInset - botMargin - botSize * 0.45);
        const botRad = (botArcDeg * Math.PI) / 180;
        // 自左向右沿底部弧线排列：参数角从 PI/2 + botRad/2 递减到 PI/2 - botRad/2
        const pts = sampleEllipseArc(botRx, botRy, Math.PI / 2 + botRad / 2, Math.PI / 2 - botRad / 2, botChars.length);

        ctx.font = `bold ${botSize}px ${font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = 0; i < botChars.length; i++) {
          const p = pts[i];
          ctx.save();
          ctx.translate(cx + p.x, cy + p.y);
          // 底部自左向右 tangent 方向与正向阅读差 180°
          ctx.rotate(p.tangent + Math.PI);
          ctx.scale(0.86, 1.0);
          fillCharWithBold(ctx, botChars[i], 0, 0, boldStroke * 0.35, color);
          ctx.restore();
        }
      }
      ctx.restore();

      applySealWear(W, H, wear, topText.charCodeAt(0) || 66, true, pad, outerRx * 2, outerRy * 2);
    }

    function drawCalligraphySeal(font, color, borderW, wear) {
      const text = (elText.value.trim() || '邵峰练字').replace(/\s+/g, '');
      const chars = Array.from(text);
      const style = elStyle.value;
      const shape = elShape.value;
      const dir = elDir.value;
      const scaleF = parseInt(elScale.value, 10) / 100;
      document.getElementById('sealScaleVal').textContent = Math.round(scaleF * 100) + '%';

      let W = 440, H = 440;
      if (shape === 'oval') { W = 310; H = 460; }
      else if (shape === 'tall') { W = 250; H = 480; }
      canvas.width = W; canvas.height = H;
      ctx.clearRect(0, 0, W, H);

      const pad = 20, rw = W - pad * 2, rh = H - pad * 2, cx = W / 2, cy = H / 2;
      const traceShape = () => {
        if (shape === 'square' || shape === 'tall') drawRoundedRectPath(ctx, pad, pad, rw, rh, 14);
        else if (shape === 'circle') { ctx.beginPath(); ctx.arc(cx, cy, rw / 2, 0, Math.PI * 2); }
        else { ctx.beginPath(); ctx.ellipse(cx, cy, rw / 2, rh / 2, 0, 0, Math.PI * 2); }
      };

      ctx.save();
      traceShape();
      if (style === 'bai') { ctx.fillStyle = color; ctx.fill(); }
      else { ctx.strokeStyle = color; ctx.lineWidth = borderW; ctx.stroke(); }

      const n = chars.length;
      const innerPad = pad + borderW + (shape === 'circle' || shape === 'oval' ? 28 : 16);
      const iw = W - innerPad * 2, ih = H - innerPad * 2;
      let cols = 1, rows = 1;
      if (shape === 'tall' || shape === 'oval') { cols = 1; rows = n; }
      else if (n <= 1) { cols = 1; rows = 1; }
      else if (n === 2) { cols = 2; rows = 1; }
      else if (n <= 4) { cols = 2; rows = 2; }
      else { cols = 2; rows = Math.ceil(n / 2); }

      const slots = [];
      if (cols === 1) { for (let i = 0; i < n; i++) slots.push({ ch: chars[i], c: 0, r: i }); }
      else if (dir === 'trad') {
        for (let i = 0; i < n; i++) slots.push({ ch: chars[i], c: cols - 1 - Math.floor(i / rows), r: i % rows });
      } else {
        for (let i = 0; i < n; i++) slots.push({ ch: chars[i], c: i % cols, r: Math.floor(i / cols) });
      }

      const cellW = iw / cols, cellH = ih / rows;
      const fontSize = Math.round(Math.min(cellW, cellH) * 0.86 * scaleF);
      ctx.fillStyle = style === 'bai' ? '#ffffff' : color;
      ctx.font = `bold ${fontSize}px ${font}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (style === 'bai') ctx.globalCompositeOperation = 'destination-out';

      for (const s of slots) {
        ctx.fillText(s.ch, innerPad + (s.c + 0.5) * cellW, innerPad + (s.r + 0.5) * cellH + fontSize * 0.04);
      }
      ctx.restore();

      applySealWear(W, H, wear, text.charCodeAt(0) || 66, shape === 'circle' || shape === 'oval', pad, rw, rh);
    }

    function drawSeal() {
      const color = elColor.value;
      const borderW = parseInt(elBorder.value, 10);
      const wear = parseInt(elWear.value, 10) / 100;
      const font = sealCustomFont || elFont.value;
      document.getElementById('sealBorderVal').textContent = borderW;
      document.getElementById('sealWearVal').textContent = Math.round(wear * 100) + '%';

      if (sealMode === 'round_official') {
        applySmartAutoFit();
        drawRoundOfficialSeal(font, color, borderW, wear);
      } else {
        drawCalligraphySeal(font, color, borderW, wear);
      }

      // 更新预览图下方的清晰状态胶囊（让用户一眼看清字体与是否拉伸）
      if (elSealStatusPill) {
        const fontLabel = sealCustomFont ? '自定义字库' : (elFont.options[elFont.selectedIndex]?.textContent.split('（')[0] || '宋体');
        if (sealMode === 'round_official') {
          const stPct = parseInt(elOffStretch.value, 10);
          const shapeState = stPct === 100 ? '原字形（未拉伸）' : (stPct < 100 ? `微瘦拉伸（${stPct}%）` : `加宽（${stPct}%）`);
          elSealStatusPill.textContent = `当前字体：${fontLabel} · 字形：${shapeState} · ${canvas.width}×${canvas.height} 透明PNG`;
        } else {
          elSealStatusPill.textContent = `当前字体：${fontLabel} · 传统篆刻章（原字形） · ${canvas.width}×${canvas.height} 透明PNG`;
        }
      }

      sharedSealDataUrl = canvas.toDataURL('image/png');
      loadImageFromUrl(sharedSealDataUrl).then((im) => { sharedSealImg = im; if (onCertRefresh) onCertRefresh(); });
    }

    [elOffShape, elOffRingStyle, elOffInnerGap, elOffTop, elOffMargin, elOffFontSize, elOffStretch, elOffArc, elOffRotate, elOffBold, elOffAutoFit,
     elOffCenterChar, elOffStarSize, elOffStarY, elOffMid, elOffMidSize, elOffMidY, elOffMidSpace, elOffBot, elOffBotMargin, elOffBotSize, elOffBotArc,
     elText, elStyle, elShape, elDir, elFont, elColor, elBorder, elWear, elScale]
      .forEach((el) => el && el.addEventListener('input', drawSeal));

    function currentSealName() {
      return sealMode === 'round_official'
        ? (elOffTop.value.trim() || '邵峰练字专用章')
        : (elText.value.trim() || '邵峰练字');
    }

    document.getElementById('sealBtnDl').addEventListener('click', async () => {
      const name = currentSealName() + '_印章.png';
      downloadBlob(await canvasToBlob(canvas, 'image/png'), name);
      showToast(`已导出透明印章：${name}`);
    });
    document.getElementById('sealBtnToWm').addEventListener('click', () => {
      if (onWatermarkImportSeal && sharedSealDataUrl) onWatermarkImportSeal(sharedSealDataUrl, currentSealName());
    });
    document.getElementById('sealBtnToCert').addEventListener('click', () => {
      switchTab('cert');
      showToast('已将当前印章同步加盖到学员喜报/奖状右下角！');
    });

    drawSeal();
  })();

  // =========================================================================
  // 8. 模块：优秀学员喜报 / 荣誉奖状生成器（全新！）
  // =========================================================================
  (() => {
    const canvas = document.getElementById('certCanvas');
    const ctx = canvas.getContext('2d');
    let workImg = null;

    const today = new Date();
    document.getElementById('certDate').value = `${today.getFullYear()}年${today.getMonth() + 1}月${today.getDate()}日`;

    const elLayout = document.getElementById('certLayout');
    const elTheme = document.getElementById('certTheme');
    const elOrg = document.getElementById('certOrg');
    const elTitle = document.getElementById('certTitle');
    const elStudent = document.getElementById('certStudent');
    const elAward = document.getElementById('certAward');
    const elDesc = document.getElementById('certDesc');
    const elDate = document.getElementById('certDate');
    const elCertFont = document.getElementById('certFont');

    document.getElementById('certPresets').addEventListener('click', (e) => {
      const b = e.target.closest('.preset-btn'); if (!b) return;
      document.querySelectorAll('#certPresets .preset-btn').forEach((x) => x.classList.toggle('active', x === b));
      elLayout.value = b.dataset.layout;
      elTitle.value = b.dataset.title;
      elAward.value = b.dataset.award;
      elTheme.value = b.dataset.theme;
      drawCert();
    });

    document.getElementById('certWorkInput').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      workImg = (await loadImageFromFile(f)).img;
      drawCert();
    });
    document.getElementById('certClearWork').addEventListener('click', () => {
      workImg = null; document.getElementById('certWorkInput').value = ''; drawCert();
    });

    function wrapText(ctx, text, x, y, maxW, lineH, align = 'center') {
      ctx.textAlign = align;
      const chars = Array.from(text);
      let line = '', curY = y;
      for (const ch of chars) {
        if (ch === '\n') { ctx.fillText(line, x, curY); line = ''; curY += lineH; continue; }
        const test = line + ch;
        if (ctx.measureText(test).width > maxW && line) {
          ctx.fillText(line, x, curY);
          line = ch; curY += lineH;
        } else line = test;
      }
      if (line) { ctx.fillText(line, x, curY); curY += lineH; }
      return curY;
    }

    function drawCornerOrnaments(ctx, x, y, w, h, color) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 4;
      const s = 34;
      const corners = [
        [x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]
      ];
      for (const [cx, cy, dx, dy] of corners) {
        ctx.beginPath();
        ctx.moveTo(cx, cy + dy * s); ctx.lineTo(cx, cy); ctx.lineTo(cx + dx * s, cy);
        ctx.moveTo(cx + dx * 12, cy + dy * 12); ctx.lineTo(cx + dx * 26, cy + dy * 12);
        ctx.moveTo(cx + dx * 12, cy + dy * 12); ctx.lineTo(cx + dx * 12, cy + dy * 26);
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawCert() {
      const isPoster = elLayout.value === 'poster';
      const theme = elTheme.value;
      const org = elOrg.value.trim() || '邵峰练字';
      const title = elTitle.value.trim() || '优秀学员喜报';
      const student = elStudent.value.trim() || '张小明 同学';
      const award = elAward.value.trim() || '本月书写进步之星';
      const desc = elDesc.value.trim();
      const dateStr = elDate.value.trim();
      const cFont = elCertFont ? elCertFont.value : '"KaiTi","STKaiti",serif';

      const W = isPoster ? 1080 : 1600;
      const H = isPoster ? 1480 : 1130;
      canvas.width = W; canvas.height = H;

      // 主题色配置
      const palettes = {
        redgold: { bg1: '#9e1c1c', bg2: '#7a1111', paper: '#fdf8ee', border: '#c89b3c', title: '#b91c1c', text: '#292524', accent: '#b91c1c', sub: '#78716c' },
        rice:    { bg1: '#dfd9c9', bg2: '#cfc7b4', paper: '#faf7ef', border: '#8c6d46', title: '#1c1917', text: '#292524', accent: '#b91c1c', sub: '#57534e' },
        green:   { bg1: '#23473d', bg2: '#1a362e', paper: '#f7f9f7', border: '#2f5d50', title: '#1e4238', text: '#1c1917', accent: '#b91c1c', sub: '#57534e' }
      };
      const pal = palettes[theme] || palettes.redgold;

      // 外底渐变
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, pal.bg1); grad.addColorStop(1, pal.bg2);
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

      // 内宣纸底板
      const m = isPoster ? 56 : 64;
      ctx.fillStyle = pal.paper;
      ctx.fillRect(m, m, W - m * 2, H - m * 2);

      // 双层国风边框 + 四角回纹
      ctx.strokeStyle = pal.border;
      ctx.lineWidth = 6; ctx.strokeRect(m + 18, m + 18, W - (m + 18) * 2, H - (m + 18) * 2);
      ctx.lineWidth = 2; ctx.strokeRect(m + 30, m + 30, W - (m + 30) * 2, H - (m + 30) * 2);
      drawCornerOrnaments(ctx, m + 38, m + 38, W - (m + 38) * 2, H - (m + 38) * 2, pal.border);

      // 顶部机构名缎带
      ctx.fillStyle = pal.border;
      ctx.font = `bold 34px ${cFont}`;
      ctx.textAlign = 'center';
      ctx.fillText(`✦  ${org}  ✦`, W / 2, m + 102);

      // 大标题
      ctx.fillStyle = pal.title;
      ctx.font = `bold ${isPoster ? 86 : 92}px ${cFont}`;
      ctx.fillText(title, W / 2, m + (isPoster ? 215 : 210));

      // 装饰横线
      ctx.strokeStyle = pal.border; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(W / 2 - 220, m + 245); ctx.lineTo(W / 2 + 220, m + 245); ctx.stroke();

      if (isPoster) {
        // 竖版喜报排版
        ctx.fillStyle = pal.text;
        ctx.font = `bold 58px ${cFont}`;
        ctx.fillText(`热烈祝贺  ${student}`, W / 2, m + 340);

        // 奖项金色高亮条
        const badgeW = Math.min(W - m * 2 - 140, Math.max(480, ctx.measureText(award).width + 120));
        ctx.fillStyle = pal.accent;
        ctx.fillRect(W / 2 - badgeW / 2, m + 385, badgeW, 88);
        ctx.fillStyle = '#fff9e6';
        ctx.font = `bold 44px ${cFont}`;
        ctx.fillText(`荣获「${award}」`, W / 2, m + 444);

        let curY = m + 530;
        if (workImg) {
          const boxW = W - m * 2 - 180, boxH = 380;
          const bx = (W - boxW) / 2;
          ctx.fillStyle = '#fff'; ctx.fillRect(bx - 8, curY - 8, boxW + 16, boxH + 16);
          ctx.strokeStyle = pal.border; ctx.lineWidth = 3; ctx.strokeRect(bx - 8, curY - 8, boxW + 16, boxH + 16);
          const sc = Math.min(boxW / workImg.naturalWidth, boxH / workImg.naturalHeight);
          const dw = workImg.naturalWidth * sc, dh = workImg.naturalHeight * sc;
          ctx.drawImage(workImg, bx + (boxW - dw) / 2, curY + (boxH - dh) / 2, dw, dh);
          curY += boxH + 54;
        } else {
          curY += 34;
        }

        ctx.fillStyle = pal.text;
        ctx.font = `34px ${cFont}`;
        wrapText(ctx, desc, W / 2, curY, W - m * 2 - 180, 56, 'center');

        // 右下角落款与印章
        const footY = H - m - 140;
        ctx.textAlign = 'right';
        ctx.fillStyle = pal.text;
        ctx.font = `bold 38px ${cFont}`;
        ctx.fillText(org, W - m - 96, footY);
        ctx.fillStyle = pal.sub;
        ctx.font = `28px ${cFont}`;
        ctx.fillText(dateStr, W - m - 96, footY + 48);

        if (sharedSealImg) {
          const ss = 166;
          ctx.save(); ctx.globalAlpha = 0.92;
          ctx.drawImage(sharedSealImg, W - m - 245, footY - 108, ss, ss * (sharedSealImg.naturalHeight / sharedSealImg.naturalWidth));
          ctx.restore();
        }
      } else {
        // 横版 A4 奖状排版
        ctx.textAlign = 'left';
        ctx.fillStyle = pal.text;
        ctx.font = `bold 54px ${cFont}`;
        ctx.fillText(`${student}：`, m + 120, m + 340);

        ctx.font = `40px ${cFont}`;
        const nextY = wrapText(ctx, `    ${desc}`, m + 120, m + 425, W - (m + 120) * 2, 64, 'left');

        ctx.textAlign = 'center';
        ctx.fillStyle = pal.accent;
        ctx.font = `bold 54px ${cFont}`;
        ctx.fillText(`特授予「${award}」荣誉称号`, W / 2, Math.max(nextY + 46, m + 650));

        const footY = H - m - 150;
        ctx.textAlign = 'right';
        ctx.fillStyle = pal.text;
        ctx.font = `bold 42px ${cFont}`;
        ctx.fillText(org, W - m - 130, footY);
        ctx.fillStyle = pal.sub;
        ctx.font = `32px ${cFont}`;
        ctx.fillText(dateStr, W - m - 130, footY + 52);

        if (sharedSealImg) {
          const ss = 182;
          ctx.save(); ctx.globalAlpha = 0.92;
          ctx.drawImage(sharedSealImg, W - m - 300, footY - 120, ss, ss * (sharedSealImg.naturalHeight / sharedSealImg.naturalWidth));
          ctx.restore();
        }
      }
    }

    onCertRefresh = drawCert;
    [elLayout, elTheme, elOrg, elTitle, elStudent, elAward, elDesc, elDate, elCertFont]
      .forEach((el) => el && el.addEventListener('input', drawCert));
    document.getElementById('certBtnDl').addEventListener('click', async () => {
      const stu = (elStudent.value.trim() || '学员').replace(/\s+/g, '');
      downloadBlob(await canvasToBlob(canvas, 'image/jpeg', 0.94), `邵峰练字_${stu}_${elTitle.value.trim() || '喜报'}.jpg`);
      showToast('高清喜报/奖状已导出！');
    });
    drawCert();
  })();

  // =========================================================================
  // 9~14. 模块：音视频 6 大工具（本地 FFmpeg 服务）
  // =========================================================================
  (() => {
    const mState = {};
    let bgmFileId = '';

    const cvMode = document.getElementById('cvMode');
    cvMode.addEventListener('change', () => {
      const isT = cvMode.value === 'target';
      document.getElementById('cvTargetField').classList.toggle('hidden', !isT);
      document.getElementById('cvCrfField').classList.toggle('hidden', isT);
    });
    document.getElementById('cvPresets').addEventListener('click', (e) => {
      const b = e.target.closest('.preset-btn');
      if (b) document.getElementById('cvTargetMB').value = b.dataset.mb;
    });

    async function uploadLocal(file) {
      const res = await fetch(`/api/upload?ext=${encodeURIComponent(getExt(file.name))}`, { method: 'POST', body: file });
      const d = await res.json();
      if (!d.ok) throw new Error(d.error || '文件上传本地服务失败');
      return d;
    }

    document.querySelectorAll('[data-mzone]').forEach((zone) => {
      const task = zone.dataset.mzone;
      const inp = zone.querySelector(`[data-minput="${task}"]`);
      const info = zone.querySelector(`[data-minfo="${task}"]`);

      async function onPick(file) {
        if (!file) return;
        info.classList.remove('hidden');
        info.textContent = `⏳ 正在读取：${file.name} (${formatBytes(file.size)})...`;
        try {
          const up = await uploadLocal(file);
          mState[task] = { fileId: up.fileId, fileName: file.name, size: up.size, duration: up.duration };
          info.textContent = `✅ 已载入：${file.name} · ${formatBytes(up.size)} · 时长 ${fmtDur(up.duration)}`;
        } catch (err) {
          info.textContent = `❌ 读取失败：${err.message}`;
        }
      }

      zone.addEventListener('click', () => inp.click());
      inp.addEventListener('change', () => { if (inp.files[0]) onPick(inp.files[0]); inp.value = ''; });
      ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('dragover'); }));
      ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('dragover'); }));
      zone.addEventListener('drop', (e) => { if (e.dataTransfer.files[0]) onPick(e.dataTransfer.files[0]); });
    });

    document.getElementById('veBgmInput').addEventListener('change', async (e) => {
      const f = e.target.files[0], st = document.getElementById('veBgmStatus');
      if (!f) { bgmFileId = ''; st.textContent = '未选择背景音乐'; return; }
      st.textContent = `⏳ 载入配乐：${f.name}...`;
      try {
        const up = await uploadLocal(f);
        bgmFileId = up.fileId;
        st.textContent = `✅ 已载入配乐：${f.name} (${fmtDur(up.duration)})`;
      } catch (err) { bgmFileId = ''; st.textContent = `❌ 失败：${err.message}`; }
    });

    document.querySelectorAll('[data-mrun]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const task = btn.dataset.mrun, fs = mState[task];
        const resBox = document.querySelector(`[data-mres="${task}"]`);
        if (!fs) {
          resBox.className = 'result-box show err';
          resBox.innerHTML = '<span>⚠️ 请先在上方拖入或选择要处理的文件！</span>';
          return;
        }
        const payload = { task, fileId: fs.fileId };
        let suffix = '_处理后';
        if (task === 'to_mp3') { payload.bitrate = document.getElementById('mp3Bitrate').value; payload.gainDb = parseInt(document.getElementById('mp3Gain').value, 10); suffix = '_转MP3'; }
        else if (task === 'extract_mp3') { payload.bitrate = document.getElementById('extBitrate').value; payload.gainDb = parseInt(document.getElementById('extGain').value, 10); suffix = '_提取音频'; }
        else if (task === 'to_mp4') { payload.crf = parseInt(document.getElementById('mp4Crf').value, 10); payload.maxHeight = parseInt(document.getElementById('mp4MaxH').value, 10); suffix = '_标准MP4'; }
        else if (task === 'compress_video') { payload.compressMode = cvMode.value; payload.targetMB = parseFloat(document.getElementById('cvTargetMB').value) || 20; payload.crf = parseInt(document.getElementById('cvCrf').value, 10); payload.maxHeight = parseInt(document.getElementById('cvMaxH').value, 10); suffix = '_压缩版'; }
        else if (task === 'video_edit') { payload.speed = parseFloat(document.getElementById('veSpeed').value) || 1; payload.rotate = document.getElementById('veRotate').value; payload.mute = document.getElementById('veMute').checked; payload.bgmFileId = bgmFileId; suffix = '_编辑版'; }
        else if (task === 'trim') { payload.startTime = document.getElementById('trimStart').value.trim(); payload.endTime = document.getElementById('trimEnd').value.trim(); payload.outputType = document.getElementById('trimOutType').value; suffix = '_裁剪版'; }

        btn.disabled = true;
        resBox.className = 'result-box show working';
        resBox.innerHTML = '<span>⏳ 本地 FFmpeg 极速处理中，请稍候...</span>';
        try {
          const resp = await fetch('/api/process', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
          const d = await resp.json();
          if (!d.ok) throw new Error(d.error || '处理失败');
          const outName = `${stripExt(fs.fileName)}${suffix}.${d.ext}`;
          const dlUrl = `/api/download?id=${encodeURIComponent(d.outputId)}&name=${encodeURIComponent(outName)}`;
          resBox.className = 'result-box show done';
          resBox.innerHTML = `<div><strong>✅ 处理完成！</strong> ${outName}（${formatBytes(fs.size)} → ${formatBytes(d.size)}）</div><a class="btn btn-success" href="${dlUrl}" download="${outName}" style="height:35px;">⬇️ 保存结果</a>`;
        } catch (err) {
          resBox.className = 'result-box show err';
          resBox.innerHTML = `<span>❌ 处理失败：${err.message}</span>`;
        } finally { btn.disabled = false; }
      });
    });
  })();

  // =========================================================================
  // 15. 模块：超长图无缝拼接 & 智能切分
  // =========================================================================
  (() => {
    let liItems = []; // { file, url, img, w, h }
    let spImg = null, spFile = null;

    const liCanvas = document.getElementById('liCanvas'), liCtx = liCanvas.getContext('2d');
    const liStats = document.getElementById('liStats'), liList = document.getElementById('liList');
    const liBtnExport = document.getElementById('liBtnExport'), liBtnClear = document.getElementById('liBtnClear');

    document.getElementById('liModeTabs').addEventListener('click', (e) => {
      const b = e.target.closest('.sub-tab'); if (!b) return;
      const m = b.dataset.limode;
      document.querySelectorAll('#liModeTabs .sub-tab').forEach((x) => x.classList.toggle('active', x === b));
      document.getElementById('liStitchBox').classList.toggle('hidden', m !== 'stitch');
      document.getElementById('liSplitBox').classList.toggle('hidden', m !== 'split');
    });

    function buildLongCanvas(targetCanvas) {
      const dir = document.getElementById('liDir').value;
      const sizeOpt = document.getElementById('liSize').value;
      const gap = Math.max(0, parseInt(document.getElementById('liGap').value, 10) || 0);
      const bg = document.getElementById('liBg').value;
      const footer = document.getElementById('liFooter').value.trim();

      if (!liItems.length) {
        targetCanvas.width = 560; targetCanvas.height = 180;
        const c = targetCanvas.getContext('2d');
        c.fillStyle = '#f5f5f0'; c.fillRect(0, 0, 560, 180);
        c.fillStyle = '#78716c'; c.font = '16px sans-serif'; c.textAlign = 'center';
        c.fillText('请先在上方添加多张图片/长图进行无缝拼接', 280, 96);
        document.getElementById('liDimHint').textContent = '';
        return;
      }

      const footH = footer ? 64 : 0;
      const MAX_DIM = 16000;

      if (dir === 'vertical') {
        let baseW = sizeOpt === 'first' ? liItems[0].w : parseInt(sizeOpt, 10);
        let scaled = liItems.map((it) => ({ img: it.img, w: baseW, h: Math.max(1, Math.round(it.h * (baseW / it.w))) }));
        let totalH = scaled.reduce((s, x) => s + x.h, 0) + gap * (scaled.length - 1) + footH;
        if (totalH > MAX_DIM) {
          const factor = (MAX_DIM - footH) / Math.max(1, totalH - footH);
          baseW = Math.max(200, Math.round(baseW * factor));
          scaled = liItems.map((it) => ({ img: it.img, w: baseW, h: Math.max(1, Math.round(it.h * (baseW / it.w))) }));
          totalH = scaled.reduce((s, x) => s + x.h, 0) + gap * (scaled.length - 1) + footH;
        }
        targetCanvas.width = baseW; targetCanvas.height = totalH;
        const ctx = targetCanvas.getContext('2d');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, baseW, totalH);
        let y = 0;
        for (const s of scaled) {
          ctx.drawImage(s.img, 0, y, s.w, s.h);
          y += s.h + gap;
        }
        if (footer) {
          ctx.fillStyle = '#57534e'; ctx.font = 'bold 26px "KaiTi","Microsoft YaHei",sans-serif';
          ctx.textAlign = 'center'; ctx.fillText(footer, baseW / 2, totalH - 22);
        }
        document.getElementById('liDimHint').textContent = `输出尺寸：${baseW} × ${totalH} px`;
      } else {
        let baseH = sizeOpt === 'first' ? liItems[0].h : parseInt(sizeOpt, 10);
        let scaled = liItems.map((it) => ({ img: it.img, w: Math.max(1, Math.round(it.w * (baseH / it.h))), h: baseH }));
        let totalW = scaled.reduce((s, x) => s + x.w, 0) + gap * (scaled.length - 1);
        if (totalW > MAX_DIM) {
          const factor = MAX_DIM / totalW;
          baseH = Math.max(200, Math.round(baseH * factor));
          scaled = liItems.map((it) => ({ img: it.img, w: Math.max(1, Math.round(it.w * (baseH / it.h))), h: baseH }));
          totalW = scaled.reduce((s, x) => s + x.w, 0) + gap * (scaled.length - 1);
        }
        targetCanvas.width = totalW; targetCanvas.height = baseH + footH;
        const ctx = targetCanvas.getContext('2d');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, totalW, baseH + footH);
        let x = 0;
        for (const s of scaled) {
          ctx.drawImage(s.img, x, 0, s.w, s.h);
          x += s.w + gap;
        }
        if (footer) {
          ctx.fillStyle = '#57534e'; ctx.font = 'bold 26px "KaiTi","Microsoft YaHei",sans-serif';
          ctx.textAlign = 'center'; ctx.fillText(footer, totalW / 2, baseH + footH - 20);
        }
        document.getElementById('liDimHint').textContent = `输出尺寸：${totalW} × ${baseH + footH} px`;
      }
    }

    function renderLiList() {
      liStats.innerHTML = `<span>已选 <strong>${liItems.length}</strong> 张图片</span>`;
      liBtnExport.disabled = liItems.length < 1;
      liBtnClear.disabled = !liItems.length;
      if (!liItems.length) {
        liList.innerHTML = '<div class="empty">添加 2 张及以上图片后可调顺序、实时预览并导出超长图</div>';
      } else {
        liList.innerHTML = liItems.map((it, i) => `<div class="file-card" data-idx="${i}">
          <div class="thumb"><img src="${it.url}"></div>
          <div class="file-info"><div class="file-name">第 ${i + 1} 段 · ${it.file.name}</div><div class="file-meta"><span>${it.w}×${it.h}</span><span>${formatBytes(it.file.size)}</span></div></div>
          <div class="file-actions"><button class="btn btn-outline btn-sm" data-act="up" ${i === 0 ? 'disabled' : ''}>↑</button><button class="btn btn-outline btn-sm" data-act="down" ${i === liItems.length - 1 ? 'disabled' : ''}>↓</button><button class="btn btn-outline btn-sm" data-act="del">✕</button></div>
        </div>`).join('');
      }
      buildLongCanvas(liCanvas);
    }

    bindDropzone(document.getElementById('liDrop'), document.getElementById('liInput'), async (fs) => {
      for (const f of fs.filter((x) => x.type.startsWith('image/'))) {
        const ld = await loadImageFromFile(f);
        liItems.push({ file: f, url: ld.url, img: ld.img, w: ld.w, h: ld.h });
      }
      renderLiList();
    });

    liList.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const i = parseInt(b.closest('.file-card').dataset.idx, 10);
      if (b.dataset.act === 'up' && i > 0) [liItems[i - 1], liItems[i]] = [liItems[i], liItems[i - 1]];
      else if (b.dataset.act === 'down' && i < liItems.length - 1) [liItems[i + 1], liItems[i]] = [liItems[i], liItems[i + 1]];
      else if (b.dataset.act === 'del') { URL.revokeObjectURL(liItems[i].url); liItems.splice(i, 1); }
      renderLiList();
    });

    ['liDir', 'liSize', 'liGap', 'liBg', 'liFooter'].forEach((id) => document.getElementById(id).addEventListener('input', () => buildLongCanvas(liCanvas)));
    liBtnClear.addEventListener('click', () => { liItems.forEach((x) => URL.revokeObjectURL(x.url)); liItems = []; renderLiList(); });
    liBtnExport.addEventListener('click', async () => {
      if (!liItems.length) return;
      const blob = await canvasToBlob(liCanvas, 'image/jpeg', 0.92);
      downloadBlob(blob, `邵峰练字_无缝长图_${timestampStr()}.jpg`);
      showToast('超长图已导出！');
    });
    buildLongCanvas(liCanvas);

    // ---- 子模式 B：超长图切分 ----
    const spCanvas = document.getElementById('spCanvas'), spStats = document.getElementById('spStats'), spBtnRun = document.getElementById('spBtnRun');
    const spDir = document.getElementById('spDir'), spRule = document.getElementById('spRule');
    const spParts = document.getElementById('spParts'), spPx = document.getElementById('spPx');

    function calcSlices() {
      if (!spImg) return [];
      const isV = spDir.value === 'vertical';
      const total = isV ? spImg.naturalHeight : spImg.naturalWidth;
      const other = isV ? spImg.naturalWidth : spImg.naturalHeight;
      const rule = spRule.value;
      const cuts = [];
      if (rule === 'parts') {
        const n = Math.max(2, Math.min(30, parseInt(spParts.value, 10) || 3));
        const step = total / n;
        for (let i = 0; i < n; i++) {
          const start = Math.round(i * step);
          const end = i === n - 1 ? total : Math.round((i + 1) * step);
          if (end > start) cuts.push({ start, len: end - start });
        }
      } else if (rule === 'a4') {
        const step = Math.max(100, Math.round(other * 1.4142));
        for (let pos = 0; pos < total; pos += step) cuts.push({ start: pos, len: Math.min(step, total - pos) });
      } else {
        const step = Math.max(100, parseInt(spPx.value, 10) || 1600);
        for (let pos = 0; pos < total; pos += step) cuts.push({ start: pos, len: Math.min(step, total - pos) });
      }
      return cuts;
    }

    function renderSplitPreview() {
      document.getElementById('spPartsField').classList.toggle('hidden', spRule.value !== 'parts');
      document.getElementById('spPxField').classList.toggle('hidden', spRule.value !== 'px');
      if (!spImg) {
        spCanvas.width = 560; spCanvas.height = 180;
        const c = spCanvas.getContext('2d');
        c.fillStyle = '#f5f5f0'; c.fillRect(0, 0, 560, 180);
        c.fillStyle = '#78716c'; c.font = '16px sans-serif'; c.textAlign = 'center';
        c.fillText('请先在上方拖入需要切分的超长图', 280, 96);
        spBtnRun.disabled = true;
        return;
      }
      const cuts = calcSlices();
      spStats.innerHTML = `<span>原图 <strong>${spImg.naturalWidth}×${spImg.naturalHeight}</strong></span><span class="tag tag-teal">将切分成 <strong>${cuts.length}</strong> 张图片</span>`;
      spBtnRun.disabled = cuts.length < 1;

      // 缩放绘制预览 + 红色切割虚线
      const scale = Math.min(1, 900 / spImg.naturalWidth, 2400 / spImg.naturalHeight);
      const pw = Math.round(spImg.naturalWidth * scale), ph = Math.round(spImg.naturalHeight * scale);
      spCanvas.width = pw; spCanvas.height = ph;
      const ctx = spCanvas.getContext('2d');
      ctx.drawImage(spImg, 0, 0, pw, ph);

      const isV = spDir.value === 'vertical';
      ctx.save();
      cuts.forEach((sl, idx) => {
        if (idx > 0) {
          ctx.strokeStyle = '#dc2626'; ctx.lineWidth = 3; ctx.setLineDash([10, 6]);
          ctx.beginPath();
          if (isV) { const y = sl.start * scale; ctx.moveTo(0, y); ctx.lineTo(pw, y); }
          else { const x = sl.start * scale; ctx.moveTo(x, 0); ctx.lineTo(x, ph); }
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(185,28,28,0.88)';
        const bx = isV ? 12 : sl.start * scale + 10;
        const by = isV ? sl.start * scale + 10 : 12;
        ctx.fillRect(bx, by, 72, 28);
        ctx.fillStyle = '#fff'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(`第 ${idx + 1} 段`, bx + 36, by + 19);
      });
      ctx.restore();
    }

    bindDropzone(document.getElementById('spDrop'), document.getElementById('spInput'), async (fs) => {
      const f = fs.find((x) => x.type.startsWith('image/')); if (!f) return;
      spFile = f;
      spImg = (await loadImageFromFile(f)).img;
      renderSplitPreview();
    });
    [spDir, spRule, spParts, spPx].forEach((el) => el.addEventListener('input', renderSplitPreview));

    spBtnRun.addEventListener('click', async () => {
      if (!spImg) return;
      const cuts = calcSlices();
      const isV = spDir.value === 'vertical';
      const baseName = stripExt(spFile.name);
      const tmp = document.createElement('canvas');
      const tCtx = tmp.getContext('2d');
      const entries = [];
      for (let i = 0; i < cuts.length; i++) {
        const sl = cuts[i];
        tmp.width = isV ? spImg.naturalWidth : sl.len;
        tmp.height = isV ? sl.len : spImg.naturalHeight;
        tCtx.clearRect(0, 0, tmp.width, tmp.height);
        if (isV) tCtx.drawImage(spImg, 0, sl.start, spImg.naturalWidth, sl.len, 0, 0, tmp.width, tmp.height);
        else tCtx.drawImage(spImg, sl.start, 0, sl.len, spImg.naturalHeight, 0, 0, tmp.width, tmp.height);
        entries.push({ name: `${baseName}_第${String(i + 1).padStart(2, '0')}段.jpg`, blob: await canvasToBlob(tmp, 'image/jpeg', 0.93) });
      }
      downloadBlob(await makeZip(entries), `邵峰练字_切分长图_${timestampStr()}.zip`);
      showToast(`已成功切分成 ${entries.length} 张并打包 ZIP！`);
    });
    renderSplitPreview();
  })();

  // =========================================================================
  // 16. 模块：考级证件照 & 比例裁剪
  // =========================================================================
  (() => {
    let srcImg = null, srcName = 'photo';
    let offX = 0, offY = 0, dragging = false, lastX = 0, lastY = 0;

    const canvas = document.getElementById('crCanvas'), ctx = canvas.getContext('2d');
    const crPreset = document.getElementById('crPreset'), crCustomBox = document.getElementById('crCustomBox');
    const crW = document.getElementById('crW'), crH = document.getElementById('crH');
    const crZoom = document.getElementById('crZoom'), crBgMode = document.getElementById('crBgMode');
    const crTol = document.getElementById('crTol'), crMaxKB = document.getElementById('crMaxKB');
    const crBtnExport = document.getElementById('crBtnExport');

    function getTargetDim() {
      if (crPreset.value === 'custom') {
        return { w: Math.max(50, parseInt(crW.value, 10) || 600), h: Math.max(50, parseInt(crH.value, 10) || 800) };
      }
      const [w, h] = crPreset.value.split('x').map((n) => parseInt(n, 10));
      return { w, h };
    }

    function hexToRgb(hex) {
      const n = parseInt(hex.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }

    function drawCrop() {
      const { w, h } = getTargetDim();
      canvas.width = w; canvas.height = h;
      document.getElementById('crZoomVal').textContent = crZoom.value + '%';
      document.getElementById('crTolVal').textContent = crTol.value;

      const bgColor = crBgMode.value === 'none' ? '#ffffff' : crBgMode.value;
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, w, h);

      if (!srcImg) {
        ctx.fillStyle = '#78716c'; ctx.font = `${Math.max(14, Math.round(w * 0.06))}px sans-serif`;
        ctx.textAlign = 'center'; ctx.fillText('请先上传照片', w / 2, h / 2);
        return;
      }

      const coverScale = Math.max(w / srcImg.naturalWidth, h / srcImg.naturalHeight);
      const scale = coverScale * (parseInt(crZoom.value, 10) / 100);
      const dw = srcImg.naturalWidth * scale, dh = srcImg.naturalHeight * scale;
      const dx = (w - dw) / 2 + offX, dy = (h - dh) / 2 + offY;
      ctx.drawImage(srcImg, dx, dy, dw, dh);

      // 纯色证件照智能换底色（采样左上/右上背景主色并平滑羽化替换）
      if (crBgMode.value !== 'none') {
        const imgData = ctx.getImageData(0, 0, w, h);
        const d = imgData.data;
        const [tr, tg, tb] = hexToRgb(crBgMode.value);
        const tol = parseInt(crTol.value, 10);

        // 从顶部左右角采样背景色
        const samplePts = [[4, 4], [w - 5, 4], [Math.round(w * 0.15), 4], [Math.round(w * 0.85), 4]];
        let sr = 0, sg = 0, sb = 0;
        for (const [sx, sy] of samplePts) {
          const idx = (Math.min(h - 1, sy) * w + Math.min(w - 1, sx)) * 4;
          sr += d[idx]; sg += d[idx + 1]; sb += d[idx + 2];
        }
        sr /= samplePts.length; sg /= samplePts.length; sb /= samplePts.length;

        const maxDist = tol * 2.1;
        const softDist = maxDist * 1.35;
        for (let i = 0; i < d.length; i += 4) {
          const dr = d[i] - sr, dg = d[i + 1] - sg, db = d[i + 2] - sb;
          const dist = Math.sqrt(dr * dr + dg * dg + db * db);
          if (dist < maxDist) {
            d[i] = tr; d[i + 1] = tg; d[i + 2] = tb;
          } else if (dist < softDist) {
            const t = (dist - maxDist) / (softDist - maxDist);
            d[i] = Math.round(tr * (1 - t) + d[i] * t);
            d[i + 1] = Math.round(tg * (1 - t) + d[i + 1] * t);
            d[i + 2] = Math.round(tb * (1 - t) + d[i + 2] * t);
          }
        }
        ctx.putImageData(imgData, 0, 0);
      }
    }

    bindDropzone(document.getElementById('crDrop'), document.getElementById('crInput'), async (fs) => {
      const f = fs.find((x) => x.type.startsWith('image/')); if (!f) return;
      srcName = stripExt(f.name);
      srcImg = (await loadImageFromFile(f)).img;
      offX = 0; offY = 0; crZoom.value = '100';
      crBtnExport.disabled = false;
      drawCrop();
    });

    crPreset.addEventListener('change', () => {
      crCustomBox.classList.toggle('hidden', crPreset.value !== 'custom');
      offX = 0; offY = 0; drawCrop();
    });
    [crW, crH, crZoom, crBgMode, crTol].forEach((el) => el.addEventListener('input', drawCrop));
    document.getElementById('crBtnReset').addEventListener('click', () => { offX = 0; offY = 0; crZoom.value = '100'; drawCrop(); });

    // 鼠标拖拽调整裁剪构图
    canvas.addEventListener('pointerdown', (e) => {
      if (!srcImg) return;
      dragging = true; lastX = e.clientX; lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const rect = canvas.getBoundingClientRect();
      const ratio = canvas.width / Math.max(1, rect.width);
      offX += (e.clientX - lastX) * ratio;
      offY += (e.clientY - lastY) * ratio;
      lastX = e.clientX; lastY = e.clientY;
      drawCrop();
    });
    canvas.addEventListener('pointerup', () => { dragging = false; });

    crBtnExport.addEventListener('click', async () => {
      if (!srcImg) return;
      const maxKB = parseInt(crMaxKB.value, 10) || 0;
      let blob = await canvasToBlob(canvas, 'image/jpeg', 0.94);
      if (maxKB > 0 && blob.size > maxKB * 1024) {
        let lo = 0.15, hi = 0.92, best = await canvasToBlob(canvas, 'image/jpeg', lo);
        for (let i = 0; i < 7; i++) {
          const mid = (lo + hi) / 2, b = await canvasToBlob(canvas, 'image/jpeg', mid);
          if (b.size <= maxKB * 1024) { best = b; lo = mid; } else hi = mid;
        }
        blob = best;
      }
      const { w, h } = getTargetDim();
      downloadBlob(blob, `${srcName}_${w}x${h}.jpg`);
      showToast(`裁剪成品已导出（${formatBytes(blob.size)}）`);
    });
    drawCrop();
  })();

  // =========================================================================
  // 17. 模块：批量重命名 & 统一格式转换
  // =========================================================================
  (() => {
    let rnFiles = [];
    const rnMode = document.getElementById('rnMode'), rnPrefix = document.getElementById('rnPrefix');
    const rnSuffix = document.getElementById('rnSuffix'), rnStart = document.getElementById('rnStart');
    const rnPad = document.getElementById('rnPad'), rnFormat = document.getElementById('rnFormat');
    const rnStats = document.getElementById('rnStats'), rnList = document.getElementById('rnList');
    const rnBtnExport = document.getElementById('rnBtnExport'), rnBtnClear = document.getElementById('rnBtnClear');

    function getNewName(file, idx) {
      const mode = rnMode.value, pre = rnPrefix.value, suf = rnSuffix.value;
      const start = parseInt(rnStart.value, 10) || 0;
      const pad = parseInt(rnPad.value, 10) || 1;
      const fmt = rnFormat.value;
      const isImg = file.type.startsWith('image/');
      const outExt = (fmt !== 'keep' && isImg) ? mimeToExt(fmt) : ('.' + getExt(file.name));
      if (mode === 'keep') return `${pre}${stripExt(file.name)}${suf}${outExt}`;
      const numStr = String(start + idx).padStart(pad, '0');
      return `${pre}${numStr}${suf}${outExt}`;
    }

    function renderRn() {
      document.getElementById('rnSeqField').classList.toggle('hidden', rnMode.value !== 'seq');
      rnStats.innerHTML = `<span>已选 <strong>${rnFiles.length}</strong> 个文件</span>`;
      rnBtnExport.disabled = !rnFiles.length; rnBtnClear.disabled = !rnFiles.length;
      if (!rnFiles.length) {
        rnList.innerHTML = '<div class="empty">拖入文件后即可实时看到“原文件名 → 新文件名”对照</div>';
        return;
      }
      rnList.innerHTML = rnFiles.map((f, i) => `<div class="file-card" style="grid-template-columns:1fr auto;">
        <div class="file-info">
          <div class="file-name">${f.name} <span style="color:var(--primary);">→ ${getNewName(f, i)}</span></div>
          <div class="file-meta"><span>${formatBytes(f.size)}</span></div>
        </div>
        <button class="btn btn-outline btn-sm" data-rm="${i}">✕</button>
      </div>`).join('');
    }

    bindDropzone(document.getElementById('rnDrop'), document.getElementById('rnInput'), (fs) => {
      rnFiles.push(...fs); renderRn();
    });
    [rnMode, rnPrefix, rnSuffix, rnStart, rnPad, rnFormat].forEach((el) => el.addEventListener('input', renderRn));
    rnList.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rm]'); if (!b) return;
      rnFiles.splice(parseInt(b.dataset.rm, 10), 1); renderRn();
    });
    rnBtnClear.addEventListener('click', () => { rnFiles = []; renderRn(); });

    rnBtnExport.addEventListener('click', async () => {
      if (!rnFiles.length) return;
      rnBtnExport.disabled = true; rnBtnExport.textContent = '⏳ 正在批量转换打包...';
      try {
        const fmt = rnFormat.value, tmp = document.createElement('canvas'), tCtx = tmp.getContext('2d');
        const entries = [];
        for (let i = 0; i < rnFiles.length; i++) {
          const f = rnFiles[i], newName = getNewName(f, i);
          if (fmt !== 'keep' && f.type.startsWith('image/')) {
            const ld = await loadImageFromFile(f);
            tmp.width = ld.w; tmp.height = ld.h;
            if (fmt === 'image/jpeg') { tCtx.fillStyle = '#fff'; tCtx.fillRect(0, 0, ld.w, ld.h); }
            else tCtx.clearRect(0, 0, ld.w, ld.h);
            tCtx.drawImage(ld.img, 0, 0);
            URL.revokeObjectURL(ld.url);
            entries.push({ name: newName, blob: await canvasToBlob(tmp, fmt, 0.92) });
          } else {
            entries.push({ name: newName, blob: f });
          }
        }
        downloadBlob(await makeZip(entries), `邵峰练字_批量整理_${timestampStr()}.zip`);
        showToast(`已成功整理 ${entries.length} 个文件并打包 ZIP！`);
      } finally {
        rnBtnExport.textContent = '📦 执行批量改名并打包 (ZIP)';
        rnBtnExport.disabled = !rnFiles.length;
      }
    });
  })();

  // =========================================================================
  // 18. 模块：招生 / 活动二维码海报生成器
  // =========================================================================
  (() => {
    let qrImg = null, heroImg = null;
    const canvas = document.getElementById('psCanvas'), ctx = canvas.getContext('2d');
    const elOrg = document.getElementById('psOrg'), elTheme = document.getElementById('psTheme');
    const elTitle = document.getElementById('psTitle'), elSub = document.getElementById('psSub');
    const elPromo = document.getElementById('psPromo'), elBullets = document.getElementById('psBullets');
    const elPhone = document.getElementById('psPhone'), elAddr = document.getElementById('psAddr');
    const elPsFont = document.getElementById('psFont');

    document.getElementById('psPresets').addEventListener('click', (e) => {
      const b = e.target.closest('.preset-btn'); if (!b) return;
      document.querySelectorAll('#psPresets .preset-btn').forEach((x) => x.classList.toggle('active', x === b));
      elTitle.value = b.dataset.t; elSub.value = b.dataset.s; elPromo.value = b.dataset.p; elTheme.value = b.dataset.th;
      drawPoster();
    });

    document.getElementById('psQrInput').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      qrImg = (await loadImageFromFile(f)).img; drawPoster();
    });
    document.getElementById('psHeroInput').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      heroImg = (await loadImageFromFile(f)).img; drawPoster();
    });
    document.getElementById('psClearImgs').addEventListener('click', () => {
      qrImg = null; heroImg = null;
      document.getElementById('psQrInput').value = ''; document.getElementById('psHeroInput').value = '';
      drawPoster();
    });

    function roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
    }

    function drawPoster() {
      const W = 1080, H = 1920;
      canvas.width = W; canvas.height = H;
      const th = elTheme.value;
      const pals = {
        redgold: { bg1: '#a61b1b', bg2: '#6b0f0f', card: '#fdf9f0', gold: '#e3b34c', title: '#fff8e1', dark: '#292524', accent: '#b91c1c' },
        green:   { bg1: '#234c40', bg2: '#142d26', card: '#f6f8f6', gold: '#c9a66b', title: '#f5f5f0', dark: '#1c1917', accent: '#2f5d50' },
        rice:    { bg1: '#dfd6c3', bg2: '#c9bca3', card: '#fcfaf4', gold: '#8c6d46', title: '#1c1917', dark: '#292524', accent: '#b91c1c' }
      };
      const p = pals[th] || pals.redgold;

      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, p.bg1); grad.addColorStop(1, p.bg2);
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

      // 外围细金框
      ctx.strokeStyle = p.gold; ctx.lineWidth = 4;
      ctx.strokeRect(36, 36, W - 72, H - 72);

      // 顶部品牌徽章
      const org = elOrg.value.trim() || '邵峰练字';
      const pFont = elPsFont ? elPsFont.value : '"KaiTi","STKaiti",serif';
      ctx.fillStyle = p.gold;
      roundRect(ctx, W / 2 - 190, 92, 380, 68, 34); ctx.fill();
      ctx.fillStyle = th === 'rice' ? '#ffffff' : '#291c08';
      ctx.font = `bold 38px ${pFont}`; ctx.textAlign = 'center';
      ctx.fillText(`✦ ${org} ✦`, W / 2, 140);

      // 主标题 & 副标题
      ctx.fillStyle = p.title;
      ctx.font = `bold 94px ${pFont}`;
      ctx.fillText(elTitle.value.trim() || '暑期规范字特训营', W / 2, 286);

      ctx.fillStyle = th === 'rice' ? '#57534e' : '#f3e7c9';
      ctx.font = '38px "Microsoft YaHei",sans-serif';
      ctx.fillText(elSub.value.trim(), W / 2, 356);

      // 醒目优惠价格横幅
      const promo = elPromo.value.trim();
      if (promo) {
        ctx.fillStyle = p.gold;
        roundRect(ctx, 100, 408, W - 200, 94, 47); ctx.fill();
        ctx.fillStyle = th === 'rice' ? '#fff' : '#7a1111';
        ctx.font = 'bold 42px "Microsoft YaHei",sans-serif';
        ctx.fillText(promo, W / 2, 470);
      }

      // 主内容宣纸卡片
      const cardY = 548, cardH = 920;
      ctx.fillStyle = p.card;
      roundRect(ctx, 76, cardY, W - 152, cardH, 26); ctx.fill();
      ctx.strokeStyle = p.gold; ctx.lineWidth = 3;
      roundRect(ctx, 90, cardY + 14, W - 180, cardH - 28, 20); ctx.stroke();

      let curY = cardY + 56;
      if (heroImg) {
        const hw = W - 240, hh = 420, hx = 120;
        ctx.save();
        roundRect(ctx, hx, curY, hw, hh, 16); ctx.clip();
        const ir = heroImg.naturalWidth / heroImg.naturalHeight, br = hw / hh;
        let sx = 0, sy = 0, sw = heroImg.naturalWidth, sh = heroImg.naturalHeight;
        if (ir > br) { sw = heroImg.naturalHeight * br; sx = (heroImg.naturalWidth - sw) / 2; }
        else { sh = heroImg.naturalWidth / br; sy = (heroImg.naturalHeight - sh) / 2; }
        ctx.drawImage(heroImg, sx, sy, sw, sh, hx, curY, hw, hh);
        ctx.restore();
        curY += hh + 52;
      } else {
        curY += 36;
      }

      // 课程卖点标题
      ctx.fillStyle = p.accent;
      ctx.font = 'bold 44px "KaiTi","Microsoft YaHei",serif'; ctx.textAlign = 'center';
      ctx.fillText('— 课程核心特色 —', W / 2, curY);
      curY += 68;

      const lines = elBullets.value.split('\n').map((s) => s.trim()).filter(Boolean);
      ctx.textAlign = 'left';
      for (const line of lines.slice(0, 6)) {
        ctx.fillStyle = p.accent;
        ctx.font = 'bold 34px "Microsoft YaHei",sans-serif';
        ctx.fillText('✔', 132, curY);
        ctx.fillStyle = p.dark;
        ctx.font = '34px "Microsoft YaHei",sans-serif';
        ctx.fillText(line.slice(0, 22), 182, curY);
        curY += 74;
      }

      // 底部二维码与联系卡片
      const footY = 1510, footH = 330;
      ctx.fillStyle = '#ffffff';
      roundRect(ctx, 76, footY, W - 152, footH, 24); ctx.fill();

      // 左侧文字信息
      ctx.textAlign = 'left';
      ctx.fillStyle = p.accent;
      ctx.font = 'bold 44px "KaiTi","Microsoft YaHei",serif';
      ctx.fillText(`扫码预约 · ${org}`, 122, footY + 86);

      ctx.fillStyle = '#292524';
      ctx.font = 'bold 31px "Microsoft YaHei",sans-serif';
      ctx.fillText(elPhone.value.trim(), 122, footY + 158);
      ctx.fillStyle = '#57534e';
      ctx.font = '27px "Microsoft YaHei",sans-serif';
      ctx.fillText(elAddr.value.trim().slice(0, 22), 122, footY + 214);
      ctx.fillStyle = '#a8a29e';
      ctx.font = '24px "Microsoft YaHei",sans-serif';
      ctx.fillText('长按识别右侧二维码添加老师微信', 122, footY + 276);

      // 右侧二维码方框
      const qrSize = 236, qx = W - 118 - qrSize, qy = footY + 46;
      ctx.strokeStyle = p.gold; ctx.lineWidth = 3;
      ctx.strokeRect(qx - 6, qy - 6, qrSize + 12, qrSize + 12);
      if (qrImg) {
        ctx.drawImage(qrImg, qx, qy, qrSize, qrSize);
      } else {
        ctx.fillStyle = '#f5f5f0'; ctx.fillRect(qx, qy, qrSize, qrSize);
        ctx.fillStyle = '#78716c'; ctx.font = '24px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('请上传老师', qx + qrSize / 2, qy + qrSize / 2 - 10);
        ctx.fillText('微信二维码', qx + qrSize / 2, qy + qrSize / 2 + 28);
      }
    }

    [elOrg, elTheme, elTitle, elSub, elPromo, elBullets, elPhone, elAddr, elPsFont]
      .forEach((el) => el && el.addEventListener('input', drawPoster));
    document.getElementById('psBtnDl').addEventListener('click', async () => {
      downloadBlob(await canvasToBlob(canvas, 'image/jpeg', 0.94), `邵峰练字_招生海报_${timestampStr()}.jpg`);
      showToast('高清招生海报已导出！');
    });
    drawPoster();
  })();

  // =========================================================================
  // 19. 模块：视频逐帧抓拍 & 运笔步骤分解图
  // =========================================================================
  (() => {
    let frames = []; // { id, dataUrl, blob, label, time }
    let nid = 1, videoUrl = null;

    const video = document.getElementById('vfVideo');
    const emptyHint = document.getElementById('vfEmptyHint');
    const timeInfo = document.getElementById('vfTimeInfo');
    const strip = document.getElementById('vfStrip');
    const stats = document.getElementById('vfStats');

    const ctrlBtns = ['vfStepBack5', 'vfStepBack1', 'vfStepFwd1', 'vfStepFwd5', 'vfBtnSnap', 'vfBtnAuto4', 'vfBtnAuto6']
      .map((id) => document.getElementById(id));
    const btnSheet = document.getElementById('vfBtnExportSheet');
    const btnZip = document.getElementById('vfBtnZipFrames');
    const btnClear = document.getElementById('vfBtnClear');

    function setControlsEnabled(on) { ctrlBtns.forEach((b) => { b.disabled = !on; }); }

    function updateTimeText() {
      const t = video.currentTime || 0, d = video.duration || 0;
      const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
      timeInfo.textContent = `${fmt(t)} / ${fmt(d)}`;
    }

    bindDropzone(document.getElementById('vfDrop'), document.getElementById('vfInput'), (fs) => {
      const f = fs[0]; if (!f) return;
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      videoUrl = URL.createObjectURL(f);
      video.src = videoUrl;
      video.classList.remove('hidden');
      emptyHint.classList.add('hidden');
      video.onloadedmetadata = () => { setControlsEnabled(true); updateTimeText(); };
    });

    video.addEventListener('timeupdate', updateTimeText);
    const stepBy = (dt) => { video.pause(); video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + dt)); };
    document.getElementById('vfStepBack5').addEventListener('click', () => stepBy(-0.5));
    document.getElementById('vfStepBack1').addEventListener('click', () => stepBy(-0.1));
    document.getElementById('vfStepFwd1').addEventListener('click', () => stepBy(0.1));
    document.getElementById('vfStepFwd5').addEventListener('click', () => stepBy(0.5));

    async function captureCurrentFrame() {
      if (!video.videoWidth) return;
      const c = document.createElement('canvas');
      c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
      const blob = await canvasToBlob(c, 'image/jpeg', 0.93);
      const dataUrl = c.toDataURL('image/jpeg', 0.88);
      frames.push({ id: nid++, dataUrl, blob, label: `第 ${frames.length + 1} 步`, time: video.currentTime.toFixed(1) + 's' });
      renderStrip();
    }

    function seekTo(sec) {
      return new Promise((resolve) => {
        const handler = () => { video.removeEventListener('seeked', handler); resolve(); };
        video.addEventListener('seeked', handler);
        video.currentTime = sec;
      });
    }

    async function autoCapture(count) {
      if (!video.duration) return;
      video.pause();
      setControlsEnabled(false);
      const dur = video.duration;
      for (let i = 0; i < count; i++) {
        const t = Math.min(dur - 0.05, Math.max(0.05, ((i + 0.5) / count) * dur));
        await seekTo(t);
        await captureCurrentFrame();
      }
      setControlsEnabled(true);
      showToast(`已自动均匀抽取 ${count} 帧高清画面！`);
    }

    document.getElementById('vfBtnSnap').addEventListener('click', captureCurrentFrame);
    document.getElementById('vfBtnAuto4').addEventListener('click', () => autoCapture(4));
    document.getElementById('vfBtnAuto6').addEventListener('click', () => autoCapture(6));

    function renderStrip() {
      stats.innerHTML = `<span>已抓拍 <strong>${frames.length}</strong> 帧画面</span>`;
      btnSheet.disabled = !frames.length; btnZip.disabled = !frames.length; btnClear.disabled = !frames.length;
      if (!frames.length) { strip.innerHTML = '<div class="empty" style="grid-column:1/-1;">拖动上方视频进度条并点击「抓拍当前这一帧」或「自动抽帧」</div>'; return; }
      strip.innerHTML = frames.map((fr, idx) => `<div class="frame-card" data-id="${fr.id}">
        <img src="${fr.dataUrl}" alt="" />
        <input type="text" value="${fr.label}" data-label="${fr.id}" placeholder="输入步骤说明" />
        <div class="row" style="justify-content:space-between;">
          <span class="hint">#${idx + 1} · ${fr.time}</span>
          <div class="row">
            <button class="btn btn-outline btn-sm" data-act="dl" style="height:24px;padding:0 7px;">⬇️</button>
            <button class="btn btn-outline btn-sm" data-act="del" style="height:24px;padding:0 7px;">✕</button>
          </div>
        </div>
      </div>`).join('');
    }

    strip.addEventListener('input', (e) => {
      const id = parseInt(e.target.dataset.label, 10);
      const fr = frames.find((x) => x.id === id);
      if (fr) fr.label = e.target.value;
    });
    strip.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const id = parseInt(b.closest('.frame-card').dataset.id, 10);
      const fr = frames.find((x) => x.id === id); if (!fr) return;
      if (b.dataset.act === 'dl') downloadBlob(fr.blob, `邵峰练字_抓拍_${fr.label}.jpg`);
      else if (b.dataset.act === 'del') { frames = frames.filter((x) => x.id !== id); renderStrip(); }
    });
    btnClear.addEventListener('click', () => { frames = []; renderStrip(); });

    btnZip.addEventListener('click', async () => {
      if (!frames.length) return;
      const entries = frames.map((fr, i) => ({ name: `步骤${String(i + 1).padStart(2, '0')}_${fr.label.replace(/[\\/:*?"<>|]/g, '')}.jpg`, blob: fr.blob }));
      downloadBlob(await makeZip(entries), `邵峰练字_视频抓拍帧_${timestampStr()}.zip`);
    });

    btnSheet.addEventListener('click', async () => {
      if (!frames.length) return;
      const cols = parseInt(document.getElementById('vfCols').value, 10) || 2;
      const title = document.getElementById('vfTitle').value.trim() || '邵峰练字 · 运笔步骤分解示范';
      const imgs = await Promise.all(frames.map((fr) => loadImageFromUrl(fr.dataUrl)));
      const aspect = imgs[0].naturalHeight / Math.max(1, imgs[0].naturalWidth);

      const W = cols === 1 ? 1100 : 1800;
      const pad = 44, gap = 26, headH = 92, footH = 68, capH = 52;
      const cellW = Math.floor((W - pad * 2 - gap * (cols - 1)) / cols);
      const imgH = Math.round(cellW * aspect);
      const cellH = imgH + capH;
      const rows = Math.ceil(frames.length / cols);
      const H = pad * 2 + headH + rows * cellH + (rows - 1) * gap + footH;

      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#f7f4ec'; ctx.fillRect(0, 0, W, H);

      ctx.fillStyle = '#1c1917'; ctx.font = 'bold 48px "KaiTi","Microsoft YaHei",serif'; ctx.textAlign = 'center';
      ctx.fillText(title, W / 2, pad + 52);

      imgs.forEach((im, idx) => {
        const r = Math.floor(idx / cols), col = idx % cols;
        const x = pad + col * (cellW + gap), y = pad + headH + r * (cellH + gap);
        ctx.fillStyle = '#fff'; ctx.fillRect(x, y, cellW, cellH);
        ctx.drawImage(im, x, y, cellW, imgH);
        ctx.strokeStyle = 'rgba(0,0,0,0.08)'; ctx.lineWidth = 2; ctx.strokeRect(x, y, cellW, cellH);

        // 左上角步骤序号红标
        ctx.fillStyle = '#b91c1c'; ctx.fillRect(x + 12, y + 12, 46, 38);
        ctx.fillStyle = '#fff'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(String(idx + 1), x + 35, y + 39);

        // 下方步骤文字说明
        ctx.fillStyle = '#292524'; ctx.font = 'bold 26px "KaiTi","Microsoft YaHei",sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(frames[idx].label || `第 ${idx + 1} 步`, x + cellW / 2, y + imgH + 36);
      });

      ctx.fillStyle = '#57534e'; ctx.font = '26px "KaiTi","Microsoft YaHei",serif'; ctx.textAlign = 'center';
      ctx.fillText('邵峰练字 · 规范书写教学示范', W / 2, H - pad + 8);

      downloadBlob(await canvasToBlob(c, 'image/jpeg', 0.93), `邵峰练字_运笔步骤分解图_${timestampStr()}.jpg`);
      showToast('高清运笔步骤分解图已导出！');
    });
    renderStrip();
  })();
})();
