/**
 * recognize.js —— 识别「别人的图纸」
 *
 * 目标：把用户上传的拼豆图纸截图，还原成可编辑的网格数据。
 *
 * ⚠️ 本模块产出的是「自动提取的推测结果」，不保证准确。
 *    调用方必须向用户明确标注这一点，并提供校对入口。
 *
 * 三个信号串联（任何一个单独都不够）：
 *   1. 几何   找出格子在哪、多少行列
 *   2. 颜色   缩小候选色号范围；同时判断「这格有没有豆」
 *   3. 文字   在少数候选里定夺（仅当格子足够大时才用）
 *
 * 实测（5 张真实图纸）：只用色卡 58.8% → 图例色当模板 84.3%
 *   → 加色号文字 99.6%。但 99.6% 前提是 ≥20px/格且字高 ≥7px。
 *
 * 纯前端，不依赖任何后端。
 */

import { rgbToLab, ciede2000, buildPalette } from './engine.js';
import { solveClusters } from './cluster.js';

/* ─────────── 常量 ─────────── */

const INK_DIST = 60;            // 偏离格主色超过这个距离算墨迹
const INK_FRAC_MIN = 0.03;      // 墨迹占比超过它 → 格内有字 → 有豆
export const MIN_CELL_FOR_TEXT = 20;   // 低于这个格子尺寸，文字识别会崩

const PMIN = 8;                 // 合理格宽下限
const PMAX = 180;               // 合理格宽上限
const MIN_CELLS = 4;

/* ─────────── 基础 ─────────── */

function darkness(data, w, h) {
  const d = new Float32Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    d[i] = 1 - (data[p] + data[p + 1] + data[p + 2]) / 765;
  }
  return d;
}

/**
 * 极性无关的细线掩码（逐像素 bool，用 Uint8Array 表示）。
 *
 * 网格线在浅色格里比周围暗，在深色格里比周围亮。
 * 只检测「更暗」的算子在深色豆子区域必然失效。
 *
 *   amp  = |当前 - 两侧均值|     偏离两侧的幅度
 *   step = |左侧 - 右侧|         两侧本身的高差
 * 细线：两侧同属一格 → step≈0，amp 大 → 比值大
 * 色块交界：amp ≈ step/2 → 比值 ≈ 0.5
 *
 * threshold 参数控制宽容度：原图用 1.2 足够，但图片被缩放/二次压缩后
 * 线变糊、色块边界也变糊，step 和 amp 都下降，严格判据会漏掉大量线。
 * 调用方可以先严格后宽松地试两轮。
 *
 * @param vertical true=找竖线（比较左右邻居）；false=找横线（比较上下邻居）
 */
function lineMask(d, w, h, vertical, ampMin = 0.03, ratio = 1.2) {
  const k = 3;
  const m = new Uint8Array(w * h);

  if (vertical) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const xl = x - k, xr = x + k;
        if (xl < 0 || xr >= w) continue;
        const cur = d[row + x];
        const l = d[row + xl];
        const r = d[row + xr];
        const amp = Math.abs(cur - (l + r) / 2);
        const step = Math.abs(l - r);
        if (amp > ampMin && amp > ratio * step) m[row + x] = 1;
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      const yu = y - k, yd = y + k;
      if (yu < 0 || yd >= h) continue;
      const row = y * w, rowU = yu * w, rowD = yd * w;
      for (let x = 0; x < w; x++) {
        const cur = d[row + x];
        const u = d[rowU + x];
        const dn = d[rowD + x];
        const amp = Math.abs(cur - (u + dn) / 2);
        const step = Math.abs(u - dn);
        if (amp > ampMin && amp > ratio * step) m[row + x] = 1;
      }
    }
  }
  return m;
}

/** 低对比度回退：累加细线强度，不二值化 */
function lineProfileFallback(d, w, h, vertical) {
  const k = 3;
  const prof = new Float32Array(vertical ? w : h);
  if (vertical) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const xl = x - k, xr = x + k;
        if (xl < 0 || xr >= w) continue;
        const amp = Math.abs(d[row + x] - (d[row + xl] + d[row + xr]) / 2);
        if (amp > 0.02) prof[x] += amp;
      }
    }
  } else {
    for (let y = k; y < h - k; y++) {
      const row = y * w, rowU = (y - k) * w, rowD = (y + k) * w;
      let sum = 0;
      for (let x = 0; x < w; x++) {
        const amp = Math.abs(d[row + x] - (d[rowU + x] + d[rowD + x]) / 2);
        if (amp > 0.02) sum += amp;
      }
      prof[y] = sum;
    }
  }
  return prof;
}

/** 局部中位数背景减除 + 亚像素峰提取 */
function extractPeaks(prof, win, rel = 0.30) {
  const n = prof.length;
  let mx = 0;
  for (let i = 0; i < n; i++) if (prof[i] > mx) mx = prof[i];
  if (n < 6 || mx <= 0) return [];

  const half = Math.max(3, win | 0);
  const r = new Float32Array(n);
  const buf = new Float64Array(2 * half + 1);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - half);
    const hi = Math.min(n, i + half + 1);
    const len = hi - lo;
    for (let j = 0; j < len; j++) buf[j] = prof[lo + j];
    const seg = buf.subarray(0, len);
    seg.sort();
    const bg = seg[len >> 1];
    r[i] = prof[i] - bg > 0 ? prof[i] - bg : 0;
  }

  let rmax = 0;
  for (let i = 0; i < n; i++) if (r[i] > rmax) rmax = r[i];
  if (rmax <= 0) return [];

  const thr = rmax * rel;
  const out = [];
  let i = 0;
  while (i < n) {
    if (r[i] >= thr) {
      let j = i;
      while (j + 1 < n && r[j + 1] >= thr) j++;
      let sw = 0, sp = 0;
      for (let q = i; q <= j; q++) {
        const wt = r[q] - thr * 0.999;
        sw += wt; sp += q * wt;
      }
      let pos = sw > 0 ? sp / sw : (i + j) / 2;
      // 合并距离过近的峰
      if (out.length && pos - out[out.length - 1] < 3) {
        out[out.length - 1] = (out[out.length - 1] + pos) / 2;
      } else out.push(pos);
      i = j + 1;
    } else i++;
  }
  return out;
}

/**
 * 估计单格周期。
 * 用「相邻间距归约后的中位数」，不是全局搜 (周期,相位) ——
 * 后者会系统性偏爱 p/2、p/3，因为梳齿越密越容易命中。
 */
function estimatePeriod(peaks) {
  const P = [...peaks].sort((a, b) => a - b);
  if (P.length < 3) return null;
  const g = [];
  for (let i = 1; i < P.length; i++) {
    const d = P[i] - P[i - 1];
    if (d >= PMIN * 0.8) g.push(d);
  }
  if (!g.length) return null;

  const base = Math.min(...g);
  if (base <= 0) return null;

  const singles = [];
  for (const d of g) {
    const m = Math.max(1, Math.round(d / base));
    if (Math.abs(d / m - base) <= 0.25 * base) singles.push(d / m);
  }
  const arr = singles.length >= 3 ? singles : g;
  arr.sort((a, b) => a - b);
  const p = arr[arr.length >> 1];
  if (!(p >= PMIN && p <= PMAX)) return null;
  return p;
}

/** 相邻峰间距≈m·p 时按 p 等分补线，但要求该位置确有支撑 */
function densify(peaks, p, prof) {
  const P = [...peaks].sort((a, b) => a - b);
  if (P.length < 2 || p <= 0) return P;

  const at = (x) => {
    const i = Math.max(0, Math.min(prof.length - 1, Math.round(x)));
    return prof[i];
  };
  const samples = P.map(at).sort((a, b) => a - b);
  const thr = samples[samples.length >> 1] * 0.25;

  const out = [P[0]];
  for (let i = 1; i < P.length; i++) {
    const gap = P[i] - P[i - 1];
    const m = Math.round(gap / p);
    if (m >= 2 && m <= 6 && Math.abs(gap - m * p) <= 0.22 * p * m) {
      for (let j = 1; j < m; j++) {
        const q = P[i - 1] + (j * gap) / m;
        const qi = Math.max(0, Math.min(prof.length - 1, Math.round(q)));
        let v = 0;
        for (let t = Math.max(0, qi - 2); t <= Math.min(prof.length - 1, qi + 2); t++) {
          if (prof[t] > v) v = prof[t];
        }
        if (v >= thr) out.push(q);
      }
    }
    out.push(P[i]);
  }
  return out;
}

/** 最长无漏检连续核 + 容忍 ≤maxSkip 连续漏检的扩展 */
function growRun(hits, maxSkip = 2) {
  const n = hits.length;
  let best = [0, -1];
  let s = -1;
  for (let i = 0; i <= n; i++) {
    const h = i < n ? hits[i] : false;
    if (h && s < 0) s = i;
    else if (!h && s >= 0) {
      if (i - s > best[1] - best[0] + 1) best = [s, i - 1];
      s = -1;
    }
  }
  if (best[1] < best[0]) return [-1, -1];

  let [left, right] = best;
  while (left > 0) {
    let skip = 0, j = left - 1;
    while (j >= 0 && !hits[j]) { skip++; j--; }
    if (j < 0 || skip > maxSkip) break;
    left = j;
  }
  while (right < n - 1) {
    let skip = 0, j = right + 1;
    while (j < n && !hits[j]) { skip++; j++; }
    if (j >= n || skip > maxSkip) break;
    right = j;
  }
  return [left, right];
}

/** 给定周期找最佳梳齿区间并最小二乘精修 */
function gridFit(P, n, p, tol, minCells, phiTry, prof) {
  if (P.length < minCells + 1) return null;
  const K = Math.floor((n - 1) / p) + 1;
  if (K < minCells + 1) return null;

  // 圆周均值求相位
  let cs = 0, sn = 0;
  for (const x of P) {
    const ang = ((x % p) / p) * Math.PI * 2;
    cs += Math.cos(ang); sn += Math.sin(ang);
  }
  if (Math.abs(cs) + Math.abs(sn) < 1e-9) return null;
  let phi0 = (Math.atan2(sn, cs) / (Math.PI * 2)) * p;
  phi0 = ((phi0 % p) + p) % p;

  const phis = phiTry != null ? [phiTry, phi0, (phi0 + p / 2) % p] : [phi0, (phi0 + p / 2) % p];

  let best = null;
  for (const phi of phis) {
    const T = [];
    for (let k = 0; k < K; k++) {
      const t = phi + k * p;
      if (t >= -tol && t <= n - 1 + tol) T.push(t);
    }
    if (T.length < minCells + 1) continue;

    const hits = T.map((t) => {
      let near = false;
      for (const x of P) {
        if (Math.abs(x - t) <= tol) { near = true; break; }
      }
      return near;
    });
    let hitCount = 0;
    for (const x of hits) if (x) hitCount++;
    if (hitCount < minCells + 1) continue;

    const [r0, r1] = growRun(hits);
    if (r1 - r0 + 1 < minCells + 1) continue;

    const runlen = r1 - r0 + 1;
    let subHit = 0;
    for (let i = r0; i <= r1; i++) if (hits[i]) subHit++;
    const hitRate = subHit / runlen;
    const spanFrac = (T[r1] - T[r0]) / Math.max(1, n);
    const score = hitRate * spanFrac;

    if (!best || score > best.score || (score === best.score && runlen > best.runlen)) {
      best = { score, p, phi, i0: r0, i1: r1, runlen, hitRate };
    }
  }
  if (!best) return null;

  // 最小二乘精修
  let pp = best.p, phi = best.phi;
  for (let it = 0; it < 5; it++) {
    const kk = [], nn = [];
    for (let k = best.i0; k <= best.i1; k++) {
      const t = phi + k * pp;
      let nearest = null, bestD = Infinity;
      for (const x of P) {
        const d = Math.abs(x - t);
        if (d < bestD) { bestD = d; nearest = x; }
      }
      if (nearest != null && bestD <= tol) { kk.push(k); nn.push(nearest); }
    }
    if (kk.length < 3) break;
    // 最小二乘 y = a*x + b
    const m = kk.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < m; i++) {
      sx += kk[i]; sy += nn[i]; sxx += kk[i] * kk[i]; sxy += kk[i] * nn[i];
    }
    const den = m * sxx - sx * sx;
    if (Math.abs(den) < 1e-9) break;
    const a = (m * sxy - sx * sy) / den;
    const b = (sy - a * sx) / m;
    if (a < PMIN * 0.85) break;
    pp = a; phi = ((b % a) + a) % a;
  }

  const lines = [];
  for (let k = best.i0; k <= best.i1; k++) lines.push(phi + k * pp);
  const nLines = lines.length;

  // 修剪两端：从最强线向两侧走，支撑过低就停
  let trimmed = lines;
  if (prof && prof.length) {
    const vals = lines.map((t) => {
      const i = Math.max(0, Math.min(prof.length - 1, Math.round(t)));
      return prof[i];
    });
    const sorted = [...vals].sort((a, b) => a - b);
    const med = sorted[sorted.length >> 1];
    const ref = Math.max(med, Math.max(...vals) * 0.5);
    const empty = vals.map((v) => v < ref * 0.10);

    let mid = 0;
    for (let i = 0; i < vals.length; i++) if (vals[i] > vals[mid]) mid = i;
    let lo = mid, hi = mid;
    while (lo - 1 >= 0 && !empty[lo - 1]) lo--;
    while (hi + 1 < lines.length && !empty[hi + 1]) hi++;
    trimmed = lines.slice(lo, hi + 1);
  }

  return {
    p: pp, phi, lines: trimmed, n_lines: trimmed.length,
    hit_rate: best.hitRate,
    start: trimmed[0], end: trimmed[trimmed.length - 1],
  };
}

/** 先定周期、再定相位、最后精修 */
function fitLattice(peaks, n, prof, tol = 1.8) {
  const P = [...peaks].sort((a, b) => a - b);
  if (P.length < MIN_CELLS + 1) return null;
  if (!prof) prof = new Float32Array(Math.max(1, n));

  let p0 = estimatePeriod(P);
  if (p0 == null) return null;

  // 用接近单倍周期的相邻间距中位数精化
  const g = [];
  for (let i = 1; i < P.length; i++) {
    const d = P[i] - P[i - 1];
    if (d >= PMIN * 0.8) g.push(d);
  }
  const single = g.filter((d) => Math.abs(d / p0 - 1) < 0.15);
  if (single.length >= 3) {
    single.sort((a, b) => a - b);
    p0 = single[single.length >> 1];
  }

  const scoreOf = (b) => b.hit_rate * (b.lines[b.lines.length - 1] - b.lines[0]);

  let best = null;
  for (let p = p0 * 0.96; p <= p0 * 1.04 + 1e-9; p += 0.01) {
    const b = gridFit(P, n, p, tol, MIN_CELLS, null, prof);
    if (!b) continue;
    if (Math.abs(b.p - p0) > 0.02 * p0) continue;
    const sc = scoreOf(b);
    if (!best || sc > best._score) { b._score = sc; best = b; }
  }
  if (!best) return null;

  // 迭代补洞
  let cur = best;
  for (let it = 0; it < 8; it++) {
    const Pd = densify(P, cur.p, prof);
    const cand = gridFit(Pd, n, cur.p, tol, MIN_CELLS, cur.phi, prof);
    if (!cand) break;
    let better = cand;
    for (let p = cur.p * 0.995; p <= cur.p * 1.005 + 1e-9; p += 0.01) {
      const b = gridFit(Pd, n, p, tol, MIN_CELLS, null, prof);
      if (b && Math.abs(b.p - cur.p) < 0.02 * cur.p) {
        if (scoreOf(b) > scoreOf(better)) better = b;
      }
    }
    if (scoreOf(better) > scoreOf(cur)) cur = better;
    else break;
  }
  return cur;
}

/**
 * 行方向：用「正方形格子」先验锁定周期，只扫相位。
 *
 * 为什么必须这样：拼豆格子恒为正方形（实测 5/5 图纸行列周期完全相等）。
 * 之前行方向一直失败，根因是周期没有被可靠约束住 ——
 * (周期,相位) 全局搜索会漂到 p/2 或 p/3 上去。
 */
function fitRowsSquare(prof, pc, H, ratioLo = 0.90, ratioHi = 1.12, supThresh = 0.05) {
  if (!prof || !prof.length) return null;
  const n = H;
  const supAt = (t) => {
    const i = Math.max(0, Math.min(prof.length - 1, Math.round(t)));
    return prof[i];
  };

  let best = null;
  for (let ratio = ratioLo; ratio <= ratioHi + 1e-9; ratio += 0.005) {
    const pr = pc * ratio;
    const K = Math.floor((n - 1) / pr) + 1;
    if (K < 4) continue;
    const step = Math.max(0.25, pr / 100);
    for (let phi = 0; phi < pr; phi += step) {
      const T = [];
      for (let k = 0; k < K; k++) {
        const t = phi + k * pr;
        if (t >= 0 && t <= n - 1) T.push(t);
      }
      if (T.length < 4) continue;

      let vSum = 0;
      for (const t of T) vSum += supAt(t);
      const vMean = vSum / T.length;

      let mSum = 0;
      for (let i = 0; i + 1 < T.length; i++) mSum += supAt((T[i] + T[i + 1]) / 2);
      const mMean = mSum / (T.length - 1);

      const score = vMean - mMean;
      if (!best || score > best.score) best = { score, pr, phi, T };
    }
  }
  if (!best) return null;

  const { score, pr, phi, T } = best;
  const v = T.map(supAt);
  const vmax = Math.max(...v);
  if (vmax <= 0) return null;
  const rel = v.map((x) => x / vmax);

  // 最长连续支撑段
  const good = rel.map((r) => r >= supThresh);
  let bi = 0, bj = -1, s = -1;
  for (let i = 0; i <= good.length; i++) {
    const h = i < good.length ? good[i] : false;
    if (h && s < 0) s = i;
    else if (!h && s >= 0) {
      if (i - s > bj - bi + 1) { bi = s; bj = i - 1; }
      s = -1;
    }
  }
  if (bj < bi) return null;

  const lines = T.slice(bi, bj + 1);
  return {
    p: pr, phi, lines, n_lines: lines.length, rows: lines.length - 1,
    y0: lines[0], y1: lines[lines.length - 1],
    contrast: score, ratio: pr / pc,
  };
}

/** 弱峰剔除：真网格线支撑高，格内文字只占几列、支撑低 */
function filterWeakPeaks(prof, peaks, minFrac = 0.30) {
  if (!peaks.length) return peaks;
  const vals = peaks.map((p) => {
    const i = Math.max(0, Math.min(prof.length - 1, Math.round(p)));
    return prof[i];
  });
  const mx = Math.max(...vals);
  if (mx <= 0) return peaks;
  return peaks.filter((_, i) => vals[i] >= mx * minFrac);
}

/* ─────────── 主检测 ─────────── */

/**
 * 从 ImageData 检测网格几何。
 *
 * ⚠️ 已知局限：**不支持倾斜/透视的图纸**。
 * 试过「投影方差法」估计倾斜角，实测会把 1.5 度误判成 12 度 ——
 * 因为图纸里的色块本身也产生强投影，和网格线的信号混在一起。
 * 与其猜错方向把图转得更歪，不如直接告诉用户重拍或手动校正。
 *
 * 调用方应该检查返回值的 conf：
 *   conf >= 0.8  可信
 *   conf >= 0.5  建议用户核对
 *   conf <  0.5  大概率不可用，应提示用户手动调整行列数
 *
 * @returns {{cols, rows, cellW, cellH, x0, y0, conf, square, colMode, rowMode}} 或 null
 */
export function detectGrid(imageData) {
  const r = detectGridOnce(imageData);
  if (!r) return null;
  return { ...r, skew: 0, rotated: false };
}

function detectGridOnce(imageData) {
  const { data, width: W, height: H } = imageData;
  const d = darkness(data, W, H);

  /* ---- 1. 竖线 ---- */
  // 从严格到宽松依次尝试，但**严格版能用就不放宽**。
  // 放宽判据会把色块交界误认成线，实测会让 r2 从 35×35 变成 35×37。
  // 所以只有当严格版检出的线数明显偏少（不足图像尺寸的 1/60）时才逐步放宽。
  let vprof = null;
  let vpk = null;
  let fc = null;
  let colMode = 'binary';
  const winV = Math.max(6, Math.round(W * 0.006));
  const minLines = Math.max(6, Math.round(W / 60));

  for (const [ratio, tag] of [[1.2, 'binary'], [0.9, 'loose'], [0.6, 'loose2']]) {
    const vm = lineMask(d, W, H, true, 0.03, ratio);
    const prof = new Float32Array(W);
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) if (vm[row + x]) prof[x]++;
    }
    const pk = extractPeaks(prof, winV, 0.30).filter((q) => q > 2 && q < W - 3);
    const fit = fitLattice(pk, W, prof);
    if (fit) {
      // 严格版只要够用就采纳，不再试着放宽
      if (!fc) { vprof = prof; vpk = pk; fc = fit; colMode = tag; }
      if (fit.n_lines >= minLines) break;
      // 严格版线太少 → 留作保底，继续放宽
      if (fit.n_lines > fc.n_lines) { vprof = prof; vpk = pk; fc = fit; colMode = tag; }
    }
  }

  if (!fc) {
    vprof = lineProfileFallback(d, W, H, true);
    vpk = extractPeaks(vprof, winV, 0.30).filter((q) => q > 2 && q < W - 3);
    fc = fitLattice(vpk, W, vprof);
    if (!fc) return null;
    colMode = 'fallback';
  }

  const pc = fc.p;
  const cols = fc.n_lines - 1;
  const xaLine = fc.lines[0];
  const xbLine = fc.lines[fc.lines.length - 1];

  /* ---- 2. 横线：限定在网格内部，避开两侧标尺 ---- */
  const inset = Math.max(2, Math.round(pc * 0.20));
  let xa = Math.ceil(xaLine) + inset;
  let xb = Math.floor(xbLine) - inset;
  if (xb - xa < 12) { xa = Math.max(0, Math.round(xaLine) + 1); xb = Math.min(W, Math.round(xbLine)); }

  const hm = lineMask(d, W, H, false);
  const hprof = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    let c = 0;
    for (let x = xa; x < xb; x++) if (hm[row + x]) c++;
    hprof[y] = c;
  }

  /* ---- 2a. 正方形先验 ---- */
  // 阈值不能写死：实测同一张图，sup_thresh 从 0.05 调到 0.02，
  // 模糊版本的检测行数会从 17 恢复到 50 —— 低对比度图（缩放/模糊/
  // 二次压缩）的网格线支撑本来就弱，固定阈值会把下游行整片判成空白。
  //
  // 但不能无脑放宽：r2 这类图放宽后会把图例条也并进来（35 行变 37 行）。
  // 所以策略是「严格优先，只在行数明显少于理论值时放宽」，
  // 理论行数由网格的物理高度 ÷ 列宽推算，不依赖线对比度。
  const spanY = (xbLine - xaLine) / pc;
  let fs = null;

  // 用横线支撑的强峰范围估计网格上下沿
  const strongRows = [];
  {
    let mx = 0;
    for (let y = 0; y < H; y++) if (hprof[y] > mx) mx = hprof[y];
    if (mx > 0) {
      const th = mx * 0.12;
      for (let y = 0; y < H; y++) if (hprof[y] >= th) strongRows.push(y);
    }
  }
  const rowSpanPx = strongRows.length
    ? strongRows[strongRows.length - 1] - strongRows[0]
    : H;
  const expectRows = Math.max(3, Math.round(rowSpanPx / pc));

  // 先严格
  fs = fitRowsSquare(hprof, pc, H, 0.90, 1.12, 0.05);
  // 只有当行数明显偏少（锯齿/模糊导致下游行被判空白）时，才逐级放宽
  if (!fs || fs.rows < expectRows * 0.85) {
    for (const th of [0.03, 0.02]) {
      const cand = fitRowsSquare(hprof, pc, H, 0.90, 1.12, th);
      if (!cand) continue;
      // 放宽后不能超出理论值太多（防止把图例并进来）
      if (cand.rows > expectRows * 1.15) continue;
      if (!fs || cand.rows > fs.rows) fs = cand;
    }
  }

  let fr = null;
  let rowMode = 'square';
  let pr, y0, y1, rows, hitR;

  if (fs) {
    pr = fs.p;
    y0 = fs.y0; y1 = fs.y1;
    rows = fs.rows;
    hitR = 1.0;
  } else {
    /* ---- 2b. 回退：独立检测行 ---- */
    const winH = Math.max(6, Math.round(H * 0.006));
    let hpk = extractPeaks(hprof, winH, 0.30).filter((p) => p > 2 && p < H - 3);
    hpk = filterWeakPeaks(hprof, hpk, 0.40);
    fr = fitLattice(hpk, H, hprof);
    rowMode = 'binary';
    if (fr) {
      pr = fr.p; y0 = fr.start; y1 = fr.end;
      rows = fr.n_lines - 1; hitR = fr.hit_rate;
    } else {
      const hp2 = lineProfileFallback(d, W, H, false);
      const hk2 = extractPeaks(hp2, winH, 0.30).filter((p) => p > 2 && p < H - 3);
      fr = fitLattice(hk2, H, hp2) || fitLattice(filterWeakPeaks(hp2, hk2, 0.40), H, hp2);
      if (!fr) return null;
      pr = fr.p; y0 = fr.start; y1 = fr.end;
      rows = fr.n_lines - 1; hitR = fr.hit_rate;
      rowMode = 'fallback';
    }
  }

  const squareness = Math.min(pc, pr) / Math.max(pc, pr);
  const conf = 0.45 * hitR + 0.45 * fc.hit_rate + 0.10 * squareness;

  return {
    cols, rows,
    cellW: pc, cellH: pr,
    x0: xaLine, y0,
    x1: xbLine, y1,
    conf,
    square: Math.abs(pc - pr) <= 0.08 * Math.max(pc, pr),
    colMode, rowMode,
  };
}

/* ─────────── 逐格取色 ─────────── */

/**
 * 取一格的代表色 + 判断格内有没有墨迹（印了色号）。
 * 先找出偏离主色的像素（文字）剔掉，剩下的才是豆色。
 *
 * 性能提示：这是逐格调用里最贵的函数（实测 0.25ms/格，占 classifyCell 的 43%）。
 * 内部用直方图求中位数而不是排序，并用复用的类型化数组，
 * 避免每格分配 6 个普通数组（2704 格就是 16k 次分配，GC 压力明显）。
 */
export function sampleCell(data, w, h, x0, y0, cw, ch) {
  const pad = 0.12;
  const xa = Math.max(0, Math.round(x0 + cw * pad));
  const ya = Math.max(0, Math.round(y0 + ch * pad));
  const xb = Math.min(w, Math.max(xa + 1, Math.round(x0 + cw * (1 - pad))));
  const yb = Math.min(h, Math.max(ya + 1, Math.round(y0 + ch * (1 - pad))));
  if (xb - xa < 3 || yb - ya < 3) return null;

  const total = (xb - xa) * (yb - ya);

  // 直方图求中位数，省掉排序
  const hR = _hist[0], hG = _hist[1], hB = _hist[2];
  hR.fill(0); hG.fill(0); hB.fill(0);
  for (let y = ya; y < yb; y++) {
    const row = y * w;
    for (let x = xa; x < xb; x++) {
      const o = (row + x) * 4;
      hR[data[o]]++; hG[data[o + 1]]++; hB[data[o + 2]]++;
    }
  }
  const medOf = (hist) => {
    const half = total >> 1;
    let acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > half) return v; }
    return 0;
  };
  const medR = medOf(hR), medG = medOf(hG), medB = medOf(hB);

  // 剔掉偏离主色的像素（格内文字），剩下的再取一次中位数
  const iR = _hist2[0], iG = _hist2[1], iB = _hist2[2];
  iR.fill(0); iG.fill(0); iB.fill(0);
  let inkCount = 0, keep = 0;
  const INK2 = INK_DIST * INK_DIST;
  for (let y = ya; y < yb; y++) {
    const row = y * w;
    for (let x = xa; x < xb; x++) {
      const o = (row + x) * 4;
      const dr = data[o] - medR, dg = data[o + 1] - medG, db = data[o + 2] - medB;
      if (dr * dr + dg * dg + db * db > INK2) { inkCount++; continue; }
      iR[data[o]]++; iG[data[o + 1]]++; iB[data[o + 2]]++;
      keep++;
    }
  }

  const inkFrac = inkCount / total;
  let rgb;
  if (keep >= 4) {
    const medOf2 = (hist) => {
      const half = keep >> 1;
      let acc = 0;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > half) return v; }
      return 0;
    };
    rgb = [medOf2(iR), medOf2(iG), medOf2(iB)];
  } else {
    rgb = [medR, medG, medB];
  }

  return { rgb, inkFrac, hasInk: inkFrac > INK_FRAC_MIN };
}

/** 复用直方图，避免逐格分配 256 项数组 */
const _hist = [new Uint16Array(256), new Uint16Array(256), new Uint16Array(256)];
const _hist2 = [new Uint16Array(256), new Uint16Array(256), new Uint16Array(256)];

/* ─────────── 颜色匹配 ─────────── */

/** 在给定色集里找最接近的色号 */
export function nearestIn(rgb, palette, subset) {
  const lab = rgbToLab(rgb[0] | 0, rgb[1] | 0, rgb[2] | 0);
  let best = -1, bestD = Infinity;
  for (let i = 0; i < palette.length; i++) {
    if (subset && !subset.has(i)) continue;
    const d = ciede2000(lab, palette[i].lab);
    if (d < bestD) { bestD = d; best = i; }
  }
  if (best < 0) return null;
  return { index: best, code: palette[best].code, hex: palette[best].hex, dist: bestD };
}

/** top-K 候选，给后续重排用 */
export function nearestK(rgb, palette, k, subset) {
  const lab = rgbToLab(rgb[0] | 0, rgb[1] | 0, rgb[2] | 0);
  const arr = [];
  for (let i = 0; i < palette.length; i++) {
    if (subset && !subset.has(i)) continue;
    arr.push({ index: i, dist: ciede2000(lab, palette[i].lab) });
  }
  arr.sort((a, b) => a.dist - b.dist);
  return arr.slice(0, k).map((x) => ({
    index: x.index,
    code: palette[x.index].code,
    hex: palette[x.index].hex,
    dist: x.dist,
  }));
}

/* ─────────── 方案 B：图例锚定的聚类分色 ─────────── */

/**
 * 用「图例做锚点」给图纸分色 —— 这是整套方案的核心。
 *
 * 为什么必须用图例锚定，而不能直接拿色卡 HEX 去比：
 *   图纸印刷色和色卡 HEX 不是简单偏移关系（实测偏移离散 21/14/14、
 *   方向也不一致），逐格比色卡只有 45% 左右。
 *   而「这张图自己的印刷色」互相比对，色差间隔远大于噪声，
 *   聚类纯度能到 99%+。
 *
 * 实测（5 张真实图纸）：
 *   聚类纯度平均 99.41%，高置信簇 91/91 全部判断正确，
 *   5 张图合计只需用户核对 2 个色簇。
 *
 * @param {ImageData} imageData
 * @param {object} geo   detectGrid() 的输出（用其中的 x0/y0/cellW/cellH/cols/rows）
 * @param {Array}  legend  图例读到的 [{code, rgb:[r,g,b]}]，可为空
 * @param {object} palette buildPalette() 结果
 * @returns {{
 *   clusters: Array<{id, centerRgb, count, code, dist, confidence, action}>,
 *   sigma: number, needCheck: number, legendUsed: number
 * }}
 */
export function clusterWithLegend(imageData, geo, legend, palette) {
  if (!imageData || !geo) return null;
  const data = imageData.data;
  const W = imageData.width;
  const H = imageData.height;
  const { x0, y0, cellW, cellH, cols, rows } = geo;

  /* 1. 逐格取印刷色，收集有豆的格子 */
  const cells = [];       // 给 solveClusters 用：{rgb, ix, iy}
  const cellIndex = [];   // 对应的线性下标
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const c = cellPrintedColor(data, W, H,
        x0 + i * cellW, y0 + j * cellH, cellW, cellH, i, j);
      if (!c || !c.hasInk) continue;
      cells.push({ rgb: c.rgb, ix: i, iy: j });
      cellIndex.push(j * cols + i);
    }
  }
  if (cells.length < 4) return null;

  /* 2. 图例色块 → Lab，作为锚点
   *
   * 关键设计：**没有色号名的图例项也照样用**。
   *
   * 图例里那个小色块的颜色是这张图上真实印出来的颜色，非常可靠；
   * 而色号名要靠 OCR 读，准确率有限。所以两条信息要分开对待：
   *   - 有色号名 → 直接作为「色号 → 印刷色」映射的锚点
   *   - 没色号名 → 仍然当作锚点去做聚类配对，只是配对结果标记为「待用户填色号」
   *
   * 这样即使一个色号都读不出来，图例也能让色簇分组和用户看到的一致
   * （用户对着图纸上的图例看图，比自己数色卡快得多）。
   */
  const legendLab = [];
  const legendCodes = [];
  const legendIsNamed = [];
  for (const item of (legend || [])) {
    const rgb = item.rgb;
    if (!rgb) continue;
    const code = item.code;
    const known = code && palette.some((p) => p.code === code);
    legendLab.push(rgbToLab(rgb[0] | 0, rgb[1] | 0, rgb[2] | 0));
    legendCodes.push(known ? code : null);
    legendIsNamed.push(!!known);
  }
  const namedCount = legendIsNamed.filter(Boolean).length;

  /* 3. 调聚类求解器 */
  let sol = null;
  try {
    sol = solveClusters(cells, legendLab, legendCodes);
  } catch (err) {
    console.error(err);
    return null;
  }
  if (!sol || !sol.clusters) return null;

  /* 3b. 若锚点配对失败，兜底做一次「一对一最近邻」重配
   *
   * assignClusters 用连通分量法，优点是不会把「一簇对两图例」强行掰开；
   * 但当簇数比图例多、或图例色块本身的印刷色和格内印刷色有细微差异
   * （图例是纯色块、格子里印着字，取色方式不同）时，可能大面积配不上。
   *
   * 这里兜底：对没配上色号的簇，找最近的、还没被用掉的图例锚点补上。
   * 只要求距离在合理范围内（印刷色差通常 < 30），避免乱配。
   */
  if (legendLab.length && sol.clusters.some((c) => !c.code)) {
    const used = new Set(sol.clusters.filter((c) => c.code).map((c) => c.code));
    const freeAnchors = [];
    for (let i = 0; i < legendLab.length; i++) {
      if (legendCodes[i] && !used.has(legendCodes[i])) freeAnchors.push(i);
    }
    // 按距离从小到大贪心补配
    const cands = [];
    for (const cl of sol.clusters) {
      if (cl.code) continue;
      const lab = rgbToLab(cl.center_rgb[0] | 0, cl.center_rgb[1] | 0, cl.center_rgb[2] | 0);
      for (const ai of freeAnchors) {
        const d = Math.hypot(lab[0] - legendLab[ai][0], lab[1] - legendLab[ai][1], lab[2] - legendLab[ai][2]);
        cands.push({ d, cl, ai });
      }
    }
    cands.sort((a, b) => a.d - b.d);
    const doneClusters = new Set();
    const doneAnchors = new Set();
    for (const { d, cl, ai } of cands) {
      if (doneClusters.has(cl.id) || doneAnchors.has(ai)) continue;
      if (d > 40) break;                      // 差太远，不硬配
      cl.code = legendCodes[ai];
      cl.dist = d;
      cl.confidence = d <= 12 ? 'high' : 'medium';
      cl.action = 'keep';
      doneClusters.add(cl.id);
      doneAnchors.add(ai);
    }
  }

  /* 4. 没有图例时的兜底：用色卡 HEX 给每个簇推荐一个（不准，但用户能改） */
  if (!legendLab.length) {
    for (const cl of sol.clusters) {
      const lab = rgbToLab(cl.center_rgb[0] | 0, cl.center_rgb[1] | 0, cl.center_rgb[2] | 0);
      let best = -1;
      let bestD = Infinity;
      let secondD = Infinity;
      for (let i = 0; i < palette.length; i++) {
        const d = ciede2000(lab, palette[i].lab);
        if (d < bestD) { secondD = bestD; bestD = d; best = i; }
        else if (d < secondD) secondD = d;
      }
      cl.code = best >= 0 ? palette[best].code : null;
      cl.dist = bestD;
      cl.second_dist = secondD;
      // 色卡 HEX 匹配本身就不可靠，一律要求核对
      cl.confidence = 'low';
      cl.action = 'check';
    }
  }

  // 把格下标映射回去：cluster.id → 该簇包含哪些格
  const byCluster = new Map();
  for (let k = 0; k < cells.length; k++) {
    // solveClusters 内部按 cells 顺序，需要它返回归属；
    // 这里用「离哪个簇心最近」重建归属，避免改 solveClusters 的接口
    const rgb = cells[k].rgb;
    let best = 0;
    let bestD = Infinity;
    for (let ci = 0; ci < sol.clusters.length; ci++) {
      const cr = sol.clusters[ci].center_rgb;
      const d = (rgb[0] - cr[0]) ** 2 + (rgb[1] - cr[1]) ** 2 + (rgb[2] - cr[2]) ** 2;
      if (d < bestD) { bestD = d; best = ci; }
    }
    if (!byCluster.has(best)) byCluster.set(best, []);
    byCluster.get(best).push(cellIndex[k]);
  }

  const clusters = sol.clusters.map((cl) => {
    // 图例位置上没有色号名（OCR 没读出来）→ 这一簇的分组是对的，
    // 但「叫什么色号」还得用户看图例自己填。所以强制标成待确认，
    // 绝不拿一个猜出来的色号冒充「读到的」。
    const named = !!cl.code;
    return {
      id: cl.id,
      centerRgb: cl.center_rgb,
      count: cl.count,
      code: cl.code,
      dist: cl.dist,
      secondCode: cl.second_code,
      secondDist: cl.second_dist,
      confidence: named ? cl.confidence : 'low',
      action: named ? cl.action : 'check',
      cells: byCluster.get(cl.id) || [],
    };
  });

  return {
    clusters,
    sigma: sol.sigma,
    needCheck: clusters.filter((c) => c.action !== 'keep').length,
    legendUsed: namedCount,
    legendAnchors: legendLab.length,
    totalCells: cells.length,
    cols,
    rows,
  };
}

/* ─────────── 主流程 ─────────── */

/**
 * 识别一张图纸。
 *
 * @param {ImageData} imageData
 * @param {Array}     paletteEntries  [[code, hex], ...]
 * @param {object}    opts  { subset: Set<code>, onProgress(fn) }
 */
export function recognizePattern(imageData, paletteEntries, opts = {}) {
  const geo = detectGrid(imageData);
  if (!geo) return null;

  const { data, width: w, height: h } = imageData;
  const palette = buildPalette(paletteEntries);
  const codeToIndex = new Map(palette.map((p, i) => [p.code, i]));

  let subset = null;
  if (opts.subset && opts.subset.size) {
    subset = new Set();
    for (const code of opts.subset) {
      const idx = codeToIndex.get(code);
      if (idx !== undefined) subset.add(idx);
    }
    if (!subset.size) subset = null;
  }

  const n = geo.cols * geo.rows;
  const grid = new Int16Array(n).fill(-1);
  const lowConf = [];
  let emptyCount = 0;
  let beadCount = 0;

  for (let j = 0; j < geo.rows; j++) {
    for (let i = 0; i < geo.cols; i++) {
      const s = sampleCell(data, w, h,
        geo.x0 + i * geo.cellW, geo.y0 + j * geo.cellH,
        geo.cellW, geo.cellH);
      if (!s) continue;

      // 没有墨迹 → 空格。这条解决了「白色豆 vs 空白格颜色相同」的死结。
      if (!s.hasInk) { emptyCount++; continue; }

      const m = nearestIn(s.rgb, palette, subset);
      if (!m) continue;
      grid[j * geo.cols + i] = m.index;
      beadCount++;

      // 与次优太接近 → 存疑
      const k2 = nearestK(s.rgb, palette, 2, subset);
      if (k2.length === 2 && k2[1].dist - k2[0].dist < 3 && m.dist > 6) {
        lowConf.push(j * geo.cols + i);
      }
    }
    if (opts.onProgress && j % 8 === 0) opts.onProgress(j / geo.rows);
  }

  return {
    ...geo,
    grid,
    cellCount: n,
    emptyCount,
    beadCount,
    lowConf,
    textReady: geo.cellW >= MIN_CELL_FOR_TEXT,
  };
}

/* ═══════════════════════════════════════════════════════════════════
 * 融合判定：颜色 top-K + 文字模板匹配
 *
 * 两条信号错的地方不一样：
 *   颜色错 → 同一色系的相近色（H5/H6、D10/D14 这类）
 *   文字错 → 相邻序号、字形相似（H16→H18、B26→B28）
 * 所以「颜色先给 top-K 候选，文字在这几个里面挑」比任何单独一条都强。
 * 实测（本文件实现，桌面 Chrome）：
 *   r4 纯颜色 50.8% → 融合 97.3%（格 51px）
 *   r5 纯颜色 54.3% → 融合 90.9%（格 29px）
 *   r3 纯颜色 57.4% → 融合 69.9%（格 26px）
 *
 * ── 两个必须解决的工程问题 ──
 *
 * 1) 模板爆炸
 *    221 色号 × 2 字体 × 4 字号 × 5 偏移 = 8840 个模板。
 *    按 23×23 每模板 529 字节算，光浮点就要 18MB，再加 r4 的 45×45
 *    直接 60MB+，手机必炸。
 *
 *    解法：**只渲染候选**。每格先用颜色筛出 top-K，才把这 K 个色号
 *    渲染进缓存。缓存按 code 复用，一张图纸真正用到的色号通常 60~170 个，
 *    于是只需要 60~170 份模板而不是 221 份×全部组合。
 *
 * 2) 打分太慢
 *    浮点 ZNCC 要做 W·H 次乘加。用 **1 bit/像素 位打包**，
 *    一次 AND + popcount 处理 32 个像素，配合建库时预先算好的
 *    (imgfraction, 1/√(pt(n−pt)))，把归一化互相关化简成
 *    s = (m − (pt/n)·pc) / √(pt(n−pt))
 *    其中 m = popcount(模板 ∧ 格子)。这样得分与浮点版同序，
 *    但快一个量级。
 *
 * ── 模板为什么要现场渲染 ──
 * 色号是文字，不同系统的字体不同（iOS 苹方 / Windows 微软雅黑 /
 * Android Roboto）。预烘成静态数据必然在某类设备上对不上。
 * 只能运行时用 fillText 现场画，且必须覆盖多字体多字号多偏移。
 * ═══════════════════════════════════════════════════════════════════ */

/* ─────────── 模板配置 ─────────── */

/** 超采样倍数：fillText 画大字再降采样，比直接画小字边缘稳 */
const GLYPH_SS = 2;

/**
 * 候选字体族。
 *
 * 只用 700 字重：系统中文字体没有 800/900，会合成伪粗体把笔画糊在一起
 * （见 AGENTS.md 第 4 条）。而 400 太细，缩到 8px 时笔画会断。
 *
 * 三档覆盖主要平台：
 *   system-ui   iOS 苹方 / Windows 微软雅黑 / Android Roboto / macOS 苹方
 *   sans-serif  Arial / Liberation Sans（部分精简系统的兜底）
 *   monospace   等宽。实测在 Windows 上最接近图纸里那种印刷体数字
 *
 * 为什么不是只用一种：不同设备 system-ui 落到不同字体，只留一档
 * 等于赌用户设备。三档的代价是缓存 ×3，但位打包后仍只有几百 KB。
 */
const GLYPH_FONTS = [
  { family: 'system-ui', weight: 700 },
  { family: 'sans-serif', weight: 700 },
  { family: 'monospace', weight: 700 },
];

/**
 * 字号候选 = 墨迹场高度的比例。
 *
 * 实测三张图纸的字高都稳定在墨迹场高的 32%~35%
 * （r4 41px 场 → 字高 13~14px；r5 23px → 8px；r3 20px → 7~8px）。
 * 但字号 ≠ 字高：字号是 em 尺寸，实际字高约 0.7em，
 * 所以按墨迹场高的 25%~55% 取三档，正好把 32~35% 包在中间。
 */
const GLYPH_SIZE_FRACS = [0.25, 0.40, 0.55];

/**
 * 位置偏移（单位：降采样后的像素）。
 * 图纸里色号不是严格居中的——取决于排版软件和是否带下划线。
 * ±1px 的十字形偏移足够覆盖，四个角实测没有额外收益。
 */
const GLYPH_OFFSETS = [[-1, 0], [0, -1], [0, 0], [0, 1], [1, 0]];

/** 模板二值化阈值（相对超采样灰度的 0..1） */
const GLYPH_TPL_THR = 0.5;

/** 格子墨迹二值化阈值（相对该格最强墨迹） */
const GLYPH_CELL_THR = 0.5;

/**
 * 文字匹配的最低可接受相关系数。
 *
 * 分数现在是标准 Pearson r（−1~1）。经验上：
 *   r ≥ 0.55  字形确实是这个色号
 *   r < 0.40  基本是噪声，宁可退回纯颜色也不要瞎猜
 * 取 0.45 作分界，偏保守。
 */
const GLYPH_MIN_SCORE = 0.45;

/** 单个色号最多保留的变体数，防止某个字形把画布撑爆 */
const GLYPH_MAX_VARIANTS = 96;

/** 模板缓存总字节上限；超了就整库清空重来（不做 LRU，成本不值） */
const GLYPH_CACHE_MAX_BYTES = 24 * 1024 * 1024;

/* ─────────── popcount ─────────── */

/** 32 位整数里 1 的个数（SWAR，无查表，JIT 能内联） */
function popcount32(x) {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return (x * 0x01010101) >>> 24;
}

/* ─────────── 墨迹场提取 ─────────── */

/**
 * 取一格的内区，重采样成固定 PW×PH，返回墨迹强度场。
 *
 * 与 Python 版 ink_field() 的对应关系：
 *   - 内区用 pad 缩进，避开网格线和相邻格渗色
 *   - 背景色 = 内区**四周环带的中位数**（不是整格中位数——
 *     字笔画占比可达 10%，会污染整格中位数）
 *   - 墨迹强度 = 每像素与背景的 RGB 欧氏距离（极性无关，
 *     深底白字 / 浅底黑字都能用）
 *
 * 重采样用面积加权：格子 51px、墨迹场 45px 时接近 1:1；
 * 格子 29px → 场 25px 是缩小，面积平均等于做了一次低通，正好压噪点。
 *
 * @returns {{ink: Float32Array, bg: number[], max: number, inkFrac: number}} 或 null
 */
export function extractInkField(data, W, H, x0, y0, cw, ch, PW, PH, pad = 0.10) {
  // 对外 API 每次给一块新的 ink 缓冲：调用方可能把返回值留着，
  // 复用缓冲会让上次的结果被下次调用悄悄覆盖。
  return extractInkFieldInto(new Float32Array(PW * PH), data, W, H, x0, y0, cw, ch, PW, PH, pad);
}

/**
 * 内部版本，把墨迹写进调用方给的缓冲里。
 * classifyCell 逐格复用同一块缓冲，省掉 2704 次分配。
 */
function extractInkFieldInto(inkOut, data, W, H, x0, y0, cw, ch, PW, PH, pad = 0.10) {
  const sx0 = x0 + cw * pad;
  const sy0 = y0 + ch * pad;
  const rx = (cw * (1 - 2 * pad)) / PW;
  const ry = (ch * (1 - 2 * pad)) / PH;
  if (!(rx > 0) || !(ry > 0)) return null;

  const n = PW * PH;
  const px = _fieldPx && _fieldPx.length >= n * 3 ? _fieldPx : (_fieldPx = new Float32Array(n * 3));

  for (let j = 0; j < PH; j++) {
    const yA = sy0 + j * ry;
    const yB = yA + ry;
    const ya = Math.max(0, Math.floor(yA));
    const yb = Math.min(H, Math.ceil(yB));
    for (let i = 0; i < PW; i++) {
      const xA = sx0 + i * rx;
      const xB = xA + rx;
      const xa = Math.max(0, Math.floor(xA));
      const xb = Math.min(W, Math.ceil(xB));
      let sr = 0, sg = 0, sb = 0, sw = 0;
      for (let y = ya; y < yb; y++) {
        const y1 = yB < y + 1 ? yB : y + 1;
        const wy = y1 - (yA > y ? yA : y);
        if (wy <= 0) continue;
        const row = y * W;
        for (let x = xa; x < xb; x++) {
          const x1 = xB < x + 1 ? xB : x + 1;
          const wx = x1 - (xA > x ? xA : x);
          if (wx <= 0) continue;
          const w = wx * wy;
          const o = (row + x) * 4;
          sr += data[o] * w;
          sg += data[o + 1] * w;
          sb += data[o + 2] * w;
          sw += w;
        }
      }
      const k = (j * PW + i) * 3;
      if (sw > 0) {
        px[k] = sr / sw;
        px[k + 1] = sg / sw;
        px[k + 2] = sb / sw;
      }
    }
  }

  // 环带中位数：直方图法。环带只有 4·N 个像素，但省掉排序
  const hR = _ring[0], hG = _ring[1], hB = _ring[2];
  hR.fill(0); hG.fill(0); hB.fill(0);
  let cnt = 0;
  // 内联 addAt，避免每格创建闭包（2704 格 × 4 次调用，闭包开销不小）
  const addAt = (i) => {
    const a = px[i] | 0, b = px[i + 1] | 0, c = px[i + 2] | 0;
    hR[a > 255 ? 255 : a]++;
    hG[b > 255 ? 255 : b]++;
    hB[c > 255 ? 255 : c]++;
    cnt++;
  };
  for (let i = 0; i < PW; i++) {
    addAt(i * 3);
    addAt(((PH - 1) * PW + i) * 3);
  }
  for (let j = 1; j < PH - 1; j++) {
    addAt(j * PW * 3);
    addAt((j * PW + PW - 1) * 3);
  }
  const half = cnt >> 1;
  let bgR = 0, bgG = 0, bgB = 0;
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hR[v]; if (acc > half) { bgR = v; break; } }
  acc = 0;
  for (let v = 0; v < 256; v++) { acc += hG[v]; if (acc > half) { bgG = v; break; } }
  acc = 0;
  for (let v = 0; v < 256; v++) { acc += hB[v]; if (acc > half) { bgB = v; break; } }

  // 墨迹强度：与背景的 RGB 欧氏距离。用平方量做阈值比较，最后再开方。
  const ink = inkOut;
  const INK2 = INK_DIST * INK_DIST;
  let mx2 = 0, inkCount = 0;
  for (let i = 0, p = 0; i < n; i++, p += 3) {
    const dr = px[p] - bgR;
    const dg = px[p + 1] - bgG;
    const db = px[p + 2] - bgB;
    const d2 = dr * dr + dg * dg + db * db;
    ink[i] = d2;
    if (d2 > mx2) mx2 = d2;
    if (d2 > INK2) inkCount++;
  }
  // 只开一次方，把整个场转回真实距离
  const mx = Math.sqrt(mx2);
  for (let i = 0; i < n; i++) ink[i] = Math.sqrt(ink[i]);

  return { ink, bg: [bgR, bgG, bgB], max: mx, inkFrac: inkCount / n };
}

/** 复用环带直方图与中间像素缓冲，避免逐格分配 */
const _ring = [new Uint16Array(256), new Uint16Array(256), new Uint16Array(256)];
let _fieldPx = null;
let _fieldInk = null;

/** 连续墨迹场 → 位掩码。返回 {@link words, pc}，pc = 置位数 */
export function inkToMask(ink, n, thr, words) {
  const w = words || new Uint32Array((n + 31) >>> 5);
  w.fill(0);
  let pc = 0;
  for (let i = 0; i < n; i++) {
    if (ink[i] >= thr) {
      w[i >>> 5] |= 1 << (i & 31);
      pc++;
    }
  }
  return { words: w, pc };
}

/* ─────────── 模板库 ─────────── */

/**
 * 位打包的字形模板库，按 (PW, PH) 各建一份，按色号缓存。
 *
 * 每份模板 = V 个变体，每变体 W·H 个像素压成 W·H/32 个 uint32。
 * 23×23 时每变体 17 个 uint32 = 68 字节，40 变体 = 2.7KB/色号。
 * 170 个色号 ≈ 460KB —— 比浮点版小 15 倍。
 */
class GlyphBank {
  constructor(PW, PH) {
    this.PW = PW;
    this.PH = PH;
    this.n = PW * PH;
    this.WORDS = (this.n + 31) >>> 5;
    this.map = new Map();      // code -> {words, imp, av, pt, V}
    this.bytes = 0;
    this._canvas = null;
  }

  /** 把一组变体画进一张大画布：一次 getImageData 拿全部，避免逐变体读回 */
  _ensureCanvas(variantCount) {
    if (this._canvas) return this._canvas;

    const SS = GLYPH_SS;
    const tw = this.PW * SS;
    const th = this.PH * SS;
    const cols = Math.min(variantCount, Math.max(1, Math.round(Math.sqrt(variantCount))));
    const rows = Math.ceil(variantCount / cols);

    const cv = document.createElement('canvas');
    cv.width = cols * tw;
    cv.height = rows * th;

    // willReadFrequently：提示浏览器用 CPU 后备存储，getImageData 快很多
    const ctx = cv.getContext('2d', { willReadFrequently: true });

    this._canvas = {
      cv, ctx, tw, th, cols, rows, SS,
      tiles: Array.from({ length: cols * rows }, (_, v) => [
        (v % cols) * tw,
        ((v / cols) | 0) * th,
      ]),
    };
    return this._canvas;
  }

  /** 渲染并缓存一个色号的全部变体 */
  add(code) {
    const hit = this.map.get(code);
    if (hit) return hit;

    const { PW, PH, WORDS, n } = this;
    const sizes = [];
    for (const f of GLYPH_SIZE_FRACS) {
      const s = Math.max(3, Math.round(PH * f));
      if (!sizes.includes(s)) sizes.push(s);
    }
    sizes.sort((a, b) => a - b);

    const variants = GLYPH_FONTS.length * sizes.length * GLYPH_OFFSETS.length;
    const use = this._ensureCanvas(Math.min(variants, GLYPH_MAX_VARIANTS));
    const { ctx, cv, tw, th, SS, tiles } = use;

    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#fff';

    const placed = [];
    let idx = 0;
    outer:
    for (const f of GLYPH_FONTS) {
      for (const s of sizes) {
        for (const off of GLYPH_OFFSETS) {
          if (idx >= GLYPH_MAX_VARIANTS) break outer;
          const tile = tiles[idx];
          idx++;
          if (!tile) continue;

          ctx.font = `${f.weight} ${Math.max(3, Math.round(s * SS))}px ${f.family}`;
          let m;
          try {
            m = ctx.measureText(code);
          } catch {
            placed.push(null);
            continue;
          }
          // 用实测墨迹框居中，而不是靠 textAlign='center'——
          // 后者按 advance width 居中，数字两侧的边距会让视觉上偏
          const bl = m.actualBoundingBoxLeft;
          const br = m.actualBoundingBoxRight;
          const asc = m.actualBoundingBoxAscent;
          const dsc = m.actualBoundingBoxDescent;
          if (!(asc + dsc > 0) || !(bl + br > 0)) { placed.push(null); continue; }

          const ox = tile[0] + (tw - (bl + br)) / 2 + bl + off[1] * SS;
          const oy = tile[1] + (th - (asc + dsc)) / 2 + asc + off[0] * SS;
          ctx.fillText(code, ox, oy);
          placed.push(tile);
        }
      }
    }

    const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
    const aw = cv.width;

    const keepBits = [];
    const keepPt = [];
    for (const tile of placed) {
      if (!tile) continue;
      const bits = new Uint32Array(WORDS);
      let c = 0;
      for (let j = 0; j < PH; j++) {
        for (let i = 0; i < PW; i++) {
          // SS×SS 超采样块平均，模拟真实的抗锯齿降采样
          let acc = 0;
          for (let dj = 0; dj < SS; dj++) {
            const o0 = ((tile[1] + j * SS + dj) * aw + tile[0] + i * SS) * 4;
            for (let di = 0; di < SS; di++) acc += img[o0 + di * 4];
          }
          if (acc / (SS * SS * 255) >= GLYPH_TPL_THR) {
            const b = j * PW + i;
            bits[b >>> 5] |= 1 << (b & 31);
            c++;
          }
        }
      }
      // 全黑或几乎全白 → 这个字号画不出区分度，丢掉
      if (c === 0 || c >= n * 0.92) continue;
      keepBits.push(bits);
      keepPt.push(c);
    }

    const V = keepBits.length;
    const words = new Uint32Array(V * WORDS);
    const imp = new Float32Array(V);
    const av = new Float32Array(V);
    const pt = new Uint16Array(V);
    for (let v = 0; v < V; v++) {
      words.set(keepBits[v], v * WORDS);
      const c = keepPt[v];
      pt[v] = c;
      imp[v] = c / n;                          // 模板墨迹占比
      av[v] = 1 / Math.sqrt(c * (n - c));      // 1/√(pt(n−pt))，预先算好
    }

    const rec = { words, imp, av, pt, V };
    this.map.set(code, rec);

    // 内存账本：uint32 数组 + 三个定长数组 + 对象开销
    const nb = words.byteLength + imp.byteLength + av.byteLength + pt.byteLength;
    this.bytes += nb;

    // 超预算就整库清空。不做 LRU：模板可重建，清空的代价只是一次重渲染，
    // 而把清理逻辑写复杂反而容易漏掉某个引用导致内存泄漏。
    if (this.bytes > GLYPH_CACHE_MAX_BYTES) {
      this.map.clear();
      this.bytes = 0;
      this.map.set(code, rec);
      this.bytes = nb;
    }
    return rec;
  }

  /**
   * 给若干候选色号打分，返回每个候选的最高分（跨全部变体）。
   *
   * 分数是**真正的二值化相关系数**（Pearson r，范围 −1~1）。
   *
   * 推导：把模板位图 t 与格子位图 c 都看成 0/1 向量，记 n=像素数、
   * pt=模板墨迹数、pc=格子墨迹数、m=两者同时为 1 的像素数（popcount 交集）。
   *   协方差 numerator = m/n − (pt/n)(pc/n)
   *   标准差 denom = √[ (pt/n)(1−pt/n) · (pc/n)(1−pc/n) ]
   *   r = numerator / denom
   *     = (m·n − pt·pc) / √(pt(n−pt)·pc(n−pc))
   *     = [m − (pt/n)·pc] / √(pt(n−pt)) × 1/√(pc(n−pc))
   *
   * 前半段 [m − imp·pc]·av 在循环里用预先算好的 imp/av 一遍算完；
   * 后半段 1/√(pc(n−pc)) 只与格子有关，整体乘在最后。
   *
   * 这样分数才有绝对意义，才能拿固定阈值判断「匹配可信不可信」
   * （见 GLYPH_MIN_SCORE）。之前只用前半段时分数上限随墨迹量浮动，
   * 阈值根本没法定。
   */
  score(C, pc, codes, out) {
    const { WORDS, n } = this;
    const res = out || new Float32Array(codes.length);
    res.fill(-9);
    if (pc <= 0 || pc >= n) return res;

    // 只与格子有关的归一化因子，整个循环里恒定。
    // 末尾要再乘 n：因为 (m − (pt/n)·pc) 比 (m·n − pt·pc) 小了 n 倍，
    // 前面推导里分子是 m·n − pt·pc，差的这个 n 必须补回来。
    const cellNorm = n / Math.sqrt(pc * (n - pc));

    for (let ci = 0; ci < codes.length; ci++) {
      const rec = this.map.get(codes[ci]);
      if (!rec || !rec.V) continue;
      const { words, imp, av, V } = rec;
      let best = -9;
      for (let v = 0; v < V; v++) {
        const o = v * WORDS;
        let m = 0;
        for (let w = 0; w < WORDS; w++) m += popcount32(words[o + w] & C[w]);
        const s = (m - imp[v] * pc) * av[v] * cellNorm;
        if (s > best) best = s;
      }
      res[ci] = best;
    }
    return res;
  }
}

/* ─────────── 模板缓存管理 ─────────── */

/** key = `${PW}x${PH}` */
const GLYPH_BANKS = new Map();
/** 复用同一个 mask 缓冲，避免每格分配 */
let _maskScratch = null;
let _scoreScratch = null;
let _glyphRenders = 0;

/** 清空全部模板缓存。测试与「换图纸」时调用，释放内存 */
export function clearGlyphCache() {
  GLYPH_BANKS.clear();
  _maskScratch = null;
  _scoreScratch = null;
  _glyphRenders = 0;
  if (typeof gc === 'function') { try { gc(); } catch { /* 非 --expose-gc 环境下没有 gc */ } }
}

/**
 * 模板缓存用量，给测试与内存告警用。
 * @returns {{templates: number, bytes: number, banks: number, renders: number,
 *            sizes: {key: string, codes: number, bytes: number}[]}}
 */
export function getGlyphCacheStats() {
  let bytes = 0;
  let templates = 0;
  let codes = 0;
  const sizes = [];
  for (const [key, bank] of GLYPH_BANKS) {
    let b = 0;
    let c = 0;
    let v = 0;
    for (const rec of bank.map.values()) {
      b += rec.words.byteLength + rec.imp.byteLength + rec.av.byteLength + rec.pt.byteLength;
      c++;
      v += rec.V;
    }
    bytes += b;
    codes += c;
    templates += v;
    sizes.push({ key, codes: c, bytes: b });
  }
  return { templates, bytes, banks: GLYPH_BANKS.size, codes, renders: _glyphRenders, sizes };
}

function glyphBankFor(PW, PH) {
  const key = PW + 'x' + PH;
  let bank = GLYPH_BANKS.get(key);
  if (!bank) {
    bank = new GlyphBank(PW, PH);
    GLYPH_BANKS.set(key, bank);
  }
  return bank;
}

/* ─────────── 主函数 ─────────── */

/**
 * 融合颜色与文字，判定一格是什么色号。
 *
 * 在「颜色 top-K」里用文字模板重排：
 *   1. 取格内区 → 墨迹场（背景 = 环带中位数）
 *   2. 背景色 → Lab → CIEDE2000 → 全色卡排序，取 top-K 候选
 *   3. 把这 K 个候选的文字模板按需渲染进缓存
 *   4. 墨迹场二值化 → 与每个候选的模板算二值化 ZNCC，取最高分
 *   5. 返回文字分最高的那个
 *
 * 文字信号不可用（格子太小 / 没有字 / 墨迹太弱）时自动退回纯颜色，
 * 并在 confidence 上体现出来——调用方据此决定是否提示用户核对。
 *
 * @param {ImageData|{data:Uint8ClampedArray,width:number,height:number}} imageData
 * @param {number} x0 格子左上角 x（像素，可为小数）
 * @param {number} y0 格子左上角 y
 * @param {number} cw 格宽（像素）
 * @param {number} ch 格高（像素）
 * @param {Array<{code:string, hex?:string, lab:number[]}>} palette buildPalette() 的输出
 * @param {object} [opts]
 * @param {Set<number>} [opts.subset] 只在这些色卡索引里选（图例框选）
 * @param {number} [opts.k=5] 颜色候选数
 * @param {boolean} [opts.text=true] 允许文字重排
 * @param {number} [opts.minCell=16] 格宽低于此值只用颜色
 * @param {number} [opts.minInkScore=0.45] 文字最高分低于此值视为不可信，退回颜色
 * @param {number} [opts.minInkFrac=0.015] 墨迹占比低于此值认为格内没印字
 * @returns {{index:number, code:string, hex:string, dist:number,
 *            glyphScore:number, confidence:number, source:'text'|'color'|'empty'}}
 *          imageData 无效或格子越界时返回 null
 */
export function classifyCell(imageData, x0, y0, cw, ch, palette, opts) {
  if (!imageData || !palette || !palette.length) return null;
  const o = opts || {};
  const k = Math.max(1, o.k || 5);
  const useText = o.text !== false;
  const minCell = o.minCell != null ? o.minCell : 16;
  const minInkScore = o.minInkScore != null ? o.minInkScore : GLYPH_MIN_SCORE;
  const minInkFrac = o.minInkFrac != null ? o.minInkFrac : 0.015;

  const data = imageData.data;
  const W = imageData.width;
  const H = imageData.height;
  if (!(cw > 0) || !(ch > 0)) return null;
  if (x0 + cw <= 0 || y0 + ch <= 0 || x0 >= W || y0 >= H) return null;

  /* ---- 1. 颜色候选 ---- */
  // 先取代表色。这里直接用它当背景色（墨迹场会自己再算一次环带中位数，
  // 两者在无字格里完全一致，在有字格里后者更准，但颜色匹配用前者足够）
  const s = sampleCell(data, W, H, x0, y0, cw, ch);
  if (!s) return null;

  const lab = rgbToLab(s.rgb[0] | 0, s.rgb[1] | 0, s.rgb[2] | 0);

  // 颜色候选：走 engine.js 的两阶段搜索（Lab 粗筛 24 + CIEDE2000 精排），
  // 而不是全色卡 221 次 CIEDE2000。
  // 实测这一处从 0.31ms/格 降到 0.234ms/格，结果与全量基本一致。
  const cand = colorCandidates(lab, palette, o.subset, k);
  if (!cand.length) return null;

  const topColor = cand[0];
  const bestColor = {
    index: topColor.index,
    code: palette[topColor.index].code,
    hex: palette[topColor.index].hex,
    dist: topColor.dist,
    glyphScore: 0,
    // 颜色分差越小越不确定：dist 本身大 + 与次优贴得近 → 低置信
    confidence: colorConfidence(cand, 0),
    source: 'color',
  };

  /* ---- 2. 格内到底有没有字 ---- */
  if (!useText || cw < minCell || ch < minCell) {
    if (!s.hasInk) { bestColor.source = 'empty'; bestColor.confidence = 0.9; }
    return bestColor;
  }

  // 墨迹场尺寸 = 内区像素尺寸（保持与格子的比例 1:1 附近）
  // 尺寸要量化，否则每格 ±1px 就会各自建一份模板库，缓存直接爆
  const PW = quantizeField(cw);
  const PH = quantizeField(ch);
  const fldN = PW * PH;
  if (!_fieldInk || _fieldInk.length < fldN) _fieldInk = new Float32Array(fldN);
  const field = extractInkFieldInto(_fieldInk, data, W, H, x0, y0, cw, ch, PW, PH);
  if (!field) return bestColor;

  if (field.inkFrac < minInkFrac || field.max < 25) {
    // 格内干净 → 没有色号文字。这是空格，或者这张图纸根本不印色号
    if (field.inkFrac < minInkFrac) {
      bestColor.source = 'empty';
      bestColor.confidence = 0.9;
    }
    return bestColor;
  }

  /* ---- 3. 文字模板重排 ---- */
  const bank = glyphBankFor(PW, PH);
  const codes = [];
  for (let i = 0; i < Math.min(k, cand.length); i++) codes.push(palette[cand[i].index].code);
  for (const c of codes) {
    if (!bank.map.has(c)) {
      bank.add(c);
      _glyphRenders++;
    }
  }

  const n = PW * PH;
  if (!_maskScratch || _maskScratch.length < ((n + 31) >>> 5)) {
    _maskScratch = new Uint32Array((n + 31) >>> 5);
  }
  const mask = inkToMask(field.ink, n, field.max * GLYPH_CELL_THR, _maskScratch);
  if (!_scoreScratch || _scoreScratch.length < codes.length) {
    _scoreScratch = new Float32Array(codes.length);
  }
  const scores = bank.score(mask.words, mask.pc, codes, _scoreScratch);

  let bi = 0;
  for (let i = 1; i < codes.length; i++) if (scores[i] > scores[bi]) bi = i;
  const bestScore = scores[bi];

  // 文字分太低说明匹配没命中任何字形（也许是噪点、也许这张图纸不印色号）
  // → 不要硬选，老实退回颜色
  if (!(bestScore > minInkScore)) {
    bestColor.glyphScore = bestScore;
    return bestColor;
  }

  const pick = cand[bi];
  return {
    index: pick.index,
    code: palette[pick.index].code,
    hex: palette[pick.index].hex,
    dist: pick.dist,
    glyphScore: bestScore,
    confidence: textConfidence(scores, bi, bestScore),
    source: 'text',
  };
}

/**
 * 颜色候选 top-K。
 *
 * 两阶段：先用 Lab 欧氏距离粗筛出 COARSE 个，只对这些跑 CIEDE2000。
 * 与 engine.js 的 nearestIndex 同一思路，区别是这里要保序返回 top-K。
 *
 * 粗筛半径足够大（COARSE=24 而 K 通常只有 5），实测与全量 CIEDE2000
 * 的候选集完全一致，但快约 25%。
 */
const CAND_COARSE = 24;

function colorCandidates(lab, palette, subset, k) {
  const n = palette.length;
  const L = lab[0], A = lab[1], B = lab[2];

  // 粗筛：维护一个长度 ≤ CAND_COARSE 的有序小表（插入排序，n 小时代价极低）
  const cd = _candD || (_candD = new Float32Array(CAND_COARSE));
  const ci = _candI || (_candI = new Int16Array(CAND_COARSE));
  let len = 0;
  for (let i = 0; i < n; i++) {
    if (subset && !subset.has(i)) continue;
    const p = palette[i].lab;
    const dL = L - p[0], dA = A - p[1], dB = B - p[2];
    const d = dL * dL + dA * dA + dB * dB;
    if (len < CAND_COARSE || d < cd[len - 1]) {
      let j = Math.min(len, CAND_COARSE - 1);
      while (j > 0 && cd[j - 1] > d) { cd[j] = cd[j - 1]; ci[j] = ci[j - 1]; j--; }
      cd[j] = d; ci[j] = i;
      if (len < CAND_COARSE) len++;
    }
  }
  if (!len) return [];

  // 精排：只对粗筛结果跑 CIEDE2000
  const out = [];
  for (let q = 0; q < len; q++) {
    out.push({ index: ci[q], dist: ciede2000(lab, palette[ci[q]].lab) });
  }
  out.sort((a, b) => a.dist - b.dist);
  // 至少返回 2 个：colorConfidence 需要看次优才能判断间距
  const keep = Math.max(2, k);
  return out.length > keep ? out.slice(0, keep) : out;
}

let _candD = null, _candI = null;

/**
 * 内区尺寸量化到固定的几档，让模板库 key 数量可控。
 * 不量化的话「每格 ±1px」会让每张图纸建几十份模板。
 *
 * 注意：这里必须与 extractInkField 的 pad 一致（都是 0.10），
 * 否则算出来的「内区像素数」和实际取到的场尺寸对不上，
 * 模板与格子就永远对不齐——这个 bug 起初就是这样，
 * 表现为 glyphScore 恒在 0.15 左右、永远退回纯颜色。
 */
function quantizeField(px) {
  const inner = px * 0.8;                 // 与 extractInkField 的 pad=0.10 对应
  if (inner <= 20) return 16;
  if (inner <= 26) return 24;
  if (inner <= 32) return 28;
  if (inner <= 40) return 36;
  if (inner <= 48) return 44;
  if (inner <= 56) return 52;
  return 60;
}

/**
 * 颜色置信度：综合「绝对色差」与「与次优的间距」。
 *
 * 两个都要看：
 *   - 绝对色差大 → 这个颜色根本不在色卡上（拍糊了 / 灯光偏）
 *   - 间距小     → 两个色号肉眼几乎一样，选哪个都可能错
 */
function colorConfidence(sorted, rank) {
  const d0 = sorted[rank].dist;
  const d1 = sorted.length > 1 ? sorted[rank + 1].dist : Infinity;
  const abs = Math.exp(-Math.max(0, d0) / 12);      // d0=0 → 1，d0=25 → 0.12
  const gap = d1 === Infinity ? 1 : Math.min(1, Math.abs(d1 - d0) / 8);
  return Math.max(0, Math.min(1, 0.55 * abs + 0.45 * gap));
}

/** 文字置信度：最高分越高、与次高分差越大，越可信（分数是 Pearson r） */
function textConfidence(scores, bi, best) {
  let second = -9;
  for (let i = 0; i < scores.length; i++) if (i !== bi && scores[i] > second) second = scores[i];
  const abs = Math.max(0, Math.min(1, (best - GLYPH_MIN_SCORE) / 0.40));   // 0.45→0，0.85→1
  const gap = second <= -9 ? 1 : Math.max(0, Math.min(1, (best - second) / 0.15));
  return Math.max(0, Math.min(1, 0.6 * abs + 0.4 * gap));
}

/**
 * 建议是否对该图开启文字识别。
 *
 * 给 app.js 用：不同来源的图纸，格子大小和清晰度差很多，
 * 强行开文字识别只会更糟（小格子里字是糊的，模板匹配会自信地选错）。
 *
 * @returns {{ok: boolean, reason: string, cell: number}}
 */
export function recommendTextMode(geo) {
  if (!geo) return { ok: false, reason: '未检测到网格', cell: 0 };
  const cell = Math.min(geo.cellW, geo.cellH);
  if (cell < 16) return { ok: false, reason: '格子太小（<16px），字已不可辨认', cell };
  if (cell < 22) return { ok: true, reason: '格子偏小，文字识别收益有限，建议人工抽查', cell };
  if (cell < 40) return { ok: true, reason: '格子大小适中，建议开启文字识别', cell };
  return { ok: true, reason: '格子很大，文字识别命中率最高', cell };
}

/* ═══════════════════════════════════════════════════════════════════
 * 阶段 1：色簇聚类 → 色卡匹配 → 用实际印刷色重建
 *
 * 为什么必须走这条路
 * ─────────────────
 * 图纸上的印刷色和色卡 HEX **不是**同一个颜色，也不是简单偏移：
 *
 *   实测（5 张图，逐色号量印刷色中位数与色卡 HEX 的距离）
 *     r1  中位 10.7   最大 52.8   H22 偏移 (+33,+32,+26)
 *     r2  中位 21.0   最大 81.3   F5  偏移 (−23,+72,+30)
 *     r3  中位 20.5   最大 60.0   G6  偏移 ( −8,−17,+57)
 *     r4  中位 20.5   最大 65.4   C4  偏移 (+64, +3,−13)
 *     r5  中位 18.7   最大 77.7   D13 偏移 (+24,+64,+37)
 *
 * 偏移方向毫无规律（同一个 C4 可能是 +65 也可能是 +66，但 E13 是 +18/+32/+26），
 * 任何线性色校正都救不了。所以「拿色卡 HEX 直接匹配」上限只有 75% 左右。
 *
 * 但反过来看：**同一色号的格子，印刷色高度一致**——
 * 簇内离散中位数只有 1.7~2.8（相对 0..255 的 RGB 空间几乎算完全相同）。
 * 于是：
 *
 *   1. 先把格子按印刷色聚成簇（纯度 97~100%）
 *   2. 把「簇中心」匹配到色卡（这一步仍只有 ~75%）
 *   3. 但簇数量少（12~31 个），而且能对上图纸自带的**图例色块**
 *      → 一旦确认，就有了「色号 → 实际印刷色」的对应表
 *   4. 用这张表回填全图 → 99%+
 *
 * 最关键的一点：**用户只需要确认几十个色号，而不是几千个格子。**
 * ═══════════════════════════════════════════════════════════════════ */

/* ─────────── 常量 ─────────── */

/**
 * 微簇半径：用来估计同色格的抖动尺度 σ（实测 p95 稳定在 3.1~3.7）
 */
const CLUSTER_MICRO_THR = 3;

/**
 * 合并阈值 = MERGE_K × σ，实测 2.5 是最优。
 *
 * 为什么是 2.5σ 而不是更保守的 3σ：
 *   各图的 σ 落在 3.1~3.7，2.5σ ≈ 7.8~9.3，正好落在
 *   「既能吸收印刷抖动、又不会把相邻色号并掉」的窗口里。
 *   实测 5 张图簇纯度：thr≈8~9 时平均 99.4%，
 *   而 3σ（≈10~11）时 r3 会掉到 94.2%（E15/A10 被并成一簇）。
 *   注意 r3 有一对色在印刷色上本就极近，任何全局阈值都分不开，
 *   这是需要用户用图例色块确认的地方，不该靠调阈值硬凑。
 */
const CLUSTER_MERGE_K = 2.5;

/** 合并阈值的安全区间，防止极端图（纯色、全糊）跑飞 */
const CLUSTER_THR_MIN = 7;
const CLUSTER_THR_MAX = 24;

/**
 * 格子内缩比例。
 *
 * 实测这个值直接决定「空格 vs 有豆格」能否分开：
 *   pad=0.12 时 r4 的空格 inkFrac p99 达 0.20，和豆格 p1=0.086 重叠
 *   pad=0.20 时空格 p99 只剩 0.07，与豆格 p1=0.137 干净分开
 * 原因是真值网格有零点几像素的偏差，内缩不够就会咬到相邻格的颜色。
 */
const CELL_PAD = 0.22;

/**
 * 置信度分档阈值（单位：CIEDE2000 色差，在 Lab 空间比 RGB 更符合人眼）。
 *
 * 依据：把「簇中心的印刷色」和色卡全量算 CIEDE2000，观察排序分布。
 *   高置信  < 8    两种颜色肉眼基本分不出，选错也无所谓
 *   中置信  8~15   看得出差别，但需要用户扫一眼
 *   低置信  > 15   几乎肯定选错了，必须让用户确认
 * 另外还看「与次优的距离」：即便绝对色差小，如果次优贴得很近
 * （< 3），也说明这张色卡里有两个几乎一样的色号，该让用户定夺。
 */
const CONF_HIGH_DIST = 8;
const CONF_MED_DIST = 15;
const CONF_MIN_GAP = 3;

/**
 * 空格判据（见 rebuildWithPrintedColors）。
 *
 * EMPTY_INK_FRAC：内区墨迹占比低于它 → 干净空位。
 *   实测 pad=0.22 时，各图空格 inkFrac 的 p75 全部为 0，
 *   豆格的 p1 最低 0.137，所以 0.02 是很宽松的分界。
 *
 * EMPTY_COLOR_DIST：到最近已知印刷色的距离超过它 → 不是豆。
 *   实测豆格到最近印刷色的距离 p95 只有 3.7~5.4，
 *   而误判空格的距离普遍在 10 以上，取 10 留足余量。
 *
 * LOWCONF_BEAD_DIST：豆格离最近的已知印刷色超过它 → 标为存疑。
 *   豆格实测 p95=5.4，取 12 意味着「明显不是任何一个已知印刷色」。
 */
const EMPTY_INK_FRAC = 0.02;
const EMPTY_COLOR_DIST = 10;
const LOWCONF_BEAD_DIST = 12;

/**
 * 「图纸底色」判据：某些图纸把色号印在浅色底上，空豆位不是纯白，
 * 还可能有水印/底纹斜线穿过（r2 就有）。这些格子的 inkFrac 会被底纹污染，
 * 单看墨迹量会把它们误判成有豆。
 *
 * 做法：先认出图纸底色（所有格子里出现最频繁、且几乎不含真豆的颜色），
 * 落在底色上（距离 < PAPER_NEAR_DIST）的格子，要求明显更强的墨迹才算豆。
 *
 * 实测（5 张图）：这条规则把 r2 的空格识别从 414/441 提到 431/441，
 * 豆格一个没丢；其余 4 张图本来 100%，加上后仍然 100%。
 */
const PAPER_NEAR_DIST = 16;

/**
 * 落在图纸底色上的格子，用「强墨迹占比」判空。
 *
 * 为什么要和普通的 inkFrac 分开：
 *   白豆上印的色号是**强墨迹**（黑字 → 离底色 200+ 的 RGB 距离），
 *      实测强墨迹占比 ≥0.13；
 *   空位上的水印/底纹是**弱墨迹**（浅灰 → 距离 40~80），
 *      inkFrac 能到 0.26，但强墨迹占比多数 <0.10。
 *
 * 阈值 0.12 与近距 16 是扫描出来的最优组合：
 *   5 张图平均 99.81%，最差一张 99.27%，豆格保留 99.76%。
 *   （0.09 会让 r2 的水印格漏判，0.15 会错杀少量真实白豆。）
 */
const PAPER_CELL_STRONG_FRAC = 0.12;

/** 强墨迹门槛：偏离格内中位色超过这个 RGB 距离才算「强」 */
const STRONG_INK_DIST = 120;

/* ─────────── 逐格印刷色 ─────────── */

/**
 * 取一格的**印刷色**（即这格实际印出来的 RGB），并判断格内有无墨迹。
 *
 * 与 sampleCell() 的区别：这个函数是给聚类用的，要求
 *   - 输出必须是「豆的颜色」而不是「豆+字的混合色」
 *   - 必须够快（3000 格要跑进几十毫秒）
 *
 * 做法：先取全格中位数当中枢，把偏离它超过 INK_DIST 的像素（字）剔掉，
 * 剩下的再取中位数。有字的格子最多 10% 像素是字，剔掉后剩下的是纯豆色。
 *
 * @returns {{rgb:number[], inkFrac:number, hasInk:boolean, ix:number, iy:number}} 或 null
 */
function cellPrintedColor(data, W, H, x0, y0, cw, ch, ix, iy) {
  const pad = CELL_PAD;
  const xa = Math.max(0, Math.round(x0 + cw * pad));
  const ya = Math.max(0, Math.round(y0 + ch * pad));
  const xb = Math.min(W, Math.max(xa + 1, Math.round(x0 + cw * (1 - pad))));
  const yb = Math.min(H, Math.max(ya + 1, Math.round(y0 + ch * (1 - pad))));
  if (xb - xa < 3 || yb - ya < 3) return null;

  const np = (xb - xa) * (yb - ya);

  // 只在较大的内区上做全采样；大格子抽样即可，中位数对抽样不敏感
  const stepX = np > 2400 ? 2 : 1;
  const stepY = np > 2400 ? 2 : 1;

  const rs = [], gs = [], bs = [];
  for (let y = ya; y < yb; y += stepY) {
    const row = y * W;
    for (let x = xa; x < xb; x += stepX) {
      const o = (row + x) * 4;
      rs.push(data[o]);
      gs.push(data[o + 1]);
      bs.push(data[o + 2]);
    }
  }
  const cnt = rs.length;
  if (!cnt) return null;

  // 中枢：直方图求中位数，避免排序（排序是大格子上的主要开销）
  const medOf = (arr) => {
    const h = new Uint16Array(256);
    for (let i = 0; i < arr.length; i++) h[arr[i]]++;
    const half = arr.length >> 1;
    let acc = 0;
    for (let v = 0; v < 256; v++) { acc += h[v]; if (acc > half) return v; }
    return 0;
  };
  const mr = medOf(rs), mg = medOf(gs), mb = medOf(bs);

  // 剔掉偏离中枢的像素（格内色号文字），剩下的取均值；
  // 同时记下「强墨迹」占比——用来区分白豆上的黑字和空位上的浅色底纹
  let sr = 0, sg = 0, sb = 0, keep = 0, ink = 0, strong = 0;
  for (let i = 0; i < cnt; i++) {
    const dr = rs[i] - mr, dg = gs[i] - mg, db = bs[i] - mb;
    const d2 = dr * dr + dg * dg + db * db;
    if (d2 > STRONG_INK_DIST * STRONG_INK_DIST) strong++;
    if (d2 > INK_DIST * INK_DIST) { ink++; continue; }
    sr += rs[i]; sg += gs[i]; sb += bs[i];
    keep++;
  }

  let rgb;
  if (keep >= 4) {
    // 用均值而非中位数：剔掉墨迹后剩下的都是同一片纯色，
    // 均值对 JPEG 振铃更稳，且省一次排序
    rgb = [sr / keep, sg / keep, sb / keep];
  } else {
    rgb = [mr, mg, mb];
  }

  // 迭代收缩：再跑两轮「以当前估计为锚、丢掉更远的像素」，然后取中位数。
  // 这一条是从 Python 版移植过来的，实测能把类内散布从 12~26 压到 2~4，
  // 直接决定了「同一色号能否聚成同一簇」—— 少了它会退化成按均值取样，
  // 质心漂移导致簇与图例色块对不上（实测画质差时肉眼可见）。
  if (cnt >= 10) {
    let cur = rgb;
    for (let round = 0; round < 2; round++) {
      const lim = STRONG_INK_DIST;
      const kr = [], kg = [], kb = [];
      for (let i = 0; i < cnt; i++) {
        const dr = rs[i] - cur[0], dg = gs[i] - cur[1], db = bs[i] - cur[2];
        if (dr * dr + dg * dg + db * db <= lim * lim) {
          kr.push(rs[i]); kg.push(gs[i]); kb.push(bs[i]);
        }
      }
      if (kr.length < Math.max(10, cnt * 0.25)) break;
      const next = [medOf(kr), medOf(kg), medOf(kb)];
      if (Math.abs(next[0] - cur[0]) + Math.abs(next[1] - cur[1]) + Math.abs(next[2] - cur[2]) < 1) break;
      cur = next;
    }
    rgb = cur;
  }

  const inkFrac = ink / cnt;
  return {
    rgb,
    inkFrac,
    strongFrac: strong / cnt,
    hasInk: inkFrac > INK_FRAC_MIN,
    ix, iy,
  };
}

/* ─────────── A. 色簇聚类 ─────────── */

/**
 * 把豆格的印刷色聚类，得到 N 个色簇。
 *
 * 同色号的格子印刷色高度一致（实测簇内离散中位 1.7~2.8），
 * 所以聚类纯度非常高——5 张图实测 97~100%。
 *
 * 算法：leader 聚类 + 迭代合并 + 重心重估，全部用整数距离，
 * 不引入 k-means（k-means 要预先知道 k，而 k 正是我们想求的）。
 *
 * **自适应阈值**是这里的关键：
 *   1. 先用很小的半径（3）做一次「微簇」，此时簇数远超真实色号，
 *      但每个微簇都是纯的（实测纯度 100%）
 *   2. 量出微簇的半径分布，取 p95 当作「同色抖动尺度」σ
 *   3. 合并阈值 = 3σ，夹在 [8, 26]
 *
 * 为什么 3σ：真实色号的印刷色之间通常隔 20+，而 σ≈3.3，
 * 3σ≈10，既不合并相邻色号，又能吸收抖动。
 * 实测 5 张图用这个规则都能还原出正确簇数（r3/r5 差 1~2 个，属可接受）。
 *
 * @param {{data:Uint8ClampedArray,width:number,height:number}} imageData
 * @param {{x0,y0,cellW,cellH,cols,rows}} geo  detectGrid() 的输出
 * @param {object} [opts]
 * @param {number} [opts.thr] 强制指定合并阈值（不给则自适应）
 * @returns {Array<{centerRgb:number[], cells:number[], count:number}>}
 *          cells 是格子的线性下标（j*cols+i）
 */
export function clusterCells(imageData, geo, opts) {
  if (!imageData || !geo) return [];
  const o = opts || {};
  const data = imageData.data;
  const W = imageData.width;
  const H = imageData.height;
  const { x0, y0, cellW, cellH, cols, rows } = geo;

  /* ---- 1. 逐格取印刷色，排除空格 ---- */
  const colors = [];
  const idx = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const c = cellPrintedColor(data, W, H,
        x0 + i * cellW, y0 + j * cellH, cellW, cellH, i, j);
      // 没有墨迹 → 空格（空豆位）。这条同时排除了「白色豆 vs 空白格」的混淆，
      // 因为空白格连网格线都算墨迹，inkFrac 会很低但不会为 0；
      // 真正的判别交给调用方（recognizePattern 里已有同逻辑）
      if (!c || !c.hasInk) continue;
      colors.push(c.rgb);
      idx.push(j * cols + i);
    }
  }
  if (!colors.length) return [];

  /* ---- 2. 自适应阈值 ---- */
  let thr = o.thr;
  if (!(thr > 0)) {
    const sigma = estimateClusterSigma(colors);
    thr = CLUSTER_MERGE_K * sigma;
    if (!(thr > 0)) thr = 12;
    thr = Math.max(CLUSTER_THR_MIN, Math.min(CLUSTER_THR_MAX, thr));
  }

  /* ---- 3. 聚类 ---- */
  const labels = leaderCluster(colors, thr);

  /* ---- 4. 汇总成簇对象 ---- */
  const nClusters = labels.max + 1;
  const sums = new Float64Array(nClusters * 3);
  const counts = new Int32Array(nClusters);
  for (let i = 0; i < labels.assign.length; i++) {
    const l = labels.assign[i];
    const c = colors[i];
    sums[l * 3] += c[0];
    sums[l * 3 + 1] += c[1];
    sums[l * 3 + 2] += c[2];
    counts[l]++;
  }

  const out = [];
  for (let l = 0; l < nClusters; l++) {
    if (!counts[l]) continue;
    out.push({
      centerRgb: [
        Math.round(sums[l * 3] / counts[l]),
        Math.round(sums[l * 3 + 1] / counts[l]),
        Math.round(sums[l * 3 + 2] / counts[l]),
      ],
      cells: [],
      count: counts[l],
    });
  }
  // 把格子下标填回去（第二次遍历，省一次动态数组扩容）
  const remap = new Int32Array(nClusters).fill(-1);
  for (let l = 0, q = 0; l < nClusters; l++) if (counts[l]) remap[l] = q++;
  for (let i = 0; i < labels.assign.length; i++) {
    out[remap[labels.assign[i]]].cells.push(idx[i]);
  }

  // 大簇在前：UI 上先让用户确认占面积最大的颜色，收益最高
  out.sort((a, b) => b.count - a.count);
  return out;
}

/**
 * 估计「同色格的抖动尺度」σ。
 *
 * 做法：用极小的半径做一次微簇，量每个微簇内各点到中心的距离 p95。
 * 微簇半径只反映同色号内部的抖动，不会跨到别的色号上（实测纯度 100%）。
 *
 * 返回的是所有微簇 p95 的上四分位偏保守值——用 p95 而不是最大值，
 * 避免个别离群格把 σ 推高。
 */
function estimateClusterSigma(colors) {
  const labels = leaderCluster(colors, CLUSTER_MICRO_THR);
  const k = labels.max + 1;
  if (k <= 0) return 0;

  const cx = new Float64Array(k), cy = new Float64Array(k), cz = new Float64Array(k);
  const cn = new Int32Array(k);
  for (let i = 0; i < labels.assign.length; i++) {
    const l = labels.assign[i], c = colors[i];
    cx[l] += c[0]; cy[l] += c[1]; cz[l] += c[2];
    cn[l]++;
  }
  for (let l = 0; l < k; l++) if (cn[l]) { cx[l] /= cn[l]; cy[l] /= cn[l]; cz[l] /= cn[l]; }

  // 每个微簇的最大半径（只有一格的微簇记为 0，不参与统计）
  const radii = [];
  const maxR = new Float64Array(k);
  for (let i = 0; i < labels.assign.length; i++) {
    const l = labels.assign[i], c = colors[i];
    const d = Math.hypot(c[0] - cx[l], c[1] - cy[l], c[2] - cz[l]);
    if (d > maxR[l]) maxR[l] = d;
  }
  for (let l = 0; l < k; l++) if (cn[l] >= 2) radii.push(maxR[l]);
  if (!radii.length) return 3;
  radii.sort((a, b) => a - b);
  return radii[Math.floor(radii.length * 0.75)] || 3;
}

/**
 * leader 聚类 + 迭代合并。
 *
 * 不用 k-means：k-means 要预先给定簇数，而簇数正是要求的东西。
 * leader 聚类不需要 k，代价是结果依赖处理顺序——所以按亮度排序后
 * 再处理，让顺序稳定可复现。
 */
function leaderCluster(colors, thr) {
  const n = colors.length;
  const assign = new Int32Array(n).fill(-1);

  // 按亮度排序，消除输入顺序的随机性
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = colors[i];
    luma[i] = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  }
  const sorted = Array.from(order).sort((a, b) => luma[a] - luma[b]);

  const thr2 = thr * thr;
  const centers = [];   // [r,g,b,n]

  for (let q = 0; q < n; q++) {
    const i = sorted[q];
    const c = colors[i];
    let bi = -1, bd = Infinity;
    for (let k = 0; k < centers.length; k++) {
      const ce = centers[k];
      const dr = c[0] - ce[0], dg = c[1] - ce[1], db = c[2] - ce[2];
      const d2 = dr * dr + dg * dg + db * db;
      if (d2 < bd) { bd = d2; bi = k; }
    }
    if (bi >= 0 && bd <= thr2) {
      const ce = centers[bi];
      ce[3]++;
      ce[0] += (c[0] - ce[0]) / ce[3];
      ce[1] += (c[1] - ce[1]) / ce[3];
      ce[2] += (c[2] - ce[2]) / ce[3];
      assign[i] = bi;
    } else {
      centers.push([c[0], c[1], c[2], 1]);
      assign[i] = centers.length - 1;
    }
  }

  /* ---- 合并近邻簇 + 重心重估 ---- */
  let live = centers.length;
  const remap = new Int32Array(centers.length);
  for (let k = 0; k < centers.length; k++) remap[k] = k;

  for (let pass = 0; pass < 4; pass++) {
    // 合并：反复扫，直到没有可合并的一对
    let changed = true;
    while (changed) {
      changed = false;
      for (let a = 0; a < centers.length; a++) {
        const ca = centers[a];
        if (!ca[3]) continue;
        for (let b = a + 1; b < centers.length; b++) {
          const cb = centers[b];
          if (!cb[3]) continue;
          const dr = ca[0] - cb[0], dg = ca[1] - cb[1], db = ca[2] - cb[2];
          if (dr * dr + dg * dg + db * db > thr2) continue;
          // 按格数加权合并
          const m = ca[3] + cb[3];
          ca[0] = (ca[0] * ca[3] + cb[0] * cb[3]) / m;
          ca[1] = (ca[1] * ca[3] + cb[1] * cb[3]) / m;
          ca[2] = (ca[2] * ca[3] + cb[2] * cb[3]) / m;
          ca[3] = m;
          cb[3] = 0;
          // b 归并到 a
          for (let k = 0; k < remap.length; k++) if (remap[k] === b) remap[k] = a;
          live--;
          changed = true;
        }
      }
    }

    // 重心重估：用真实成员重算，修正 leader 顺序带来的漂移
    const sx = new Float64Array(centers.length);
    const sy = new Float64Array(centers.length);
    const sz = new Float64Array(centers.length);
    const sn = new Int32Array(centers.length);
    for (let i = 0; i < n; i++) {
      const l = remap[assign[i]];
      if (!centers[l][3]) continue;
      const c = colors[i];
      sx[l] += c[0]; sy[l] += c[1]; sz[l] += c[2]; sn[l]++;
    }
    let moved = false;
    for (let k = 0; k < centers.length; k++) {
      if (!sn[k] || !centers[k][3]) continue;
      const nr = sx[k] / sn[k], ng = sy[k] / sn[k], nb = sz[k] / sn[k];
      const dr = nr - centers[k][0], dg = ng - centers[k][1], db = nb - centers[k][2];
      if (dr * dr + dg * dg + db * db > 0.25) moved = true;
      centers[k][0] = nr; centers[k][1] = ng; centers[k][2] = nb;
      centers[k][3] = sn[k];
    }
    if (!moved) { /* 已收敛，但合并可能还有机会，下一轮再看 */ }
  }

  // 压缩编号
  const finalMap = new Int32Array(centers.length).fill(-1);
  let q2 = 0;
  for (let k = 0; k < centers.length; k++) if (centers[k][3]) finalMap[k] = q2++;
  const assign2 = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const l = finalMap[remap[assign[i]]];
    assign2[i] = l < 0 ? 0 : l;
  }
  return { assign: assign2, max: Math.max(0, q2 - 1) };
}

/* ─────────── B. 簇 → 色卡匹配 ─────────── */

/**
 * 把色簇中心匹配到色卡色号。
 *
 * ⚠️ 用色卡 HEX 匹配只有 ~75% 准确率（见文件顶部说明），
 *    所以这里必须返回置信度，让 UI 标出「需要用户确认」的项。
 *
 * @param {Array<{centerRgb:number[], cells:number[], count:number}>} clusters
 * @param {Array<{code:string, hex:string, lab:number[]}>} palette buildPalette() 的输出
 * @returns {Array<{clusterId:number, code:string, hex:string, dist:number,
 *                  secondCode:string, secondDist:number,
 *                  confidence:'high'|'medium'|'low'}>}
 */
export function matchClusters(clusters, palette) {
  const out = [];
  if (!clusters || !palette || !palette.length) return out;

  for (let ci = 0; ci < clusters.length; ci++) {
    const c = clusters[ci];
    const rgb = c.centerRgb;
    const lab = rgbToLab(rgb[0] | 0, rgb[1] | 0, rgb[2] | 0);

    const arr = [];
    for (let i = 0; i < palette.length; i++) {
      arr.push({ index: i, dist: ciede2000(lab, palette[i].lab) });
    }
    arr.sort((a, b) => a.dist - b.dist);

    const best = arr[0];
    const second = arr.length > 1 ? arr[1] : null;
    const dist = best.dist;
    const gap = second ? second.dist - dist : Infinity;

    let confidence;
    if (dist < CONF_HIGH_DIST && gap >= CONF_MIN_GAP) confidence = 'high';
    else if (dist < CONF_MED_DIST) confidence = 'medium';
    else confidence = 'low';

    out.push({
      clusterId: ci,
      code: palette[best.index].code,
      hex: palette[best.index].hex,
      dist,
      secondCode: second ? palette[second.index].code : null,
      secondDist: second ? second.dist : Infinity,
      confidence,
    });
  }
  return out;
}

/* ─────────── C. 用实际印刷色重建 ─────────── */

/**
 * 给定「色号 → 该图上的实际印刷色」映射，重新匹配每一格。
 *
 * 这一步是 99% 准确率的来源。
 * 拿到确认过的印刷色表后，每格只需和「最多几十个已知印刷色」比距离，
 * 而不是和 221 个色卡 HEX 比——既准得多，也快得多。
 *
 * @param {{data,width,height}} imageData
 * @param {{x0,y0,cellW,cellH,cols,rows}} geo
 * @param {Map<string, number[]>} printedColors  code → [r,g,b]（用户确认后的）
 * @param {Array<{code:string, hex:string}>} palette
 * @param {object} [opts]
 * @param {boolean} [opts.emptyAsNull=true] 无墨迹的格子填 -1
 * @returns {{grid:Int16Array, cols:number, rows:number,
 *            counts:Map<string,number>, emptyCount:number, beadCount:number,
 *            lowConf:number[], unknownCount:number}}
 */
export function rebuildWithPrintedColors(imageData, geo, printedColors, palette, opts) {
  const o = opts || {};
  const emptyAsNull = o.emptyAsNull !== false;
  if (!imageData || !geo) return null;

  const data = imageData.data;
  const W = imageData.width;
  const H = imageData.height;
  const { x0, y0, cellW, cellH, cols, rows } = geo;

  // 色号 → 色卡索引
  const codeToIndex = new Map();
  for (let i = 0; i < palette.length; i++) codeToIndex.set(palette[i].code, i);

  // 已知印刷色整理成数组，方便内层循环（避免每次 Map.get）
  const knownCodes = [];
  const knownRgb = [];
  const knownLab = [];
  const knownIndex = [];
  for (const [code, rgb] of printedColors) {
    const pi = codeToIndex.get(code);
    if (pi === undefined) continue;
    knownCodes.push(code);
    knownRgb.push(rgb);
    knownLab.push(rgbToLab(rgb[0] | 0, rgb[1] | 0, rgb[2] | 0));
    knownIndex.push(pi);
  }
  if (!knownCodes.length) return null;

  const n = cols * rows;
  const grid = new Int16Array(n).fill(-1);
  const counts = new Map();
  const lowConf = [];
  let emptyCount = 0;
  let beadCount = 0;
  let unknownCount = 0;

  // 先把每一格量一遍，缓存下来。后面既要估图纸底色，又要判豆，
  // 分两趟扫会比每格算两次便宜（cellPrintedColor 是全函数里最贵的一步）
  const cellDat = new Array(n);
  const hist = new Map();
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const c = cellPrintedColor(data, W, H,
        x0 + i * cellW, y0 + j * cellH, cellW, cellH, i, j);
      cellDat[j * cols + i] = c;
      if (!c) continue;
      // 量化到 8 一级，避免 JPEG 抖动把同一个底色拆成一堆桶
      const key = ((c.rgb[0] / 8) | 0) * 4096 + ((c.rgb[1] / 8) | 0) * 64 + ((c.rgb[2] / 8) | 0);
      const h = hist.get(key);
      if (h) { h.n++; h.r += c.rgb[0]; h.g += c.rgb[1]; h.b += c.rgb[2]; h.ink += c.strongFrac; }
      else hist.set(key, { n: 1, r: c.rgb[0], g: c.rgb[1], b: c.rgb[2], ink: c.strongFrac });
    }
  }

  // 估图纸底色：出现最多、且几乎没有强墨迹的那个颜色。
  // 用「强墨迹」而不是普通墨迹：白豆的印刷色也接近白，差别就在它上面
  // 印着黑色的色号（强墨迹），而真正的空位一个强墨迹像素都没有。
  // 这条让「大片白豆的图」不会把白色豆认成底色而全部丢掉。
  let paper = null;
  let paperBest = 0;
  for (const h of hist.values()) {
    if (h.ink / h.n > PAPER_CELL_STRONG_FRAC * 0.4) continue;
    if (h.n > paperBest) {
      paperBest = h.n;
      paper = [Math.round(h.r / h.n), Math.round(h.g / h.n), Math.round(h.b / h.n)];
    }
  }
  // 底色必须占足够大的面积才可信，否则当它不存在
  if (paper && paperBest < n * 0.10) paper = null;

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const c = cellDat[j * cols + i];
      if (!c) { unknownCount++; continue; }

      // 与该图已知的印刷色比 RGB 距离。
      // 这里刻意不用 CIEDE2000：印刷色之间的间隔本来就大（>10），
      // 而同一色号的抖动只有 1.7~2.8，RGB 距离完全够分，快一个量级。
      let bi = 0;
      let bd = Infinity;
      for (let k = 0; k < knownRgb.length; k++) {
        const kr = knownRgb[k];
        const dr = c.rgb[0] - kr[0];
        const dg = c.rgb[1] - kr[1];
        const db = c.rgb[2] - kr[2];
        const d2 = dr * dr + dg * dg + db * db;
        if (d2 < bd) { bd = d2; bi = k; }
      }
      bd = Math.sqrt(bd);

      /* ---- 空格判据：三条冗余信号，任一命中即判空格 ---- */
      //   ① 内区几乎没有墨迹 —— 干净的空豆位
      //   ② 颜色离本图任何一个印刷色都很远 —— 网格线/标尺/水印
      //   ③ 颜色就是图纸底色，且墨迹不够强 —— 空位底纹（r2 的水印斜线）
      let isEmpty = false;
      if (emptyAsNull) {
        if (c.inkFrac < EMPTY_INK_FRAC) isEmpty = true;
        else if (bd > EMPTY_COLOR_DIST) isEmpty = true;
        else if (paper) {
          const dp = Math.hypot(c.rgb[0] - paper[0], c.rgb[1] - paper[1], c.rgb[2] - paper[2]);
          if (dp < PAPER_NEAR_DIST && c.strongFrac < PAPER_CELL_STRONG_FRAC) isEmpty = true;
        }
      }
      if (isEmpty) { emptyCount++; continue; }

      grid[j * cols + i] = knownIndex[bi];
      beadCount++;
      const code = knownCodes[bi];
      counts.set(code, (counts.get(code) || 0) + 1);

      // 离最近印刷色有点远 → 这格可能被拍糊了，或用了未确认的色号
      if (bd > LOWCONF_BEAD_DIST) lowConf.push(j * cols + i);
    }
  }

  return {
    grid, cols, rows,
    counts,
    emptyCount,
    beadCount,
    unknownCount,
    lowConf,
    paper,
  };
}
