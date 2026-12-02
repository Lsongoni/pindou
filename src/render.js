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

/**
 * 粗线（每 majorEvery 格一条）的起始偏移。
 *
 * 实物拼豆底板的刻线不是从边角开始按满 10 格排的，而是**两端各留一小段、
 * 中间全是整组**：52 钉板是「1 格 + 5 格×10 组 + 1 格」，104 钉板是
 * 「2 格 + 10 格×10 组 + 2 格」。也就是余数平均分到两侧，不是全堆在
 * 右侧和下侧——后者会让打印出来的图纸和手上的板对不上格。
 *
 * 取 floor 保证两侧差不超过 1 格（余数为奇数时右边多一格）。
 *
 * 边长为 1 组或更小时（如 8 格）没有「中间整组」可言，直接从头开始，
 * 否则会把唯一一条粗线挤到中间，反而更难数。
 */
export function majorOffset(n, majorEvery = 10) {
  if (n <= majorEvery) return 0;
  return Math.floor((n % majorEvery) / 2);
}

export function makeGeom(cols, rows, cell, opts = {}) {
  // 标尺区宽度要装得下最长的编号（如 "120"）。
  // 与 drawRuler 里的字号保持一致，这样标尺不会浪费横向空间也不会挤到网格。
  const fs = Math.max(7, Math.min(cell * 0.62, 12));
  const ruler = opts.ruler ? Math.max(18, Math.round(fs * 2.8)) : 0;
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
  // 粗线位置按 majorOffset 居中：52 格时两端各留 1 格、104 格时各留 2 格，
  // 与实物底板的刻线一一对应，用户照着板数格子不会错位。
  if (grid) {
    const offX = majorOffset(cols, majorEvery);
    const offY = majorOffset(rows, majorEvery);
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= cols; gx++) {
      const isMajor = gx >= offX && (gx - offX) % majorEvery === 0;
      ctx.strokeStyle = isMajor ? 'rgba(58,46,57,.55)' : 'rgba(58,46,57,.18)';
      ctx.beginPath();
      const x = Math.round(ox + gx * cell) + 0.5;
      ctx.moveTo(x, oy);
      ctx.lineTo(x, oy + g.rows * cell);
      ctx.stroke();
    }
    for (let gy = 0; gy <= rows; gy++) {
      const isMajor = gy >= offY && (gy - offY) % majorEvery === 0;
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
  if (cell < 7) return;

  const { cols, rows } = pattern;
  // 可用宽度留 12% 余量，避免文字蹭到格子边线
  const limit = cell * 0.88;

  const setFont = (size) => {
    ctx.font = `700 ${size}px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif`;
  };

  // 找出实际用到的色号里最宽的那个
  const usedCodes = new Set();
  for (let i = 0; i < pattern.grid.length; i++) {
    const g = pattern.grid[i];
    if (g >= 0) usedCodes.add(g);
  }
  if (!usedCodes.size) return;

  // 从理想字号开始，逐步缩小直到最宽的色号能放进格子。
  // 之前用一个固定比例再「装不下就整层跳过」，导致 18px 格子配
  // 10.8px 字号时 3 字符色号差一点点就超标，整张图的色号全没了。
  let fs = Math.min(cell * 0.56, 14);
  let widest = 0;
  for (let attempt = 0; attempt < 8; attempt++) {
    setFont(fs);
    widest = 0;
    for (const idx of usedCodes) {
      const w = measureCode(ctx, palette[idx].code, fs);
      if (w > widest) widest = w;
    }
    if (widest <= limit) break;
    fs *= 0.9;
  }

  if (widest > limit) {
    // 实在放不下（格子太小）：除非强制，否则不画
    if (!force) return;
  }

  setFont(fs);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const limitNow = Math.max(limit, widest);

  for (let gy = 0; gy < rows; gy++) {
    const y = oy + gy * cell + cell / 2;
    const rowOff = gy * cols;
    for (let gx = 0; gx < cols; gx++) {
      const idx = pattern.grid[rowOff + gx];
      if (idx < 0) continue;
      const c = palette[idx];
      if (measureCode(ctx, c.code, fs) > limitNow) continue;
      if (measureCode(ctx, c.code, fs) > limit) continue;

      ctx.fillStyle = contrastInk(c);
      ctx.fillText(c.code, ox + gx * cell + cell / 2, y + 0.5);
    }
  }
}

/**
 * 绘制标尺（顶部列号 + 左侧行号）。
 *
 * 关键：编号的「疏密」必须随格子大小自适应。
 * 格子窄的时候（缩得很小），每格都标会糊成一片；
 * 格子宽的时候（放大），如果还按固定每 10 格标一次，
 * 就会出现「标到 6 后面就没数字了」的情况。
 *
 * 做法：根据可用宽度算出一个「每几格标一次」的步长，
 * 让相邻两个编号之间至少有约 26px 的间距，
 * 然后取一个好看的整数步长（1/2/5/10/20/50…）。
 */
function pickStep(cellSize, minGap = 26) {
  const raw = Math.ceil(minGap / Math.max(1, cellSize));
  const nice = [1, 2, 5, 10, 20, 25, 50, 100];
  for (const n of nice) if (n >= raw) return n;
  return 100;
}

function drawRuler(ctx, g, { ox, oy, cell, cols, rows, majorEvery }) {
  // 字号跟格子走，但不小于 7px（再小手机上就糊了）。
  // 格子很小（缩小预览）时，字号相对格子会偏大，但至少可读；
  // 这时步长会自动放大，避免编号互相重叠。
  const fs = Math.max(7, Math.min(cell * 0.62, 12));
  ctx.font = `700 ${fs}px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif`;
  ctx.textBaseline = 'middle';

  // 疏密步长：保证相邻编号至少隔 fs*2.2 的距离
  const step = pickStep(cell, fs * 2.2);

  // 注意：编号位置**不**跟着粗线的 offset 走。
  // 粗线要对齐实物底板（52 格两端各留 1 格、104 格各留 2 格），
  // 但编号是给人数字用的，必须保持「10、20、30」这种整十习惯，
  // 否则会出现「加粗的是 2、12、22」这种没人能顺下来的编号。
  // 粗线错开半组、编号仍是整十，才是真实底板的样子。

  // 顶部列号
  ctx.textAlign = 'center';
  for (let gx = 0; gx < cols; gx++) {
    const n = gx + 1;
    if (n % step !== 0) continue;
    // 每 majorEvery 格加粗一次，方便数格子
    const major = n % (step * 5) === 0 || n % majorEvery === 0;
    ctx.fillStyle = major ? INK : 'rgba(58,46,57,.5)';
    ctx.fillText(String(n), ox + gx * cell + cell / 2, oy - g.ruler / 2);
  }

  // 左侧行号
  ctx.textAlign = 'right';
  for (let gy = 0; gy < rows; gy++) {
    const n = gy + 1;
    if (n % step !== 0) continue;
    const major = n % (step * 5) === 0 || n % majorEvery === 0;
    ctx.fillStyle = major ? INK : 'rgba(58,46,57,.5)';
    ctx.fillText(String(n), ox - g.ruler / 2 + 2, oy + gy * cell + cell / 2);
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
    // 由调用方按当前排序方式传入，保证导出与界面一致。
    // 不传则退回默认的「按数量」顺序。
    colors = pattern.usedColors,
    sortLabel = '按用量从多到少',
  } = meta || {};

  const { cols, rows } = pattern;
  const used = colors;

  const PAD = 34;
  const rulerW = 26;

  // 格子必须足够大，色号才放得下、看得清。
  // 以前固定 1240px 宽，120 列时每格只有 9px，色号全被跳过，
  // 导致大网格的图纸没法照着拼。现在让画布随列数加宽。
  // 24px 是实测下限：3 个字符的色号（如 "A18"）在 12px 字号下能舒适放下。
  const MIN_CELL = 24;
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
  ctx.fillText(sortLabel, PAD + 128, legendY + 30);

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
    ctx.fillText(`…另有 ${used.length - shown.length} 色未列出`, PAD, H - FOOT_H + 4);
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
