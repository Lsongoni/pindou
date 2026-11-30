/**
 * render.js —— 画布渲染与长图导出
 */

import { contrastInk } from './engine.js';

const INK = '#3a2e39';
const CREAM = '#fdf3dc';
const WHITE = '#fffdf8';
const PINK = '#f4587e';
const YELLOW = '#ffd84d';

/* ─────────── 几何 ─────────── */

export function makeGeom(cols, rows, cell, opts = {}) {
  const ruler = opts.ruler ? Math.max(18, Math.round(cell * 1.5)) : 0;
  const pad = opts.pad ?? 0;
  return {
    cols, rows, cell, ruler, pad,
    chartW: cols * cell,
    chartH: rows * cell,
    width: cols * cell + ruler + pad * 2,
    height: rows * cell + ruler + pad * 2,
  };
}

/* ─────────── 单元绘制 ─────────── */

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** 图纸模式：纯色方块 */
function drawCellChart(ctx, x, y, cell, color) {
  ctx.fillStyle = color.hex;
  ctx.fillRect(x, y, cell, cell);
}

/** 豆子模式：带高光的圆豆 + 中心孔 */
function drawCellBead(ctx, x, y, cell, color) {
  const cx = x + cell / 2;
  const cy = y + cell / 2;
  const r = Math.max(1.5, cell * 0.44);

  ctx.fillStyle = color.hex;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // 孔
  const hr = r * 0.3;
  if (hr > 0.8) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(cx, cy, hr, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }

  // 左上高光
  if (cell >= 9) {
    ctx.strokeStyle = 'rgba(255,255,255,.55)';
    ctx.lineWidth = Math.max(1, cell * 0.075);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.62, Math.PI * 1.05, Math.PI * 1.55);
    ctx.stroke();
  }
}

/* ─────────── 主绘制 ─────────── */

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} pattern  summarize() 的结果
 * @param {Array} palette   buildPalette() 的结果
 * @param {object} opts { cell, view, grid, codes, ruler, dpr }
 */
export function drawPattern(ctx, pattern, palette, opts) {
  const {
    cell,
    view = 'chart',
    grid = true,
    codes = false,
    codesForce = false,
    ruler = false,
    dpr = 1,
    background = '#ffffff',
    border = 2,
    majorEvery = 10,
  } = opts;

  const { cols, rows } = pattern;
  const g = makeGeom(cols, rows, cell, { ruler });
  const W = g.width;
  const H = g.height;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  // 底色
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, W, H);

  const ox = g.ruler + g.pad;
  const oy = g.ruler + g.pad;

  // 空豆区域留白
  // 逐格绘制
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const idx = pattern.grid[gy * cols + gx];
      if (idx < 0) continue;
      const c = palette[idx];
      const x = ox + gx * cell;
      const y = oy + gy * cell;
      if (view === 'bead') drawCellBead(ctx, x, y, cell, c);
      else drawCellChart(ctx, x, y, cell, c);
    }
  }

  // 网格线
  if (grid) {
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= cols; gx++) {
      const isMajor = gx % majorEvery === 0;
      ctx.strokeStyle = isMajor ? 'rgba(58,46,57,.55)' : 'rgba(58,46,57,.18)';
      ctx.beginPath();
      const x = Math.round(ox + gx * cell) + 0.5;
      ctx.moveTo(x, oy);
      ctx.lineTo(x, oy + g.rows * cell);
      ctx.stroke();
    }
    for (let gy = 0; gy <= rows; gy++) {
      const isMajor = gy % majorEvery === 0;
      ctx.strokeStyle = isMajor ? 'rgba(58,46,57,.55)' : 'rgba(58,46,57,.18)';
      ctx.beginPath();
      const y = Math.round(oy + gy * cell) + 0.5;
      ctx.moveTo(ox, y);
      ctx.lineTo(ox + g.cols * cell, y);
      ctx.stroke();
    }
  }

  // 外框
  if (border > 0) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = border;
    ctx.strokeRect(ox - border / 2, oy - border / 2, g.chartW + border, g.chartH + border);
  }

  // 色号
  if (codes) drawCodes(ctx, pattern, palette, { cell, ox, oy, view, force: codesForce });

  // 标尺
  if (ruler) drawRuler(ctx, g, { ox, oy, cell, cols, rows, majorEvery });

  ctx.restore();
  return g;
}

/**
 * 绘制格子里的色号。
 *
 * 两个性能关键点：
 * 1. 字号、字体只设一次，不在循环里改。
 * 2. 色号宽度按「字号 + 文字」缓存，避免每格 measureText。
 *    120×120 = 14400 格时，measureText 是拖动卡顿的主因。
 */
const codeWidthCache = new Map();

function measureCode(ctx, label, fontSize) {
  const key = fontSize + '|' + label;
  let w = codeWidthCache.get(key);
  if (w === undefined) {
    w = ctx.measureText(label).width;
    if (codeWidthCache.size < 4000) codeWidthCache.set(key, w);
  }
  return w;
}

function drawCodes(ctx, pattern, palette, { cell, ox, oy, view, force = false }) {
  // 字号随格子缩放，最小 7px 保证手机上能看清
  const fs = Math.max(7, Math.min(cell * 0.44, 12));
  if (cell < 7) return;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${fs}px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif`;

  const { cols, rows } = pattern;
  const limit = cell * 0.94;

  // 先测一次最宽的色号，装不下就整体跳过（避免半张图有号半张没有）
  const widest = palette.reduce(
    (m, p) => Math.max(m, measureCode(ctx, p.code, fs)),
    0
  );
  if (!force && widest > limit) return;

  for (let gy = 0; gy < rows; gy++) {
    const y = oy + gy * cell + cell / 2;
    const rowOff = gy * cols;
    for (let gx = 0; gx < cols; gx++) {
      const idx = pattern.grid[rowOff + gx];
      if (idx < 0) continue;
      const c = palette[idx];
      if (measureCode(ctx, c.code, fs) > limit) continue;

      ctx.fillStyle = contrastInk(c);
      ctx.fillText(c.code, ox + gx * cell + cell / 2, y + 0.5);
    }
  }
}

function drawRuler(ctx, g, { ox, oy, cell, cols, rows, majorEvery }) {
  const fs = Math.max(7, Math.min(cell * 0.42, 11));
  ctx.font = `700 ${fs}px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif`;
  ctx.fillStyle = 'rgba(58,46,57,.55)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // 顶部列号
  for (let gx = 0; gx < cols; gx++) {
    const major = (gx + 1) % majorEvery === 0;
    if (!major && cell < 14) continue;
    ctx.fillStyle = major ? INK : 'rgba(58,46,57,.4)';
    ctx.fillText(String(gx + 1), ox + gx * cell + cell / 2, oy - g.ruler / 2);
  }

  // 左侧行号
  ctx.textAlign = 'right';
  for (let gy = 0; gy < rows; gy++) {
    const major = (gy + 1) % majorEvery === 0;
    if (!major && cell < 14) continue;
    ctx.fillStyle = major ? INK : 'rgba(58,46,57,.4)';
    ctx.fillText(String(gy + 1), ox - g.ruler / 2 + 2, oy + gy * cell + cell / 2);
  }
}

/* ─────────── 导出长图 ─────────── */

/**
 * 生成适合手机保存的图纸长图
 * @returns {{dataUrl: string, width: number, height: number}}
 */
export function exportSheet(pattern, palette, meta) {
  const {
    paletteLabel = 'MARD 221 色',
    codeMax = 40,
  } = meta || {};

  const { cols, rows } = pattern;
  const used = pattern.usedColors;

  const PAD = 34;
  const rulerW = 26;

  // 格子必须足够大，色号才放得下、看得清。
  // 以前固定 1240px 宽，120 列时每格只有 9px，色号全被跳过，
  // 导致大网格的图纸没法照着拼。现在让画布随列数加宽。
  const MIN_CELL = 20;
  const TARGET_MIN_W = 1240;
  const W = Math.max(TARGET_MIN_W, cols * MIN_CELL + PAD * 2 + rulerW);
  const cell = Math.max(6, Math.floor((W - PAD * 2 - rulerW) / cols));

  const chartW = cols * cell;
  const chartH = rows * cell;
  const contentW = chartW + rulerW;

  // 标题区高度
  const HEAD_H = 132;
  // 图例区
  const legendCols = 2;
  const legendRowH = 46;
  const legendGap = 10;
  const legendRows = Math.ceil(used.length / legendCols);
  const legendH = legendRows * (legendRowH + legendGap) + 74;

  const FOOT_H = 86;

  const H = HEAD_H + chartH + 24 + legendH + FOOT_H;

  // 按总像素量自适应超采样倍数，避免大图在手机上爆内存
  const MAX_PIXELS = 20e6;
  const scale = Math.max(1, Math.min(2, Math.floor(Math.sqrt(MAX_PIXELS / (W * H)))));

  const cv = document.createElement('canvas');
  cv.width = W * scale;
  cv.height = H * scale;
  const ctx = cv.getContext('2d');
  ctx.scale(scale, scale);

  // 背景
  ctx.fillStyle = WHITE;
  ctx.fillRect(0, 0, W, H);
  // 顶部糖果条
  const grad = ctx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#ffd9e3');
  grad.addColorStop(0.5, '#d6f1fe');
  grad.addColorStop(1, '#fff6cf');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, 8);

  /* 标题 */
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '900 40px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif';
  ctx.fillText('拼豆图纸', PAD, 70);

  ctx.font = '700 21px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif';
  ctx.fillStyle = 'rgba(58,46,57,.6)';
  ctx.fillText(`${cols} × ${rows} 豆 · ${paletteLabel} · 共 ${pattern.total} 颗`, PAD, 104);

  // 右上角徽标
  const badgeTxt = `${used.length} 色`;
  ctx.font = '800 20px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif';
  const bw = ctx.measureText(badgeTxt).width + 34;
  ctx.fillStyle = YELLOW;
  roundRect(ctx, W - PAD - bw, 46, bw, 40, 20);
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.fillText(badgeTxt, W - PAD - bw / 2, 73);
  ctx.textAlign = 'left';

  /* 图纸区 */
  const chartX = PAD;
  const chartY = HEAD_H;

  // 离屏绘制图纸再贴上来
  const tmp = document.createElement('canvas');
  const geom = makeGeom(cols, rows, cell, { ruler: true });
  tmp.width = geom.width;
  tmp.height = geom.height;
  const tctx = tmp.getContext('2d');
  const pat = { ...pattern, grid: pattern.grid };
  drawPattern(tctx, pat, palette, {
    cell,
    view: 'chart',
    grid: true,
    // 导出图是拿来照着拼的，色号必须画。
    // force=true 让 drawCodes 不要因为格子小而整体跳过。
    codes: true,
    codesForce: true,
    ruler: true,
    dpr: 1,
    background: '#ffffff',
    border: 2,
  });

  ctx.drawImage(tmp, chartX, chartY);

  /* 图例 */
  const legendY = chartY + chartH + 24;

  ctx.fillStyle = INK;
  ctx.font = '900 28px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('用色清单', PAD, legendY + 30);

  ctx.font = '700 18px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif';
  ctx.fillStyle = 'rgba(58,46,57,.5)';
  ctx.fillText('按用量从多到少', PAD + 128, legendY + 30);

  const listTop = legendY + 54;
  const colW = (contentW - legendGap) / legendCols;

  const shown = used.slice(0, 120);
  shown.forEach((c, i) => {
    const col = i % legendCols;
    const row = Math.floor(i / legendCols);
    const x = PAD + col * (colW + legendGap);
    const y = listTop + row * (legendRowH + legendGap);

    ctx.fillStyle = '#faf7f0';
    roundRect(ctx, x, y, colW, legendRowH, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(58,46,57,.22)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 色块
    ctx.fillStyle = c.hex;
    roundRect(ctx, x + 8, y + 8, 30, 30, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = INK;
    ctx.font = '900 22px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(c.code, x + 48, y + 33);

    ctx.fillStyle = 'rgba(58,46,57,.62)';
    ctx.font = '700 19px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${c.count} 颗`, x + colW - 12, y + 32);
  });

  if (used.length > shown.length) {
    ctx.fillStyle = 'rgba(58,46,57,.55)';
    ctx.font = '700 18px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`…另有 ${used.length - shown.length} 色，见「导出清单」`, PAD, H - FOOT_H + 4);
  }

  /* 页脚 */
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(58,46,57,.42)';
  ctx.font = '700 17px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif';
  ctx.fillText(
    '拼豆图纸生成器 · 屏幕色与实物豆存在色差，请以实体色卡为准',
    W / 2,
    H - 34
  );

  return { dataUrl: cv.toDataURL('image/png'), width: W, height: H, canvas: cv };
}

/** 把 canvas 转成 Blob（比 dataURL 省内存，iPhone 保存照片更稳） */
export function canvasToBlob(canvas) {
  return new Promise((resolve) => {
    if (canvas.toBlob) canvas.toBlob((b) => resolve(b), 'image/png');
    else resolve(null);
  });
}

/* ─────────── 清单导出 ─────────── */

export function buildCsv(pattern, palette, meta) {
  const { paletteLabel = 'MARD', title = '拼豆图纸' } = meta || {};
  const lines = [];
  lines.push(`图纸,${title}`);
  lines.push(`色卡,${paletteLabel}`);
  lines.push(`网格,${pattern.cols} x ${pattern.rows}`);
  lines.push(`总豆数,${pattern.total}`);
  lines.push(`用色数,${pattern.usedColors.length}`);
  lines.push('');
  lines.push('序号,色号,HEX,数量,占比');
  pattern.usedColors.forEach((c, i) => {
    const pct = ((c.count / pattern.total) * 100).toFixed(1) + '%';
    lines.push(`${i + 1},${c.code},${c.hex},${c.count},${pct}`);
  });
  return '\ufeff' + lines.join('\r\n');
}
