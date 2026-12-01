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
    // 距离测量的起点（用户点第一颗时记录）
    measureFrom: null,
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
    // 基准逻辑尺寸（未缩放），实际画布分辨率在 draw() 里按 zoom 计算
    play.canvasW = pattern.cols * play.baseCell;
    play.canvasH = pattern.rows * play.baseCell;
    play.dpr = Math.min(window.devicePixelRatio || 1, 2);
  }

  function fit() {
    const wrap = els.playCanvasWrap;
    const w = wrap.clientWidth - 20;
    const h = wrap.clientHeight - 20;
    if (w <= 0) return;
    const byW = w / play.canvasW;
    const byH = h > 0 ? h / play.canvasH : Infinity;
    // 取宽高两方向的最小值，保证整张图完整可见且尽量填满
    setZoom(Math.min(byW, byH, 8));
    centerView();
  }

  /* ─────────── 缩放与平移 ───────────
   * 用真实尺寸（width/height + 重绘）而不是 CSS transform 缩放。
   * 之前用 transform+margin 撑开滚动区，导致：
   *   - 缩放永远从左上角扩出去，看不到当前关注区域
   *   - 容器滚动范围和实际内容对不上，拖动失效
   * 现在缩放时按"视口中心那一格"为锚点重算滚动位置，
   * 并用 pointer 事件实现单指/拖拽平移。
   */

  function setZoom(z, anchor) {
    const wrap = els.playCanvasWrap;
    const old = play.zoom;
    const next = Math.max(0.05, Math.min(8, z));

    // 记录缩放前视口中心对应的画布内容坐标（逻辑像素）
    let cx, cy;
    if (anchor) {
      cx = anchor.x;
      cy = anchor.y;
    } else {
      cx = old > 0 ? (wrap.scrollLeft + wrap.clientWidth / 2) / old : 0;
      cy = old > 0 ? (wrap.scrollTop + wrap.clientHeight / 2) / old : 0;
    }

    const changed = Math.abs(next - old) > 1e-4;
    play.zoom = next;
    els.playZoomVal.textContent = Math.round(next * 100) + '%';

    if (!changed) {
      // 缩放没变也要保证尺寸正确（首次进入时 canvas 可能还没设定尺寸）
      applySize();
      draw();
      return;
    }

    applySize();
    draw();

    // 让刚才那个内容点仍然停在视口中心
    wrap.scrollLeft = cx * next - wrap.clientWidth / 2;
    wrap.scrollTop = cy * next - wrap.clientHeight / 2;
  }

  /** 按当前 zoom 设置画布的实际显示尺寸 */
  function applySize() {
    const cv = els.playCanvas;
    cv.style.width = Math.round(play.canvasW * play.zoom) + 'px';
    cv.style.height = Math.round(play.canvasH * play.zoom) + 'px';
    cv.style.transform = 'none';
    // margin 由 centerView 维护，这里只在内容超出时清零
    const wrap = els.playCanvasWrap;
    const overflowX = play.canvasW * play.zoom > wrap.clientWidth - 20;
    const overflowY = play.canvasH * play.zoom > wrap.clientHeight - 20;
    if (overflowX) cv.style.marginLeft = '0';
    if (overflowY) cv.style.marginTop = '0';
  }

  function centerView() {
    const wrap = els.playCanvasWrap;
    const cv = els.playCanvas;
    const cw = play.canvasW * play.zoom;
    const ch = play.canvasH * play.zoom;
    // 内容比容器小时用 margin 居中；否则 margin 归零，保证滚动范围正确
    const mx = Math.max(0, (wrap.clientWidth - 20 - cw) / 2);
    const my = Math.max(0, (wrap.clientHeight - 20 - ch) / 2);
    cv.style.marginLeft = Math.round(mx) + 'px';
    cv.style.marginTop = Math.round(my) + 'px';
    wrap.scrollLeft = Math.max(0, (cw - wrap.clientWidth) / 2);
    wrap.scrollTop = Math.max(0, (ch - wrap.clientHeight) / 2);
  }

  /* ─────────── 绘制 ─────────── */

  function draw() {
    const { pattern, palette } = getState();
    if (!pattern || !play.done) return;

    const cols = pattern.cols;
    const rows = pattern.rows;
    // 格子尺寸随缩放变化：画布分辨率保持恒定，只改显示尺寸会造成模糊，
    // 所以按 zoom 重新计算每格像素数，画布随之重设分辨率。
    const cell = play.baseCell * play.zoom;
    const cssW = cols * cell;
    const cssH = rows * cell;
    const dpr = play.dpr;

    const cv = els.playCanvas;
    // 分辨率上限保护，避免极高倍缩放时超出 canvas 尺寸限制
    const maxPx = 8000;
    const pxW = Math.min(Math.round(cssW * dpr), maxPx);
    const pxH = Math.min(Math.round(cssH * dpr), maxPx);
    if (cv.width !== pxW || cv.height !== pxH) {
      cv.width = pxW;
      cv.height = pxH;
    }
    cv.style.width = Math.round(cssW) + 'px';
    cv.style.height = Math.round(cssH) + 'px';

    const ctx = cv.getContext('2d');
    const scaleX = pxW / cssW;
    const scaleY = pxH / cssH;

    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cssW, cssH);

    const dimOn = play.filterIndex >= 0;
    play.renderCell = cell;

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
    // 画布显示尺寸 = cols*baseCell*zoom，直接用实际 cell 换算
    const cell = play.baseCell * play.zoom;
    const gx = Math.floor((e.clientX - rect.left) / cell);
    const gy = Math.floor((e.clientY - rect.top) / cell);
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
      els.playInfo.innerHTML =
        `<span>第 <b>${c.gy + 1}</b> 行 第 <b>${c.gx + 1}</b> 列（空豆）</span>`;
      return;
    }

    const code = palette[idx].code;
    const posText = `第 <b>${c.gy + 1}</b> 行 第 <b>${c.gx + 1}</b> 列 · <b>${code}</b>`;

    /* ── 距离测量：连点两颗同色豆，显示两者的相对距离 ──
     * 之前的做法是自动跟"上一颗同色豆"比较，但用户下一颗拼哪里
     * 程序并不知道，那个对比往往没意义。改成由用户自己选两点。 */
    const prev = play.measureFrom;
    let distHtml = '';

    if (prev && prev.idx === idx && !(prev.gx === c.gx && prev.gy === c.gy)) {
      const dx = c.gx - prev.gx;
      const dy = c.gy - prev.gy;
      const parts = [];
      if (dy !== 0) parts.push(`往${dy > 0 ? '下' : '上'} ${Math.abs(dy)} 格`);
      if (dx !== 0) parts.push(`往${dx > 0 ? '右' : '左'} ${Math.abs(dx)} 格`);
      distHtml =
        ` <span class="dist">↔ 从 <b>${prev.gx + 1},${prev.gy + 1}</b> 到这里：` +
        `<b>${parts.join(' ')}</b>` +
        (Math.abs(dx) > 0 && Math.abs(dy) > 0 ? `（横 ${Math.abs(dx)} 竖 ${Math.abs(dy)}）` : '') +
        `</span>`;
      // 测量完就清掉，避免影响下一次
      play.measureFrom = null;
    } else {
      // 记为测量起点
      play.measureFrom = { gx: c.gx, gy: c.gy, idx };
      distHtml = ` <span class="hint">再次点同一颜色的豆子可测距离</span>`;
    }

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

    els.playInfo.innerHTML =
      `<span>${posText}${wasDone ? '（已恢复）' : '（已标记）'}</span>` + distHtml;

    draw();
    if (play.filterIndex >= 0) updateFilterBar();
  }

  /* ─────────── 单色筛选 ─────────── */

  function setFilter(idx) {
    play.filterIndex = idx;
    buildPalette();
    draw();
    if (idx >= 0) {
      const { palette } = getState();
      toast(`只看 ${palette[idx].code}`);
    }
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
    play.measureFrom = null;

    loadProgress(pattern);
    play.doneCount = 0;
    for (let i = 0; i < play.done.length; i++) {
      if (play.done[i] && pattern.grid[i] >= 0) play.doneCount++;
    }

    els.playOverlay.hidden = false;
    els.playInfo.textContent = '点格子标记已拼 · 点两颗同色豆可看距离';
    // 默认收起工具条，让画布占满屏幕
    els.playTools.hidden = true;
    if (els.playToolsToggle) els.playToolsToggle.classList.remove('on');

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

  els.playZoomIn.addEventListener('click', () => setZoom(play.zoom * 1.3));
  els.playZoomOut.addEventListener('click', () => setZoom(play.zoom / 1.3));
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

  els.playFilterClear && els.playFilterClear.addEventListener('click', () => setFilter(-1));
  els.playClose.addEventListener('click', exit);

  /* 工具条折叠：默认收起，点齿轮展开 */
  els.playToolsToggle.addEventListener('click', () => {
    const willShow = els.playTools.hidden;
    els.playTools.hidden = !willShow;
    els.playToolsToggle.classList.toggle('on', willShow);
    // 工具条显示状态变化会改变画布可用高度，重新适应一次
    requestAnimationFrame(() => {
      if (play._autoFit) fit();
    });
  });

  /* ─────────── 手势：单指平移 / 双指缩放 / 点选 ───────────
   * 用 pointer 事件统一处理鼠标和触摸。
   * 关键：点击与拖动的区分靠位移阈值（8px），
   * 超过阈值就判定为拖动，不触发标记。
   */

  const wrap = els.playCanvasWrap;
  const pointers = new Map(); // pointerId -> {x, y}
  let dragging = false;
  let moved = false;
  let startScroll = { left: 0, top: 0 };
  let startCenter = { x: 0, y: 0 };
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let lastTapAt = 0;

  const DRAG_THRESHOLD = 8;

  function pointerList() {
    return [...pointers.values()];
  }

  function twoFingerDist() {
    const a = pointerList();
    if (a.length < 2) return 0;
    return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
  }

  function twoFingerMid() {
    const a = pointerList();
    const rect = els.playCanvas.getBoundingClientRect();
    // 相对画布内容的逻辑坐标（未缩放）
    const cell = play.baseCell * play.zoom;
    return {
      x: (a[0].x + a[1].x) / 2 - rect.left,
      y: (a[0].y + a[1].y) / 2 - rect.top,
    };
  }

  wrap.addEventListener('pointerdown', (e) => {
    if (!play.active) return;
    // 只处理落在画布上的按下
    if (e.target !== els.playCanvas) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      dragging = true;
      moved = false;
      startScroll = { left: wrap.scrollLeft, top: wrap.scrollTop };
      startCenter = { x: e.clientX, y: e.clientY };
    } else if (pointers.size === 2) {
      pinchStartDist = twoFingerDist();
      pinchStartZoom = play.zoom;
      moved = true; // 双指必然不是点击
    }
    try { els.playCanvas.setPointerCapture(e.pointerId); } catch {}
  });

  wrap.addEventListener('pointermove', (e) => {
    if (!play.active || !pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size >= 2) {
      // 双指缩放：以两指中点为锚
      const d = twoFingerDist();
      if (pinchStartDist > 0) {
        const target = pinchStartZoom * (d / pinchStartDist);
        const mid = twoFingerMid();
        setZoom(target, { x: mid.x / play.zoom, y: mid.y / play.zoom });
      }
      e.preventDefault();
      return;
    }

    if (!dragging) return;
    const dx = e.clientX - startCenter.x;
    const dy = e.clientY - startCenter.y;

    if (!moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) moved = true;

    if (moved) {
      wrap.scrollLeft = startScroll.left - dx;
      wrap.scrollTop = startScroll.top - dy;
      e.preventDefault();
    }
  });

  const endPointer = (e) => {
    if (!pointers.has(e.pointerId)) return;
    const wasSingle = pointers.size === 1;
    pointers.delete(e.pointerId);

    if (wasSingle && !moved && dragging) {
      // 判定为点击：标记格子
      handleTap(e);
    }

    if (pointers.size === 0) {
      dragging = false;
      moved = false;
    } else if (pointers.size === 1) {
      // 从双指回到单指，重置拖动起点避免跳变
      const a = pointerList()[0];
      startCenter = { x: a.x, y: a.y };
      startScroll = { left: wrap.scrollLeft, top: wrap.scrollTop };
      moved = true;
    }
  };

  wrap.addEventListener('pointerup', endPointer);
  wrap.addEventListener('pointercancel', endPointer);
  wrap.addEventListener('pointerleave', (e) => {
    if (pointers.has(e.pointerId) && pointers.size === 1) endPointer(e);
  });

  // 阻止容器内的双指默认手势（页面缩放），保证画布手势生效
  wrap.addEventListener('touchmove', (e) => {
    if (play.active && e.touches.length >= 2) e.preventDefault();
  }, { passive: false });

  return { play, enter, exit, isActive: () => play.active };
}
