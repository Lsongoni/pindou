/**
 * cluster.js 原型 —— 「色簇聚类 → 匹配图例色号」的纯 JS 移植
 *
 * 与 _data/solve-cluster.py 的算法一一对应，用于验证移植在 JS 里的行为与性能。
 * 目标运行环境：浏览器（含 iOS Safari）/ 纯前端，无依赖。
 *
 * 输入：cells = [{rgb:[r,g,b], ink:0..1}]（已排除空格）
 * 输出：{clusters:[{id,center_rgb,count,code,dist,second_code,second_dist,confidence,action}], sigma, threshold}
 *
 * 复杂度：O(n·m) 取样 + O(m²) 建树（m=微簇数，通常 60~250），
 * 对 2400 格的一张小图约 3~10ms 级别，手机上完全够用。
 */

/* ───────── 1. 微簇（leader 聚类）───────── */
export function microCluster(cells, r = 3.0) {
  const cen = [], w = [], mem = [];
  for (let i = 0; i < cells.length; i++) {
    const x = cells[i].rgb;
    let best = -1, bd = Infinity;
    for (let k = 0; k < cen.length; k++) {
      const c = cen[k];
      const dx = x[0] - c[0], dy = x[1] - c[1], dz = x[2] - c[2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < bd) { bd = d; best = k; }
    }
    if (best >= 0 && bd <= r) {
      const n = w[best];
      const c = cen[best];
      cen[best] = [(c[0] * n + x[0]) / (n + 1), (c[1] * n + x[1]) / (n + 1), (c[2] * n + x[2]) / (n + 1)];
      w[best] = n + 1;
      mem[best].push(i);
    } else {
      cen.push([x[0], x[1], x[2]]); w.push(1); mem.push([i]);
    }
  }
  return { cen, w, mem };
}

/* ───────── 2. Ward 层次聚类（朴素 O(m³)，m 小时足够快）───────── */
export function wardSequence(cen, w) {
  const m = cen.length;
  const C = cen.map((v) => v.slice());
  const cnt = w.slice();
  const alive = new Array(m).fill(true);
  const seq = [];
  while (true) {
    let bi = -1, bj = -1, bh = Infinity;
    for (let i = 0; i < m; i++) {
      if (!alive[i]) continue;
      for (let j = i + 1; j < m; j++) {
        if (!alive[j]) continue;
        const d2 = dist2(C[i], C[j]);
        const h = (cnt[i] * cnt[j] / (cnt[i] + cnt[j])) * d2;
        if (h < bh) { bh = h; bi = i; bj = j; }
      }
    }
    if (bi < 0) break;
    const d = Math.sqrt(dist2(C[bi], C[bj]));
    seq.push([bh, d, bi, bj]);
    const ni = cnt[bi], nj = cnt[bj];
    C[bi] = [
      (C[bi][0] * ni + C[bj][0] * nj) / (ni + nj),
      (C[bi][1] * ni + C[bj][1] * nj) / (ni + nj),
      (C[bi][2] * ni + C[bj][2] * nj) / (ni + nj),
    ];
    cnt[bi] = ni + nj;
    alive[bj] = false;
  }
  return seq;
}

function dist2(a, b) {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

/* ───────── 3. σ̂ 估计 ───────── */
export function estimateSigma(seq, frac = 0.4) {
  if (!seq.length) return 1.0;
  const k = Math.max(1, Math.floor(seq.length * frac));
  const ds = seq.slice(0, k).map((s) => s[1]).sort((a, b) => a - b);
  const med = ds[Math.floor(ds.length / 2)];
  return Math.max(med / Math.SQRT2, 0.3);
}

/* ───────── 4. 按距离切树（并查集，执行所有 d<=dmax 的合并）───────── */
export function cutByDistance(seq, m, dmax) {
  const par = Array.from({ length: m }, (_, i) => i);
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (const [, d, i, j] of seq) {
    if (d > dmax) continue;
    const ri = find(i), rj = find(j);
    if (ri !== rj) par[rj] = ri;
  }
  const map = new Map(), out = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    const r = find(i);
    if (!map.has(r)) map.set(r, map.size);
    out[i] = map.get(r);
  }
  return { k: map.size, assign: out };
}

/* ───────── 5. 双峰性拆分 ───────── */
const SPLIT_SEP = 2.2, SPLIT_DBIC = 12.0, SPLIT_MINN = 6, SPLIT_MINLR = 0.06;

function mean3(v) { return [v[0], v[1], v[2]]; }

export function splitCluster(xs, sigma) {
  const n = xs.length;
  if (n < 2 * SPLIT_MINN) return null;
  let mu = [0, 0, 0];
  for (const p of xs) { mu[0] += p[0]; mu[1] += p[1]; mu[2] += p[2]; }
  mu = mu.map((v) => v / n);
  // 协方差主方向（幂迭代，够用且便宜）
  let v = [1, 0.37, 0.11];
  for (let it = 0; it < 12; it++) {
    let a = [0, 0, 0];
    for (const p of xs) {
      const z = [p[0] - mu[0], p[1] - mu[1], p[2] - mu[2]];
      const t = z[0] * v[0] + z[1] * v[1] + z[2] * v[2];
      a[0] += t * z[0]; a[1] += t * z[1]; a[2] += t * z[2];
    }
    const L = Math.hypot(a[0], a[1], a[2]) || 1;
    v = [a[0] / L, a[1] / L, a[2] / L];
  }
  const p = xs.map((q) => (q[0] - mu[0]) * v[0] + (q[1] - mu[1]) * v[1] + (q[2] - mu[2]) * v[2]);
  const sorted = p.slice().sort((a, b) => a - b);
  const q25 = sorted[Math.floor(n * 0.25)], q75 = sorted[Math.floor(n * 0.75)];
  let thr = (q25 + q75) / 2;
  for (let it = 0; it < 50; it++) {
    let s0 = 0, c0 = 0, s1 = 0, c1 = 0;
    for (const x of p) { if (x > thr) { s1 += x; c1++; } else { s0 += x; c0++; } }
    if (!c0 || !c1) return null;
    const nt = (s0 / c0 + s1 / c1) / 2;
    if (Math.abs(nt - thr) < 1e-5) { thr = nt; break; }
    thr = nt;
  }
  const a = p.map((x) => x > thr);
  const v0 = p.filter((_, i) => !a[i]), v1 = p.filter((_, i) => a[i]);
  if (v0.length < SPLIT_MINN || v1.length < SPLIT_MINN) return null;
  if (Math.min(v0.length, v1.length) / n < SPLIT_MINLR) return null;
  const varOf = (arr) => { const m2 = arr.reduce((s, x) => s + x, 0) / arr.length; return arr.reduce((s, x) => s + (x - m2) ** 2, 0) / arr.length; };
  const vt = varOf(p);
  if (vt < (1.5 * sigma) ** 2) return null;
  const m0 = v0.reduce((s, x) => s + x, 0) / v0.length;
  const m1 = v1.reduce((s, x) => s + x, 0) / v1.length;
  const sep = Math.abs(m0 - m1);
  if (sep < SPLIT_SEP * sigma) return null;
  const ll = (arr, s2) => -0.5 * arr.length * (Math.log(2 * Math.PI * Math.max(s2, 1e-9)) + 1);
  const bic1 = -2 * ll(p, vt) + 2 * Math.log(n);
  const bic2 = -2 * (ll(v0, varOf(v0)) + ll(v1, varOf(v1))) + 5 * Math.log(n);
  if (bic1 - bic2 < SPLIT_DBIC) return null;
  return { axis: v, thr, dBIC: bic1 - bic2, sep };
}

/* ───────── 7. 簇统计 + 过度切分合并 ───────── */
function statsOf(asg, cells, K) {
  const counts = new Array(K).fill(0);
  const acc = Array.from({ length: K }, () => [0, 0, 0]);
  for (let i = 0; i < asg.length; i++) {
    const c = asg[i], r = cells[i].rgb;
    acc[c][0] += r[0]; acc[c][1] += r[1]; acc[c][2] += r[2]; counts[c]++;
  }
  const centers = [];
  for (let c = 0; c < K; c++) centers.push(counts[c] ? acc[c].map((v) => v / counts[c]) : [0, 0, 0]);
  return { centers, counts };
}

/**
 * 同一组件里「簇数 > 图例数」= 一个色号被切成了几块（往往是单格噪声导致的过度拆分）。
 * 这些簇彼此距离都 <= MATCH_R·σ̂，合并是安全的；合并后正好一一对应 → 给高置信。
 * 返回 oldClusterId -> newClusterId。
 */
function mergeOversplit(comps, centers, counts) {
  const map = new Map();
  for (const comp of comps) {
    const cs = comp.c, ls = comp.l;
    if (cs.length <= 1 || cs.length <= ls.length) continue;
    let keep = cs[0];
    for (const c of cs) if (counts[c] > counts[keep]) keep = c;
    for (const c of cs) if (c !== keep) map.set(c, keep);
  }
  return map;
}

/** 重新编号（按格数降序），保证输出稳定 */
function renumber(asg, K) {
  const counts = new Array(K).fill(0);
  for (let i = 0; i < asg.length; i++) counts[asg[i]]++;
  const order = Array.from({ length: K }, (_, i) => i).filter((c) => counts[c] > 0)
    .sort((a, b) => counts[b] - counts[a] || a - b);
  const remap = new Int32Array(K).fill(-1);
  order.forEach((c, i) => { remap[c] = i; });
  for (let i = 0; i < asg.length; i++) asg[i] = remap[asg[i]];
  return order.length;
}
const CONF_HIGH_D1 = 2.0, CONF_HIGH_SEP = 2.5, MATCH_R = 5.0;

export function assignClusters(centers, legendLab, legendCodes, sigma) {
  const n = centers.length, L = legendLab.length;
  const D = centers.map((c) => legendLab.map((l) => Math.hypot(c[0] - l[0], c[1] - l[1], c[2] - l[2])));
  const thr = MATCH_R * sigma;
  const par = Array.from({ length: n + L }, (_, i) => i);
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let ci = 0; ci < n; ci++) for (let li = 0; li < L; li++) {
    if (D[ci][li] <= thr) { const a = find(ci), b = find(n + li); if (a !== b) par[b] = a; }
  }
  const comps = new Map();
  for (let ci = 0; ci < n; ci++) { const r = find(ci); (comps.get(r) || comps.set(r, { c: [], l: [] }).get(r)).c.push(ci); }
  for (let li = 0; li < L; li++) { const r = find(n + li); (comps.get(r) || comps.set(r, { c: [], l: [] }).get(r)).l.push(li); }

  const res = new Array(n).fill(null);
  for (const comp of comps.values()) {
    const cs = comp.c, ls = comp.l;
    if (cs.length === 1 && ls.length === 1) {
      const ci = cs[0], li = ls[0], d1 = D[ci][li];
      const others = [];
      for (let lj = 0; lj < L; lj++) if (lj !== li) others.push(D[ci][lj]);
      others.sort((a, b) => a - b);
      res[ci] = {
        code: legendCodes[li], dist: d1,
        second_code: null, second_dist: others.length ? others[0] : null,
        confidence: d1 <= CONF_HIGH_D1 * sigma ? 'high' : 'medium', action: 'keep', group_size: 1,
      };
      continue;
    }
    const pairs = [];
    for (const ci of cs) for (const li of ls) pairs.push([D[ci][li], ci, li]);
    pairs.sort((a, b) => a[0] - b[0]);
    const uc = new Set(), ul = new Set();
    const oneOne = cs.length === ls.length;
    for (const [d, ci, li] of pairs) {
      if (uc.has(ci) || ul.has(li)) continue;
      uc.add(ci); ul.add(li);
      const others = ls.filter((lj) => lj !== li).map((lj) => D[ci][lj]).sort((a, b) => a - b);
      const second = others.length ? others[0] : null;
      let conf = 'low', action = 'check';
      if (oneOne && d <= CONF_HIGH_D1 * sigma && second !== null && second - d >= CONF_HIGH_SEP * sigma) {
        conf = 'high'; action = 'keep';
      }
      res[ci] = {
        code: legendCodes[li], dist: d,
        second_code: second === null ? null : legendCodes[ls.filter((lj) => lj !== li)[others.indexOf(second)]],
        second_dist: second, confidence: conf, action, group_size: cs.length,
      };
    }
    for (const ci of cs) if (!res[ci]) {
      res[ci] = { code: null, dist: null, second_code: null, second_dist: null, confidence: 'low', action: 'check', group_size: cs.length };
    }
  }
  for (let ci = 0; ci < n; ci++) if (!res[ci]) {
    res[ci] = { code: null, dist: null, second_code: null, second_dist: null, confidence: 'low', action: 'check', group_size: 1 };
  }
  return { res, comps: [...comps.values()] };
}

/* ───────── 7. 总入口 ───────── */
export function solveClusters(cells, legendLab, legendCodes, opts = {}) {
  const { microR = 3.0, zCut = 3.5 } = opts;
  const { cen, w, mem } = microCluster(cells, microR);
  const seq = wardSequence(cen, w);
  const sigma = estimateSigma(seq);
  const { k, assign } = cutByDistance(seq, cen.length, zCut * sigma);
  // 微簇 → 格
  const asg = new Int32Array(cells.length);
  for (let k2 = 0; k2 < mem.length; k2++) for (const i of mem[k2]) asg[i] = assign[k2];
  // 双峰拆分
  let K = k;
  for (let round = 0; round < 3; round++) {
    let did = false;
    const cap = K;
    for (let c = 0; c < cap; c++) {
      const idx = [];
      for (let i = 0; i < asg.length; i++) if (asg[i] === c) idx.push(i);
      if (idx.length < 2 * 6) continue;
      const det = splitCluster(idx.map((i) => cells[i].rgb), sigma);
      if (!det) continue;
      const mu = [0, 0, 0];
      for (const i of idx) { mu[0] += cells[i].rgb[0]; mu[1] += cells[i].rgb[1]; mu[2] += cells[i].rgb[2]; }
      mu[0] /= idx.length; mu[1] /= idx.length; mu[2] /= idx.length;
      let moved = 0;
      for (const i of idx) {
        const r = cells[i].rgb;
        const proj = (r[0] - mu[0]) * det.axis[0] + (r[1] - mu[1]) * det.axis[1] + (r[2] - mu[2]) * det.axis[2];
        if (proj > det.thr) { asg[i] = K; moved++; }
      }
      if (moved === 0 || moved === idx.length) continue;
      K++; did = true;
    }
    if (!did) break;
  }
  // 簇统计 +「过度切分」合并（最多两轮）
  K = renumber(asg, K);
  for (let pass = 0; pass < 2; pass++) {
    const { centers, counts } = statsOf(asg, cells, K);
    const { res, comps } = assignClusters(centers, legendLab, legendCodes, sigma);
    const map = mergeOversplit(comps, centers, counts);
    if (!map.size) break;
    for (let i = 0; i < asg.length; i++) {
      const t = map.get(asg[i]);
      if (t !== undefined) asg[i] = t;
    }
    K = renumber(asg, K);
  }
  const { centers, counts } = statsOf(asg, cells, K);
  const { res: assigned } = assignClusters(centers, legendLab, legendCodes, sigma);
  const clusters = assigned.map((a, i) => ({
    id: i, center_rgb: centers[i].map(Math.round), count: counts[i],
    code: a.code, dist: a.dist === null ? null : +a.dist.toFixed(2),
    second_code: a.second_code, second_dist: a.second_dist === null ? null : +a.second_dist.toFixed(2),
    confidence: a.confidence, action: a.action,
  }));
  return {
    clusters,
    sigma: +sigma.toFixed(3),
    threshold: +(zCut * sigma).toFixed(2),
    microClusters: cen.length,
    needCheck: clusters.filter((c) => c.action !== 'keep').length,
  };
}
