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

import { majorOffset } from './render.js';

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
    // 单色筛选时非目标色的保留程度。
    // 之前写死 0.14，几乎看不见，用户没法靠其他颜色定位目标色在哪里；
    // 「原色」= 1 表示完全不淡化，只靠描边凸显目标色。
    fadeAlpha: 0.35,
    // 单色筛选时给目标格描边，解决白色/浅色豆和白底融在一起看不清的问题
    outlineTarget: true,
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

  /* ─────────── 缩放与平移（iOS 相册式） ───────────
   *
   * 参考 iOS 相册 / PhotoSwipe 的手感，要点：
   *  1. 手指跟手：捏合时内容按手指间距比例实时缩放，无延迟
   *  2. 锚点正确：以两指中点为不动点，而非左上角
   *  3. 双指平移：捏合过程中两指整体移动，内容也跟着走
   *  4. 惯性：松手后按末速度继续滑行并衰减
   *  5. 橡皮筋：拖到边界有阻尼回弹
   *  6. 缩放用 CSS transform 交给 GPU，不逐次重绘 canvas
   *
   * 内部状态用「平移量 tx/ty + 缩放 scale」描述，
   * 不再依赖 scrollLeft/scrollTop（滚动容器无法做到跟手与惯性）。
   */

  // 当前视图变换
  play.scale = 1;
  play.tx = 0;
  play.ty = 0;
  play.minScale = 0.1;
  play.maxScale = 8;

  /** 把 scale/tx/ty 应用到画布 */
  function applyTransform() {
    const cv = els.playCanvas;
    // 用 translate + scale，顺序不能反（先平移后缩放）
    cv.style.transform =
      `translate3d(${play.tx}px, ${play.ty}px, 0) scale(${play.scale})`;
    const pct = Math.round(play.scale * 100);
    if (els.playZoomVal.textContent !== pct + '%') {
      els.playZoomVal.textContent = pct + '%';
    }
  }

  /** 视图可用区域（去掉 padding） */
  function viewport() {
    const wrap = els.playCanvasWrap;
    const pad = 10;
    return {
      w: wrap.clientWidth - pad * 2,
      h: wrap.clientHeight - pad * 2,
      pad,
      wrap,
    };
  }

  /** 内容在 scale=1 时的基准显示尺寸 */
  function baseSize() {
    return { w: play.canvasW, h: play.canvasH };
  }

  /** 当前缩放下的内容尺寸 */
  function contentSize() {
    const b = baseSize();
    return { w: b.w * play.scale, h: b.h * play.scale };
  }

  /**
   * 约束平移量：内容小于视口时居中，大于视口时限制在边界内。
   * elastic=true 时允许带阻尼地越界（拖动中），false 时硬限制（松手后）。
   */
  function clampPan(elastic) {
    const vp = viewport();
    const cs = contentSize();
    const b = baseSize();

    let minX, maxX, minY, maxY;
    if (cs.w <= vp.w) {
      minX = maxX = (vp.w - cs.w) / 2;
    } else {
      minX = vp.w - cs.w;
      maxX = 0;
    }
    if (cs.h <= vp.h) {
      minY = maxY = (vp.h - cs.h) / 2;
    } else {
      minY = vp.h - cs.h;
      maxY = 0;
    }

    if (elastic) {
      // 越界时按 1/3 阻尼，产生橡皮筋手感
      if (play.tx > maxX) play.tx = maxX + (play.tx - maxX) / 3;
      else if (play.tx < minX) play.tx = minX - (minX - play.tx) / 3;
      if (play.ty > maxY) play.ty = maxY + (play.ty - maxY) / 3;
      else if (play.ty < minY) play.ty = minY - (minY - play.ty) / 3;
    } else {
      play.tx = Math.max(minX, Math.min(maxX, play.tx));
      play.ty = Math.max(minY, Math.min(maxY, play.ty));
    }
  }

  /** 以视口内某点 (px,py) 为锚点缩放到 nextScale */
  function zoomAt(nextScale, px, py, elastic) {
    const vp = viewport();
    const s0 = play.scale;
    const s1 = Math.max(play.minScale, Math.min(play.maxScale, nextScale));
    if (Math.abs(s1 - s0) < 1e-6) return;

    // 锚点在内容坐标系中的位置保持不变：
    // 内容坐标 = (屏幕坐标 - 平移量) / 缩放
    const cx = (px - vp.pad - play.tx) / s0;
    const cy = (py - vp.pad - play.ty) / s0;

    play.scale = s1;
    play.tx = px - vp.pad - cx * s1;
    play.ty = py - vp.pad - cy * s1;

    clampPan(elastic);
    applyTransform();
  }

  /** 适应窗口 */
  function fit() {
    const vp = viewport();
    const b = baseSize();
    if (vp.w <= 0 || vp.h <= 0) return;

    stopInertia();
    const s = Math.min(vp.w / b.w, vp.h / b.h);
    play.scale = Math.max(play.minScale, Math.min(play.maxScale, s));
    play.minScale = Math.min(play.scale * 0.5, 0.5);

    const cs = contentSize();
    play.tx = (vp.w - cs.w) / 2;
    play.ty = (vp.h - cs.h) / 2;
    applyTransform();
  }

  /* ── 惯性滑行 ── */
  let inertiaRaf = 0;
  let vx = 0;
  let vy = 0;

  /** 只停止动画帧，不清零速度（供 startInertia 使用） */
  function cancelInertiaRaf() {
    if (inertiaRaf) cancelAnimationFrame(inertiaRaf);
    inertiaRaf = 0;
  }

  function stopInertia() {
    cancelInertiaRaf();
    vx = 0;
    vy = 0;
  }

  function startInertia() {
    // 注意：这里不能调用 stopInertia()，那会把刚记录的速度清掉
    cancelInertiaRaf();

    // 速度过小就不做惯性了
    if (Math.hypot(vx, vy) < 0.15) {
      snapBack();
      return;
    }

    const step = () => {
      // 摩擦衰减：0.95 接近 iOS 手感
      vx *= 0.95;
      vy *= 0.95;
      play.tx += vx * 16;
      play.ty += vy * 16;

      const before = { x: play.tx, y: play.ty };
      clampPan(true);
      // 橡皮筋把位置拉回来了 → 触底反弹
      if (Math.abs(play.tx - before.x) > 0.5 || Math.abs(play.ty - before.y) > 0.5) {
        vx *= 0.6;
        vy *= 0.6;
      }

      applyTransform();

      if (Math.hypot(vx, vy) < 0.15) {
        inertiaRaf = 0;
        snapBack();
        return;
      }
      inertiaRaf = requestAnimationFrame(step);
    };
    inertiaRaf = requestAnimationFrame(step);
  }

  /** 松手后平滑回到合法边界 */
  function snapBack() {
    const vp = viewport();
    const cs = contentSize();
    let targetX, targetY;
    if (cs.w <= vp.w) targetX = (vp.w - cs.w) / 2;
    else targetX = Math.max(vp.w - cs.w, Math.min(0, play.tx));
    if (cs.h <= vp.h) targetY = (vp.h - cs.h) / 2;
    else targetY = Math.max(vp.h - cs.h, Math.min(0, play.ty));

    const dx = targetX - play.tx;
    const dy = targetY - play.ty;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
      play.tx = targetX;
      play.ty = targetY;
      applyTransform();
      return;
    }

    const t0 = performance.now();
    const dur = 260;
    const fromX = play.tx;
    const fromY = play.ty;

    const anim = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      // easeOutCubic
      const e = 1 - Math.pow(1 - k, 3);
      play.tx = fromX + dx * e;
      play.ty = fromY + dy * e;
      applyTransform();
      if (k < 1) requestAnimationFrame(anim);
    };
    requestAnimationFrame(anim);
  }

  /** 兼容旧调用：按中心缩放 */
  function setZoom(z) {
    const vp = viewport();
    zoomAt(z, vp.pad + vp.w / 2, vp.pad + vp.h / 2, false);
    clampPan(false);
    applyTransform();
  }

  function centerView() {
    clampPan(false);
    applyTransform();
  }

  /* ─────────── 绘制 ─────────── */

  function draw() {
    const { pattern, palette } = getState();
    if (!pattern || !play.done) return;

    const cols = pattern.cols;
    const rows = pattern.rows;
    // 关键改变：画布按固定基准分辨率渲染一次，缩放完全交给 CSS transform。
    // 之前每次缩放都重设 canvas 尺寸并全量重绘，是手感卡的根源。
    const cell = play.baseCell;
    const cssW = cols * cell;
    const cssH = rows * cell;
    const dpr = play.dpr;

    const cv = els.playCanvas;
    const pxW = Math.min(Math.round(cssW * dpr), 8000);
    const pxH = Math.min(Math.round(cssH * dpr), 8000);
    if (cv.width !== pxW || cv.height !== pxH) {
      cv.width = pxW;
      cv.height = pxH;
    }
    // 显示尺寸固定为基准尺寸，由 transform 负责缩放
    cv.style.width = cssW + 'px';
    cv.style.height = cssH + 'px';
    cv.style.transformOrigin = '0 0';

    const ctx = cv.getContext('2d');
    const scaleX = pxW / cssW;
    const scaleY = pxH / cssH;

    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cssW, cssH);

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

        // 单色筛选：非目标色按用户选的档位淡化
        let alpha = 1;
        if (dimOn && idx !== play.filterIndex) alpha = play.fadeAlpha;

        ctx.globalAlpha = alpha;
        ctx.fillStyle = c.hex;
        ctx.fillRect(px, py, cell, cell);
        ctx.globalAlpha = 1;

        // 单色筛选时给目标格描边。
        // 白豆、H19 这类浅色豆在不筛选时靠周围色块衬托还能看清，
        // 一旦只有自己保留原色、其余全部淡化，就变成白底上的白块，
        // 反而找不到位置了。所以按底色明暗选深浅两套描边色。
        if (dimOn && idx === play.filterIndex && play.outlineTarget) {
          // 浅色豆用深描边，深色豆用浅描边（和色号文字同一套判断）
          ctx.strokeStyle = c.luma > 0.62 ? 'rgba(58,46,57,.85)' : 'rgba(255,255,255,.9)';
          ctx.lineWidth = Math.max(1, cell * 0.09);
          // 内缩半个线宽，避免描边溢出到相邻格
          const lw = ctx.lineWidth;
          ctx.strokeRect(px + lw / 2, py + lw / 2, cell - lw, cell - lw);
        }

        // 已拼标记
        if (isDone && play.dimDone) {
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
      // 从 majorOffset 起算：52 格两端各留 1 格、104 格各留 2 格，
      // 与实物底板刻线对齐，照着板拼不会数错行列。
      const offX = majorOffset(cols);
      const offY = majorOffset(rows);
      ctx.strokeStyle = 'rgba(61,40,23,.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = offX; x <= cols; x += 10) {
        const px = Math.round(x * cell) + 0.5;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, rows * cell);
      }
      for (let y = offY; y <= rows; y += 10) {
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
    // getBoundingClientRect 返回的是 transform 之后的屏幕尺寸，
    // 用它推实际格子大小，缩放后依然准确
    const rect = cv.getBoundingClientRect();
    const cell = rect.width / getState().pattern.cols;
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
    syncFadeRow();
  }

  /* ─────────── 单色筛选 ─────────── */

  function setFilter(idx) {
    play.filterIndex = idx;
    buildPalette();
    syncFadeRow();
    draw();
    if (idx >= 0) {
      const { palette } = getState();
      toast(`只看 ${palette[idx].code}`);
    }
  }

  /**
   * 同步「底图淡化档位 / 目标描边」这一行的状态。
   * 只有单色筛选时才显示——不筛选的时候它没有任何意义，
   * 常驻反而会挤占手机屏幕的画布高度。
   */
  function syncFadeRow() {
    const on = play.filterIndex >= 0;
    if (els.playFadeRow) els.playFadeRow.hidden = !on;

    if (els.playFadeModes) {
      els.playFadeModes.querySelectorAll('.fade-btn').forEach((b) => {
        b.classList.toggle('on', Number(b.dataset.fade) === play.fadeAlpha);
      });
    }
    document.querySelectorAll('.tg[data-play="outline"]').forEach((b) => {
      b.classList.toggle('on', play.outlineTarget);
    });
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

  /* ─────────── 首次引导 ─────────── */

  // 距离功能藏得比较深：它不是一个按钮，而是「连点两颗同色豆」的隐式操作。
  // 老用户会了，新用户根本发现不了，所以第一次进拼豆模式主动弹一次，
  // 之后靠提示条常驻文案 + 顶栏 ? 按钮重看。
  const HINT_KEY = 'pindou.play.hint.distance.v1';
  let guideTimer = 0;

  function hasSeenGuide() {
    try {
      return localStorage.getItem(HINT_KEY) === '1';
    } catch {
      // 隐私模式下 localStorage 会抛异常，那就每次都当没看过，
      // 但也不会弹得太频繁——只在本会话第一次进入时弹。
      return play._seenGuide === true;
    }
  }

  function markGuideSeen() {
    play._seenGuide = true;
    try {
      localStorage.setItem(HINT_KEY, '1');
    } catch {}
  }

  function showGuide(auto) {
    if (!els.playGuide) return;
    clearTimeout(guideTimer);
    els.playGuide.hidden = false;
    if (els.playHelp) els.playHelp.classList.add('on');
    if (auto) {
      // 自动弹出的会自己消失，避免挡住画布；手动点 ? 打开的则等用户自己关
      guideTimer = setTimeout(hideGuide, 6000);
    }
  }

  function hideGuide() {
    clearTimeout(guideTimer);
    if (!els.playGuide) return;
    els.playGuide.hidden = true;
    if (els.playHelp) els.playHelp.classList.remove('on');
    markGuideSeen();
  }

  /* ─────────── 进入 / 退出 ─────────── */

  function enter() {
    const { pattern } = getState();
    if (!pattern) return;

    play.active = true;
    play.scale = 1;
    play.tx = 0;
    play.ty = 0;
    play.filterIndex = -1;
    play.lastByColor.clear();

    loadProgress(pattern);
    play.doneCount = 0;
    for (let i = 0; i < play.done.length; i++) {
      if (play.done[i] && pattern.grid[i] >= 0) play.doneCount++;
    }

    els.playOverlay.hidden = false;
    // 提示条常驻「标记 + 测距」两个功能，别只写标记
    els.playInfo.textContent = '点格子标记已拼 · 点两颗同色豆可看相距几行几列';
    // 默认收起工具条，让画布占满屏幕
    els.playTools.hidden = true;
    if (els.playToolsToggle) els.playToolsToggle.classList.remove('on');

    prepare();
    buildPalette();
    syncFadeRow();
    draw();

    // 首次进来看过引导了就不再自动弹
    if (!hasSeenGuide()) {
      requestAnimationFrame(() => showGuide(true));
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        fit();
        draw();
      });
    });
  }

  function exit() {
    play.active = false;
    hideGuide();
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

  els.playZoomIn.addEventListener('click', () => setZoom(play.scale * 1.3));
  els.playZoomOut.addEventListener('click', () => setZoom(play.scale / 1.3));
  els.playFit.addEventListener('click', fit);
  document.querySelectorAll('.tg[data-play]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.play;
      if (k === 'grid') play.showGrid = !play.showGrid;
      if (k === 'codes') play.showCodes = !play.showCodes;
      if (k === 'dim') play.dimDone = !play.dimDone;
      if (k === 'outline') play.outlineTarget = !play.outlineTarget;
      const stateKey =
        k === 'grid' ? 'showGrid' : k === 'codes' ? 'showCodes' : k === 'dim' ? 'dimDone' : 'outlineTarget';
      btn.classList.toggle('on', play[stateKey]);
      draw();
    });
  });

  /* 底图淡化档位 */
  els.playFadeModes &&
    els.playFadeModes.addEventListener('click', (e) => {
      const btn = e.target.closest('.fade-btn');
      if (!btn) return;
      play.fadeAlpha = Number(btn.dataset.fade);
      syncFadeRow();
      draw();
    });

  /* 引导：手动重看 / 关闭 */
  els.playHelp && els.playHelp.addEventListener('click', () => {
    if (els.playGuide && !els.playGuide.hidden) hideGuide();
    else showGuide(false);
  });
  els.playGuideOk && els.playGuideOk.addEventListener('click', hideGuide);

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
   * 参考 iOS 相册：
   *  - 单指拖动 1:1 跟手，松手带惯性
   *  - 双指捏合时，内容跟随两指中点平移，并按间距比例缩放
   *  - 拖动中允许橡皮筋越界，松手回弹
   *  - 8px 位移阈值区分点击与拖动
   */

  const wrap = els.playCanvasWrap;
  const pointers = new Map(); // pointerId -> {x, y}
  let dragging = false;
  let moved = false;
  let gestureStart = null; // {tx, ty, scale, dist, midX, midY}
  let lastMove = null; // {x, y, t}
  let lastTapTime = 0;

  const DRAG_THRESHOLD = 8;

  function pts() {
    return [...pointers.values()];
  }

  function fingerDist() {
    const a = pts();
    if (a.length < 2) return 0;
    return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
  }

  function fingerMid() {
    const a = pts();
    if (a.length < 2) return { x: a[0].x, y: a[0].y };
    return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2 };
  }

  /** 记录一次手势的起始状态（单指/双指共用） */
  function captureGestureStart() {
    const vp = viewport();
    const mid = fingerMid();
    gestureStart = {
      tx: play.tx,
      ty: play.ty,
      scale: play.scale,
      dist: fingerDist(),
      midX: mid.x - vp.wrap.getBoundingClientRect().left - vp.pad,
      midY: mid.y - vp.wrap.getBoundingClientRect().top - vp.pad,
    };
  }

  wrap.addEventListener('pointerdown', (e) => {
    if (!play.active) return;
    if (e.target !== els.playCanvas && !wrap.contains(e.target)) return;

    stopInertia();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      dragging = true;
      moved = false;
      lastMove = { x: e.clientX, y: e.clientY, t: performance.now() };
      vx = 0;
      vy = 0;
    }
    // 单指或双指都记录起点，切换时也重新记录避免跳变
    captureGestureStart();
    if (pointers.size >= 2) moved = true;

    try { els.playCanvas.setPointerCapture(e.pointerId); } catch {}
  });

  wrap.addEventListener('pointermove', (e) => {
    if (!play.active || !pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const now = performance.now();

    if (pointers.size >= 2 && gestureStart) {
      const dist = fingerDist();
      if (gestureStart.dist > 0 && dist > 0) {
        const ratio = dist / gestureStart.dist;
        const targetScale = Math.max(
          play.minScale,
          Math.min(play.maxScale, gestureStart.scale * ratio)
        );

        // 以手势起点时双指中点对应的内容位置为不动点
        const s0 = gestureStart.scale;
        const cx = (gestureStart.midX - gestureStart.tx) / s0;
        const cy = (gestureStart.midY - gestureStart.ty) / s0;

        const vp = viewport();
        const mid = fingerMid();
        const curX = mid.x - vp.wrap.getBoundingClientRect().left - vp.pad;
        const curY = mid.y - vp.wrap.getBoundingClientRect().top - vp.pad;

        play.scale = targetScale;
        // 双指整体移动时内容跟随，同时保持不动点
        play.tx = curX - cx * targetScale;
        play.ty = curY - cy * targetScale;

        clampPan(true);
        applyTransform();
      }
      e.preventDefault();
      return;
    }

    if (!dragging || !gestureStart) return;

    // gestureStart.midX/midY 已是「视口内坐标」（已减去 rect 和 padding），
    // 这里同样换算，避免重复减 rect 导致位移算错
    const vp = viewport();
    const rect = vp.wrap.getBoundingClientRect();
    const curX = e.clientX - rect.left - vp.pad;
    const curY = e.clientY - rect.top - vp.pad;
    const dx = curX - gestureStart.midX;
    const dy = curY - gestureStart.midY;

    if (!moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) moved = true;
    if (!moved) return;

    // 单指 1:1 跟手
    play.tx = gestureStart.tx + dx;
    play.ty = gestureStart.ty + dy;
    clampPan(true);
    applyTransform();

    // 追踪速度用于惯性：用最近两次 move 的时间差算瞬时速度
    if (lastMove) {
      const dt = now - lastMove.t;
      if (dt > 0 && dt < 200) {
        // 与已有速度做平滑，避免抖动
        const nvx = (e.clientX - lastMove.x) / dt;
        const nvy = (e.clientY - lastMove.y) / dt;
        vx = vx * 0.4 + nvx * 0.6;
        vy = vy * 0.4 + nvy * 0.6;
      }
    }
    lastMove = { x: e.clientX, y: e.clientY, t: now };
    e.preventDefault();
  });

  const endPointer = (e) => {
    if (!pointers.has(e.pointerId)) return;
    const wasSingle = pointers.size === 1;
    pointers.delete(e.pointerId);

    if (wasSingle && !moved && dragging) {
      // 判定为点击（需与上一次点击相隔一定时间，避免双指误触）
      const now = performance.now();
      if (now - lastTapTime > 60) {
        lastTapTime = now;
        handleTap(e);
      }
    }

    if (pointers.size === 0) {
      dragging = false;
      if (moved) startInertia();
      else snapBack();
      moved = false;
      gestureStart = null;
      lastMove = null;
    } else if (pointers.size === 1) {
      // 双指变单指：重设起点，避免跳变
      moved = true;
      captureGestureStart();
    }
  };

  wrap.addEventListener('pointerup', endPointer);
  wrap.addEventListener('pointercancel', endPointer);
  wrap.addEventListener('pointerleave', (e) => {
    if (pointers.has(e.pointerId) && pointers.size === 1) endPointer(e);
  });

  // 双击缩放（iOS 相册常见交互）
  els.playCanvas.addEventListener('dblclick', (e) => {
    if (!play.active) return;
    const vp = viewport();
    const rect = vp.wrap.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const fitScale = Math.min(vp.w / baseSize().w, vp.h / baseSize().h);
    // 已接近适应比例就放大到 2.5 倍，否则回到适应
    const target = play.scale > fitScale * 1.4 ? fitScale : Math.min(play.maxScale, fitScale * 2.5);
    zoomAt(target, px, py, false);
    snapBack();
  });

  // 阻止容器内的双指默认手势（页面缩放），保证画布手势生效
  wrap.addEventListener('touchmove', (e) => {
    if (play.active && e.touches.length >= 2) e.preventDefault();
  }, { passive: false });
  wrap.addEventListener('gesturestart', (e) => e.preventDefault());
  wrap.addEventListener('gesturechange', (e) => e.preventDefault());
  wrap.addEventListener('gestureend', (e) => e.preventDefault());

  return { play, enter, exit, isActive: () => play.active };
}
