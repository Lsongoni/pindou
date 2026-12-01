/**
 * play.js —— 拼豆模式：全屏边看边拼
 *
 * 功能：
 *  - 全屏看图，支持缩放
 *  - 点格子标记「已拼」，进度存 localStorage
 *  - 选中某个色号 → 只看这个颜色，其余变淡
 *  - 点任意格子显示行列号，以及与「上一个同色豆」的相对偏移
 *
 * 纯前端，不依赖任何后端。
 */

const STORAGE_PREFIX = 'pindou.play.';

export function createPlayMode({ getState, els, toast }) {
  const play = {
    active: false,
    zoom: 1,
    baseCell: 20,
    canvasW: 0,
    canvasH: 0,
    dpr: 1,
    // 已拼标记：Uint8Array，1 = 已拼
    done: null,
    doneCount: 0,
    // 单色筛选，-1 表示不筛选
    filterIndex: -1,
    // 每个色号上一颗被点过的位置，用于计算相对偏移
    lastByColor: new Map(),
    showGrid: true,
    showCodes: true,
    // 默认开启：拼过的格子变暗，一眼能看出进度
    dimDone: true,
    // 当前图纸的存储 key
    storeKey: '',
  };

  /* ─────────── 持久化 ─────────── */

  // 用图纸指纹作为 key：格子尺寸 + 总豆数 + 前若干像素，
  // 同一张图重新生成时指纹一致，进度能接上；换了图则不会串。
  function fingerprint(pattern) {
    const g = pattern.grid;
    let h = 2166136261;
    const step = Math.max(1, Math.floor(g.length / 200));
    for (let i = 0; i < g.length; i += step) {
      h ^= g[i] + 1;
      h = Math.imul(h, 16777619);
    }
    return `${pattern.cols}x${pattern.rows}-${pattern.total}-${(h >>> 0).toString(36)}`;
  }

  function loadProgress(pattern) {
    play.storeKey = STORAGE_PREFIX + fingerprint(pattern);
    const n = pattern.grid.length;
    play.done = new Uint8Array(n);
    play.doneCount = 0;

    try {
      const raw = localStorage.getItem(play.storeKey);
      if (!raw) return;
      const obj = JSON.parse(raw);
      // 只接受长度匹配的数据，避免格子数变了之后错位
      if (obj && Array.isArray(obj.idx) && obj.len === n) {
        for (const i of obj.idx) {
          if (i >= 0 && i < n) {
            play.done[i] = 1;
            play.doneCount++;
          }
        }
      }
    } catch {
      /* 存储不可用或数据损坏，忽略即可 */
    }
  }

  let saveTimer = null;
  function saveProgress() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        const idx = [];
        // 检查每颗豆子是否已拼（空豆不算）
        const pattern = getState().pattern;
        if (!pattern) return;
        for (let i = 0; i < play.done.length; i++) {
          if (play.done[i] && pattern.grid[i] >= 0) idx.push(i);
        }
        localStorage.setItem(
          play.storeKey,
          JSON.stringify({ len: play.done.length, idx })
        );
      } catch {
        /* 隐私模式或配额满，静默失败不影响使用 */
      }
    }, 400);
  }

  /* ─────────── 画布尺寸 ─────────── */

  function prepare() {
    const { pattern } = getState();
    play.baseCell = 20;
    play.canvasW = pattern.cols * play.baseCell;
    play.canvasH = pattern.rows * play.baseCell;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    play.dpr = dpr;
    const cv = els.playCanvas;
    cv.width = Math.round(play.canvasW * dpr);
    cv.height = Math.round(play.canvasH * dpr);
    cv.style.width = play.canvasW + 'px';
    cv.style.height = play.canvasH + 'px';
  }

  function fit() {
    const wrap = els.playCanvasWrap;
    const w = wrap.clientWidth - 24;
    const h = wrap.clientHeight - 24;
    if (w <= 0) return;
    const byW = w / play.canvasW;
    const byH = h > 0 ? h / play.canvasH : Infinity;
    play.zoom = Math.max(0.1, Math.min(byW, byH, 4));
    applyZoom();
  }

  function applyZoom() {
    const cv = els.playCanvas;
    cv.style.transform = play.zoom === 1 ? 'none' : `scale(${play.zoom})`;
    cv.style.transformOrigin = '0 0';
    els.playZoomVal.textContent = Math.round(play.zoom * 100) + '%';
    // 撑开滚动区域
    cv.style.marginRight = play.zoom > 1 ? `${play.canvasW * (play.zoom - 1)}px` : '0';
    cv.style.marginBottom = play.zoom > 1 ? `${play.canvasH * (play.zoom - 1)}px` : '0';
  }

  /* ─────────── 绘制 ─────────── */

  function draw() {
    const { pattern, palette } = getState();
    if (!pattern || !play.done) return;

    const cols = pattern.cols;
    const rows = pattern.rows;
    const cell = play.baseCell;
    const ctx = els.playCanvas.getContext('2d');

    ctx.save();
    ctx.setTransform(play.dpr, 0, 0, play.dpr, 0, 0);
    ctx.clearRect(0, 0, play.canvasW, play.canvasH);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, play.canvasW, play.canvasH);

    const dimOn = play.filterIndex >= 0;

    for (let y = 0; y < rows; y++) {
      const rowOff = y * cols;
      const py = y * cell;
      for (let x = 0; x < cols; x++) {
        const i = rowOff + x;
        const idx = pattern.grid[i];
        const px = x * cell;

        if (idx < 0) {
          // 空豆：浅色底纹
          ctx.fillStyle = (x + y) % 2 ? '#f4f4f4' : '#fafafa';
          ctx.fillRect(px, py, cell, cell);
          continue;
        }

        const c = palette[idx];
        const isDone = play.done[i] === 1;

        // 单色筛选：非目标色变淡
        let alpha = 1;
        if (dimOn && idx !== play.filterIndex) alpha = 0.14;

        ctx.globalAlpha = alpha;
        ctx.fillStyle = c.hex;
        ctx.fillRect(px, py, cell, cell);
        ctx.globalAlpha = 1;

        // 已拼标记
        if (isDone && play.dimDone) {
          // 变暗 + 斜线，让"已拼"一眼可辨
          ctx.fillStyle = 'rgba(30, 24, 16, .82)';
          ctx.fillRect(px, py, cell, cell);
        }
      }
    }

    // 网格线
    if (play.showGrid) {
      ctx.strokeStyle = 'rgba(61,40,23,.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= cols; x++) {
        const px = Math.round(x * cell) + 0.5;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, rows * cell);
      }
      for (let y = 0; y <= rows; y++) {
        const py = Math.round(y * cell) + 0.5;
        ctx.moveTo(0, py);
        ctx.lineTo(cols * cell, py);
      }
      ctx.stroke();

      // 每 10 格加粗，方便数格子
      ctx.strokeStyle = 'rgba(61,40,23,.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = 0; x <= cols; x += 10) {
        const px = Math.round(x * cell) + 0.5;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, rows * cell);
      }
      for (let y = 0; y <= rows; y += 10) {
        const py = Math.round(y * cell) + 0.5;
        ctx.moveTo(0, py);
        ctx.lineTo(cols * cell, py);
      }
      ctx.stroke();
    }

    // 色号
    if (play.showCodes && cell >= 14) {
      const fs = Math.min(cell * 0.5, 11);
      ctx.font = `600 ${fs}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let y = 0; y < rows; y++) {
        const rowOff = y * cols;
        for (let x = 0; x < cols; x++) {
          const i = rowOff + x;
          const idx = pattern.grid[i];
          if (idx < 0) continue;
          const isDone = play.done[i] === 1;
          // 已拼的格子不再显示色号，减少干扰
          if (isDone && play.dimDone) continue;
          // 筛选时非目标色不标号
          if (dimOn && idx !== play.filterIndex) continue;

          const c = palette[idx];
          ctx.fillStyle = c.luma > 0.62 ? '#2b2229' : '#ffffff';
          ctx.fillText(c.code, x * cell + cell / 2, y * cell + cell / 2);
        }
      }
    }

    ctx.restore();
    updateProgress();
  }

  /* ─────────── 进度 ─────────── */

  function countTotal() {
    const { pattern } = getState();
    return pattern ? pattern.total : 0;
  }

  function updateProgress() {
    const total = countTotal();
    const pct = total > 0 ? Math.round((play.doneCount / total) * 100) : 0;
    els.playProgress.textContent = pct + '%';
    refreshPaletteDone();
  }

  /* ─────────── 点击处理 ─────────── */

  function cellFromEvent(e) {
    const cv = els.playCanvas;
    const rect = cv.getBoundingClientRect();
    const x = (e.clientX - rect.left) / play.zoom;
    const y = (e.clientY - rect.top) / play.zoom;
    const gx = Math.floor(x / play.baseCell);
    const gy = Math.floor(y / play.baseCell);
    const { pattern } = getState();
    if (!pattern) return null;
    if (gx < 0 || gx >= pattern.cols || gy < 0 || gy >= pattern.rows) return null;
    return { gx, gy, i: gy * pattern.cols + gx };
  }

  function handleTap(e) {
    const c = cellFromEvent(e);
    if (!c) return;
    const { pattern, palette } = getState();
    const idx = pattern.grid[c.i];

    // 点空豆只提示坐标
    if (idx < 0) {
      els.playInfo.innerHTML = `第 <b>${c.gy + 1}</b> 行 第 <b>${c.gx + 1}</b> 列（空豆）`;
      return;
    }

    const code = palette[idx].code;
    // 计算与上颗同色豆的相对偏移
    const prev = play.lastByColor.get(idx);
    let offsetHtml = '';
    if (prev) {
      const dx = c.gx - prev.gx;
      const dy = c.gy - prev.gy;
      if (dx === 0 && dy === 0) {
        offsetHtml = '<span>（就是这颗）</span>';
      } else {
        const parts = [];
        if (dy !== 0) parts.push(`往${dy > 0 ? '下' : '上'} ${Math.abs(dy)} 格`);
        if (dx !== 0) parts.push(`往${dx > 0 ? '右' : '左'} ${Math.abs(dx)} 格`);
        offsetHtml = `<span>距上一颗 <b>${code}</b>：<b>${parts.join(' ')}</b></span>`;
      }
    } else {
      offsetHtml = `<span>这是第一颗 <b>${code}</b></span>`;
    }
    play.lastByColor.set(idx, { gx: c.gx, gy: c.gy });

    // 切换已拼状态
    const wasDone = play.done[c.i] === 1;
    if (wasDone) {
      play.done[c.i] = 0;
      play.doneCount--;
    } else {
      play.done[c.i] = 1;
      play.doneCount++;
    }
    saveProgress();

    // 第一段：位置与状态；第二段：相对于上一颗同色豆的偏移
    els.playInfo.innerHTML =
      `<span>第 <b>${c.gy + 1}</b> 行 第 <b>${c.gx + 1}</b> 列 · <b>${code}</b>` +
      (wasDone ? '（已恢复）' : '（已标记）') +
      '</span>' +
      offsetHtml;

    draw();
    if (play.filterIndex >= 0) updateFilterBar();
  }

  /* ─────────── 单色筛选 ─────────── */

  function setFilter(idx) {
    play.filterIndex = idx;
    if (idx < 0) {
      els.playFilter.hidden = true;
    } else {
      const { pattern, palette, state } = getState();
      const c = palette[idx];
      els.playFilterDot.style.background = c.hex;
      els.playFilterCode.textContent = c.code;
      updateFilterBar();
      els.playFilter.hidden = false;
    }
    buildPalette();
    draw();
  }

  function updateFilterBar() {
    if (play.filterIndex < 0) return;
    const { pattern } = getState();
    let total = 0;
    let done = 0;
    for (let i = 0; i < pattern.grid.length; i++) {
      if (pattern.grid[i] === play.filterIndex) {
        total++;
        if (play.done[i]) done++;
      }
    }
    els.playFilterCount.textContent = `共 ${total} 颗，已拼 ${done}`;
  }

  /* ─────────── 底部色板 ─────────── */

  function buildPalette() {
    const { pattern, palette } = getState();
    if (!pattern) return;

    const frag = document.createDocumentFragment();
    for (const c of pattern.usedColors) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'play-chip' + (c.index === play.filterIndex ? ' on' : '');
      btn.dataset.index = String(c.index);

      const dot = document.createElement('span');
      dot.className = 'pc-dot';
      dot.style.background = c.hex;

      const code = document.createElement('span');
      code.className = 'pc-code';
      code.textContent = c.code;

      const done = document.createElement('span');
      done.className = 'pc-done';
      done.dataset.for = String(c.index);
      done.textContent = '0/' + c.count;

      btn.append(dot, code, done);
      frag.appendChild(btn);
    }
    els.playPalette.replaceChildren(frag);
    refreshPaletteDone();
  }

  function refreshPaletteDone() {
    const { pattern } = getState();
    if (!pattern || !play.done) return;
    // 统计每种颜色的已拼数
    const perColor = new Map();
    for (let i = 0; i < pattern.grid.length; i++) {
      const idx = pattern.grid[i];
      if (idx < 0) continue;
      if (!perColor.has(idx)) perColor.set(idx, { total: 0, done: 0 });
      const o = perColor.get(idx);
      o.total++;
      if (play.done[i]) o.done++;
    }
    els.playPalette.querySelectorAll('.pc-done').forEach((el) => {
      const idx = Number(el.dataset.for);
      const o = perColor.get(idx);
      if (o) {
        el.textContent = `${o.done}/${o.total}`;
        el.style.color = o.done === o.total ? 'var(--green)' : '';
      }
    });
  }

  /* ─────────── 进入 / 退出 ─────────── */

  function enter() {
    const { pattern } = getState();
    if (!pattern) return;

    play.active = true;
    play.zoom = 1;
    play.filterIndex = -1;
    play.lastByColor.clear();

    loadProgress(pattern);
    play.doneCount = 0;
    for (let i = 0; i < play.done.length; i++) {
      if (play.done[i] && pattern.grid[i] >= 0) play.doneCount++;
    }

    els.playOverlay.hidden = false;
    els.playFilter.hidden = true;
    els.playInfo.textContent = '点格子可以标记为已拼，再点一次恢复';

    prepare();
    buildPalette();
    draw();

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        fit();
        draw();
      });
    });
  }

  function exit() {
    play.active = false;
    els.playOverlay.hidden = true;
    // 确保最后的进度落盘
    clearTimeout(saveTimer);
    try {
      const pattern = getState().pattern;
      if (pattern && play.storeKey) {
        const idx = [];
        for (let i = 0; i < play.done.length; i++) {
          if (play.done[i] && pattern.grid[i] >= 0) idx.push(i);
        }
        localStorage.setItem(play.storeKey, JSON.stringify({ len: play.done.length, idx }));
      }
    } catch {}
  }

  /* ─────────── 事件绑定 ─────────── */

  els.playCanvas.addEventListener('click', (e) => {
    if (!play.active) return;
    handleTap(e);
  });

  els.playZoomIn.addEventListener('click', () => {
    play.zoom = Math.min(4, play.zoom * 1.3);
    applyZoom();
  });
  els.playZoomOut.addEventListener('click', () => {
    play.zoom = Math.max(0.1, play.zoom / 1.3);
    applyZoom();
  });
  els.playFit.addEventListener('click', fit);

  document.querySelectorAll('.tg[data-play]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.play;
      if (k === 'grid') play.showGrid = !play.showGrid;
      if (k === 'codes') play.showCodes = !play.showCodes;
      if (k === 'dim') play.dimDone = !play.dimDone;
      btn.classList.toggle('on', play[k === 'grid' ? 'showGrid' : k === 'codes' ? 'showCodes' : 'dimDone']);
      draw();
    });
  });

  els.playPalette.addEventListener('click', (e) => {
    const btn = e.target.closest('.play-chip');
    if (!btn) return;
    const idx = Number(btn.dataset.index);
    // 再点同一个色号则取消筛选
    setFilter(play.filterIndex === idx ? -1 : idx);
  });

  els.playFilterClear.addEventListener('click', () => setFilter(-1));
  els.playClose.addEventListener('click', exit);

  /* 双指缩放 */
  let startDist = 0;
  let startZoom = 1;
  let pinching = false;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  els.playCanvas.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      pinching = true;
      startDist = dist(e.touches);
      startZoom = play.zoom;
      e.preventDefault();
    }
  }, { passive: false });

  els.playCanvas.addEventListener('touchmove', (e) => {
    if (!pinching || e.touches.length !== 2) return;
    e.preventDefault();
    const d = dist(e.touches);
    if (startDist <= 0) return;
    play.zoom = Math.max(0.1, Math.min(4, startZoom * (d / startDist)));
    applyZoom();
  }, { passive: false });

  const endPinch = (e) => { if (e.touches.length < 2) pinching = false; };
  els.playCanvas.addEventListener('touchend', endPinch);
  els.playCanvas.addEventListener('touchcancel', endPinch);

  return { play, enter, exit, isActive: () => play.active };
}
