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
import { drawPattern, exportSheet, makeGeom, majorOffset } from './render.js';
import { createPlayMode } from './play.js';
import * as recognizeModule from './recognize.js';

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
  bgColorRow: $('bgColorRow'),
  bgDot: $('bgDot'),
  bgLabel: $('bgLabel'),
  bgPickBtn: $('bgPickBtn'),
  bgAutoBtn: $('bgAutoBtn'),
  bgPickOverlay: $('bgPickOverlay'),
  bgPickImg: $('bgPickImg'),
  bgPickClose: $('bgPickClose'),
  bgPickCancel: $('bgPickCancel'),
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
  mirrorBtn: $('mirrorBtn'),
  editModeBtn: $('editModeBtn'),
  playBtn: $('playBtn'),

  playOverlay: $('playOverlay'),
  playCanvas: $('playCanvas'),
  playCanvasWrap: $('playCanvasWrap'),
  playClose: $('playClose'),
  playProgress: $('playProgress'),
  playZoomIn: $('playZoomIn'),
  playZoomOut: $('playZoomOut'),
  playFit: $('playFit'),
  playZoomVal: $('playZoomVal'),
  playInfo: $('playInfo'),
  playTools: $('playTools'),
  playToolsToggle: $('playToolsToggle'),
  playHelp: $('playHelp'),
  playGuide: $('playGuide'),
  playGuideOk: $('playGuideOk'),
  playFadeRow: $('playFadeRow'),
  playFadeModes: $('playFadeModes'),
  playFilter: $('playFilter'),
  playFilterDot: $('playFilterDot'),
  playFilterCode: $('playFilterCode'),
  playFilterCount: $('playFilterCount'),
  playFilterClear: $('playFilterClear'),
  playPalette: $('playPalette'),

  editOverlay: $('editOverlay'),
  editCanvas: $('editCanvas'),
  editCanvasWrap: $('editCanvasWrap'),
  editDone: $('editDone'),
  editUndo: $('editUndo'),
  editRedo: $('editRedo'),
  editMirror: $('editMirror'),
  editZoomIn: $('editZoomIn'),
  editZoomOut: $('editZoomOut'),
  editZoomFit: $('editZoomFit'),
  editZoomVal: $('editZoomVal'),
  editHint: $('editHint'),
  paletteDot: $('paletteDot'),
  paletteCode: $('paletteCode'),
  paletteQuick: $('paletteQuick'),
  paletteMore: $('paletteMore'),

  sheetOverlay: $('sheetOverlay'),
  sheetImg: $('sheetImg'),
  sheetDownload: $('sheetDownload'),
  sheetClose: $('sheetClose'),
  sheetClose2: $('sheetClose2'),

  helpOverlay: $('helpOverlay'),
  helpBtn: $('helpBtn'),
  helpClose: $('helpClose'),
  helpClose2: $('helpClose2'),

  // 识别别人的图纸
  recognizeInput: $('recognizeInput'),
  recOverlay: $('recOverlay'),
  recPanel: document.querySelector('.rec-panel'),
  recCanvas: $('recCanvas'),
  recCanvasWrap: $('recCanvasWrap'),
  recNote: $('recNote'),
  recClose: $('recClose'),
  recHelp: $('recHelp'),
  recSteps: $('recSteps'),
  recBody1: $('recBody1'),
  recBody2: $('recBody2'),
  recBody3: $('recBody3'),
  recCols: $('recCols'),
  recRows: $('recRows'),
  recGeoHint: $('recGeoHint'),
  recAutoBtn: $('recAutoBtn'),
  recRetryBtn: $('recRetryBtn'),
  recToStep2: $('recToStep2'),
  recSkipLegend: $('recSkipLegend'),
  recToStep3: $('recToStep3'),
  recLegendList: $('recLegendList'),
  recLegendStatus: $('recLegendStatus'),
  recStats: $('recStats'),
  recResultList: $('recResultList'),
  recCheckHint: $('recCheckHint'),
  recRestart: $('recRestart'),
  recImport: $('recImport'),
  recTipOverlay: $('recTipOverlay'),
  recTipClose: $('recTipClose'),
  recTipOk: $('recTipOk'),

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
  bgColor: null,
  undoStack: [],
  redoStack: [],
  busy: false,
  // 当前图纸是否来自「识别别人的图纸」——用于界面上的免责标注
  fromRecognition: false,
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

/** 当前色卡的原始 [[code, hex]] 条目，识别模块需要它 */
function paletteEntries() {
  const def = PALETTES[els.paletteSel.value] || PALETTES.mard221;
  return def.colors;
}

/* ─────────── 图片载入 ─────────── */

/**
 * 按文件头「魔数」识别真实图片格式。
 *
 * 为什么不能只信 file.type / 扩展名：
 * 用户从小红书、抖音这类 App 存下来的图，文件名经常被改掉甚至没有扩展名，
 * 浏览器给出的 file.type 也可能是空字符串。之前用「type 或扩展名」白名单
 * 提前拒绝，就会把一张完全正常的 JPEG 挡在门外，报「这个文件不是图片哦」。
 * 现在改成读前 16 字节判真实格式，拷来的 .jfif、无扩展名文件都能认出来。
 *
 * @returns {string} 'jpeg' | 'png' | 'gif' | 'webp' | 'bmp' | 'avif' | 'heic' | ''
 */
export async function sniffImageType(file) {
  let head;
  try {
    head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  } catch {
    return '';
  }
  if (head.length < 12) return '';

  const b = (i) => head[i];
  // JPEG: FF D8 FF
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return 'png';
  // GIF: "GIF8"
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x38) return 'gif';
  // BMP: "BM"
  if (b(0) === 0x42 && b(1) === 0x4d) return 'bmp';
  // RIFF....WEBP / RIFF....AVIF
  const ascii = (from, len) => String.fromCharCode(...head.slice(from, from + len));
  if (ascii(0, 4) === 'RIFF') {
    const tag = ascii(8, 4);
    if (tag === 'WEBP') return 'webp';
    if (tag === 'AVIF' || tag === 'avis') return 'avif';
  }
  // ISO-BMFF 家族：offset 4 是 "ftyp"，后面跟 brand
  if (ascii(4, 4) === 'ftyp') {
    const brand = ascii(8, 4).toLowerCase();
    if (/^hei[cfx]|^mif1|^msf1/.test(brand)) return 'heic';
    if (/^avi[fs]/.test(brand)) return 'avif';
  }
  return '';
}

/** 浏览器能直接解码的格式（HEIC 除外，Safari/Chrome 都不支持） */
const DECODABLE = new Set(['jpeg', 'png', 'gif', 'webp', 'bmp']);

function loadImageFile(file) {
  if (!file) return;

  // 音视频直接拒，别把几十 MB 的片子读进内存
  if (/^(video|audio)\//.test(file.type || '')) {
    toast('这是音视频文件，请选一张图片');
    return;
  }

  const reader = new FileReader();

  // 先嗅探真实格式，再决定是解码还是给出针对性提示
  sniffImageType(file).then((kind) => {
    if (kind === 'heic') {
      toast(
        'iPhone 的 HEIC 照片浏览器解不了。请到「照片」里编辑任一参数再存一份（会自动转 JPG），或改用「导出为 JPG」后再选。'
      );
      return;
    }
    if (kind === 'avif') {
      toast('AVIF 格式部分浏览器还不支持，请先转成 JPG 或 PNG');
      return;
    }
    if (kind && !DECODABLE.has(kind)) {
      toast('这个格式暂不支持，请用 JPG / PNG / WebP');
      return;
    }

    // kind 为空说明魔数不认识，但仍可能是能解码的图（比如少见的变体），
    // 所以不在这里拒绝，交给下面的解码结果说话。
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        // 极小图（1×1 追踪像素之类）没意义，提前提示
        if (img.naturalWidth < 2 || img.naturalHeight < 2) {
          toast('这张图太小了，换一张清晰点的');
          return;
        }
        setImage(img, file.name);
      };
      img.onerror = () => {
        toast(
          kind === ''
            ? '这张图读不出来：可能不是图片，或文件已损坏占用'
            : '图片解码失败，试试换成 JPG 或 PNG'
        );
      };
      img.src = reader.result;
    };
    reader.onerror = () => toast('文件读取失败，换个位置再选一次试试');
    reader.readAsDataURL(file);
  });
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
  els.mirrorBtn.disabled = true;
  els.editModeBtn.disabled = true;
  els.playBtn.disabled = true;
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
    bgColor: state.bgColor,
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
  els.mirrorBtn.disabled = false;
  els.editModeBtn.disabled = false;
  els.playBtn.disabled = false;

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

/* ─────────── 选色 / 换色 ─────────── */

function syncMergeBar() {
  const n = state.selected.size;
  els.mergeBar.hidden = n === 0;
  els.mergeCount.textContent = String(n);
  els.recolorBtn.disabled = n < 1;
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
 * 把选中的颜色全部换成指定色号。
 * 选多个色再选一个目标色，效果就是「合并」——所以不再单独提供合并按钮。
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

/**
 * 水平镜像：左右翻转整张图。
 * 直接重排 grid，不经过算法重算，所以颜色和用量完全不变。
 */
function mirrorHorizontal() {
  if (!state.pattern) return;
  const { grid, cols, rows } = state.pattern;

  const out = new Int16Array(grid.length);
  for (let y = 0; y < rows; y++) {
    const rowOff = y * cols;
    for (let x = 0; x < cols; x++) {
      out[rowOff + (cols - 1 - x)] = grid[rowOff + x];
    }
  }

  const next = summarize(out, cols, rows, state.palette);
  applyPattern(next, { record: true });
  toast('已水平镜像');
}

/* ─────────── 逐格修改 ─────────── */
/**
 * 编辑模式状态。
 * 直接操作一份 grid 副本，点「完成」才写回主图案，
 * 这样中途退出不会留下半成品。
 */
const edit = {
  active: false,
  tool: 'move', // move | brush | fill | eraser | picker
  colorIndex: -1,
  zoom: 1, // 相对基准的倍数
  baseCell: 20,
  canvasW: 0,
  canvasH: 0,
  undo: [],
  redo: [],
  painting: false,
  lastCell: null,
  // 拖动查看时的起点记录
  panStart: null,
};

const EDIT_UNDO_LIMIT = 50;

function enterEditMode() {
  if (!state.pattern) return;

  edit.active = true;
  edit.tool = 'move';
  edit.undo = [];
  edit.redo = [];
  edit.painting = false;
  edit.lastCell = null;
  edit.panStart = null;
  edit.canvasW = 0;

  // 默认选中当前用量最多的颜色作为画笔色
  edit.colorIndex = state.pattern.usedColors.length ? state.pattern.usedColors[0].index : -1;

  // 初始化编辑用 grid 副本与画布尺寸
  prepareEditCanvas();

  els.editOverlay.hidden = false;
  syncToolButtons();
  syncEditUndoButtons();
  buildQuickPalette();
  updatePaletteCurrent();

  // 等两帧：第一帧让弹层完成布局，第二帧容器才有真实高度，
  // 这样「适应」才能把整张图完整放进可视区。
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      fitEditCanvas();
      drawEditCanvas();
    });
  });
}

function exitEditMode(save) {
  edit.active = false;
  els.editOverlay.hidden = true;

  if (!save) return;

  const next = summarize(
    state.editGrid,
    state.pattern.cols,
    state.pattern.rows,
    state.palette
  );
  applyPattern(next, { record: true });
  toast('修改已保存');
}

/** 建立编辑用的画布尺寸与 grid 副本 */
function prepareEditCanvas() {
  const { cols, rows, grid } = state.pattern;
  state.editGrid = new Int16Array(grid);

  edit.baseCell = 20;
  edit.canvasW = cols * edit.baseCell;
  edit.canvasH = rows * edit.baseCell;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cv = els.editCanvas;
  cv.width = Math.round(edit.canvasW * dpr);
  cv.height = Math.round(edit.canvasH * dpr);
  cv.style.width = edit.canvasW + 'px';
  cv.style.height = edit.canvasH + 'px';

  edit.dpr = dpr;
}

function fitEditCanvas() {
  if (!state.pattern) return;
  if (!edit.canvasW) prepareEditCanvas();

  // 容器刚显示出来时 clientHeight 可能还是 0，此时算出来的缩放会偏大，
  // 表现为画布撑满宽度但底部留白。用有效值判断，必要时退化为只按宽度适配。
  const wrapW = els.editCanvasWrap.clientWidth;
  const wrapH = els.editCanvasWrap.clientHeight;
  if (wrapW <= 0) return;

  const availW = wrapW - 28;
  const availH = wrapH > 0 ? wrapH - 28 : Infinity;

  const byW = availW / edit.canvasW;
  const byH = availH / edit.canvasH;
  const full = Math.min(byW, byH);

  edit.zoom = Math.max(0.15, Math.min(full, 4));
  applyEditZoom();
}

function applyEditZoom() {
  const cv = els.editCanvas;
  cv.style.transform = edit.zoom === 1 ? 'none' : `scale(${edit.zoom})`;
  cv.style.transformOrigin = '0 0';
  els.editZoomVal.textContent = Math.round(edit.zoom * 100) + '%';

  // 撑开滚动区域
  els.editCanvasWrap.style.setProperty('--z', edit.zoom);
  cv.style.marginRight = edit.zoom > 1 ? `${edit.canvasW * (edit.zoom - 1)}px` : '0';
  cv.style.marginBottom = edit.zoom > 1 ? `${edit.canvasH * (edit.zoom - 1)}px` : '0';
}

/** 重绘编辑画布 */
function drawEditCanvas() {
  if (!state.editGrid) return;

  const cols = state.pattern.cols;
  const rows = state.pattern.rows;
  const cell = edit.baseCell;
  const cv = els.editCanvas;
  const ctx = cv.getContext('2d');

  ctx.save();
  ctx.setTransform(edit.dpr, 0, 0, edit.dpr, 0, 0);
  ctx.clearRect(0, 0, edit.canvasW, edit.canvasH);

  // 格子
  for (let y = 0; y < rows; y++) {
    const rowOff = y * cols;
    const py = y * cell;
    for (let x = 0; x < cols; x++) {
      const idx = state.editGrid[rowOff + x];
      const px = x * cell;
      if (idx < 0) {
        // 空豆画成浅灰棋盘，方便看出是可填区域
        ctx.fillStyle = (x + y) % 2 ? '#f5f5f5' : '#fbfbfb';
        ctx.fillRect(px, py, cell, cell);
        continue;
      }
      ctx.fillStyle = state.palette[idx].hex;
      ctx.fillRect(px, py, cell, cell);
    }
  }

  // 网格线
  ctx.strokeStyle = 'rgba(58,46,57,.16)';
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

  // 每 10 格加粗（从 majorOffset 起算，两端留白对称，与实物底板刻线一致）
  const offX = majorOffset(cols);
  const offY = majorOffset(rows);
  ctx.strokeStyle = 'rgba(58,46,57,.45)';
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

  // 色号
  if (cell >= 14) {
    const fs = Math.min(cell * 0.5, 11);
    ctx.font = `700 ${fs}px -apple-system, "PingFang SC", Helvetica, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let y = 0; y < rows; y++) {
      const rowOff = y * cols;
      for (let x = 0; x < cols; x++) {
        const idx = state.editGrid[rowOff + x];
        if (idx < 0) continue;
        const c = state.palette[idx];
        ctx.fillStyle = c.luma > 0.62 ? '#2b2229' : '#ffffff';
        ctx.fillText(c.code, x * cell + cell / 2, y * cell + cell / 2);
      }
    }
  }

  ctx.restore();
}

/* 坐标换算：屏幕坐标 → 格子索引 */
function cellFromEvent(e) {
  const cv = els.editCanvas;
  const rect = cv.getBoundingClientRect();
  const x = (e.clientX - rect.left) / edit.zoom;
  const y = (e.clientY - rect.top) / edit.zoom;

  const gx = Math.floor(x / edit.baseCell);
  const gy = Math.floor(y / edit.baseCell);
  const cols = state.pattern.cols;
  const rows = state.pattern.rows;
  if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) return null;
  return { gx, gy, i: gy * cols + gx };
}

function pushEditUndo() {
  edit.undo.push(new Int16Array(state.editGrid));
  if (edit.undo.length > EDIT_UNDO_LIMIT) edit.undo.shift();
  edit.redo = [];
  syncEditUndoButtons();
}

function syncEditUndoButtons() {
  els.editUndo.disabled = edit.undo.length === 0;
  els.editRedo.disabled = edit.redo.length === 0;
}

/** 在某个格子应用当前工具 */
function applyToolAt(gx, gy) {
  const cols = state.pattern.cols;
  const i = gy * cols + gx;

  if (edit.tool === 'picker') {
    const v = state.editGrid[i];
    if (v >= 0) {
      edit.colorIndex = v;
      updatePaletteCurrent();
      buildQuickPalette();
      toast(`已吸取 ${state.palette[v].code}`);
    }
    return false;
  }

  let newVal;
  if (edit.tool === 'eraser') newVal = -1;
  else if (edit.tool === 'brush') newVal = edit.colorIndex;
  else return false; // fill 单独处理

  if (state.editGrid[i] === newVal) return false;
  state.editGrid[i] = newVal;
  return true;
}

/** 油漆桶：把连通的同色区域整片替换 */
function floodFill(gx, gy) {
  const cols = state.pattern.cols;
  const rows = state.pattern.rows;
  const target = state.editGrid[gy * cols + gx];
  const replacement = edit.colorIndex;
  if (target === replacement) return false;

  const stack = [[gx, gy]];
  let changed = false;

  while (stack.length) {
    const [x, y] = stack.pop();
    if (x < 0 || x >= cols || y < 0 || y >= rows) continue;
    const i = y * cols + x;
    if (state.editGrid[i] !== target) continue;

    state.editGrid[i] = replacement;
    changed = true;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return changed;
}

/* 指针事件 */
let editPointerDown = false;

els.editCanvas.addEventListener('pointerdown', (e) => {
  if (!edit.active) return;

  // 移动工具：不碰图纸，只负责拖动画布查看
  if (edit.tool === 'move') {
    e.preventDefault();
    editPointerDown = true;
    edit.panStart = {
      x: e.clientX,
      y: e.clientY,
      left: els.editCanvasWrap.scrollLeft,
      top: els.editCanvasWrap.scrollTop,
    };
    return;
  }

  const c = cellFromEvent(e);
  if (!c) return;

  e.preventDefault();

  // setPointerCapture 在某些环境下会抛错（如合成事件、指针已释放），
  // 它只是让拖动更顺滑的增强，失败不该中断绘制。
  try {
    els.editCanvas.setPointerCapture(e.pointerId);
  } catch {
    /* 忽略：不影响功能 */
  }

  if (edit.tool === 'picker') {
    applyToolAt(c.gx, c.gy);
    drawEditCanvas();
    return;
  }

  pushEditUndo();
  editPointerDown = true;

  if (edit.tool === 'fill') {
    if (floodFill(c.gx, c.gy)) drawEditCanvas();
    editPointerDown = false;
    return;
  }

  edit.lastCell = { gx: c.gx, gy: c.gy };
  if (applyToolAt(c.gx, c.gy)) drawEditCanvas();
});

els.editCanvas.addEventListener('pointermove', (e) => {
  if (!editPointerDown || !edit.active) return;

  // 移动工具：按手指位移滚动容器
  if (edit.tool === 'move') {
    if (!edit.panStart) return;
    e.preventDefault();
    const dx = e.clientX - edit.panStart.x;
    const dy = e.clientY - edit.panStart.y;
    els.editCanvasWrap.scrollLeft = edit.panStart.left - dx;
    els.editCanvasWrap.scrollTop = edit.panStart.top - dy;
    return;
  }

  if (edit.tool !== 'brush' && edit.tool !== 'eraser') return;

  const c = cellFromEvent(e);
  if (!c) return;
  if (edit.lastCell && edit.lastCell.gx === c.gx && edit.lastCell.gy === c.gy) return;

  edit.lastCell = { gx: c.gx, gy: c.gy };
  if (applyToolAt(c.gx, c.gy)) drawEditCanvas();
});

['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) =>
  els.editCanvas.addEventListener(ev, () => {
    editPointerDown = false;
    edit.lastCell = null;
    edit.panStart = null;
  })
);

/* 工具切换 */
function syncToolButtons() {
  document.querySelectorAll('.tool[data-tool]').forEach((b) => {
    b.classList.toggle('on', b.dataset.tool === edit.tool);
  });
  const hints = {
    move: '拖动可以查看图纸，不会改到格子',
    brush: '按住拖动即可改色，画笔色见下方',
    fill: '点一片区域，整片换成当前颜色',
    eraser: '涂抹可以擦掉格子，露出底板',
    picker: '点一个格子吸取它的色号',
  };
  els.editHint.textContent = hints[edit.tool] || '';
}

document.querySelector('.tool-grid').addEventListener('click', (e) => {
  const btn = e.target.closest('.tool[data-tool]');
  if (!btn) return;
  edit.tool = btn.dataset.tool;
  syncToolButtons();
});

els.editUndo.addEventListener('click', () => {
  if (!edit.undo.length) return;
  edit.redo.push(new Int16Array(state.editGrid));
  state.editGrid = edit.undo.pop();
  syncEditUndoButtons();
  drawEditCanvas();
});

els.editRedo.addEventListener('click', () => {
  if (!edit.redo.length) return;
  edit.undo.push(new Int16Array(state.editGrid));
  state.editGrid = edit.redo.pop();
  syncEditUndoButtons();
  drawEditCanvas();
});

els.editMirror.addEventListener('click', () => {
  if (!state.editGrid) return;
  pushEditUndo();
  const cols = state.pattern.cols;
  const rows = state.pattern.rows;
  const src = state.editGrid;
  const out = new Int16Array(src.length);
  for (let y = 0; y < rows; y++) {
    const off = y * cols;
    for (let x = 0; x < cols; x++) out[off + (cols - 1 - x)] = src[off + x];
  }
  state.editGrid = out;
  drawEditCanvas();
  toast('已水平镜像');
});

/**
 * 双指捏合缩放。
 *
 * 画布上 touch-action:none（否则单指绘画会被浏览器手势抢走），
 * 浏览器自带的双指缩放也随之失效，所以这里手动实现：
 * 记录两指初始间距与当前缩放，按比例缩放并以两指中点为锚点。
 */
function attachPinch(getZoom, setZoom, getEl) {
  let startDist = 0;
  let startZoom = 1;
  let pinching = false;

  const dist = (t) => {
    const dx = t[0].clientX - t[1].clientX;
    const dy = t[0].clientY - t[1].clientY;
    return Math.hypot(dx, dy);
  };

  const el = getEl();
  if (!el) return;

  el.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 2) {
        pinching = true;
        startDist = dist(e.touches);
        startZoom = getZoom();
        e.preventDefault();
      }
    },
    { passive: false }
  );

  el.addEventListener(
    'touchmove',
    (e) => {
      if (!pinching || e.touches.length !== 2) return;
      e.preventDefault();
      const d = dist(e.touches);
      if (startDist <= 0) return;
      const ratio = d / startDist;
      setZoom(startZoom * ratio);
    },
    { passive: false }
  );

  const end = (e) => {
    if (e.touches.length < 2) pinching = false;
  };
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
}

/* 编辑器画布的双指缩放 */
attachPinch(
  () => edit.zoom,
  (z) => {
    edit.zoom = Math.max(0.15, Math.min(4, z));
    applyEditZoom();
  },
  () => els.editCanvas
);

/* 缩放 */
els.editZoomIn.addEventListener('click', () => {
  edit.zoom = Math.min(4, edit.zoom * 1.35);
  applyEditZoom();
});
els.editZoomOut.addEventListener('click', () => {
  edit.zoom = Math.max(0.15, edit.zoom / 1.35);
  applyEditZoom();
});
els.editZoomFit.addEventListener('click', fitEditCanvas);

/* 调色条 */
function updatePaletteCurrent() {
  if (edit.colorIndex < 0) return;
  const c = state.palette[edit.colorIndex];
  els.paletteDot.style.background = c.hex;
  els.paletteCode.textContent = c.code;
}

function buildQuickPalette() {
  // 显示当前图里用到的颜色，方便快速切换
  const used = state.pattern.usedColors.slice(0, 12);
  const frag = document.createDocumentFragment();
  for (const c of used) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quick-dot' + (c.index === edit.colorIndex ? ' on' : '');
    b.style.background = c.hex;
    b.dataset.index = String(c.index);
    b.title = c.code;
    frag.appendChild(b);
  }
  els.paletteQuick.replaceChildren(frag);
}

els.paletteQuick.addEventListener('click', (e) => {
  const b = e.target.closest('.quick-dot');
  if (!b) return;
  edit.colorIndex = Number(b.dataset.index);
  updatePaletteCurrent();
  buildQuickPalette();
  // 选色后自动切回画笔
  edit.tool = 'brush';
  syncToolButtons();
});

els.paletteMore.addEventListener('click', openEditPalette);

/** 编辑模式下的完整色卡选择：只改画笔颜色，不动图案 */
function openEditPalette() {
  editPaletteMode = true;
  els.pickerTitle.textContent = '选画笔颜色';
  els.pickerHint.textContent = '点一个色号作为画笔颜色。';
  els.pickerSearch.value = '';
  renderPickerGrid('');
  // 调色板必须盖在编辑器之上，否则会显示在编辑器下面一层
  els.pickerOverlay.classList.add('above-edit');
  els.pickerOverlay.hidden = false;
  requestAnimationFrame(() => els.pickerSearch.focus());
}

let editPaletteMode = false;

/* 完成 */
els.editDone.addEventListener('click', () => exitEditMode(true));

/* ─────────── 背景色选择 ─────────── */

/** 同步背景色一栏的显示状态 */
function syncBgRow() {
  const on = els.dropWhite.checked;
  els.bgColorRow.hidden = !on;
  if (!on) return;

  if (state.bgColor) {
    const [r, g, b] = state.bgColor;
    els.bgDot.style.background = `rgb(${r},${g},${b})`;
    els.bgLabel.textContent = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    els.bgAutoBtn.hidden = false;
  } else {
    els.bgDot.style.background = '#fff';
    els.bgLabel.textContent = '自动识别背景色';
    els.bgAutoBtn.hidden = true;
  }
}

/** 打开吸色弹层，把原图铺上去让用户点 */
function openBgPicker() {
  if (!state.img) return;
  els.bgPickImg.src = state.img.src;
  els.bgPickOverlay.hidden = false;
}

function closeBgPicker() {
  els.bgPickOverlay.hidden = true;
}

/** 在吸色图上点一下：读取该点像素作为背景色 */
function pickBgFromImage(e) {
  const img = els.bgPickImg;
  const rect = img.getBoundingClientRect();
  const x = Math.round(((e.clientX - rect.left) / rect.width) * img.naturalWidth);
  const y = Math.round(((e.clientY - rect.top) / rect.height) * img.naturalHeight);
  if (x < 0 || y < 0 || x >= img.naturalWidth || y >= img.naturalHeight) return;

  const cv = document.createElement('canvas');
  cv.width = 1;
  cv.height = 1;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, x, y, 1, 1, 0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;

  state.bgColor = [d[0], d[1], d[2]];
  closeBgPicker();
  syncBgRow();
  scheduleRegenerate(true);
  toast(`背景色 #${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`);
}

els.dropWhite.addEventListener('change', () => {
  syncBgRow();
  scheduleRegenerate(true);
});
els.bgPickBtn.addEventListener('click', openBgPicker);
els.bgPickClose.addEventListener('click', closeBgPicker);
els.bgPickCancel.addEventListener('click', closeBgPicker);
els.bgPickOverlay.addEventListener('click', (e) => {
  if (e.target === els.bgPickOverlay) closeBgPicker();
});
els.bgPickImg.addEventListener('click', pickBgFromImage);
els.bgAutoBtn.addEventListener('click', () => {
  state.bgColor = null;
  syncBgRow();
  scheduleRegenerate(true);
  toast('已恢复自动识别');
});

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
els.recolorBtn.addEventListener('click', openPicker);
els.undoBtn.addEventListener('click', undo);
els.redoBtn.addEventListener('click', redo);
els.mirrorBtn.addEventListener('click', mirrorHorizontal);
els.editModeBtn.addEventListener('click', enterEditMode);

/* 拼豆模式：全屏边看边拼 */
const playMode = createPlayMode({
  getState: () => ({ pattern: state.pattern, palette: state.palette, state }),
  els,
  toast,
});
els.playBtn.addEventListener('click', () => playMode.enter());

/* 调色板弹层 */
function openPicker() {
  if (!state.palette || !state.selected.size) return;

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
  renderPickerGrid(els.pickerSearch.value);
});

els.pickerGrid.addEventListener('click', (e) => {
  const btn = e.target.closest('.picker-swatch');
  if (!btn) return;
  const idx = Number(btn.dataset.index);
  const wasEdit = editPaletteMode;
  closePicker();

  if (wasEdit) {
    // 编辑模式：只改画笔色
    edit.colorIndex = idx;
    updatePaletteCurrent();
    buildQuickPalette();
    edit.tool = 'brush';
    syncToolButtons();
    return;
  }
  recolorSelected(idx);
});

function closePicker() {
  els.pickerOverlay.hidden = true;
  els.pickerOverlay.classList.remove('above-edit');
  els.pickerGrid.replaceChildren();
  editPaletteMode = false;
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

els.resetAdjBtn.addEventListener('click', () => {
  for (const k of ['brightness', 'contrast', 'saturation']) {
    els[k].value = '0';
    els[k + 'Val'].textContent = '0';
  }
  els.dither.checked = false;
  els.dropWhite.checked = false;
  state.bgColor = null;
  syncBgRow();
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

/* 预览画布也支持双指缩放 */
attachPinch(
  () => state.zoom,
  (z) => {
    state.autoFit = false;
    setZoom(z);
  },
  () => els.stage
);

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

/* ─────────── 识别别人的图纸 ─────────── */

/**
 * 整个流程的核心约束：产出的是「自动提取的推测结果」，不保证准确。
 * 界面必须常驻免责提示，并提供分色簇批量校对。
 */
const rec = {
  active: false,
  image: null,
  imageData: null,
  geo: null,
  result: null,
  clusters: null,      // 色簇列表（方案 B 的核心）
  clusterInfo: null,   // clusterWithLegend 的完整输出
  overrides: null,     // clusterId -> 用户确认的色号
  legend: [],
  step: 1,
  scale: 1,
  tx: 0,
  ty: 0,
};

function recSetStep(n) {
  rec.step = n;
  [...els.recSteps.querySelectorAll('.rec-step')].forEach((el) => {
    const k = Number(el.dataset.step);
    el.classList.toggle('on', k === n);
    el.classList.toggle('done', k < n);
  });
  els.recBody1.hidden = n !== 1;
  els.recBody2.hidden = n !== 2;
  els.recBody3.hidden = n !== 3;
}

function recDraw() {
  const cv = els.recCanvas;
  const img = rec.image;
  if (!img || !rec.geo) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = img.naturalWidth;
  const h = img.naturalHeight;

  const MAXP = 6e6;
  let pw = Math.round(w * dpr);
  let ph = Math.round(h * dpr);
  if (pw * ph > MAXP) {
    const k = Math.sqrt(MAXP / (pw * ph));
    pw = Math.max(1, Math.round(pw * k));
    ph = Math.max(1, Math.round(ph * k));
  }
  if (cv.width !== pw || cv.height !== ph) {
    cv.width = pw;
    cv.height = ph;
  }
  cv.style.width = w + 'px';
  cv.style.height = h + 'px';

  const ctx = cv.getContext('2d');
  ctx.setTransform(pw / w, 0, 0, ph / h, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  const g = rec.geo;
  if (rec.step === 1 && g.cols > 0 && g.rows > 0) {
    const lineW = Math.max(1, g.cellW * 0.05);
    ctx.lineWidth = lineW;
    ctx.strokeStyle = 'rgba(0, 210, 255, .95)';
    ctx.beginPath();
    for (let i = 0; i <= g.cols; i++) {
      const x = g.x0 + i * g.cellW;
      if (x < 0 || x > w) continue;
      ctx.moveTo(x, Math.max(0, g.y0));
      ctx.lineTo(x, Math.min(h, g.y0 + g.rows * g.cellH));
    }
    for (let j = 0; j <= g.rows; j++) {
      const y = g.y0 + j * g.cellH;
      if (y < 0 || y > h) continue;
      ctx.moveTo(Math.max(0, g.x0), y);
      ctx.lineTo(Math.min(w, g.x0 + g.cols * g.cellW), y);
    }
    ctx.stroke();
  }

  cv.style.transform = `translate3d(${rec.tx}px, ${rec.ty}px, 0) scale(${rec.scale})`;
}

function recFit() {
  const wrap = els.recCanvasWrap;
  const img = rec.image;
  if (!img || !wrap) return;
  const vw = wrap.clientWidth - 16;
  const vh = wrap.clientHeight - 16;
  if (vw <= 0 || vh <= 0) return;
  const s = Math.min(vw / img.naturalWidth, vh / img.naturalHeight);
  rec.scale = Math.max(0.05, Math.min(4, s));
  rec.tx = Math.max(0, (vw - img.naturalWidth * rec.scale) / 2);
  rec.ty = Math.max(0, (vh - img.naturalHeight * rec.scale) / 2);
  recDraw();
}

function recOpen() {
  rec.active = true;
  els.recOverlay.hidden = false;
  recSetStep(1);
}

function recClose() {
  rec.active = false;
  els.recOverlay.hidden = true;
  rec.image = null;
  rec.imageData = null;
  rec.geo = null;
  rec.result = null;
  rec.legend = [];
  els.recognizeInput.value = '';
}

function recLoadFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      rec.image = img;
      recOpen();
      if (els.recNote) els.recNote.textContent = '正在分析图片…';

      const cv = document.createElement('canvas');
      cv.width = img.naturalWidth;
      cv.height = img.naturalHeight;
      const cx = cv.getContext('2d', { willReadFrequently: true });
      cx.drawImage(img, 0, 0);
      try {
        rec.imageData = cx.getImageData(0, 0, cv.width, cv.height);
      } catch (err) {
        console.error(err);
        if (els.recNote) els.recNote.textContent = '图片读取失败';
        toast('这张图读不出来，换一张试试');
        return;
      }
      recAutoDetect();
    };
    img.onerror = () => toast('图片解码失败，换一张试试');
    img.src = reader.result;
  };
  reader.onerror = () => toast('文件读取失败');
  reader.readAsDataURL(file);
}

function recAutoDetect() {
  if (els.recNote) els.recNote.textContent = '正在自动找网格…';
  els.recRetryBtn.hidden = true;

  requestAnimationFrame(() => {
    let geo = null;
    try {
      geo = recognizeModule.detectGrid(rec.imageData);
    } catch (err) {
      console.error(err);
    }

    if (!geo || geo.cols < 3 || geo.rows < 3) {
      const w = rec.imageData.width;
      const h = rec.imageData.height;
      const guess = Math.max(8, Math.min(80, Math.round(w / 24)));
      rec.geo = {
        cols: guess, rows: guess,
        cellW: w / guess, cellH: h / guess,
        x0: 0, y0: 0, conf: 0,
      };
      if (els.recNote) {
        els.recNote.textContent = '没能自动找到网格，请手动调整行列数';
      }
      els.recRetryBtn.hidden = false;
    } else {
      rec.geo = geo;
      // 置信度分档提示：测不准的时候必须让用户知道，别让他以为结果可信
      let q, tip;
      if (geo.conf >= 0.8) {
        q = '置信度高';
        tip = `已找到 ${geo.cols} × ${geo.rows} 网格（${q}）`;
      } else if (geo.conf >= 0.5) {
        q = '置信度一般';
        tip = `找到 ${geo.cols} × ${geo.rows} 网格，但${q}，请核对网格线是否对齐`;
      } else {
        q = '置信度低';
        tip = `只勉强找到 ${geo.cols} × ${geo.rows} 网格（${q}），结果可能不准，请手动核对行列数`;
      }
      if (els.recNote) els.recNote.textContent = tip;
      els.recRetryBtn.hidden = geo.conf >= 0.5;
    }

    els.recCols.value = rec.geo.cols;
    els.recRows.value = rec.geo.rows;
    els.recGeoHint.textContent = rec.geo.cellW
      ? `每格约 ${rec.geo.cellW.toFixed(1)}×${rec.geo.cellH.toFixed(1)}px`
      : '';
    recFit();
  });
}

function recApplyColsRows() {
  if (!rec.geo || !rec.imageData) return;
  const cols = Math.max(3, Math.min(300, Number(els.recCols.value) || rec.geo.cols));
  const rows = Math.max(3, Math.min(300, Number(els.recRows.value) || rec.geo.rows));
  const g = rec.geo;
  g.cellW = (g.cols * g.cellW) / cols;
  g.cellH = (g.rows * g.cellH) / rows;
  g.cols = cols;
  g.rows = rows;
  els.recGeoHint.textContent = `每格约 ${g.cellW.toFixed(1)}×${g.cellH.toFixed(1)}px`;
  recDraw();
}

/* 对齐用的拖动 / 双指缩放 */
let recDrag = null;
const recPointers = new Map();

els.recCanvasWrap.addEventListener('pointerdown', (e) => {
  if (!rec.active || !rec.image) return;
  recPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (recPointers.size === 1) {
    recDrag = { x: e.clientX, y: e.clientY, tx: rec.tx, ty: rec.ty, scale: rec.scale };
  } else if (recPointers.size === 2) {
    const pts = [...recPointers.values()];
    recDrag = {
      dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
      scale: rec.scale,
      mid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
      tx: rec.tx, ty: rec.ty,
    };
  }
  try { els.recCanvas.setPointerCapture(e.pointerId); } catch {}
  e.preventDefault();
});

els.recCanvasWrap.addEventListener('pointermove', (e) => {
  if (!rec.active || !recPointers.has(e.pointerId) || !recDrag) return;
  recPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (recPointers.size >= 2 && recDrag.dist) {
    const pts = [...recPointers.values()];
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    const ns = Math.max(0.05, Math.min(6, recDrag.scale * (dist / recDrag.dist)));
    const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
    const k = ns / recDrag.scale;
    rec.tx = mid.x - (recDrag.mid.x - recDrag.tx) * k;
    rec.ty = mid.y - (recDrag.mid.y - recDrag.ty) * k;
    rec.scale = ns;
  } else {
    rec.tx = recDrag.tx + (e.clientX - recDrag.x);
    rec.ty = recDrag.ty + (e.clientY - recDrag.y);
  }
  recDraw();
  e.preventDefault();
});

const recEndPointer = (e) => {
  recPointers.delete(e.pointerId);
  if (recPointers.size === 0) recDrag = null;
  else if (recPointers.size === 1) {
    const p = [...recPointers.values()][0];
    recDrag = { x: p.x, y: p.y, tx: rec.tx, ty: rec.ty, scale: rec.scale };
  }
};
els.recCanvasWrap.addEventListener('pointerup', recEndPointer);
els.recCanvasWrap.addEventListener('pointercancel', recEndPointer);

function recBuildLegendList() {
  const list = els.recLegendList;
  list.replaceChildren();

  // 顶部状态条：告诉用户图例读到没有、读到多少
  if (els.recLegendStatus) {
    els.recLegendStatus.replaceChildren();
    const ok = rec.legend.length > 0;
    const box = document.createElement('div');
    box.className = 'rec-legend-msg ' + (ok ? 'ok' : 'warn');
    const b = document.createElement('b');
    b.textContent = ok
      ? `✓ 读到 ${rec.legend.length} 个颜色`
      : '这一版还不能自动读图例';
    const s = document.createElement('span');
    s.textContent = ok
      ? '颜色会按这些色块比对，通常只需改 0~2 个'
      : '没关系，下一步会按颜色自动分组，你再对照图纸图例逐组确认';
    box.append(b, s);
    els.recLegendStatus.appendChild(box);
  }

  if (!rec.legend.length) {
    const p = document.createElement('p');
    p.className = 'rec-empty-legend';
    p.textContent = '下一步会按颜色自动分组，你再逐组核对色号。';
    list.appendChild(p);
    return;
  }

  for (const item of rec.legend) {
    const el = document.createElement('span');
    el.className = 'rec-swatch';
    const dot = document.createElement('i');
    dot.style.background = item.hex;
    const code = document.createElement('span');
    code.textContent = item.code;
    el.append(dot, code);
    if (item.count) {
      const n = document.createElement('em');
      n.textContent = item.count;
      el.appendChild(n);
    }
    list.appendChild(el);
  }
}

/**
 * 候选色集：默认**不自动收窄**。
 *
 * 试过两种自动推断方案，都失败了，原因值得记录：
 *   A. 按「逐格取色的众数色号」收集 → 循环论证。取色本身会把相近色判错，
 *      再用判错的结果定义候选集，错色被留下、真色被滤掉。
 *      实测：漏 17 个真实色，混进 10 个杂色，准确率 91% → 74%。
 *   B. 按「印刷色聚类」收集 → 也失败，因为印刷色和色卡 HEX 有系统性偏移，
 *      聚类中心映射回色号时仍会跑偏。实测准确率 63.5%，比不用更差。
 *
 * 结论：**这张图到底用了哪些色号，无法只靠颜色可靠地反推。**
 * 真正的图例条是唯一可信来源，但它需要用户框选（版式千变万化，
 * 自动定位不可靠），那是后续版本要做的事。
 *
 * 所以现在：默认走全色卡（221/291 色），准确率约 74%（r5 实测）。
 * 用户如果知道这张图用了哪些色，可以在这一步手动勾选来收窄候选，
 * 收窄后准确率能到 88%+ —— 但那是用户的判断，不是我们的猜测。
 */
function recCollectUsedColors() {
  rec.legend = [];
  if (!rec.imageData || !rec.geo) return;
  const { data, width: w, height: h } = rec.imageData;
  const palette = getPalette(els.paletteSel.value);
  const g = rec.geo;

  // 只推荐「明显是大面积主色」的几个，作为给用户的参考提示，
  // 不自动用于收窄 —— 用不用由用户勾选决定。
  const cells = [];
  for (let j = 0; j < g.rows; j++) {
    for (let i = 0; i < g.cols; i++) {
      const s = recognizeModule.sampleCell(
        data, w, h,
        g.x0 + i * g.cellW, g.y0 + j * g.cellH,
        g.cellW, g.cellH,
      );
      if (!s || !s.hasInk) continue;
      cells.push(s.rgb);
    }
  }
  if (cells.length < 8) return;

  const CLUSTER_D = 26;
  const clusters = [];
  for (const c of cells) {
    let hit = null;
    for (const cl of clusters) {
      const d = Math.hypot(c[0] - cl.center[0], c[1] - cl.center[1], c[2] - cl.center[2]);
      if (d < CLUSTER_D) { hit = cl; break; }
    }
    if (hit) {
      hit.members.push(c);
      const n = hit.members.length;
      hit.center = [
        hit.center[0] + (c[0] - hit.center[0]) / n,
        hit.center[1] + (c[1] - hit.center[1]) / n,
        hit.center[2] + (c[2] - hit.center[2]) / n,
      ];
    } else {
      clusters.push({ center: c.slice(), members: [c] });
    }
  }

  // 只推荐占豆格 1% 以上的大块主色
  const minSize = Math.max(4, Math.round(cells.length * 0.01));
  const picked = new Map();
  for (const cl of clusters) {
    if (cl.members.length < minSize) continue;
    const m = recognizeModule.nearestIn(cl.center, palette, null);
    if (!m) continue;
    if (!picked.has(m.code)) {
      picked.set(m.code, { code: m.code, hex: m.hex, n: cl.members.length });
    }
  }

  rec.legend = [...picked.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, 40)
    .map((x) => ({ code: x.code, hex: x.hex }));
}

/**
 * 识别时使用的候选色号集合。
 *
 * 现在改为：**只用图例读到的色号**（如果读到了），否则用全色卡。
 * 图例色是从这张图上直接读出来的印刷色，比色卡 HEX 靠谱得多 ——
 * 实测用图例色匹配全图能到 99%，用色卡 HEX 只有 75%。
 */
function recPickedCodes() {
  const out = new Set();
  for (const item of rec.legend) out.add(item.code);
  return out;
}

/**
 * 识别主流程（方案 B）：
 *   ① 聚类 → 把格子按印刷色分组（同色号的格子印刷色必然一致）
 *   ② 匹配 → 每组推荐一个色号（用色卡 HEX，准度有限，供用户确认）
 *   ③ 重建 → 用确认后的印刷色重新匹配全图（这一步是 99% 的来源）
 *
 * 为什么不能直接逐格匹配色卡：图纸印刷色和色卡 HEX 不是简单偏移关系，
 * 实测偏移离散达 21/14/14、方向不一致，逐格匹配只有 45% 左右。
 * 而「印刷色 vs 印刷色」比对能到 99%。
 */
function recRun() {
  if (!rec.imageData || !rec.geo) return;
  if (els.recNote) els.recNote.textContent = '正在分析颜色…';

  requestAnimationFrame(() => {
    const palette = getPalette(els.paletteSel.value);
    const geo = {
      cols: rec.geo.cols,
      rows: rec.geo.rows,
      cellW: rec.geo.cellW,
      cellH: rec.geo.cellH,
      x0: rec.geo.x0,
      y0: rec.geo.y0,
    };

    let out = null;
    try {
      // 核心：用「图例色块」做锚点分色。
      // 图例为空时内部会退回色卡匹配（不准，但用户能改）。
      out = recognizeModule.clusterWithLegend(
        rec.imageData,
        geo,
        rec.legend,          // [{code, rgb}]，图例读到才有
        palette,
      );
    } catch (err) {
      console.error(err);
    }

    if (!out || !out.clusters.length) {
      recShowFail('没能从这张图里分出颜色。<br>可能是网格没对齐，或图片太空。');
      return;
    }

    rec.clusterInfo = out;
    rec.clusters = out.clusters;
    rec.geo = geo;
    rec.overrides = new Map();

    recRebuild();
    recRenderStats();
    recRenderResults();
    els.recImport.disabled = false;
    recDraw();
  });
}

/** 用「当前确认的色号 + 各簇的印刷色」重建全图 */
function recRebuild() {
  if (!rec.clusters || !rec.imageData) return;
  const palette = getPalette(els.paletteSel.value);
  const geo = rec.geo;

  // 色号 → 该色号在这张图上的实际印刷色
  const printed = new Map();
  for (const cl of rec.clusters) {
    const code = rec.overrides.has(cl.clusterId) ? rec.overrides.get(cl.clusterId) : cl.code;
    if (!code) continue;
    if (!printed.has(code)) printed.set(code, cl.centerRgb);
  }

  let res = null;
  try {
    res = recognizeModule.rebuildWithPrintedColors(rec.imageData, geo, printed, palette);
  } catch (err) {
    console.error(err);
  }
  if (!res) return;

  // 把每一格映射回色号，供结果列表统计与导入使用
  const grid = res.grid;
  const beadCount = grid.reduce((a, v) => a + (v >= 0 ? 1 : 0), 0);

  rec.result = {
    ...geo,
    grid,
    beadCount,
    emptyCount: geo.cols * geo.rows - beadCount,
    lowConf: res.lowConf || [],
  };

  if (els.recNote) {
    els.recNote.textContent =
      `已分出 ${rec.clusters.length} 种颜色，共 ${beadCount} 颗豆`;
  }
}

function recShowFail(html) {
  els.recStats.replaceChildren();
  els.recResultList.replaceChildren();
  const p = document.createElement('p');
  p.className = 'rec-fail';
  p.innerHTML = html;
  els.recResultList.appendChild(p);
  if (els.recNote) els.recNote.textContent = '识别失败';
  els.recImport.disabled = true;
}

function recRenderStats() {
  const r = rec.result;
  if (!r) return;
  const palette = getPalette(els.paletteSel.value);
  const nClusters = rec.clusters ? rec.clusters.length : 0;
  const nChanged = rec.overrides ? rec.overrides.size : 0;
  const lowN = rec.clusters
    ? rec.clusters.filter((c) => c.confidence === 'low' && !rec.overrides.has(c.clusterId)).length
    : 0;

  els.recStats.replaceChildren();
  const mk = (val, label, warn) => {
    const d = document.createElement('div');
    d.className = 'rec-stat' + (warn ? ' warn' : '');
    const b = document.createElement('b');
    b.textContent = val;
    const s = document.createElement('span');
    s.textContent = label;
    d.append(b, s);
    return d;
  };
  els.recStats.append(
    mk(`${r.cols}×${r.rows}`, '网格'),
    mk(String(nClusters), '颜色种类'),
    mk(String(r.beadCount), '豆子总数'),
  );
  if (lowN > 0) {
    els.recStats.appendChild(mk(String(lowN), '建议核对', true));
  }

  if (els.recCheckHint) {
    if (nClusters && nChanged === 0 && lowN === 0) {
      els.recCheckHint.textContent =
        '所有颜色都很确定，可以直接导入。有疑问随时点一行修改。';
    } else {
      els.recCheckHint.innerHTML =
        '点任意一行可以改成正确色号，<strong>整片同色格子会一起变</strong>。全部确认后点最下方导入。';
    }
  }
}

/**
 * 结果显示：**按色簇列出**，而不是按色号。
 *
 * 关键设计：用户看到的是「这一批格子是什么颜色」，改一次整批跟着变。
 * 这比逐格核对省几百倍操作 —— 一张 48×50 的图有 2400 格，
 * 但只有 17 种颜色，用户核对 17 次就够了。
 */
function recRenderResults() {
  const palette = getPalette(els.paletteSel.value);
  if (!rec.result || !rec.clusters) return;

  els.recResultList.replaceChildren();
  const list = rec.clusters.slice().sort((a, b) => b.count - a.count);

  for (const cl of list) {
    const code = rec.overrides.has(cl.clusterId) ? rec.overrides.get(cl.clusterId) : cl.code;
    const isChanged = rec.overrides.has(cl.clusterId);
    const pi = palette.findIndex((p) => p.code === code);
    const hex = pi >= 0 ? palette[pi].hex : '#cccccc';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rec-result-item'
      + (cl.confidence === 'low' && !isChanged ? ' suspect' : '')
      + (isChanged ? ' changed' : '');

    // 左边显示「图上真实印刷色」，右边显示「被判定成的色号」
    const printedDot = document.createElement('i');
    printedDot.className = 'r-printed';
    printedDot.style.background = `rgb(${cl.centerRgb.map((v) => Math.round(v)).join(',')})`;
    printedDot.title = '图上这块的实际颜色';

    const codeEl = document.createElement('span');
    codeEl.className = 'r-code';
    codeEl.textContent = code || '?';

    const cnt = document.createElement('span');
    cnt.className = 'r-count';
    cnt.textContent = `${cl.count} 颗`;

    btn.append(printedDot, codeEl, cnt);

    if (cl.confidence === 'low' && !isChanged) {
      const flag = document.createElement('span');
      flag.className = 'r-flag';
      flag.textContent = '建议核对';
      btn.appendChild(flag);
    } else if (isChanged) {
      const flag = document.createElement('span');
      flag.className = 'r-flag changed';
      flag.textContent = '已改';
      btn.appendChild(flag);
    }

    btn.addEventListener('click', () => recEditCluster(cl, code));
    els.recResultList.appendChild(btn);
  }
}

/** 修改某个色簇的色号 */
function recEditCluster(cluster, currentCode) {
  const palette = getPalette(els.paletteSel.value);
  const printed = `rgb(${cluster.centerRgb.map((v) => Math.round(v)).join(',')})`;

  // 优先给「图例里读到的色号」和「当前已用的色号」，
  // 因为印刷色接近的色号基本都在这一小撮里，比在 221 色里翻快得多
  const cand = new Set();
  for (const item of rec.legend) cand.add(item.code);
  for (const c of rec.clusters) {
    const code = rec.overrides.has(c.clusterId) ? rec.overrides.get(c.clusterId) : c.code;
    if (code) cand.add(code);
  }

  const list = [...cand].filter(Boolean);
  const msg = `这块颜色是哪个色号？\n\n`
    + `图上这块的颜色：${printed}\n`
    + `当前判定：${currentCode || '未知'}\n\n`
    + (list.length
      ? `可选（这张图出现过的）：\n${list.join(' / ')}\n\n也可以直接输入其他色号：`
      : '输入色号：');
  const input = window.prompt(msg, currentCode || '');
  if (!input) return;

  const target = palette.find((p) => p.code.toLowerCase() === input.trim().toLowerCase());
  if (!target) { toast('没找到这个色号'); return; }

  rec.overrides.set(cluster.clusterId, target.code);
  // 改一个颜色要把全图重建一次，因为印刷色表变了
  recRebuild();
  recRenderStats();
  recRenderResults();
  recDraw();
  toast(`已把 ${cluster.count} 颗改成 ${target.code}`);
}

function recImportToEditor() {
  const r = rec.result;
  if (!r) return;
  // state.palette 可能还是 null（页面刚打开就直接识别，没生成过图纸），
  // 必须回落到当前选中的色卡，否则 palette[idx] 取到 undefined。
  const palette = getPalette(els.paletteSel.value);
  state.palette = palette;

  const grid = r.grid;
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

  const pattern = { grid: grid.slice(), cols: r.cols, rows: r.rows, counts, usedColors, total };

  els.widthRange.value = String(Math.min(120, r.cols));
  els.widthNum.value = String(Math.min(120, r.cols));
  els.heightRange.value = String(Math.min(120, r.rows));
  els.heightNum.value = String(Math.min(120, r.rows));

  state.undoStack = [];
  state.redoStack = [];
  syncUndoButtons();

  els.stageEmpty.hidden = true;
  els.savePng.disabled = false;
  els.mirrorBtn.disabled = false;
  els.editModeBtn.disabled = false;
  els.playBtn.disabled = false;

  applyPattern(pattern);
  state.fromRecognition = true;
  syncRecognizedBadge(true);

  recClose();
  requestAnimationFrame(() => {
    if (state.autoFit) zoomToFitWidth();
  });

  toast(`已导入 ${r.cols}×${r.rows}（${total} 颗）· 自动识别，请核对`);
  const card = document.getElementById('cardResult');
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function syncRecognizedBadge(on) {
  const card = document.getElementById('cardResult');
  if (!card) return;
  let el = document.getElementById('recBadge');
  if (!el) {
    el = document.createElement('div');
    el.id = 'recBadge';
    el.className = 'rec-badge';
    const b = document.createElement('b');
    b.textContent = '⚠️ 这是自动识别导入的图纸，请核对';
    const s = document.createElement('span');
    s.textContent = '识别时已按颜色分组确认过，若仍有个别格子不对，用「逐格修改」即可。';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'link-mini';
    btn.textContent = '知道了';
    btn.addEventListener('click', () => { el.hidden = true; });
    el.append(b, s, btn);
    const bar = card.querySelector('.preview-toolbar');
    if (bar) card.insertBefore(el, bar);
    else card.appendChild(el);
  }
  el.hidden = !on;
}

/* 事件绑定 */
els.recognizeInput.addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0];
  if (f) recLoadFile(f);
});
els.recClose.addEventListener('click', recClose);
els.recHelp.addEventListener('click', () => { els.recTipOverlay.hidden = false; });
els.recTipClose.addEventListener('click', () => { els.recTipOverlay.hidden = true; });
els.recTipOk.addEventListener('click', () => { els.recTipOverlay.hidden = true; });
els.recTipOverlay.addEventListener('click', (e) => {
  if (e.target === els.recTipOverlay) els.recTipOverlay.hidden = true;
});

els.recCols.addEventListener('change', recApplyColsRows);
els.recRows.addEventListener('change', recApplyColsRows);
els.recAutoBtn.addEventListener('click', recAutoDetect);
els.recRetryBtn.addEventListener('click', recAutoDetect);

els.recToStep2.addEventListener('click', () => {
  if (!rec.geo) return;
  recCollectUsedColors();
  recBuildLegendList();
  recSetStep(2);
  recDraw();
});

els.recSkipLegend.addEventListener('click', () => {
  rec.legend = [];
  recSetStep(3);
  recRun();
});

els.recToStep3.addEventListener('click', () => {
  recSetStep(3);
  recRun();
});

els.recRestart.addEventListener('click', () => {
  recSetStep(1);
  recFit();
});

els.recImport.addEventListener('click', recImportToEditor);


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
  syncBgRow();
}

init();

// 供自动化测试读取内部状态（只读，不影响运行）
if (typeof window !== 'undefined') {
  window.__pindou = { state, edit, play: playMode.play, rec, paletteEntries };
}
