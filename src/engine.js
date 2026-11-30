/**
 * engine.js —— 图纸生成核心
 * 图片 → 降采样网格 → 色卡最近色匹配（CIEDE2000）→ 可选的误差扩散抖动
 */

const DEG = Math.PI / 180;

/* ─────────── 色彩空间 ─────────── */

const LAB_CACHE = new Map();

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

/** sRGB(0-255) → CIE Lab (D65) */
export function rgbToLab(r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  const hit = LAB_CACHE.get(key);
  if (hit) return hit;

  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const R = lin(r), G = lin(g), B = lin(b);

  // sRGB D65 → XYZ
  let X = R * 0.4124564 + G * 0.3575761 + B * 0.1804375;
  let Y = R * 0.2126729 + G * 0.7151522 + B * 0.0721750;
  let Z = R * 0.0193339 + G * 0.1191920 + B * 0.9503041;

  // 白点 D65
  X /= 0.95047;
  Y /= 1.00000;
  Z /= 1.08883;

  const f = (t) => (t > 0.008856451679 ? Math.cbrt(t) : 7.787037037 * t + 16 / 116);
  const fx = f(X), fy = f(Y), fz = f(Z);

  const lab = [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  if (LAB_CACHE.size < 60000) LAB_CACHE.set(key, lab);
  return lab;
}

/** CIEDE2000 色差：越小越接近 */
export function ciede2000(lab1, lab2) {
  const L1 = lab1[0], a1 = lab1[1], b1 = lab1[2];
  const L2 = lab2[0], a2 = lab2[1], b2 = lab2[2];

  const C1 = Math.sqrt(a1 * a1 + b1 * b1);
  const C2 = Math.sqrt(a2 * a2 + b2 * b2);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + 6103515625)));

  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.sqrt(a1p * a1p + b1 * b1);
  const C2p = Math.sqrt(a2p * a2p + b2 * b2);

  let h1p = Math.atan2(b1, a1p) / DEG;
  if (h1p < 0) h1p += 360;
  let h2p = Math.atan2(b2, a2p) / DEG;
  if (h2p < 0) h2p += 360;

  const dLp = L2 - L1;
  const dCp = C2p - C1p;

  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * DEG) / 2);

  const Lbarp = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;

  let hbarp;
  if (C1p * C2p === 0) {
    hbarp = h1p + h2p;
  } else if (Math.abs(h1p - h2p) <= 180) {
    hbarp = (h1p + h2p) / 2;
  } else if (h1p + h2p < 360) {
    hbarp = (h1p + h2p + 360) / 2;
  } else {
    hbarp = (h1p + h2p - 360) / 2;
  }

  const T =
    1 -
    0.17 * Math.cos((hbarp - 30) * DEG) +
    0.24 * Math.cos(2 * hbarp * DEG) +
    0.32 * Math.cos((3 * hbarp + 6) * DEG) -
    0.2 * Math.cos((4 * hbarp - 63) * DEG);

  const dTheta = 30 * Math.exp(-Math.pow((hbarp - 275) / 25, 2));
  const Cbarp7 = Math.pow(Cbarp, 7);
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + 6103515625));

  const dL50 = Lbarp - 50;
  const SL = 1 + (0.015 * dL50 * dL50) / Math.sqrt(20 + dL50 * dL50);
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -Math.sin(2 * dTheta * DEG) * RC;

  const l = dLp / SL;
  const c = dCp / SC;
  const h = dHp / SH;

  return Math.sqrt(l * l + c * c + h * h + RT * c * h);
}

/* ─────────── 色卡 ─────────── */

/**
 * 把 [[code, hex], ...] 编译成可快速查色的调色板
 */
export function buildPalette(entries) {
  return entries.map(([code, hex], i) => {
    const [r, g, b] = hexToRgb(hex);
    const lab = rgbToLab(r, g, b);
    return {
      index: i,
      code,
      hex,
      r, g, b,
      lab,
      // 亮度（Rec.601），用于描边/文字反色
      luma: (0.299 * r + 0.587 * g + 0.114 * b) / 255,
      group: code.replace(/\d+$/, ''),
    };
  });
}

/**
 * 在调色板里找最接近的颜色，返回 index。
 *
 * 两阶段搜索：先用 Lab 欧氏距离粗筛出候选，再对候选跑 CIEDE2000 精排。
 * 221 色时逐格只做 ~24 次昂贵计算而非 221 次，手机端也能即时响应，
 * 且粗筛半径足够大，结果与全量 CIEDE2000 基本一致。
 */
const COARSE_KEEP = 24;

export function nearestIndex(lab, pal, scratch) {
  const n = pal.length;
  if (n === 0) return -1;

  const L = lab[0], A = lab[1], B = lab[2];
  const cand = scratch || { d: new Float32Array(n), i: new Int16Array(n), len: 0 };

  let len = 0;
  for (let i = 0; i < n; i++) {
    const p = pal[i].lab;
    const dL = L - p[0];
    const dA = A - p[1];
    const dB = B - p[2];
    const d = dL * dL + dA * dA + dB * dB;
    // 插入到有序候选表（长度 ≤ COARSE_KEEP）
    if (len < COARSE_KEEP || d < cand.d[len - 1]) {
      let j = Math.min(len, COARSE_KEEP - 1);
      while (j > 0 && cand.d[j - 1] > d) {
        cand.d[j] = cand.d[j - 1];
        cand.i[j] = cand.i[j - 1];
        j--;
      }
      cand.d[j] = d;
      cand.i[j] = i;
      if (len < COARSE_KEEP) len++;
    }
  }
  cand.len = len;

  let best = cand.i[0];
  let bestD = Infinity;
  for (let k = 0; k < len; k++) {
    const d = ciede2000(lab, pal[cand.i[k]].lab);
    if (d < bestD) {
      bestD = d;
      best = cand.i[k];
    }
  }
  return best;
}

/* ─────────── 图像预处理 ─────────── */

const MAX_SOURCE = 1400; // 源图最长边上限，控制内存

/**
 * 把图片画进离屏 canvas 并取出像素
 */
export function rasterize(img, maxSide = MAX_SOURCE) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const scale = Math.min(1, maxSide / Math.max(iw, ih));
  const w = Math.max(1, Math.round(iw * scale));
  const h = Math.max(1, Math.round(ih * scale));

  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);

  return ctx.getImageData(0, 0, w, h);
}

/**
 * 从图像四角自动识别背景色。
 *
 * 纯色背景的图，四个角基本就是背景色。取中位数比取平均更稳，
 * 能避开角落里的零星噪点或水印。
 *
 * 返回 null 表示四角差异太大（说明没有统一背景），调用方应回退到默认处理。
 */
export function estimateBgColor(px, cols, rows, radius = 3) {
  const samples = [];
  const push = (x, y) => {
    if (x < 0 || x >= cols || y < 0 || y >= rows) return;
    const o = (y * cols + x) * 4;
    if (px[o + 3] < 128) return;
    samples.push([px[o], px[o + 1], px[o + 2]]);
  };

  const r = Math.min(radius, Math.floor(cols / 2), Math.floor(rows / 2));
  for (let dy = 0; dy < r; dy++) {
    for (let dx = 0; dx < r; dx++) {
      push(dx, dy);
      push(cols - 1 - dx, dy);
      push(dx, rows - 1 - dy);
      push(cols - 1 - dx, rows - 1 - dy);
    }
  }
  if (!samples.length) return null;

  const med = (i) => {
    const v = samples.map((s) => s[i]).sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)];
  };
  const bg = [med(0), med(1), med(2)];

  // 检查四角是否足够一致：偏差过大说明不是纯色背景
  let maxDev = 0;
  for (const s of samples) {
    for (let i = 0; i < 3; i++) maxDev = Math.max(maxDev, Math.abs(s[i] - bg[i]));
  }
  // 偏差超过 48 认为背景不统一，不用自动识别
  if (maxDev > 48) return null;

  return bg;
}

/** 两个颜色是否接近（按 RGB 分量差判断，够用且快） */
function colorClose(r, g, b, target, tol) {
  return (
    Math.abs(r - target[0]) <= tol &&
    Math.abs(g - target[1]) <= tol &&
    Math.abs(b - target[2]) <= tol
  );
}

/**
 * 从图像四条边出发做连通区域扩散，标记出「真正的外部背景」。
 *
 * 为什么必须这样：如果只按颜色判断（"是白的就挖掉"），
 * 人物内部被描边围住的白色区域（脸、衣服高光）也会被误删。
 * 它们虽然同样是白色，但和外框不连通，属于主体的一部分。
 *
 * @param {Float32Array} px   降采样后的像素 [r,g,b,a,...]
 * @param {number} cols
 * @param {number} rows
 * @param {Array} bgColor     背景色 [r,g,b]
 * @param {number} tol        容差
 * @returns {Uint8Array}      1 = 外部背景，0 = 主体（含内部白）
 */
export function floodBackground(px, cols, rows, bgColor, tol = 30) {
  const n = cols * rows;
  const isBgCell = new Uint8Array(n);

  // 先把所有"颜色接近背景色"的格子标出来
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (px[o + 3] < 0.45) {
      isBgCell[i] = 1; // 透明也算背景
    } else if (colorClose(px[o], px[o + 1], px[o + 2], bgColor, tol)) {
      isBgCell[i] = 1;
    }
  }

  // 从四条边上的背景格出发，做 BFS，只保留能连到边缘的那片
  const out = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  const push = (i) => {
    if (isBgCell[i] && !out[i]) {
      out[i] = 1;
      queue[tail++] = i;
    }
  };

  // 种子：四条边
  for (let x = 0; x < cols; x++) {
    push(x); // 上边
    push((rows - 1) * cols + x); // 下边
  }
  for (let y = 0; y < rows; y++) {
    push(y * cols); // 左边
    push(y * cols + cols - 1); // 右边
  }

  // BFS 四连通扩散
  while (head < tail) {
    const i = queue[head++];
    const x = i % cols;
    const y = (i / cols) | 0;

    if (x > 0) push(i - 1);
    if (x < cols - 1) push(i + 1);
    if (y > 0) push(i - cols);
    if (y < rows - 1) push(i + cols);
  }

  return out;
}

/**
 * 边缘去污：背景和主体交界处的格子，降采样后是两者的混合色，
 * 直接取色就会得到一圈灰边。
 *
 * 判据要克制，不能只看邻居数量——那样会把人物整体削掉一圈。
 * 这里同时要求「自身颜色确实接近背景色」才清掉：
 * 一个深色轮廓格即使被背景包围也会保留，而半白半头发的模糊格会被清掉。
 */
export function cleanEdges(px, bg, grid, cols, rows, bgColor, tol = 34) {
  const n = cols * rows;
  const toBg = [];

  for (let i = 0; i < n; i++) {
    if (bg[i]) continue;
    const x = i % cols;
    const y = (i / cols) | 0;

    // 必须有背景邻居，否则是主体内部
    let hasBgN = false;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
      if (bg[ny * cols + nx]) {
        hasBgN = true;
        break;
      }
    }
    if (!hasBgN) continue;

    // 自身颜色也要接近背景色，才认定是背景的毛边
    const o = i * 4;
    if (colorClose(px[o], px[o + 1], px[o + 2], bgColor, tol)) toBg.push(i);
  }

  for (const i of toBg) {
    bg[i] = 1;
    grid[i] = -1;
  }
}

/**
 * 去孤立点：被背景完全包围、面积又很小的主体碎块清除掉
 * （通常是描边噪点、水印残渣）。
 */
export function removeIsolated(bg, grid, cols, rows, minSize = 3) {
  const n = cols * rows;
  const seen = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    if (bg[i] || seen[i] || grid[i] < 0) continue;

    // 收集这个连通块
    const comp = [];
    const stack = [i];
    seen[i] = 1;

    while (stack.length) {
      const cur = stack.pop();
      comp.push(cur);
      const x = cur % cols;
      const y = (cur / cols) | 0;

      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
        const ni = ny * cols + nx;
        if (seen[ni] || bg[ni] || grid[ni] < 0) continue;
        seen[ni] = 1;
        stack.push(ni);
      }
    }

    if (comp.length < minSize) {
      for (const c of comp) {
        bg[c] = 1;
        grid[c] = -1;
      }
    }
  }
}

/**
 * 区域平均降采样（box filter），逐像素覆盖计算，结果比浏览器缩放更稳定
 * 返回 Float32Array，每格 [r,g,b,a]
 */
export function downsample(imageData, cols, rows) {
  const { data, width: sw, height: sh } = imageData;
  const out = new Float32Array(cols * rows * 4);

  const xRatio = sw / cols;
  const yRatio = sh / rows;

  for (let gy = 0; gy < rows; gy++) {
    const sy0 = gy * yRatio;
    const sy1 = (gy + 1) * yRatio;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(sh, Math.ceil(sy1));

    for (let gx = 0; gx < cols; gx++) {
      const sx0 = gx * xRatio;
      const sx1 = (gx + 1) * xRatio;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(sw, Math.ceil(sx1));

      let r = 0, g = 0, b = 0, a = 0, wsum = 0;

      for (let y = iy0; y < iy1; y++) {
        // 该行覆盖高度权重
        const wy = Math.min(y + 1, sy1) - Math.max(y, sy0);
        if (wy <= 0) continue;
        const rowOff = y * sw;

        for (let x = ix0; x < ix1; x++) {
          const wx = Math.min(x + 1, sx1) - Math.max(x, sx0);
          if (wx <= 0) continue;
          const w = wx * wy;
          const p = (rowOff + x) * 4;
          const pa = data[p + 3] / 255;
          r += data[p] * w * pa;
          g += data[p + 1] * w * pa;
          b += data[p + 2] * w * pa;
          a += pa * w;
          wsum += w;
        }
      }

      const o = (gy * cols + gx) * 4;
      if (wsum === 0) {
        out[o] = 255; out[o + 1] = 255; out[o + 2] = 255; out[o + 3] = 0;
        continue;
      }
      const meanA = a / wsum;
      if (meanA > 0.0001) {
        // 用有效 alpha 加权回除，避免透明边缘发黑
        const na = a;
        out[o] = r / na;
        out[o + 1] = g / na;
        out[o + 2] = b / na;
        out[o + 3] = meanA;
      } else {
        out[o] = 255; out[o + 1] = 255; out[o + 2] = 255; out[o + 3] = 0;
      }
    }
  }
  return out;
}

/* ─────────── 色彩调节 ─────────── */

export const DEFAULT_ADJUST = {
  brightness: 0, // -50 ~ 50
  contrast: 0, // -50 ~ 50
  saturation: 0, // -50 ~ 50
};

function isIdentityAdjust(a) {
  return a.brightness === 0 && a.contrast === 0 && a.saturation === 0;
}

/** 对整块 Float32 像素施加亮度/对比度/饱和度 */
export function applyAdjust(pixels, adjust) {
  if (isIdentityAdjust(adjust)) return pixels;

  const bOff = (adjust.brightness / 50) * 100; // 最多 ±100
  const cRaw = (adjust.contrast / 50) * 255; // -255 ~ 255
  const cF = (259 * (cRaw + 255)) / (255 * (259 - cRaw));
  const sF = 1 + adjust.saturation / 50;

  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] <= 0) continue;
    let r = pixels[i] + bOff;
    let g = pixels[i + 1] + bOff;
    let b = pixels[i + 2] + bOff;

    r = cF * (r - 128) + 128;
    g = cF * (g - 128) + 128;
    b = cF * (b - 128) + 128;

    if (sF !== 1) {
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = gray + (r - gray) * sF;
      g = gray + (g - gray) * sF;
      b = gray + (b - gray) * sF;
    }

    pixels[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    pixels[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    pixels[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
  return pixels;
}

/* ─────────── 抖动 ─────────── */

const FS_KERNEL = [
  // [dx, dy, weight]   Floyd–Steinberg
  [1, 0, 7 / 16],
  [-1, 1, 3 / 16],
  [0, 1, 5 / 16],
  [1, 1, 1 / 16],
];

/* ─────────── 主流程 ─────────── */

/**
 * @param {object} opts
 * @param {ImageData} opts.imageData  源图像素
 * @param {number} opts.cols
 * @param {number} opts.rows
 * @param {Array}  opts.palette        buildPalette 结果
 * @param {object} opts.adjust         色彩调节
 * @param {boolean} opts.dither        是否抖动
 * @param {boolean} opts.dropWhite     白色背景变空豆
 * @param {number} opts.alphaThreshold 低于此 alpha 视为空豆
 * @returns {{grid: Int16Array, cols, rows, counts: Map, usedColors: Array, total: number}}
 */
export function generatePattern(opts) {
  const {
    imageData,
    cols,
    rows,
    palette,
    adjust = DEFAULT_ADJUST,
    dither = false,
    dropWhite = false,
    bgColor = null, // [r,g,b] 自定义背景色，null 则用默认"近白"
    alphaThreshold = 0.45,
  } = opts;

  const px = downsample(imageData, cols, rows);
  applyAdjust(px, adjust);

  // ── 背景识别 ──
  // 关键：必须从图片边缘做连通扩散，只清「和外界连通」的背景。
  // 单纯按颜色判断会把人物内部被描边围住的白色（脸、高光）一起挖掉。
  let bgMask = null;
  let usedBgColor = null;

  if (dropWhite || bgColor) {
    // 用户没指定背景色就自动从四角识别；识别失败则回退到"近白"
    usedBgColor = bgColor || estimateBgColor(px, cols, rows) || [255, 255, 255];
    bgMask = floodBackground(px, cols, rows, usedBgColor, 30);
  }

  const grid = new Int16Array(cols * rows).fill(-1);

  // 抖动需要在浮点缓冲区上累积误差；先把调节后的像素拷一份
  const buf = dither ? Float32Array.from(px) : px;
  const scratch = { d: new Float32Array(COARSE_KEEP), i: new Int16Array(COARSE_KEEP), len: 0 };
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = (y * cols + x) * 4;

      // 透明 → 空豆
      if (buf[i + 3] < alphaThreshold) {
        grid[y * cols + x] = -1;
        continue;
      }

      // 抖动会把误差推出 0–255，先钳位再取色，否则取色会偏
      const r = clamp(buf[i]);
      const g = clamp(buf[i + 1]);
      const b = clamp(buf[i + 2]);

      // 外部连通背景 → 空豆
      if (bgMask && bgMask[y * cols + x]) {
        grid[y * cols + x] = -1;
        continue;
      }

      const idx = nearestIndex(rgbToLab(r | 0, g | 0, b | 0), palette, scratch);
      grid[y * cols + x] = idx;

      if (dither) {
        const pc = palette[idx];
        const er = r - pc.r;
        const eg = g - pc.g;
        const eb = b - pc.b;
        for (const [dx, dy, w] of FS_KERNEL) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= cols || ny >= rows) continue;
          const j = (ny * cols + nx) * 4;
          buf[j] += er * w;
          buf[j + 1] += eg * w;
          buf[j + 2] += eb * w;
        }
      }
    }
  }

  // ── 后处理 ──
  if (bgMask) {
    // 交界处的混合色归队，消除"一圈灰边"
    cleanEdges(px, bgMask, grid, cols, rows, usedBgColor, 34);
    // 清掉零星的主体碎块
    removeIsolated(bgMask, grid, cols, rows, 3);
  }

  return summarize(grid, cols, rows, palette);
}

/**
 * 把配色结果限制到 ≤ maxColors 种。
 *
 * 策略：反复找「用量最少」的颜色，把它并入色差最小的邻居。
 * 全程在 Lab 空间用 CIEDE2000 判断，保证合并后视觉差异最小。
 *
 * @returns {{grid: Int16Array, palette: Array}} 可能带重映射后的调色板
 */
export function limitColors(pattern, palette, maxColors) {
  const { grid, cols, rows } = pattern;

  if (!maxColors || pattern.usedColors.length <= maxColors) {
    return { grid, palette, changed: false };
  }

  // 当前在用颜色的索引与数量
  const countMap = new Map(pattern.counts);

  // 合并目标：把 srcIndex 全部改写成 dstIndex
  const remap = new Map();
  const resolve = (i) => {
    let cur = i;
    while (remap.has(cur)) cur = remap.get(cur);
    return cur;
  };

  // 每轮合并一个最少用的颜色，用最小堆太麻烦；色数最多 291，直接线性扫足够
  while (countMap.size > maxColors) {
    // 找用量最少的
    let victim = -1;
    let victimCount = Infinity;
    for (const [idx, c] of countMap) {
      if (c < victimCount || (c === victimCount && idx > victim)) {
        victimCount = c;
        victim = idx;
      }
    }
    if (victim < 0) break;

    // 在剩余颜色里找色差最小的邻居
    const vLab = palette[victim].lab;
    let best = -1;
    let bestD = Infinity;
    for (const idx of countMap.keys()) {
      if (idx === victim) continue;
      const d = ciede2000(vLab, palette[idx].lab);
      if (d < bestD) {
        bestD = d;
        best = idx;
      }
    }
    if (best < 0) break;

    // 执行合并
    remap.set(victim, best);
    countMap.set(best, countMap.get(best) + victimCount);
    countMap.delete(victim);

    // 把已经指向 victim 的也一并转过去
    for (const [from, to] of remap) {
      if (to === victim) remap.set(from, best);
    }
  }

  // 重写网格
  const out = new Int16Array(grid.length);
  for (let i = 0; i < grid.length; i++) {
    const g = grid[i];
    out[i] = g < 0 ? -1 : resolve(g);
  }

  return { grid: out, palette, remapped: remap, changed: true };
}

/**
 * 生成 + 限色 一步到位
 */
export function generateWithColorLimit(opts) {
  const palette = opts.palette;
  const pattern = generatePattern(opts);

  if (!opts.maxColors || pattern.usedColors.length <= opts.maxColors) {
    return pattern;
  }

  const limited = limitColors(pattern, palette, opts.maxColors);
  return summarize(limited.grid, pattern.cols, pattern.rows, palette);
}

export function summarize(grid, cols, rows, palette) {
  const counts = new Map();
  let total = 0;
  for (let i = 0; i < grid.length; i++) {
    const idx = grid[i];
    if (idx < 0) continue;
    counts.set(idx, (counts.get(idx) || 0) + 1);
    total++;
  }

  const usedColors = [...counts.entries()]
    .map(([idx, count]) => ({ ...palette[idx], count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));

  return { grid, cols, rows, counts, usedColors, total };
}

/** 把 HEX 转成适合做文字的对比色（黑或白） */
export function contrastInk(paletteColor) {
  return paletteColor.luma > 0.62 ? '#2b2229' : '#ffffff';
}
