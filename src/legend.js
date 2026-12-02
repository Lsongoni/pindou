/**
 * 图例自动定位 —— 从 _data/legend_read.py 移植。
 *
 * ═══════════════════════════════════════════════════════════════════════
 * 为什么这么做（先读这段，再改代码）
 * ═══════════════════════════════════════════════════════════════════════
 *
 * 一、不去找「最下面那条」
 *
 * 图例位置没有规律：r3 在最底部，r2 在蓝色色带里，也可以滚到页面顶部。
 * 所以不能靠「位置」找，只能靠「性质」找：
 *
 *   图案主体是一张**密排栅格**。转成墨迹掩膜后填充封闭空洞 —— 每个格子的
 *   四边都被网格线和相邻格焊在一起 —— 整片图案会塌成一个占全图 75~98%
 *   面积的巨大连通块。
 *
 *   图例的小色块彼此隔开、周围是空白，填洞之后仍然是独立小方块。
 *
 *   于是：**丢掉那个巨块，剩下的小方块就是图例候选**。
 *   这个判据跟图例在哪、长什么样都无关，只跟「是不是密排栅格」有关。
 *
 * 二、多背景色
 *
 * r2 把图例印在浅蓝色带上。只认「白纸」一个背景，整条蓝带都算墨迹，
 * 会和图案粘成一片，图例就没了。所以背景取「出现得多 + 出现在图片边缘」
 * 的那一撮众数色，墨迹 = 到**最近的那个**背景色的距离。这样蓝带内部
 * 不算墨迹，印在蓝带上的色块仍然是墨迹。
 *
 * 三、门当户对的工具
 *
 * Python 版能在手机上跑就是因为全用积分图 + RLE 连通域，没有 cv2。
 * 这里沿用同样的原语，但按 JS 的特点重写了热点路径。
 *
 * 四、本模块只做「定位 + 切条目 + 读印刷色」
 *
 * 色号识别（OCR）不在这里。printedRgb 是这一步最可靠的信息：
 * 色号可以从别处补，印刷色补不出来。
 *
 * ═══════════════════════════════════════════════════════════════════════
 * 性能：相对 Python 改了什么（Python 单张 1~15 秒，这里要求 < 500ms）
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Python 慢的根因不是算法，是 numpy 的调用开销：间距搜索要估几万次
 * 「这个小矩形里墨迹占比多少」，每次都是一次 numpy 切片 + 广播减法 + 求和，
 * 单次 ≈ 40µs，几万次就是几秒（r5 光这一步 13 秒）。
 *
 * 改法：
 *
 * 1) 全图墨迹积分图，只建一次
 *    墨迹掩膜本来就只算一次。之后任意矩形的墨迹占比 = 4 次数组查找。
 *    这一步把 r5 最大的热点从「秒」降到「毫秒」。代价是一张 (W+1)×(H+1)
 *    的 Uint32（1200×2600 ≈ 13MB），用完即弃。
 *
 * 2) 暗像素只有「图例行横带」需要，只对那条带建积分图
 *    把 13MB × 2 省成 13MB + 几百 KB。
 *
 * 3) 一遍扫完的直方图 + 通道累加和
 *    背景色要「按 24 级量化的众数」外加「每个众数桶的 RGB 均值」。
 *    Python 是先选桶、再按桶重扫 4 遍全图取均值。这里一遍累加完。
 *
 * 4) 连通域只存「每行的 run」，不产 H×W 的标签图
 *    fill_holes 只需要知道每个背景块有没有碰到图片边缘，
 *    run → 紧凑编号的映射就够，省下一张 13MB 的 Int32 标签图。
 *
 * 5) Uint8Array / Uint32Array 承载全部中间结果
 *    这个量级上普通数组会造成明显的 GC 抖动，手机上尤其明显。
 *
 * 6) estimate_pitch 保持原样（候选列表 × 单边界精修）
 *    它本来就只有几十次一维最小二乘，不是热点，没必要降级。
 */

/* ─────────── 常量 ─────────── */

/**
 * 超过这个像素量先降采样再分析。
 *
 * 这个上限的作用是给耗时兜底：掩膜遍历是线性的，图再大就会明显掉帧。
 * 代价是真实存在的 —— 10px 的最小边长是按原分辨率定的，缩小 2 倍后
 * 10px 的色块只剩 5px，会被尺寸下限切掉。所以超大图上条目数可能偏少，
 * 这是已知取舍（见文件末尾的局限说明）。
 */
const MAX_PIXELS = 4.5e6;

/** 墨迹阈值：到最近背景色的欧氏距离超过它才算墨迹。
 *  24 是 Python 版实测值：低于 20 会把 JPEG 块噪声算成墨迹，
 *  高于 28 会把浅色色块（r2 的 C14、E1）吃掉。 */
const INK_THR = 24;

/** 暗像素阈值（文字 / 描边），只用于「槽位里有没有东西」，不参与色号识别。 */
const DARK_LUM = 110;

/* ═══════════════════════════════════════════════════════════════════
 *  一、小工具
 * ═══════════════════════════════════════════════════════════════════ */

/** 中位数。用 Float64Array 排序 —— TypedArray.sort() 是数值序，
 *  普通数组的 sort() 是字典序，会得出 100 < 20 这种结果。 */
function median(a) {
  const n = a.length;
  if (!n) return 0;
  const s = Float64Array.from(a);
  s.sort();
  const m = n >> 1;
  return (n & 1) ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * numpy 的 round 是「四舍六入五取偶」，JS 的 Math.round 是「五入」。
 * 格点索引 k = round(位置 / 间距) 正好落在半整数边界上时会差 1 格，
 * 而 1 格之差会把条目切错位，所以照 numpy 的规则走。
 */
function nround(v) {
  const f = Math.floor(v);
  const d = v - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return (f % 2 === 0) ? f : f + 1;
}

/**
 * 32 位积分图，(W+1)×(H+1)。
 * 用 Uint32 而不是 Float64：这套里所有掩膜都是 0/1，最大的矩形面积
 * 不超过 4.5e6，远在 2^32 之内，而 Uint32 的带宽只有 Float64 的一半。
 */
function integral(arr, W, H) {
  const sw = W + 1;
  const S = new Uint32Array(sw * (H + 1));
  for (let y = 0; y < H; y++) {
    let rowSum = 0;
    const dst = (y + 1) * sw;
    const up = y * sw;
    const src = y * W;
    for (let x = 0; x < W; x++) {
      rowSum += arr[src + x];
      S[dst + x + 1] = S[up + x + 1] + rowSum;
    }
  }
  return S;
}

/** 积分图矩形求和，半开区间 [x0,x1)。 */
function rectSum(S, sw, x0, y0, x1, y1) {
  return S[y1 * sw + x1] - S[y0 * sw + x1] - S[y1 * sw + x0] + S[y0 * sw + x0];
}

/* ═══════════════════════════════════════════════════════════════════
 *  二、背景色与墨迹
 * ═══════════════════════════════════════════════════════════════════ */

/**
 * 找背景色：既要「数量多」，又要「出现在图片边缘」。
 *
 * 为什么加「出现在边缘」：图案里的白色高光也可能很多，但它不接触图片边框。
 * 只有纸、色带、截图黑边这些东西会碰到边框。
 *
 * 为什么一定要保证列表里有近白色：空白页如果一个背景都没选中，
 * 墨迹掩膜会把整张图都当成墨迹，后面全部崩掉。
 */
function backgroundColors(data, W, H) {
  const q = 24;
  const nb = q * q * q;
  const hist = new Uint32Array(nb);
  const sumR = new Float64Array(nb);
  const sumG = new Float64Array(nb);
  const sumB = new Float64Array(nb);

  // 一遍扫完：同时累计「每个量化桶的像素数」和「每个桶的 RGB 和」。
  const n = W * H;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const key = (((r * q) >> 8) * q + ((g * q) >> 8)) * q + ((b * q) >> 8);
    hist[key]++;
    sumR[key] += r; sumG[key] += g; sumB[key] += b;
  }

  // 边框环上的直方图（四边各一条，角落重复计数，与 Python 的
  // np.concatenate([key[0,:], key[-1,:], key[:,0], key[:,-1]]) 一致）
  const ringH = new Uint32Array(nb);
  let ringN = 0;
  const addKey = (p) => {
    const key = (((data[p] * q) >> 8) * q + ((data[p + 1] * q) >> 8)) * q + ((data[p + 2] * q) >> 8);
    ringH[key]++; ringN++;
  };
  for (let x = 0; x < W; x++) {
    addKey(x * 4);
    addKey(((H - 1) * W + x) * 4);
  }
  for (let y = 0; y < H; y++) {
    addKey((y * W) * 4);
    addKey((y * W + W - 1) * 4);
  }

  const total = n || 1;
  const ringTotal = ringN || 1;
  const cand = [];
  for (let k = 0; k < nb; k++) {
    if (!hist[k]) continue;
    if (ringH[k] / ringTotal >= 0.02 && hist[k] / total >= 0.012) cand.push(k);
  }
  // 按全图占比从多到少，最多取 4 个
  cand.sort((a, b) => hist[b] - hist[a] || a - b);

  const out = [];
  const m = Math.min(4, cand.length);
  for (let i = 0; i < m; i++) {
    const k = cand[i];
    out.push([sumR[k] / hist[k], sumG[k] / hist[k], sumB[k] / hist[k]]);
  }
  // 兜一个正白锚点，保证空白页一定判成「没有墨迹」
  let hasWhite = false;
  for (const c of out) {
    if (Math.max(Math.abs(c[0] - 255), Math.abs(c[1] - 255), Math.abs(c[2] - 255)) < 12) {
      hasWhite = true; break;
    }
  }
  if (!hasWhite) out.push([255, 255, 255]);
  return out;
}

/**
 * 墨迹掩膜：到**最近**背景色的距离 > thr。
 *
 * 比距离平方而不是距离，省掉每像素一次开方（全图就是几百万次）。
 */
function inkMask(data, W, H, bgs, thr) {
  const n = W * H;
  const out = new Uint8Array(n);
  const t2 = thr * thr;
  const nb = bgs.length;

  // 背景色摊平成一维，避免每像素都做二级数组寻址
  const fr = new Float64Array(nb), fg = new Float64Array(nb), fb = new Float64Array(nb);
  for (let k = 0; k < nb; k++) { fr[k] = bgs[k][0]; fg[k] = bgs[k][1]; fb[k] = bgs[k][2]; }

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    let best = Infinity;
    for (let k = 0; k < nb; k++) {
      const dr = r - fr[k], dg = g - fg[k], db = b - fb[k];
      const d = dr * dr + dg * dg + db * db;
      if (d < best) best = d;
    }
    if (best > t2) out[i] = 1;
  }
  return out;
}

/** 暗像素掩膜。整数权重 0.299/0.587/0.114 同乘 1000，避免浮点比较。 */
function darkMask(data, W, H, y0, y1) {
  const out = new Uint8Array(W * (y1 - y0));
  let o = 0;
  const lim = DARK_LUM * 1000;
  for (let y = y0; y < y1; y++) {
    let p = y * W * 4;
    for (let x = 0; x < W; x++, p += 4) {
      if (data[p] * 299 + data[p + 1] * 587 + data[p + 2] * 114 < lim) out[o] = 1;
      o++;
    }
  }
  return out;
}

/* ═══════════════════════════════════════════════════════════════════
 *  三、形态学与连通域
 * ═══════════════════════════════════════════════════════════════════ */

/**
 * 方形结构元的腐蚀 / 膨胀，用积分图做，O(W·H) 与半径无关。
 *
 * 这里只用 r=1 的开运算，目的是抹掉 1~3px 的水印笔画：水印笔画很细，
 * 开运算之后断掉，就不会把不相干的东西连成一片。
 */
function morph(mask, W, H, r, dilate) {
  const S = integral(mask, W, H);
  const sw = W + 1;
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const ya = y - r < 0 ? 0 : y - r;
    const yb = y + r + 1 > H ? H : y + r + 1;
    const ra = ya * sw, rb = yb * sw;
    const hgt = yb - ya;
    const dst = y * W;
    for (let x = 0; x < W; x++) {
      const xa = x - r < 0 ? 0 : x - r;
      const xb = x + r + 1 > W ? W : x + r + 1;
      const s = S[rb + xb] - S[ra + xb] - S[rb + xa] + S[ra + xa];
      if (dilate) {
        if (s >= 1) out[dst + x] = 1;
      } else if (s === hgt * (xb - xa)) {
        out[dst + x] = 1;   // 窗口内全是 1 才保留
      }
    }
  }
  return out;
}

function openMask(mask, W, H, r) {
  if (r <= 0) return mask;
  return morph(morph(mask, W, H, r, false), W, H, r, true);
}

/**
 * 4 连通 RLE 连通域标记。
 *
 * 为什么不用逐像素 BFS：一张图有几百万像素，BFS 要显式栈 + 一张 H×W 的
 * 标签图（13MB），而且随机访问对缓存极不友好。按行扫 run、用并查集把
 * 相邻行的 run 合并，只需要存「每行有哪些 run」。
 *
 * 返回：boxes 半开区间包围盒、areas、每个 run 的紧凑块编号、run 的起止 x。
 */
function labelRuns(mask, W, H) {
  let cap = Math.max(4096, W * 4);
  let rS = new Int32Array(cap);
  let rE = new Int32Array(cap);
  let rL = new Int32Array(cap);
  let parent = new Int32Array(cap);
  let nRuns = 0;
  let nLab = 1;
  parent[0] = 0;
  const rowStart = new Int32Array(H + 1);

  const ensureLabels = (need) => {
    if (need < parent.length) return;
    let nc = parent.length || 1;
    while (nc <= need) nc *= 2;
    const d = new Int32Array(nc); d.set(parent); parent = d;
  };
  const grow = () => {
    const nc = cap * 2;
    const a = new Int32Array(nc); a.set(rS); rS = a;
    const b = new Int32Array(nc); b.set(rE); rE = b;
    const c = new Int32Array(nc); c.set(rL); rL = c;
    if (parent.length < nc) { const d = new Int32Array(nc); d.set(parent); parent = d; }
    cap = nc;
  };
  const find = (x) => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) { if (ra < rb) parent[rb] = ra; else parent[ra] = rb; }
  };

  let prevLo = 0, prevHi = 0;
  for (let y = 0; y < H; y++) {
    rowStart[y] = nRuns;
    const base = y * W;
    const rowLo = nRuns;
    let x = 0;
    let pi = prevLo;   // 上一行的游标，行内单调前进
    while (x < W) {
      while (x < W && !mask[base + x]) x++;
      if (x >= W) break;
      const a = x;
      while (x < W && mask[base + x]) x++;
      const b = x;

      let lab = 0;
      while (pi < prevHi && rE[pi] <= a) pi++;
      let q = pi;
      while (q < prevHi && rS[q] < b) {
        const la = find(rL[q]);
        if (lab === 0) lab = la;
        else if (la !== lab) union(lab, la);
        q++;
      }
      if (lab === 0) {
        ensureLabels(nLab);
        lab = nLab++;
        parent[lab] = lab;
      }
      if (nRuns >= cap) grow();
      rS[nRuns] = a; rE[nRuns] = b; rL[nRuns] = lab; nRuns++;
    }
    prevLo = rowLo; prevHi = nRuns;
  }
  rowStart[H] = nRuns;

  for (let i = 0; i < nRuns; i++) rL[i] = find(rL[i]);

  // 按根聚合包围盒与面积
  const bx0 = new Int32Array(nLab).fill(0x7fffffff);
  const by0 = new Int32Array(nLab).fill(0x7fffffff);
  const bx1 = new Int32Array(nLab).fill(-1);
  const by1 = new Int32Array(nLab).fill(-1);
  const area = new Int32Array(nLab);
  for (let y = 0; y < H; y++) {
    const lo = rowStart[y], hi = rowStart[y + 1];
    for (let i = lo; i < hi; i++) {
      const r = rL[i];
      const sa = rS[i], sb = rE[i];
      if (sa < bx0[r]) bx0[r] = sa;
      if (sb - 1 > bx1[r]) bx1[r] = sb - 1;
      if (y < by0[r]) by0[r] = y;
      if (y > by1[r]) by1[r] = y;
      area[r] += sb - sa;
    }
  }

  // 紧凑编号：按根 id 升序，与 Python 里 np.unique 的顺序一致
  const cidOf = new Int32Array(nLab);
  const boxes = [];
  const areas = [];
  let next = 1;
  for (let r = 1; r < nLab; r++) {
    if (area[r] <= 0) continue;
    cidOf[r] = next++;
    boxes.push([bx0[r], by0[r], bx1[r] + 1, by1[r] + 1]);
    areas.push(area[r]);
  }
  const runCid = new Int32Array(nRuns);
  for (let i = 0; i < nRuns; i++) runCid[i] = cidOf[rL[i]];

  return { boxes, areas, runCid, rS, rE, rowStart };
}

/**
 * 填封闭空洞。
 *
 * 这是整套算法的核心那一步：把背景（~mask）做连通域，凡是**碰到图片边缘**的
 * 背景就是「外部背景」，其余背景都是被墨迹围住的洞，全填掉。
 *
 * 效果：密排栅格里每个格子都被网格线围死 → 每个格子都是洞 → 整片图案被
 * 填成一整块。图例色块之间的空隙通到图片边缘 → 不填，色块保持独立。
 */
function fillHoles(mask, W, H) {
  const n = W * H;
  const notInk = new Uint8Array(n);
  for (let i = 0; i < n; i++) notInk[i] = mask[i] ? 0 : 1;

  const { boxes, runCid, rS, rE, rowStart } = labelRuns(notInk, W, H);

  const open = new Uint8Array(boxes.length + 1);
  for (let k = 0; k < boxes.length; k++) {
    const b = boxes[k];
    if (b[0] === 0 || b[1] === 0 || b[2] === W || b[3] === H) open[k + 1] = 1;
  }

  const out = new Uint8Array(n);
  out.set(mask);
  for (let y = 0; y < H; y++) {
    const lo = rowStart[y], hi = rowStart[y + 1];
    const base = y * W;
    for (let i = lo; i < hi; i++) {
      if (open[runCid[i]]) continue;
      const a = rS[i], b = rE[i];
      for (let x = a; x < b; x++) out[base + x] = 1;
    }
  }
  return out;
}

/* ═══════════════════════════════════════════════════════════════════
 *  四、色块（plate）与行
 * ═══════════════════════════════════════════════════════════════════ */

/**
 * 找「不是图案栅格的方块」。
 *
 * 填洞后图案塌成一个巨块（超过面积 3% 就算巨块；实测图案占 75~98%，
 * 图例色块单个最大约 0.5%），丢掉它。剩下的按填满率、长宽比、尺寸筛出
 * 方块状的：图例色块是实心方块，填满率接近 1；文字笔画和水印线填不满。
 */
function findPlates(ink, W, H) {
  const opened = openMask(ink, W, H, 1);
  const filled = fillHoles(opened, W, H);
  const { boxes, areas } = labelRuns(filled, W, H);

  const giantArea = 0.03 * W * H;
  const plates = [];
  let giants = 0;
  for (let k = 0; k < boxes.length; k++) {
    const [x0, y0, x1, y1] = boxes[k];
    const ar = areas[k];
    const w = x1 - x0, h = y1 - y0;
    if (ar > giantArea) { giants++; continue; }
    if (w < 10 || h < 10) continue;
    if (w > 0.6 * W || h > 0.5 * H) continue;
    const fill = ar / (w * h);
    const asp = w / h;
    if (fill < 0.80 || asp < 0.35 || asp > 4.2) continue;
    plates.push({ x0, y0, x1, y1, w, h, area: ar, fill, asp });
  }
  return { plates, giants };
}

/**
 * 按垂直中心把色块聚成行。
 *
 * 只看最近 5 行：竖向容差按行高定（45%），如果允许跟任意历史行比较，
 * 一张有很多零散色块的图会慢慢漂移，把两行并成一行。
 */
function groupRows(cs, tol = 0.45) {
  const order = cs.slice().sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
  const rows = [];
  for (const c of order) {
    const cy = (c.y0 + c.y1) / 2;
    let hit = null;
    const from = Math.max(0, rows.length - 5);
    for (let i = from; i < rows.length; i++) {
      const r = rows[i];
      const rh = median(r.map((x) => x.h));
      let sc = 0;
      for (const x of r) sc += (x.y0 + x.y1) / 2;
      const rcy = sc / r.length;
      if (Math.abs(cy - rcy) <= tol * Math.max(rh, c.h)) { hit = r; break; }
    }
    if (hit) hit.push(c);
    else rows.push([c]);
  }
  for (const r of rows) r.sort((a, b) => a.x0 - b.x0);
  return rows;
}

/**
 * 这一行是不是图例行：至少 3 个尺寸相近的方块、横向按规则间距排开、
 * 方块之间**真的有缝**。
 *
 * 「间距不能小于方块宽的 0.95 倍」这条是必要的：r2 的方块 51px 宽、
 * 间距 57px（缝只有 6px），而一对被粘连的色块会让观测到的最小间距略小于
 * 真间距。放宽到 0.95 倍既容忍这种情况，又不会把一个宽色块劈成两条。
 */
function rowIsLegend(r, minN = 3, sizeTol = 0.24) {
  if (r.length < minN) return null;
  const mw = median(r.map((c) => c.w));
  const mh = median(r.map((c) => c.h));
  const sel = r.filter((c) => Math.abs(c.w - mw) <= sizeTol * mw
    && Math.abs(c.h - mh) <= sizeTol * mh);
  if (sel.length < minN) return null;
  sel.sort((a, b) => a.x0 - b.x0);

  const steps = [];
  for (let i = 1; i < sel.length; i++) steps.push(sel[i].x0 - sel[i - 1].x0);
  if (steps.length < 2) return null;
  let mean = 0;
  for (const s of steps) mean += s;
  mean /= steps.length;
  if (mean <= 0) return null;

  let base = Infinity;
  for (const s of steps) if (s < base) base = s;
  if (base <= 0) return null;
  const ks = steps.map((s) => nround(s / base));
  for (const k of ks) if (k < 1 || k > 6) return null;
  let err = 0;
  for (let i = 0; i < steps.length; i++) err += Math.abs(steps[i] - ks[i] * base);
  err /= steps.length;
  if (err > 0.12 * base) return null;
  if (base < mw * 0.95) return null;

  let cy = 0;
  for (const c of sel) cy += (c.y0 + c.y1) / 2;
  cy /= sel.length;
  let y0 = Infinity, y1 = -Infinity;
  for (const c of sel) { if (c.y0 < y0) y0 = c.y0; if (c.y1 > y1) y1 = c.y1; }
  return { items: sel, w: mw, h: mh, n: sel.length, cy, y0, y1 };
}

/* ═══════════════════════════════════════════════════════════════════
 *  五、间距估计
 * ═══════════════════════════════════════════════════════════════════ */

/** 两列最小二乘，基为 [1, k]。等价于 numpy.linalg.lstsq，但没有矩阵分解开销。 */
function lstsq2(ks, xs) {
  const n = ks.length;
  let sk = 0, sx = 0, skk = 0, skx = 0;
  for (let i = 0; i < n; i++) {
    sk += ks[i]; sx += xs[i];
    skk += ks[i] * ks[i]; skx += ks[i] * xs[i];
  }
  const den = n * skk - sk * sk;
  if (Math.abs(den) < 1e-12) return null;   // 奇异：所有 k 相同，退化成常数拟合
  const slope = (n * skx - sk * sx) / den;
  const icpt = (sx - slope * sk) / n;
  return [icpt, slope];
}

/**
 * 给定一个候选间距，看它能解释多少位置。
 *
 * 起点只试最小值一个（位置已排序，xs[0] 就是最小值），因为真间距确定后
 * 格点索引只差一个整数偏移，最小二乘会把起点和间距一起精修，
 * 枚举起点没有意义。
 */
function fitPitch(xs, candPitch, tol = 0.10) {
  const n = xs.length;
  if (n < 2) return null;
  const a0 = xs[0];
  const ks = new Float64Array(n);
  const kk = [];
  const xx = [];
  for (let i = 0; i < n; i++) {
    const k = nround((xs[i] - a0) / candPitch);
    ks[i] = k;
    const resid = xs[i] - (a0 + k * candPitch);
    if (Math.abs(resid) <= tol * candPitch * Math.max(1, Math.abs(k))) {
      kk.push(k); xx.push(xs[i]);
    }
  }
  if (kk.length < 2) return null;
  const sol = lstsq2(kk, xx);
  if (!sol || sol[1] <= 0) return null;
  let mse = 0;
  for (let i = 0; i < kk.length; i++) {
    const r = xx[i] - (sol[0] + kk[i] * sol[1]);
    mse += r * r;
  }
  mse = Math.sqrt(mse / kk.length);
  let kmax = 0;
  for (const k of kk) if (Math.abs(k) > kmax) kmax = Math.abs(k);
  return [kk.length, -mse, sol[0], sol[1], kmax];
}

/**
 * 候选间距列表，按「能解释的位置数」优先。
 *
 * 候选不是网格搜索出来的，而是从实际观测到的相邻间距的 1/1~3/1 与
 * 1/2~1/4 组合出来的 —— 真实格点之间的观测差一定是真间距的整数倍，
 * 漏检会让观测差变成 2 倍、3 倍。这一步只负责生成**候选**，
 * 精确值由后面的像素级评分裁决。
 */
function estimatePitch(xsIn, minPitch = 6, maxK = 400) {
  const xs = xsIn.slice().sort((a, b) => a - b);
  const n = xs.length;
  if (n < 2) return [];
  const cands = new Set();
  for (let i = 1; i < n; i++) {
    const v = xs[i] - xs[i - 1];
    if (!(v > 1)) continue;
    for (const m of [1, 2, 3]) {
      for (const div of [1, 2, 3, 4]) {
        const c = v * m / div;
        if (c >= minPitch && c <= 400) cands.add(Math.round(c * 1000) / 1000);
      }
    }
  }
  const out = [];
  const sorted = [...cands].sort((a, b) => a - b);
  for (const c of sorted) {
    const f = fitPitch(xs, c);
    if (!f) continue;
    const [cov, negRms, a0, p, kmax] = f;
    if (cov < Math.max(2, n - 1) || p <= 0 || kmax > maxK) continue;
    if (p < 6) continue;
    out.push([cov, -negRms, a0, p, kmax]);
  }
  out.sort((x, y) => (y[0] - x[0]) || (y[1] - x[1]) || (x[3] - y[3]));
  return out;
}

/* ═══════════════════════════════════════════════════════════════════
 *  六、槽位探测（积分图版）
 * ═══════════════════════════════════════════════════════════════════ */

/**
 * 矩形墨迹统计器。
 *
 * inkS 是全图墨迹积分图；dark 只在图例行横带上建。
 * 有了它，任意矩形的墨迹占比是 4 次数组查找 —— 这是整个移植里
 * 性能提升最大的单一改动。
 */
function makeProbe(inkS, W, H, data, bandY0, bandY1) {
  const sw = W + 1;
  const bh = bandY1 - bandY0;
  const darkS = integral(darkMask(data, W, H, bandY0, bandY1), W, bh);

  const cx = (v) => (v < 0 ? 0 : (v > W ? W : v));

  const rectHit = (S, x0, y0, x1, y1, oy) => {
    x0 = cx(Math.trunc(x0)); x1 = cx(Math.trunc(x1));
    y0 = Math.trunc(y0); y1 = Math.trunc(y1);
    if (y0 < bandY0) y0 = bandY0;
    if (y1 > bandY1) y1 = bandY1;
    if (x1 <= x0 || y1 <= y0) return -1;
    return rectSum(S, sw, x0, y0 - oy, x1, y1 - oy);
  };

  return {
    W, H, bandY0, bandY1,
    inkCount(x0, y0, x1, y1) { return rectHit(inkS, x0, y0, x1, y1, 0); },
    darkCount(x0, y0, x1, y1) { return rectHit(darkS, x0, y0, x1, y1, bandY0); },
    /** 任意矩形（不限横带）的墨迹占比，供间距评分用。 */
    inkMean(x0, y0, x1, y1) {
      const v = rectHit(inkS, x0, y0, x1, y1, 0);
      if (v < 0) return -1;
      const ax0 = cx(Math.trunc(x0)), ax1 = cx(Math.trunc(x1));
      const ay0 = Math.max(0, Math.trunc(y0)), ay1 = Math.min(H, Math.trunc(y1));
      return v / ((ax1 - ax0) * (ay1 - ay0));
    },
  };
}

/**
 * 这个格位里有没有东西？
 *
 * 三条互不重叠的证据，任一条成立即可 —— 不同版式的条目长得不一样：
 *   text    深色笔画（色号文字）—— 有文字就一定有条目
 *   plate   中间 50% 被涂满     —— 色块本身（颜色可能很浅但有边界）
 *   outline 四条边被涂上        —— 近白色色块：内部和纸一样白，
 *                                  只剩一圈细描边，前两条都测不到
 */
function slotHasItem(pr, x0f, y0f, x1f, y1f) {
  const x0 = Math.max(0, Math.trunc(x0f));
  const y0 = Math.max(0, Math.trunc(y0f));
  const x1 = Math.min(pr.W, Math.trunc(x1f));
  const y1 = Math.min(pr.H, Math.trunc(y1f));
  const w = x1 - x0, h = y1 - y0;
  if (w < 5 || h < 5) return false;

  const nDark = pr.darkCount(x0, y0, x1, y1);
  if (nDark >= 12 && nDark >= 0.004 * h * w) return true;

  const cy0 = Math.trunc(h * 0.25);
  const cy1 = Math.max(cy0 + 1, Math.trunc(h * 0.75));
  const cx0 = Math.trunc(w * 0.25);
  const cx1 = Math.max(cx0 + 1, Math.trunc(w * 0.75));
  const coreSize = (cx1 - cx0) * (cy1 - cy0);
  if (coreSize > 0) {
    const c = pr.inkCount(x0 + cx0, y0 + cy0, x0 + cx1, y0 + cy1);
    if (c >= 0 && c > 0.55 * coreSize) return true;
  }

  // 描边：上下各 2 行 + 左右各 2 列。h 或 w 小于 4 时这些切片会重叠，
  // 与 numpy 的 concatenate 行为一致（重叠部分被重复计数）。
  const rt = Math.min(2, h), rb = Math.min(2, h);
  const cl = Math.min(2, w), cr = Math.min(2, w);
  let s = 0, n = 0;
  s += Math.max(0, pr.inkCount(x0, y0, x1, y0 + rt)); n += rt * w;
  s += Math.max(0, pr.inkCount(x0, y0 + h - rb, x1, y0 + h)); n += rb * w;
  s += Math.max(0, pr.inkCount(x0, y0, x0 + cl, y0 + h)); n += cl * h;
  s += Math.max(0, pr.inkCount(x0 + w - cr, y0, x0 + w, y0 + h)); n += cr * h;
  return n > 0 && s / n > 0.35;
}

/* ═══════════════════════════════════════════════════════════════════
 *  七、印刷色读取
 * ═══════════════════════════════════════════════════════════════════ */

function medianFromHist(h, n) {
  if (!n) return 255;
  const m = n >> 1;
  let c = 0;
  if (n & 1) {
    for (let v = 0; v < 256; v++) { c += h[v]; if (c > m) return v; }
    return 255;
  }
  let lo = -1;
  for (let v = 0; v < 256; v++) {
    c += h[v];
    if (lo < 0 && c >= m) lo = v;
    if (c >= m + 1) return (lo + v) / 2;
  }
  return lo < 0 ? 255 : lo;
}

/**
 * 区域内的中位色。
 *
 * 为什么用中位数，而不是「去掉最暗的再取众数」：色块裁剪里混着两类污染物
 * —— 色号文字的黑笔画、边缘的抗锯齿。中位数只要笔画覆盖不到一半就完全
 * 不受影响，而且对近白色色块是安全的（后者的「暗」部分就是身体本身，
 * 去掉暗的就什么都不剩了）。
 *
 * 实测：中位数让 98% 的真实条目落在色号颜色候选的前 8 名；
 * 去暗取众数只有 94~96%，且在近白色色块上直接崩。
 */
function medianRgb(data, W, H, x0f, y0f, x1f, y1f) {
  const x0 = Math.max(0, Math.trunc(x0f));
  const y0 = Math.max(0, Math.trunc(y0f));
  const x1 = Math.min(W, Math.trunc(x1f));
  const y1 = Math.min(H, Math.trunc(y1f));
  if (x1 <= x0 || y1 <= y0) return [255, 255, 255];
  const hr = new Uint32Array(256), hg = new Uint32Array(256), hb = new Uint32Array(256);
  let n = 0;
  for (let y = y0; y < y1; y++) {
    let p = (y * W + x0) * 4;
    for (let x = x0; x < x1; x++, p += 4) {
      hr[data[p]]++; hg[data[p + 1]]++; hb[data[p + 2]]++; n++;
    }
  }
  return [medianFromHist(hr, n), medianFromHist(hg, n), medianFromHist(hb, n)];
}

/** 众数色（16 级量化）。strip 版式用它量色块实际涂到哪。 */
function modalColor(data, W, H, x0, y0, x1, y1) {
  const q = 16, nb = q * q * q;
  const hist = new Uint32Array(nb);
  const sr = new Float64Array(nb), sg = new Float64Array(nb), sb = new Float64Array(nb);
  let n = 0;
  for (let y = y0; y < y1; y++) {
    let p = (y * W + x0) * 4;
    for (let x = x0; x < x1; x++, p += 4) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const key = (((r * q) >> 8) * q + ((g * q) >> 8)) * q + ((b * q) >> 8);
      hist[key]++; sr[key] += r; sg[key] += g; sb[key] += b; n++;
    }
  }
  if (!n) return [255, 255, 255];
  let bk = 0;
  for (let k = 1; k < nb; k++) if (hist[k] > hist[bk]) bk = k;
  return [sr[bk] / hist[bk], sg[bk] / hist[bk], sb[bk] / hist[bk]];
}

/**
 * 切出一个条目的「色块区域」。
 *
 * 两种版式：
 *   strip（r3）：条目 = [彩色色块 | 白底数量框] 横排。检测到的 plate 只有
 *                色块那一半，所以要按间距重算位置，并**实测涂色范围** ——
 *                直接按比例猜会把描边列带进去，而描边列会在取中位色时
 *                污染结果（r2 的浅色色块尤其明显）。
 *   tile（r2/r4/r5）：plate 就是色块本身，数量印在它下面。内缩 22% 避开描边。
 */
function swatchRegion(data, W, H, it) {
  const [x0, y0, x1, y1] = it.box;
  const w = x1 - x0, h = y1 - y0;

  if (it.layout === 'strip') {
    // Python 版是 `sx = int(round(slot_x0))` 之后再用 sx 推窗口 ——
    // 这里必须照做。用截断会让窗口整体左移 1px，而下面「涂色范围」的判定
    // 正好在 0.45 覆盖率这个阈值上，1px 的位移会让右边界的判定跳一格，
    // 把描边列带进中位色里（实测 r3 第 11 项红通道差 8/255）。
    const iw = it.itemW;
    const sx = Math.round(it.slotX0);
    const sx0 = Math.max(0, sx + 2);
    const sx1 = Math.min(W, Math.trunc(sx + 0.46 * iw));
    const sy0 = Math.max(0, Math.trunc(y0));
    const sy1 = Math.min(H, Math.trunc(y1));
    if (sx1 <= sx0 || sy1 <= sy0) return [x0, y0, x1, y1];

    const bgBand = modalColor(data, W, H, sx0, sy0, sx1, sy1);
    const t2 = 26 * 26;
    const bw = sx1 - sx0, bh = sy1 - sy0;
    const colHits = new Uint32Array(bw);
    const rowHits = new Uint32Array(bh);
    for (let y = 0; y < bh; y++) {
      let p = ((sy0 + y) * W + sx0) * 4;
      for (let x = 0; x < bw; x++, p += 4) {
        const dr = data[p] - bgBand[0];
        const dg = data[p + 1] - bgBand[1];
        const db = data[p + 2] - bgBand[2];
        if (dr * dr + dg * dg + db * db > t2) { colHits[x]++; rowHits[y]++; }
      }
    }
    let c0 = -1, c1 = -1, r0 = -1, r1 = -1;
    for (let x = 0; x < bw; x++) if (colHits[x] / bh > 0.45) { if (c0 < 0) c0 = x; c1 = x; }
    for (let y = 0; y < bh; y++) if (rowHits[y] / bw > 0.45) { if (r0 < 0) r0 = y; r1 = y; }
    if (c0 >= 0 && r0 >= 0) {
      return [sx0 + c0, sy0 + r0, sx0 + c1 + 1, sy0 + r1 + 1];
    }
    return [sx0, sy0, sx1, sy1];
  }

  return [
    x0 + Math.trunc(w * 0.22), y0 + Math.trunc(h * 0.22),
    x1 - Math.trunc(w * 0.22), y1 - Math.trunc(h * 0.22),
  ];
}

/* ═══════════════════════════════════════════════════════════════════
 *  八、降采样（超大图兜底）
 * ═══════════════════════════════════════════════════════════════════ */

/** 整数倍盒式平均降采样。只在超过 MAX_PIXELS 时启用，目的纯粹是给耗时设上界。 */
function boxDownscale(data, W, H, f) {
  const w = Math.floor(W / f), h = Math.floor(H / f);
  const out = new Uint8ClampedArray(w * h * 4);
  const inv = 1 / (f * f);
  for (let y = 0; y < h; y++) {
    const y0 = y * f;
    for (let x = 0; x < w; x++) {
      const x0 = x * f;
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < f; dy++) {
        let p = ((y0 + dy) * W + x0) * 4;
        for (let dx = 0; dx < f; dx++, p += 4) { r += data[p]; g += data[p + 1]; b += data[p + 2]; }
      }
      const o = (y * w + x) * 4;
      out[o] = r * inv; out[o + 1] = g * inv; out[o + 2] = b * inv; out[o + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

/* ═══════════════════════════════════════════════════════════════════
 *  九、入口
 * ═══════════════════════════════════════════════════════════════════ */

/**
 * 从图纸图片里自动找到图例区。
 *
 * @param {ImageData|{data:Uint8ClampedArray,width:number,height:number}} imageData
 * @param {{debug?:boolean, maxPixels?:number}} [opts]
 * @returns {{
 *   bbox:[number,number,number,number],
 *   items:Array<{box:number[], swatchBox:number[], printedRgb:number[],
 *                count:null, layout:string, slotX0:number, clipped:boolean}>,
 *   layout:string, pitch:number, plateW:number, plateH:number,
 *   debug?:object
 * } | null}
 *   返回 null 表示「这张图没有图例」。用 null 而不是空数组：
 *   调用方要能区分「图没有图例」和「读失败了」。
 */
export function locateLegend(imageData, opts = {}) {
  const now = () => ((typeof performance !== 'undefined' && performance.now)
    ? performance.now() : Date.now());
  const t0 = now();
  const maxPixels = opts.maxPixels || MAX_PIXELS;

  if (!imageData || !imageData.data || !imageData.width || !imageData.height) return null;
  const srcW = imageData.width | 0;
  const srcH = imageData.height | 0;

  let data = imageData.data;
  let W = srcW;
  let H = srcH;
  const area0 = W * H;
  if (area0 > maxPixels) {
    const f = Math.ceil(Math.sqrt(area0 / maxPixels));
    const small = boxDownscale(data, W, H, f);
    data = small.data; W = small.width; H = small.height;
  }
  if (W < 24 || H < 24) return null;
  // 坐标换算比例（降采样时不是整数，直接用真实比例更准）
  const sx = srcW / W, sy = srcH / H;
  const dbg = opts.debug ? {} : null;

  /* ── 第一步：背景 → 墨迹 → 积分图 ──────────────────────────────── */
  const bgs = backgroundColors(data, W, H);
  if (dbg) dbg.bgs = bgs.map((c) => c.map((v) => Math.round(v)));
  const ink = inkMask(data, W, H, bgs, INK_THR);
  const inkS = integral(ink, W, H);

  /* ── 第二步：丢掉图案巨块，剩下方块状候选 ──────────────────────── */
  const fp = findPlates(ink, W, H);
  const plates = fp.plates;
  if (dbg) { dbg.plates = plates.length; dbg.giants = fp.giants; }
  if (plates.length < 3) return null;

  /* ── 第三步：聚成行，挑出图例行 ────────────────────────────────── */
  const rows = groupRows(plates);
  if (dbg) dbg.rows = rows.length;
  const cand = [];
  for (const r of rows) {
    const g = rowIsLegend(r);
    if (g) cand.push(g);
  }
  // 结构上找不到「一行规则排列的方块」→ 这张图没有图例。
  // 这是整套方法里最有价值的一条判据：它不会因为找不到就乱报。
  if (!cand.length) return null;

  cand.sort((a, b) => b.n - a.n);
  const ref = cand[0];
  const keep = cand.filter((g) => Math.abs(g.w - ref.w) <= 0.30 * ref.w
    && Math.abs(g.h - ref.h) <= 0.30 * ref.h);
  keep.sort((a, b) => a.cy - b.cy);

  // 行必须挤在一起才算同一片图例区：行距超过 1.8 倍行高就断开。
  // 作用是把上下两处恰好都满足条件的无关区域分开，只留最大的那片。
  const maxRowsGap = 1.8;
  const groups = [];
  let cur = [keep[0]];
  for (let i = 1; i < keep.length; i++) {
    const g = keep[i];
    if (g.cy - cur[cur.length - 1].cy <= maxRowsGap * Math.max(g.h, cur[cur.length - 1].h)) {
      cur.push(g);
    } else { groups.push(cur); cur = [g]; }
  }
  groups.push(cur);
  groups.sort((a, b) => b.reduce((s, x) => s + x.n, 0) - a.reduce((s, x) => s + x.n, 0));
  const selRows = groups[0];
  if (!selRows || !selRows.length) return null;

  const wMed = median(selRows.map((g) => g.w));
  const hMed = median(selRows.map((g) => g.h));
  let rowY0 = Infinity, rowY1 = -Infinity;
  for (const g of selRows) { if (g.y0 < rowY0) rowY0 = g.y0; if (g.y1 > rowY1) rowY1 = g.y1; }

  const allx = [];
  const wPlates = [];
  for (const g of selRows) for (const c of g.items) { allx.push(c.x0); wPlates.push(c.w); }
  if (!allx.length) return null;

  /* ── 第四步：估间距 ───────────────────────────────────────────────
   * 三个独立来路，取并集，交给后面的像素评分裁决：
   *
   *  (a) 横切一条扫描线，找连续墨迹段起点的差。
   *      最稳 —— 不受「浅色色块检测不到」影响，哪怕整行都漏检，
   *      扫描线上的涂色段还在。缺点是需要行内真的有连续段。
   *  (b) 色块宽 + 缝。直接由观测到的几何量凑出来，漏检时也能用。
   *  (c) estimatePitch 的最小二乘候选。能自动把漏检造成的 2 倍间距还原。
   */
  const yc = Math.trunc(rowY0 + 0.5 * (rowY1 - rowY0));
  const bandH = Math.max(2, 0.35 * hMed);
  const diffs = [];
  const scanT = 20 * 20;   // 扫描线用 thr=20：细的浅色描边在 24 就断了
  for (const t of [-1, 0, 1]) {
    const yp = Math.trunc(yc + t * bandH * 0.25);
    if (yp < 0 || yp >= H) continue;
    const spans = [];
    let i = 0;
    while (i < W) {
      let p = (yp * W + i) * 4;
      const r0 = data[p], g0 = data[p + 1], b0 = data[p + 2];
      let best = Infinity;
      for (const bg of bgs) {
        const dr = r0 - bg[0], dg = g0 - bg[1], db = b0 - bg[2];
        const d = dr * dr + dg * dg + db * db;
        if (d < best) best = d;
      }
      if (best > scanT) {
        const a = i;
        while (i < W) {
          const pp = (yp * W + i) * 4;
          const rr = data[pp], gg = data[pp + 1], bb = data[pp + 2];
          let bo = Infinity;
          for (const bg of bgs) {
            const dr = rr - bg[0], dg = gg - bg[1], db = bb - bg[2];
            const d = dr * dr + dg * dg + db * db;
            if (d < bo) bo = d;
          }
          if (bo <= scanT) break;
          i++;
        }
        if (i - a >= 0.5 * wMed) spans.push(a);
      } else {
        i++;
      }
    }
    for (let k = 1; k < spans.length; k++) {
      const d = spans[k] - spans[k - 1];
      if (d >= 0.9 * wMed) diffs.push(d);
    }
  }

  let runPitch = null;
  if (diffs.length) {
    const b = median(diffs);
    if (b > 0) {
      const kk = diffs.map((d) => nround(d / b));
      let okK = true;
      for (const k of kk) if (k < 1 || k > 6) okK = false;
      if (okK) {
        let sumD = 0, sumK = 0, good = 0;
        for (let i = 0; i < diffs.length; i++) {
          if (Math.abs(diffs[i] - kk[i] * b) <= 0.12 * b) {
            sumD += diffs[i]; sumK += kk[i]; good++;
          }
        }
        if (good >= 2 && sumK > 0) runPitch = sumD / sumK;
      }
    }
  }

  const wPlateMed = median(wPlates);
  const gut = [];
  for (const g of selRows) {
    const its = g.items.slice().sort((a, b) => a.x0 - b.x0);
    for (let i = 1; i < its.length; i++) {
      const a = its[i - 1], b = its[i];
      const gap = b.x0 - a.x1;
      const step = b.x0 - a.x0;
      const n = Math.max(1, Math.trunc(nround(step / (wPlateMed + Math.max(gap, 1)))));
      const c = step / n;
      if (Math.abs(c - (wPlateMed + gap)) < 0.2 * c) gut.push(c - (a.w + b.w) / 2);
    }
  }
  const pitchNat = gut.length ? (wPlateMed + median(gut)) : wPlateMed * 1.12;

  const base = [];
  if (runPitch) base.push(runPitch);
  base.push(pitchNat);
  for (const f of estimatePitch(allx)) {
    if (f[3] > 0.55 * wMed) base.push(f[3]);
  }
  if (!base.length) base.push(wPlateMed * 1.12);

  /* ── 第五步：(间距, 左边界) 精修 + 像素级评分 ────────────────────
   *
   * 判据：**对的间距，每个预测格位里都有涂色、每个格位之间的缝都是干净的**。
   * 间距偏小会把格位落进缝里 → 缝不干净；间距偏大就会跳过真条目 → 空档变多。
   *
   * 搜索空间与 Python 版一致（41 个刻度 × 每个观测位置作起点），
   * 但槽位探测已经是 O(1)，所以整体开销可以忽略。
   */
  const fine = [];
  for (const p0 of base) {
    for (let i = 0; i <= 40; i++) fine.push(p0 * (1 + (-0.05 + i * 0.0025)));
  }

  let pitch = wPlateMed * 1.12;
  let xLeft = allx[0];
  for (const x of allx) if (x < xLeft) xLeft = x;

  const coreY0 = Math.trunc(rowY0 + 0.15 * (rowY1 - rowY0));
  const coreY1 = Math.trunc(rowY0 + 0.85 * (rowY1 - rowY0));
  const gutY0 = Math.trunc(rowY0 + 0.25 * (rowY1 - rowY0));
  const gutY1 = Math.trunc(rowY0 + 0.75 * (rowY1 - rowY0));

  const scored = [];
  for (const p0 of fine) {
    // 硬可行性：间距必须容得下一个色块加一条缝。
    // 上界给得很宽 —— strip 版式里检测到的 plate 只是色块那一半
    //（r3：色块 41px，间距 101px），按色块宽卡死会漏掉正确答案。
    if (p0 < 0.92 * wMed || p0 > 6.0 * wMed) continue;
    for (const a0 of allx) {
      let maxResid = 0;
      const present = new Set();
      let lo = Infinity, hi = -Infinity;
      for (const x of allx) {
        const k = nround((x - a0) / p0);
        const resid = Math.abs(x - (a0 + k * p0));
        if (resid > maxResid) maxResid = resid;
        present.add(k);
        if (k < lo) lo = k;
        if (k > hi) hi = k;
      }
      if (maxResid > 0.16 * p0) continue;
      if (hi - lo + 1 > 60) continue;
      // 间距太小时会在每条缝里都造出假格位，结果是一长串空档；
      // 浅色色块造成的空档是短的，所以用比例而不是绝对值卡。
      if (1 - present.size / (hi - lo + 1) > 0.45) continue;

      let okN = 0, totN = 0;
      const gutPad = 0.15 * Math.max(1, p0 - wMed);
      for (let k = lo; k <= hi; k++) {
        const xs = a0 + k * p0;
        if (xs < 1 || xs + p0 > W - 1) continue;
        const cX0 = Math.max(0, Math.trunc(xs + 0.25 * wMed));
        const cX1 = Math.min(W, Math.trunc(xs + 0.75 * wMed));
        const gX0 = Math.max(0, Math.trunc(xs + wMed + gutPad));
        const gX1 = Math.min(W, Math.trunc(xs + p0 - gutPad));
        if (cX1 <= cX0 || coreY1 <= coreY0) continue;
        if (gX1 <= gX0 || gutY1 <= gutY0) continue;
        totN++;
        const cm = rectSum(inkS, W + 1, cX0, coreY0, cX1, coreY1) / ((cX1 - cX0) * (coreY1 - coreY0));
        if (cm <= 0.45) continue;
        const gm = rectSum(inkS, W + 1, gX0, gutY0, gX1, gutY1) / ((gX1 - gX0) * (gutY1 - gutY0));
        if (gm < 0.30) okN++;
      }
      if (totN >= 3) scored.push([-okN / totN, p0, a0]);
    }
  }

  if (scored.length) {
    // 次倍数间距（真间距的 1/2）在交错位置刚好落在涂色物上时也能拿满分。
    // 两个护栏：空档约束挡掉过大的间距；pitch >= w_plate 挡掉把一个色块
    // 劈成两半的小间距（r3 的 strip 色块 41px 落在 101px 间距里，
    // 47px 的间距会把它切开）。
    let bestS = Infinity;
    for (const s of scored) if (s[0] < bestS) bestS = s[0];
    const tied = scored.filter((s) => s[0] <= bestS + 0.02);
    tied.sort((a, b) => (a[1] - b[1]) || (b[2] - a[2]));
    pitch = tied[0][1];
    xLeft = tied[0][2];
  }

  /* ── 第六步：逐行再拟合 ─────────────────────────────────────────
   * 有些行只看得到格点的一部分，行内偏移可能跟全局不同。 */
  const rowFit = [];
  for (const g of selRows) {
    const xsR = g.items.map((c) => c.x0);
    let rp = pitch, rx = xLeft;
    if (xsR.length >= 3) {
      const ks = xsR.map((x) => nround((x - xLeft) / pitch));
      if (new Set(ks).size === ks.length) {
        const sol = lstsq2(ks, xsR);
        if (sol && sol[1] >= 0.92 * pitch && sol[1] <= 1.08 * pitch) {
          rp = sol[1]; rx = sol[0];
        }
      }
    }
    rowFit.push([rp, rx]);
  }

  // 列支撑：哪些列号在**别的行**真的出现过。
  // 水印文字会被 slotHasItem 误判成「有东西」，但它落在没有列支撑的位置，
  // 靠这一条挡掉「水印线把图例一路延伸到页面边缘」的幻影条目。
  const colSupport = new Set();
  for (let gi = 0; gi < selRows.length; gi++) {
    const [rp, rx] = rowFit[gi];
    for (const c of selRows[gi].items) colSupport.add(nround((c.x0 - rx) / rp));
  }

  /* ── 第七步：补齐格位、切出条目 ───────────────────────────────── */
  const pr = makeProbe(inkS, W, H, data,
    Math.max(0, Math.floor(rowY0)), Math.min(H, Math.ceil(rowY1)));

  const filledRows = [];
  for (let gi = 0; gi < selRows.length; gi++) {
    const g = selRows[gi];
    const [rp, rx] = rowFit[gi];
    const observed = new Map();
    for (const c of g.items) observed.set(nround((c.x0 - rx) / rp), c);
    const obsKeys = [...observed.keys()];
    if (!obsKeys.length) continue;
    const kminObs = Math.min(...obsKeys);
    const kmaxObs = Math.max(...obsKeys);

    // 检测到的 plate 覆盖条目的一部分还是全部，决定版式。
    // 按 plate 宽度占间距的比例区分：strip 版式的 plate 只有色块那一半。
    const layout = (wMed / Math.max(rp, 1e-6)) < 0.72 ? 'strip' : 'tile';

    const probe = (k) => {
      const x0 = rx + k * rp;
      if (!slotHasItem(pr, x0 + 2, g.y0, x0 + wMed - 2, g.y1)) return false;
      return (kminObs < k && k < kmaxObs) || colSupport.has(k);
    };

    let kmin = kminObs;
    while (kmin - 1 >= 0 && rx + (kmin - 1) * rp > 2) {
      const nk = kmin - 1;
      // 往行外扩只允许落在「别的行真的有这一列」的位置上
      if (!colSupport.has(nk)) break;
      if (!probe(nk)) break;
      kmin = nk;
    }
    let kmax = kmaxObs;
    while (rx + (kmax + 1) * rp + wMed < W - 2) {
      const nk = kmax + 1;
      if (!colSupport.has(nk)) break;
      if (!probe(nk)) break;
      kmax = nk;
    }

    const slots = [];
    for (let k = kmin; k <= kmax; k++) {
      if (observed.has(k)) {
        const c = observed.get(k);
        slots.push({ kind: 'obs', k, box: [c.x0, c.y0, c.x1, c.y1] });
      } else if (probe(k)) {
        // 重建出来的格位：位置由格点算出，尺寸取行内中位数。
        // 近白色色块（白底白块）本来就检测不到，只能这样补。
        const x0 = Math.round(rx + k * rp);
        slots.push({
          kind: 'syn', k,
          box: [x0, Math.round(g.y0), Math.round(x0 + wMed), Math.round(g.y1)],
        });
      }
    }
    filledRows.push({
      y0: g.y0, y1: g.y1, slots, pitch: rp, xLeft: rx,
      w: wMed, h: hMed, layout, itemW: rp,
    });
  }
  if (!filledRows.length) return null;

  // 被图片边缘切掉的第一条：r2 左边缘有个被切掉一半的黄色色块，
  // 因为宽度不够 10px 检测不到，但图例里确实有它，少算一个就对不上真值。
  const extra = [];
  const edgeSeen = new Set();
  for (let gi = 0; gi < selRows.length; gi++) {
    const g = selRows[gi];
    const [rp, rx] = rowFit[gi];
    if (!g.items.length) continue;
    let left = g.items[0];
    for (const c of g.items) if (c.x0 < left.x0) left = c;
    if (left.x0 <= 3) continue;
    // 只有「图片边缘到第一个色块的距离小于一个间距」才可能是被切掉的残片
    if (left.x0 >= rp) continue;
    const gx0 = 0;
    const gx1 = nround(left.x0) - 2;
    if (gx1 - gx0 < 4) continue;
    const key = `${g.y0}|${g.y1}|${gx0}|${gx1}`;
    if (edgeSeen.has(key)) continue;
    if (slotHasItem(pr, gx0, g.y0, gx1, g.y1)) {
      edgeSeen.add(key);
      let kminRow = Infinity;
      for (const c of g.items) {
        const kk = nround((c.x0 - rx) / rp);
        if (kk < kminRow) kminRow = kk;
      }
      extra.push({
        k: kminRow - 1,
        box: [gx0, Math.round(g.y0), gx1, Math.round(g.y1)],
        rowY0: g.y0, rowY1: g.y1,
      });
    }
  }

  /* ── 第八步：读印刷色 ───────────────────────────────────────────── */
  const lay0 = filledRows[0].layout;
  const iw0 = filledRows[0].itemW;

  const items = [];
  for (const r of filledRows) {
    const iw = r.layout === 'strip' ? r.itemW : r.w;
    for (const s of r.slots) {
      items.push({
        box: s.box, layout: r.layout, itemW: iw,
        slotX0: r.xLeft + s.k * r.pitch, clipped: false,
      });
    }
  }
  for (const e of extra) {
    items.push({
      box: e.box, layout: lay0, itemW: iw0, slotX0: e.box[0], clipped: true,
    });
  }
  if (!items.length) return null;

  const mapX = (v) => (sx === 1 ? v : Math.round(v * sx));
  const mapY = (v) => (sy === 1 ? v : Math.round(v * sy));
  const outItems = items.map((it) => {
    const sw = swatchRegion(data, W, H, it);
    const rgb = medianRgb(data, W, H, sw[0], sw[1], sw[2], sw[3]);
    return {
      box: [mapX(it.box[0]), mapY(it.box[1]), mapX(it.box[2]), mapY(it.box[3])],
      swatchBox: [mapX(sw[0]), mapY(sw[1]), mapX(sw[2]), mapY(sw[3])],
      printedRgb: rgb.map((v) => Math.round(v * 10) / 10),
      // 数量不在这里读：它是另一套 OCR 的活，读错了反而误导用户
      count: null,
      layout: it.layout,
      slotX0: mapX(it.slotX0),
      clipped: !!it.clipped,
    };
  });

  // 阅读顺序：先按行（20px 一档，跨行的共同基线不会把一行拆开），再从左到右
  outItems.sort((a, b) => {
    const ra = nround((a.box[1] + a.box[3]) / 2 / 20);
    const rb = nround((b.box[1] + b.box[3]) / 2 / 20);
    return (ra - rb) || (a.box[0] - b.box[0]);
  });

  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const it of outItems) {
    if (it.box[0] < bx0) bx0 = it.box[0];
    if (it.box[1] < by0) by0 = it.box[1];
    if (it.box[2] > bx1) bx1 = it.box[2];
    if (it.box[3] > by1) by1 = it.box[3];
  }

  const res = {
    bbox: [bx0, by0, bx1, by1],
    items: outItems,
    layout: lay0,
    pitch: sx === 1 ? pitch : pitch * sx,
    plateW: sx === 1 ? wMed : wMed * sx,
    plateH: sy === 1 ? hMed : hMed * sy,
  };
  if (dbg) {
    dbg.rowsKept = selRows.length;
    dbg.rowFit = rowFit.map(([p, x]) => [Math.round(p * 1000) / 1000, Math.round(x * 1000) / 1000]);
    dbg.wMed = Math.round(wMed * 1000) / 1000;
    dbg.hMed = Math.round(hMed * 1000) / 1000;
    dbg.ms = Math.round(now() - t0);
    res.debug = dbg;
  }
  return res;
}
