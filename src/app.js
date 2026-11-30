/**
 * app.js —— 交互层
 */

import { PALETTES } from './palette.js';
import {
  buildPalette,
  rasterize,
  generateWithColorLimit,
  summarize,
  DEFAULT_ADJUST,
} from './engine.js';
import { drawPattern, exportSheet, makeGeom } from './render.js';

/* ─────────── 元素 ─────────── */
const $ = (id) => document.getElementById(id);

const els = {
  fileInput: $('fileInput'),
  dropzone: $('dropzone'),
  sampleBtn: $('sampleBtn'),
  thumbRow: $('thumbRow'),
  thumb: $('thumb'),
  imgName: $('imgName'),
  imgSize: $('imgSize'),
  clearBtn: $('clearBtn'),

  paletteSel: $('paletteSel'),
  widthRange: $('widthRange'),
  widthNum: $('widthNum'),
  lockAspect: $('lockAspect'),
  heightBlock: $('heightBlock'),
  heightRange: $('heightRange'),
  heightNum: $('heightNum'),
  colorRange: $('colorRange'),
  colorNum: $('colorNum'),
  colorHint: $('colorHint'),
  widthPresets: $('widthPresets'),
  widthWarn: $('widthWarn'),
  heightWarn: $('heightWarn'),
  sortSeg: $('sortSeg'),

  brightness: $('brightness'),
  brightnessVal: $('brightnessVal'),
  contrast: $('contrast'),
  contrastVal: $('contrastVal'),
  saturation: $('saturation'),
  saturationVal: $('saturationVal'),
  dither: $('dither'),
  dropWhite: $('dropWhite'),
  resetAdjBtn: $('resetAdjBtn'),

  stage: $('stage'),
  canvasHolder: $('canvasHolder'),
  stageEmpty: $('stageEmpty'),
  canvasWrap: $('canvasWrap'),
  viewSeg: $('viewSeg'),
  zoomRange: $('zoomRange'),
  zoomIn: $('zoomIn'),
  zoomOut: $('zoomOut'),
  zoomLabel: $('zoomLabel'),
  zoomFit: $('zoomFit'),
  zoomFull: $('zoomFull'),

  totalBeads: $('totalBeads'),
  totalColors: $('totalColors'),
  gridSize: $('gridSize'),
  legend: $('legend'),
  legendSub: $('legendSub'),
  mergeBar: $('mergeBar'),
  mergeCount: $('mergeCount'),
  mergeClear: $('mergeClear'),
  mergeBtn: $('mergeBtn'),
  recolorBtn: $('recolorBtn'),
  pickerOverlay: $('pickerOverlay'),
  pickerTitle: $('pickerTitle'),
  pickerHint: $('pickerHint'),
  pickerSearch: $('pickerSearch'),
  pickerGrid: $('pickerGrid'),
  pickerClose: $('pickerClose'),
  pickerCancel: $('pickerCancel'),

  savePng: $('savePng'),
  undoBtn: $('undoBtn'),
  redoBtn: $('redoBtn'),

  sheetOverlay: $('sheetOverlay'),
  sheetImg: $('sheetImg'),
  sheetDownload: $('sheetDownload'),
  sheetClose: $('sheetClose'),
  sheetClose2: $('sheetClose2'),

  helpOverlay: $('helpOverlay'),
  helpBtn: $('helpBtn'),
  helpClose: $('helpClose'),
  helpClose2: $('helpClose2'),

  toast: $('toast'),
};

/* ─────────── 状态 ─────────── */
const state = {
  img: null,
  imageData: null,
  pattern: null,
  palette: null,
  view: 'chart',
  grid: true,
  codes: true,
  ruler: false,
  zoom: 1,
  autoFit: true,
  renderedCell: 0,
  aspect: 0,
  legendSort: 'count',
  selected: new Set(),
  undoStack: [],
  redoStack: [],
  mergeCandidates: [],
  busy: false,
};

/* ─────────── 工具 ─────────── */
let toastTimer = null;
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  requestAnimationFrame(() => els.toast.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.remove('show');
    setTimeout(() => (els.toast.hidden = true), 220);
  }, 1900);
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function currentAdjust() {
  return {
    brightness: Number(els.brightness.value),
    contrast: Number(els.contrast.value),
    saturation: Number(els.saturation.value),
  };
}

/* ─────────── 调色板 ─────────── */
let paletteCache = new Map();

function getPalette(id) {
  if (!paletteCache.has(id)) {
    const def = PALETTES[id] || PALETTES.mard221;
    paletteCache.set(id, buildPalette(def.colors));
  }
  return paletteCache.get(id);
}

function paletteLabel() {
  const def = PALETTES[els.paletteSel.value] || PALETTES.mard221;
  return def.label.replace('（推荐）', '').replace('（完整版）', '');
}

/* ─────────── 图片载入 ─────────── */
function loadImageFile(file) {
  if (!file) return;
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name)) {
    toast('这个文件不是图片哦');
    return;
  }

  // 用 dataURL 而不是 objectURL：objectURL 一旦 revoke，
  // 缩略图（以及后续可能的导出）就会变成破图。
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => setImage(img, file.name);
    img.onerror = () => toast('图片读取失败，换一张试试');
    img.src = reader.result;
  };
  reader.onerror = () => toast('图片读取失败，换一张试试');
  reader.readAsDataURL(file);
}

function setImage(img, name) {
  state.img = img;
  try {
    state.imageData = rasterize(img);
  } catch (err) {
    console.error(err);
    toast('这张图片解码失败，试试 JPG 或 PNG');
    return;
  }

  els.thumb.src = img.src;
  els.imgName.textContent = name || '图片';
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  els.imgSize.textContent = `${iw} × ${ih} px`;
  els.thumbRow.hidden = false;

  // 记录原始比例
  state.aspect = iw / ih;

  // 锁定比例时按原图重算高度
  syncHeightFromAspect();
  regenerate();
}

function clearImage() {
  state.img = null;
  state.imageData = null;
  state.pattern = null;
  state.selected.clear();
  state.undoStack = [];
  state.redoStack = [];
  syncUndoButtons();
  els.fileInput.value = '';
  els.thumbRow.hidden = true;
  els.stageEmpty.hidden = false;
  els.savePng.disabled = true;
  els.totalBeads.textContent = '—';
  els.totalColors.textContent = '—';
  els.gridSize.textContent = '—';
  els.legend.innerHTML = '<p class="legend-empty">还没有图纸</p>';
  els.legendSub.textContent = '';
  els.mergeBar.hidden = true;
  const ctx = els.stage.getContext('2d');
  ctx.clearRect(0, 0, els.stage.width, els.stage.height);
}

/* ─────────── 示例图 ─────────── */
function buildSampleImage() {
  // 画一只像素风小猫，保证“没有图片”时也能立刻体验
  const S = 22;
  const cv = document.createElement('canvas');
  cv.width = S * 12;
  cv.height = S * 12;
  const c = cv.getContext('2d');

  c.fillStyle = '#FFF6E3';
  c.fillRect(0, 0, cv.width, cv.height);

  const px = (x, y, w, h, color) => {
    c.fillStyle = color;
    c.fillRect(x * S, y * S, w * S, h * S);
  };

  // 耳朵
  px(2, 1, 2, 2, '#F6A54A');
  px(8, 1, 2, 2, '#F6A54A');
  // 头
  px(2, 3, 8, 6, '#FBBE6E');
  // 条纹
  px(4, 3, 1, 2, '#E8913C');
  px(7, 3, 1, 2, '#E8913C');
  // 眼睛
  px(4, 5, 1, 1, '#3A2E39');
  px(7, 5, 1, 1, '#3A2E39');
  // 鼻子
  px(5, 6, 2, 1, '#F4587E');
  // 腮红
  px(3, 6, 1, 1, '#FFC2CF');
  px(8, 6, 1, 1, '#FFC2CF');
  // 身体
  px(3, 9, 6, 2, '#FBBE6E');
  px(4, 11, 4, 1, '#E8913C');

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.src = cv.toDataURL('image/png');
  });
}

async function useSample() {
  const img = await buildSampleImage();
  const name = '示例：像素小猫';
  setImage(img, name);
  toast('已载入示例图');
}

/* ─────────── 尺寸同步 ─────────── */
function syncHeightFromAspect() {
  if (!state.aspect) return;
  const cols = Number(els.widthRange.value);
  const rows = clamp(Math.round(cols / state.aspect), 8, 120);
  els.heightRange.value = String(rows);
  els.heightNum.value = String(rows);
}

function currentSize() {
  const cols = Number(els.widthRange.value);
  const rows = els.lockAspect.checked
    ? state.aspect
      ? clamp(Math.round(cols / state.aspect), 8, 120)
      : Number(els.heightRange.value)
    : Number(els.heightRange.value);
  return { cols, rows };
}

/* ─────────── 刻度对齐 ─────────── */
/**
 * 把刻度文字摆到滑块 thumb 的真实位置上。
 * 滑块轨道本身留了 13px 的内边距（thumb 半径），所以不能简单按 0~100% 算，
 * 否则中间刻度会偏，看起来就像「120 的中间是 32」。
 */
/* ─────────── 刻度 ─────────── */
/**
 * 刻度完全由 CSS 决定，不需要 JS 布局：
 * 中间刻度绝对定位在 50% 并 translateX(-50%)，首尾贴边。
 * 关键是放「真正的中点值」——宽度 8–120 的中点是 64，颜色 2–64 的中点是 33。
 * 之前中间放 32（横向三等分）和滑块的线性映射对不上，看着就像没对齐。
 */

/* ─────────── 底板规格提醒 ─────────── */
// 常见拼豆底板：小板 52 格、大板 104 格
const BOARD_SMALL = 52;
const BOARD_LARGE = 104;

function boardWarnText(n, unit) {
  if (n <= BOARD_LARGE) return '';
  const large = Math.ceil(n / BOARD_LARGE);
  const small = Math.ceil(n / BOARD_SMALL);
  return `超过大板 ${BOARD_LARGE} 格，要 ${large} 块大板拼（或用 ${small} 块小板）。`;
}

function checkBoardWarn() {
  const cols = Number(els.widthRange.value);
  const rows = Number(els.heightRange.value);

  const wWarn = boardWarnText(cols);
  els.widthWarn.hidden = !wWarn;
  els.widthWarn.textContent = wWarn ? `⚠️ 宽度 ${cols} 列，${wWarn}` : '';

  const hWarn = boardWarnText(rows);
  els.heightWarn.hidden = !hWarn;
  els.heightWarn.textContent = hWarn ? `⚠️ 高度 ${rows} 行，${hWarn}` : '';

  // 快捷按钮高亮
  [...els.widthPresets.querySelectorAll('.preset')].forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.cols) === cols);
  });
}

/* ─────────── 生成 ─────────── */
let rafPending = null;
let heavyTimer = null;
let dragging = false;

/**
 * 拖动滑块时只做轻量更新，停止后才跑完整的重算 + 重绘。
 *
 * 之前每动一下都同步跑「降采样 + 逐格取色 + 重画画布」，
 * 32 列还行，120 列（14400 格）时单帧要几十毫秒，
 * 手指拖着就一顿一顿的。现在拖动期间只更新数字，
 * 松手后 120ms 再算。
 */
function scheduleRegenerate(immediate = false) {
  if (rafPending) cancelAnimationFrame(rafPending);
  if (heavyTimer) clearTimeout(heavyTimer);

  if (immediate || !dragging) {
    rafPending = requestAnimationFrame(() => {
      rafPending = null;
      regenerate();
    });
    return;
  }

  // 拖动中：先给个廉价反馈（只改数字），真正的计算推迟到松手
  heavyTimer = setTimeout(() => {
    rafPending = requestAnimationFrame(() => {
      rafPending = null;
      regenerate();
    });
  }, 130);
}

function regenerate() {
  if (!state.imageData) return;

  const { cols, rows } = currentSize();
  const palette = getPalette(els.paletteSel.value);

  const t0 = performance.now();
  let pattern = generateWithColorLimit({
    imageData: state.imageData,
    cols,
    rows,
    palette,
    adjust: currentAdjust(),
    dither: els.dither.checked,
    dropWhite: els.dropWhite.checked,
    maxColors: Number(els.colorRange.value),
  });
  const ms = Math.round(performance.now() - t0);
  state.lastMs = ms;

  // 注意：颜色数量是「上限」，不是「必须用满」。
  // 图片本身用不到这么多色时，实际色数可以更少（比如设 18 只用了 7 色），
  // 所以绝不能去改滑块上的数字——那会让人误以为设置被覆盖了。

  state.palette = palette;
  // 重新生成会得到全新的图案，之前的撤销历史不再适用
  state.undoStack = [];
  state.redoStack = [];
  syncUndoButtons();

  els.stageEmpty.hidden = true;
  els.savePng.disabled = false;

  applyPattern(pattern);

  // 出图后自动适应宽度，保证一上来就能看到全图范围
  requestAnimationFrame(() => {
    if (state.autoFit) zoomToFitWidth();
  });
}

/**
 * 更新颜色数量下方的说明。
 * 明确告诉用户「上限」和「实际」的关系，而不是让两个数字看起来矛盾。
 */
function updateColorHint(pattern, limit) {
  const actual = pattern.usedColors.length;
  if (!els.colorHint) return;

  if (actual < limit) {
    els.colorHint.textContent = `这张图只用到 ${actual} 色（上限 ${limit} 色，够用即可）。`;
    els.colorHint.hidden = false;
  } else if (actual === limit && limit > 2) {
    els.colorHint.textContent = `已用满 ${limit} 色上限，调大可以更还原。`;
    els.colorHint.hidden = false;
  } else {
    els.colorHint.hidden = true;
  }
}

/**
 * 画布渲染策略：固定基准分辨率 + CSS transform 缩放。
 *
 * 之前的两代做法都有问题：
 *   a) 按缩放级别重算画布像素 → zoom 大时 104列*dpr3 要 1.5 亿像素，
 *      超过 iPhone canvas 上限，分配失败，图和色号全没了；
 *   b) 只画基准尺寸再 CSS 放大 → 基准格子太小，色号根本没画上去，
 *      放大后只是把小方块放大，看不到色号。
 *
 * 现在：基准格子固定足够大（能容纳色号），整张图按这个分辨率渲染一次，
 * 缩放只做 CSS transform。像素量恒定，放大缩小时不重新分配。
 */

// 基准格子尺寸（逻辑像素）。18px 能让色号以 ~11px 字号清晰绘制，
// 这是预览时「放大就能看清色号」的前提。
const BASE_CELL = 18;

// 画布总像素上限（iOS Safari 约 1670 万，留足余量给其他图层）
const MAX_CANVAS_PIXELS = 12e6;

function paint() {
  if (!state.pattern) return;

  const { cols, rows } = state.pattern;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  // 先用基准格子算尺寸，再看像素量是否超标；
  // 超标就等比缩小基准格子（而不是砍内容），保持整张图完整。
  let cell = BASE_CELL;
  let bw = makeGeom(cols, rows, cell, { ruler: state.ruler }).width;
  let bh = makeGeom(cols, rows, cell, { ruler: state.ruler }).height;

  const budget = MAX_CANVAS_PIXELS / (dpr * dpr);
  if (bw * bh > budget) {
    const k = Math.sqrt(budget / (bw * bh));
    cell = Math.max(6, cell * k);
    bw = Math.round(cols * cell + (state.ruler ? 20 : 0));
    bh = Math.round(rows * cell + (state.ruler ? 20 : 0));
  }

  const cv = els.stage;
  cv.width = Math.round(bw * dpr);
  cv.height = Math.round(bh * dpr);
  cv.style.width = bw + 'px';
  cv.style.height = bh + 'px';

  const ctx = cv.getContext('2d');
  drawPattern(ctx, state.pattern, state.palette, {
    cell,
    view: state.view,
    grid: state.grid,
    codes: state.codes,
    ruler: state.ruler,
    dpr,
    background: '#ffffff',
    border: 2,
  });

  state.renderedCell = cell;
  applyZoom();
}

/**
 * 把缩放应用到画布显示上（纯 CSS transform，不重绘）。
 *
 * 用外层 wrapper 的宽高来「占位」，这样 transform 缩放后
 * 滚动条范围才是正确的——单纯 scale 元素不会改变它在布局中占的空间。
 */
function applyZoom() {
  const cv = els.stage;
  if (!cv.width) return;

  const scale = state.zoom;
  const w = parseFloat(cv.style.width) || cv.width;
  const h = parseFloat(cv.style.height) || cv.height;

  cv.style.transform = scale === 1 ? 'none' : `scale(${scale})`;
  cv.style.transformOrigin = '0 0';

  // 用 wrapper 撑出缩放后的实际占位，保证容器能滚到右下角
  const holder = els.canvasHolder;
  if (holder) {
    holder.style.width = Math.round(w * scale) + 'px';
    holder.style.height = Math.round(h * scale) + 'px';
  }
}

/* ─────────── 图例 ─────────── */
/** 按色号自然排序：先比字母前缀，再比数字（A2 在 A10 前面） */
function compareCode(a, b) {
  const pa = /^([A-Za-z]+)(\d+)$/.exec(a.code);
  const pb = /^([A-Za-z]+)(\d+)$/.exec(b.code);
  if (!pa || !pb) return a.code.localeCompare(b.code);
  if (pa[1] !== pb[1]) return pa[1].localeCompare(pb[1]);
  return Number(pa[2]) - Number(pb[2]);
}

/**
 * 按当前选择的顺序返回用色清单。
 * 图例、导出长图、导出 CSV 都必须走这里，
 * 否则会出现「界面按色号排、导出却按数量排」的不一致。
 */
function sortedColors(pattern) {
  const list = [...pattern.usedColors];
  if (state.legendSort === 'code') list.sort(compareCode);
  return list;
}

function renderLegend(pattern) {
  const used = pattern.usedColors;
  els.legendSub.textContent = used.length ? `　共 ${used.length} 色 / ${pattern.total} 颗` : '';

  if (!used.length) {
    els.legend.innerHTML = '<p class="legend-empty">这张图没有匹配到豆子</p>';
    return;
  }

  const list = sortedColors(pattern);

  // 清掉已经不存在的选中项（合并后原色号可能消失）
  const alive = new Set(used.map((c) => c.index));
  for (const idx of [...state.selected]) {
    if (!alive.has(idx)) state.selected.delete(idx);
  }

  const frag = document.createDocumentFragment();
  for (const c of list) {
    const div = document.createElement('div');
    div.className = 'legend-item';
    div.dataset.index = String(c.index);
    if (state.selected.has(c.index)) div.classList.add('selected');

    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = c.hex;

    const code = document.createElement('span');
    code.className = 'code';
    code.textContent = c.code;

    const cnt = document.createElement('span');
    cnt.className = 'count';
    cnt.textContent = `${c.count}`;

    div.append(sw, code, cnt);
    frag.appendChild(div);
  }
  els.legend.replaceChildren(frag);
  syncMergeBar();
}

/* ─────────── 选色 / 合并 / 换色 ─────────── */

function syncMergeBar() {
  const n = state.selected.size;
  els.mergeBar.hidden = n === 0;
  els.mergeCount.textContent = String(n);
  // 合并至少要 2 色；换色 1 色即可
  els.mergeBtn.disabled = n < 2;
  els.recolorBtn.disabled = n < 1;

  const merged = state.selected.size;
  els.mergeBtn.textContent = merged >= 2 ? `合并成 1 色` : '合并';
}

/** 切换某个色号的选中状态 */
function toggleSelect(idx) {
  if (state.selected.has(idx)) state.selected.delete(idx);
  else state.selected.add(idx);

  const el = els.legend.querySelector(`.legend-item[data-index="${idx}"]`);
  if (el) el.classList.toggle('selected', state.selected.has(idx));
  syncMergeBar();
}

function clearSelection() {
  state.selected.clear();
  els.legend.querySelectorAll('.legend-item.selected').forEach((el) => el.classList.remove('selected'));
  syncMergeBar();
}

/**
 * 合并：让用户在「整个色卡」里指定并成哪一个颜色。
 *
 * 不只限于选中的那几个——用户可能想把 A/B/C 三色并成一个色卡里
 * 本来没出现过的 D，这在调配备货时很常见。
 */
function mergeSelected() {
  if (!state.pattern || state.selected.size < 2) return;

  const used = state.pattern.usedColors;
  const picked = used.filter((c) => state.selected.has(c.index));
  if (picked.length < 2) return;

  openMergePicker(picked);
}

/**
 * 合并目标选择层：全部色卡可选，并优先展示当前选中的几个作为快捷项。
 */
function openMergePicker(picked) {
  state.mergeCandidates = picked;
  state.pickerMode = 'merge';

  els.pickerTitle.textContent = '合并成哪一个？';
  els.pickerHint.textContent = `选中的 ${picked.length} 个颜色会全部变成你点的那个，可以选色卡里的任意色号。`;

  els.pickerSearch.hidden = false;
  els.pickerSearch.value = '';
  els.pickerSearch.placeholder = '搜索色号，如 A18';
  renderMergeGrid('');
  els.pickerOverlay.hidden = false;
  requestAnimationFrame(() => els.pickerSearch.focus());
}

/**
 * 渲染合并候选：顶部先放选中的几个（带颗数，方便直接点），
 * 下面接色卡全部颜色。
 */
function renderMergeGrid(filter) {
  const kw = filter.trim().toUpperCase();
  const frag = document.createDocumentFragment();
  let shown = 0;

  const makeItem = (c, isPicked) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'picker-swatch' + (isPicked ? ' merge-candidate' : '');
    btn.dataset.index = String(c.index);

    const chip = document.createElement('span');
    chip.className = 'chip-color';
    chip.style.background = c.hex;

    const label = document.createElement('span');
    label.className = 'chip-code';
    label.textContent = c.code;

    btn.append(chip, label);

    if (isPicked) {
      const cnt = document.createElement('span');
      cnt.className = 'chip-count';
      cnt.textContent = `${c.count} 颗`;
      btn.append(cnt);
    }
    return btn;
  };

  // 1) 选中的几个置顶
  if (!kw) {
    const pickedSet = new Set(state.mergeCandidates.map((c) => c.index));
    for (const c of state.mergeCandidates) {
      frag.appendChild(makeItem(c, true));
      shown++;
    }
    // 分隔条
    if (state.mergeCandidates.length) {
      const sep = document.createElement('div');
      sep.className = 'picker-sep';
      sep.textContent = '或选色卡里的其他颜色';
      frag.appendChild(sep);
    }
    // 2) 其余色卡颜色
    for (let i = 0; i < state.palette.length; i++) {
      if (pickedSet.has(i)) continue;
      const c = state.palette[i];
      frag.appendChild(makeItem(c, false));
      shown++;
    }
  } else {
    // 搜索时只按色号过滤整张色卡
    for (let i = 0; i < state.palette.length; i++) {
      const c = state.palette[i];
      if (!c.code.toUpperCase().includes(kw)) continue;
      frag.appendChild(makeItem(c, false));
      shown++;
    }
  }

  if (!shown) {
    const p = document.createElement('p');
    p.className = 'picker-empty';
    p.textContent = '没找到这个色号';
    frag.appendChild(p);
  }

  els.pickerGrid.replaceChildren(frag);
}

/**
 * 把选中的颜色全部换成指定色号。
 */
function recolorSelected(newIndex) {
  if (!state.pattern || !state.selected.size) return;
  const from = [...state.selected];
  const pal = state.palette[newIndex];
  remapIndexes(from, newIndex, `已换成 ${pal.code}`);
}

/**
 * 把网格里所有 from 索引改成 to 索引，然后刷新全部视图。
 */
function remapIndexes(fromList, toIndex, okMessage) {
  const pattern = state.pattern;
  const fromSet = new Set(fromList);
  if (fromSet.has(toIndex) && fromSet.size === 1) return; // 没变化

  const grid = new Int16Array(pattern.grid);
  let changed = 0;
  for (let i = 0; i < grid.length; i++) {
    const v = grid[i];
    if (v >= 0 && fromSet.has(v) && v !== toIndex) {
      grid[i] = toIndex;
      changed++;
    }
  }
  if (!changed) return;

  // 用调色板重新汇总，保持数据结构一致
  const next = summarize(grid, pattern.cols, pattern.rows, state.palette);
  // record=true：先压撤销栈再应用
  applyPattern(next, { record: true });

  clearSelection();
  toast(okMessage);
}

/* ─────────── 撤销 / 重做 ─────────── */
const UNDO_LIMIT = 30;

/**
 * 把当前图案压入撤销栈，并清空重做栈（新操作产生后旧的未来分支作废）。
 * 只存 grid 副本——它是唯一会变的状态，调色板与尺寸不变。
 */
function pushUndo() {
  if (!state.pattern) return;
  state.undoStack.push({
    grid: new Int16Array(state.pattern.grid),
    cols: state.pattern.cols,
    rows: state.pattern.rows,
  });
  if (state.undoStack.length > UNDO_LIMIT) state.undoStack.shift();
  state.redoStack = [];
  syncUndoButtons();
}

function undo() {
  const prev = state.undoStack.pop();
  if (!prev || !state.pattern) return;

  // 当前位置压入重做栈
  state.redoStack.push({
    grid: new Int16Array(state.pattern.grid),
    cols: state.pattern.cols,
    rows: state.pattern.rows,
  });

  const restored = summarize(prev.grid, prev.cols, prev.rows, state.palette);
  clearSelection();
  applyPattern(restored, { record: false });
  syncUndoButtons();
  toast('已撤销');
}

function redo() {
  const next = state.redoStack.pop();
  if (!next || !state.pattern) return;

  state.undoStack.push({
    grid: new Int16Array(state.pattern.grid),
    cols: state.pattern.cols,
    rows: state.pattern.rows,
  });

  const restored = summarize(next.grid, next.cols, next.rows, state.palette);
  clearSelection();
  applyPattern(restored, { record: false });
  syncUndoButtons();
  toast('已重做');
}

function syncUndoButtons() {
  if (els.undoBtn) els.undoBtn.disabled = state.undoStack.length === 0;
  if (els.redoBtn) els.redoBtn.disabled = state.redoStack.length === 0;
}

/**
 * 应用一份新的图案到所有视图。
 * record=true 时先压撤销栈。
 */
function applyPattern(pattern, opts = {}) {
  const { record = false } = opts;
  if (record) pushUndo();

  state.pattern = pattern;

  els.totalBeads.textContent = pattern.total.toLocaleString();
  els.totalColors.textContent = String(pattern.usedColors.length);
  els.gridSize.textContent = `${pattern.cols}×${pattern.rows}`;
  updateColorHint(pattern, Number(els.colorRange.value));

  renderLegend(pattern);
  paint();
}

/* ─────────── 事件：上传 ─────────── */
els.fileInput.addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0];
  loadImageFile(f);
});

// 拖拽
['dragenter', 'dragover'].forEach((ev) =>
  els.dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    els.dropzone.classList.add('drag');
  })
);
['dragleave', 'drop'].forEach((ev) =>
  els.dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    els.dropzone.classList.remove('drag');
  })
);
els.dropzone.addEventListener('drop', (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (f) loadImageFile(f);
});

els.sampleBtn.addEventListener('click', () => useSample());
els.clearBtn.addEventListener('click', () => clearImage());

/* ─────────── 事件：设置 ─────────── */
els.widthRange.addEventListener('input', () => {
  dragging = true;
  els.widthNum.value = els.widthRange.value;
  if (els.lockAspect.checked) syncHeightFromAspect();
  checkBoardWarn();
  scheduleRegenerate();
});

els.heightRange.addEventListener('input', () => {
  dragging = true;
  els.heightNum.value = els.heightRange.value;
  checkBoardWarn();
  scheduleRegenerate();
});

// 松手后立刻补一次完整计算，不用等防抖计时器
['change', 'pointerup', 'touchend'].forEach((ev) => {
  els.widthRange.addEventListener(ev, () => {
    dragging = false;
    scheduleRegenerate(true);
  });
  els.heightRange.addEventListener(ev, () => {
    dragging = false;
    scheduleRegenerate(true);
  });
});

els.lockAspect.addEventListener('change', () => {
  els.heightBlock.hidden = els.lockAspect.checked;
  if (els.lockAspect.checked) syncHeightFromAspect();
  checkBoardWarn();
  scheduleRegenerate();
});

els.paletteSel.addEventListener('change', () => scheduleRegenerate());

/* ─────────── 数字输入框 ↔ 滑块 双向绑定 ─────────── */
/**
 * 把滑块和一个数字输入框绑在一起。
 *
 * 滑块拖动时即时写回输入框；输入框键入时按范围修正后再写回滑块。
 * 输入过程中（还没按回车/失焦）只要数值合法就实时出图，
 * 这样既能精确输入数字，也保留了拖动的手感。
 */
function bindNumber(rangeEl, numEl, { onChange, min, max }) {
  const lo = min ?? Number(rangeEl.min);
  const hi = max ?? Number(rangeEl.max);

  const clampV = (v) => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return null;
    return Math.max(lo, Math.min(hi, n));
  };

  // 输入框 → 滑块
  numEl.addEventListener('input', () => {
    const raw = numEl.value.trim();

    // 空着或不是数字：不打断用户输入，只在视觉上标红
    if (raw === '' || !/^\d+$/.test(raw)) {
      numEl.classList.toggle('invalid', raw !== '');
      return;
    }

    const n = Number(raw);
    const outOfRange = n < lo || n > hi;
    numEl.classList.toggle('invalid', outOfRange);

    // 超范围时不强行改写用户正在输入的内容，等失焦/回车再修正
    if (outOfRange) return;

    rangeEl.value = String(n);
    onChange(n);
  });

  // 失焦或回车时把非法值修正回合法范围
  const commit = () => {
    const n = clampV(numEl.value);
    const final = n === null ? Number(rangeEl.value) : n;
    numEl.value = String(final);
    numEl.classList.remove('invalid');
    rangeEl.value = String(final);
    onChange(final, true);
  };
  numEl.addEventListener('blur', commit);
  numEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      numEl.blur();
    }
  });

  return { clampV };
}

// 宽度
bindNumber(els.widthRange, els.widthNum, {
  onChange: (n, commit) => {
    if (els.lockAspect.checked) syncHeightFromAspect();
    checkBoardWarn();
    scheduleRegenerate(!!commit);
  },
});

// 高度
bindNumber(els.heightRange, els.heightNum, {
  onChange: (n, commit) => {
    checkBoardWarn();
    scheduleRegenerate(!!commit);
  },
});

// 颜色上限
bindNumber(els.colorRange, els.colorNum, {
  onChange: (n, commit) => {
    scheduleRegenerate(!!commit);
  },
});

// 底板快捷按钮
els.widthPresets.addEventListener('click', (e) => {
  const btn = e.target.closest('.preset');
  if (!btn) return;
  const v = Number(btn.dataset.cols);
  els.widthRange.value = String(v);
  els.widthNum.value = String(v);
  if (els.lockAspect.checked) syncHeightFromAspect();
  checkBoardWarn();
  scheduleRegenerate(true);
});

// 颜色清单排序
els.sortSeg.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-sort]');
  if (!btn) return;
  state.legendSort = btn.dataset.sort;
  [...els.sortSeg.children].forEach((b) => b.classList.toggle('on', b === btn));
  if (state.pattern) renderLegend(state.pattern);
});

/* ─────────── 事件：选色 / 合并 / 换色 ─────────── */
els.legend.addEventListener('click', (e) => {
  const item = e.target.closest('.legend-item');
  if (!item || item.dataset.index === undefined) return;
  toggleSelect(Number(item.dataset.index));
});

els.mergeClear.addEventListener('click', clearSelection);
els.mergeBtn.addEventListener('click', mergeSelected);
els.recolorBtn.addEventListener('click', openPicker);
els.undoBtn.addEventListener('click', undo);
els.redoBtn.addEventListener('click', redo);

/* 调色板弹层 */
function openPicker() {
  if (!state.palette || !state.selected.size) return;

  state.pickerMode = 'recolor';
  els.pickerSearch.hidden = false;

  const n = state.selected.size;
  els.pickerTitle.textContent = n === 1 ? '换成哪个颜色？' : `把 ${n} 个颜色都换成？`;
  els.pickerHint.textContent =
    n === 1
      ? '选一个颜色替换当前选中的这个色号。'
      : `选一个颜色，这 ${n} 个色号的所有格子都会换成它（相当于合并）。`;

  els.pickerSearch.value = '';
  renderPickerGrid('');
  els.pickerOverlay.hidden = false;
  requestAnimationFrame(() => els.pickerSearch.focus());
}

function renderPickerGrid(filter) {
  const kw = filter.trim().toUpperCase();
  const current = new Set(state.selected);

  // 只显示当前色卡里、且不是"已全部被选中"的候选；
  // 简单起见：全部列出，把选中的做淡处理
  const frag = document.createDocumentFragment();
  let shown = 0;

  for (let i = 0; i < state.palette.length; i++) {
    const c = state.palette[i];
    if (kw && !c.code.toUpperCase().includes(kw)) continue;
    shown++;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'picker-swatch' + (current.has(i) ? ' current' : '');
    btn.dataset.index = String(i);

    const chip = document.createElement('span');
    chip.className = 'chip-color';
    chip.style.background = c.hex;

    const label = document.createElement('span');
    label.className = 'chip-code';
    label.textContent = c.code;

    btn.append(chip, label);
    frag.appendChild(btn);
  }

  if (!shown) {
    const p = document.createElement('p');
    p.className = 'picker-empty';
    p.textContent = '没找到这个色号';
    frag.appendChild(p);
  }

  els.pickerGrid.replaceChildren(frag);
}

els.pickerSearch.addEventListener('input', () => {
  if (state.pickerMode === 'merge') renderMergeGrid(els.pickerSearch.value);
  else renderPickerGrid(els.pickerSearch.value);
});

els.pickerGrid.addEventListener('click', (e) => {
  const btn = e.target.closest('.picker-swatch');
  if (!btn) return;
  const idx = Number(btn.dataset.index);
  const mode = state.pickerMode;
  const fromList = mode === 'merge' ? state.mergeCandidates.map((c) => c.index) : null;
  closePicker();

  if (mode === 'merge') {
    // 合并：用户点谁就并成谁，可以是任意色号（包括原本没在图里的）
    const target = state.palette[idx];
    if (!target || !fromList) return;
    remapIndexes(fromList, idx, `已合并 ${fromList.length} 色 → ${target.code}`);
  } else {
    recolorSelected(idx);
  }
});

function closePicker() {
  els.pickerOverlay.hidden = true;
  els.pickerGrid.replaceChildren();
  els.pickerSearch.hidden = false;
  els.pickerSearch.placeholder = '搜索色号，如 A18';
  state.pickerMode = 'recolor';
  state.mergeCandidates = [];
}
els.pickerClose.addEventListener('click', closePicker);
els.pickerCancel.addEventListener('click', closePicker);
els.pickerOverlay.addEventListener('click', (e) => {
  if (e.target === els.pickerOverlay) closePicker();
});

els.colorRange.addEventListener('input', () => {
  els.colorNum.value = els.colorRange.value;
  scheduleRegenerate();
});

[['brightness', 'brightnessVal'], ['contrast', 'contrastVal'], ['saturation', 'saturationVal']].forEach(
  ([id, outId]) => {
    els[id].addEventListener('input', () => {
      els[outId].textContent = els[id].value;
      scheduleRegenerate();
    });
  }
);

els.dither.addEventListener('change', () => scheduleRegenerate());
els.dropWhite.addEventListener('change', () => scheduleRegenerate());

els.resetAdjBtn.addEventListener('click', () => {
  for (const k of ['brightness', 'contrast', 'saturation']) {
    els[k].value = '0';
    els[k + 'Val'].textContent = '0';
  }
  els.dither.checked = false;
  els.dropWhite.checked = false;
  scheduleRegenerate();
  toast('已恢复默认');
});

/* ─────────── 事件：视图 ─────────── */
els.viewSeg.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-view]');
  if (!btn) return;
  state.view = btn.dataset.view;
  [...els.viewSeg.children].forEach((b) => b.classList.toggle('on', b === btn));
  paint();
});

document.querySelectorAll('.tg[data-toggle]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.toggle;
    state[key] = !state[key];
    btn.classList.toggle('on', state[key]);
    paint();
  });
});

els.zoomRange.addEventListener('input', () => {
  state.autoFit = false;
  state.zoom = Number(els.zoomRange.value) / 100;
  applyZoom();
  updateZoomLabel();
});
els.zoomIn.addEventListener('click', () => {
  state.autoFit = false;
  state.zoom = clamp(Math.round(state.zoom * 100) + 25, 20, 800) / 100;
  els.zoomRange.value = String(Math.round(state.zoom * 100));
  applyZoom();
  updateZoomLabel();
});
els.zoomOut.addEventListener('click', () => {
  state.autoFit = false;
  state.zoom = clamp(Math.round(state.zoom * 100) - 25, 20, 800) / 100;
  els.zoomRange.value = String(Math.round(state.zoom * 100));
  applyZoom();
  updateZoomLabel();
});

function updateZoomLabel() {
  if (!els.zoomLabel) return;
  els.zoomLabel.textContent = Math.round(state.zoom * 100) + '%';
}

/** 缩放到指定倍数并同步滑块 */
function setZoom(z) {
  state.zoom = clamp(z, 0.2, 8);
  els.zoomRange.value = String(Math.round(state.zoom * 100));
  applyZoom();
  updateZoomLabel();
}

/** 适应宽度：让图纸横向正好铺满可视区 */
function zoomToFitWidth() {
  const cv = els.stage;
  const baseW = parseFloat(cv.style.width) || cv.width;
  const avail = els.canvasWrap.clientWidth - 24;
  if (baseW > 0 && avail > 0) {
    state.autoFit = true;
    setZoom(avail / baseW);
  }
}

/** 看全图：让整张图（宽和高）都塞进可视区 */
function zoomToFull() {
  const cv = els.stage;
  const baseW = parseFloat(cv.style.width) || cv.width;
  const baseH = parseFloat(cv.style.height) || cv.height;
  const availW = els.canvasWrap.clientWidth - 24;
  const availH = els.canvasWrap.clientHeight - 24;
  if (baseW > 0 && baseH > 0 && availW > 0) {
    // 取宽高两个方向更小的缩放比，保证整张图都能看见
    const z = Math.min(availW / baseW, availH > 0 ? availH / baseH : Infinity);
    state.autoFit = false;
    setZoom(z);
  }
}

els.zoomFit.addEventListener('click', zoomToFitWidth);
els.zoomFull.addEventListener('click', zoomToFull);

// 转屏 / 尺寸变化后重新自适应
let resizeTimer = null;
window.addEventListener('resize', () => {
  if (!state.pattern) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (state.autoFit) paint();
  }, 180);
});

/* ─────────── 事件：导出 ─────────── */
/** 当前排序方式的中文说明，导出的长图和 CSV 都会写上 */
function currentSortLabel() {
  return state.legendSort === 'code' ? '按色号排序' : '按用量从多到少';
}

els.savePng.addEventListener('click', () => {
  if (!state.pattern) return;
  try {
    const { dataUrl } = exportSheet(state.pattern, state.palette, {
      paletteLabel: paletteLabel(),
      colors: sortedColors(state.pattern),
      sortLabel: currentSortLabel(),
    });
    els.sheetImg.src = dataUrl;
    els.sheetDownload.href = dataUrl;
    els.sheetOverlay.hidden = false;
  } catch (err) {
    console.error(err);
    toast('生成长图失败：图片可能太大，把网格调小一点再试');
  }
});

function closeSheet() {
  els.sheetOverlay.hidden = true;
  els.sheetImg.removeAttribute('src');
}
els.sheetClose.addEventListener('click', closeSheet);
els.sheetClose2.addEventListener('click', closeSheet);
els.sheetOverlay.addEventListener('click', (e) => {
  if (e.target === els.sheetOverlay) closeSheet();
});

/* ─────────── 事件：帮助 ─────────── */
function openHelp() {
  els.helpOverlay.hidden = false;
}
function closeHelp() {
  els.helpOverlay.hidden = true;
}
els.helpBtn.addEventListener('click', openHelp);
els.helpClose.addEventListener('click', closeHelp);
els.helpClose2.addEventListener('click', closeHelp);
els.helpOverlay.addEventListener('click', (e) => {
  if (e.target === els.helpOverlay) closeHelp();
});

/* ─────────── 初始化 ─────────── */
function init() {
  els.heightBlock.hidden = true;
  els.widthNum.value = els.widthRange.value;
  els.heightNum.value = els.heightRange.value;
  els.colorNum.value = els.colorRange.value;
  state.zoom = Number(els.zoomRange.value);
  // 预热 221 色板，避免首次点击卡顿
  getPalette('mard221');

  checkBoardWarn();
}

init();
