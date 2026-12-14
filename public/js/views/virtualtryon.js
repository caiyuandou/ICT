import { purchaseAdvice } from '../purchase.js';
import { api } from '../api.js';
import { state, refresh } from '../store.js';
import { prepareImage } from '../image.js';
import { generateDecisionPoster } from '../poster.js';
import { icon, escapeHtml as esc, toast, openSheet } from '../ui.js';

const TRYON_CATEGORIES = [
  { value: 'top', label: '上装 / 短外套' },
  { value: 'bottom', label: '裤子 / 半裙' },
  { value: 'dress', label: '长款大衣 / 连衣裙' },
];

const PHOTO_TYPES = [
  { value: 'auto', label: '自动识别' },
  { value: 'flat-lay', label: '平铺单品图' },
  { value: 'model', label: '淘宝模特图' },
];

const PROVIDER_LABELS = {
  'huaweicloud-modelarts': 'FASHN VTON v1.5 · 高精试穿引擎',
  'huaweicloud-maas': '华为云 MaaS 图像编辑',
  aidge: 'Aidge 试穿引擎',
  unconfigured: '未配置试穿引擎',
};

const SCENE_MODELS = [
  { imageUrl: '/seed/models/scene-female-rainstreet.jpg', label: '实景 · 阴雨街边（女）', short: '阴雨街边·女' },
  { imageUrl: '/seed/models/scene-female-arcade.jpg', label: '实景 · 欧式拱廊（女）', short: '欧式拱廊·女' },
  { imageUrl: '/seed/models/scene-female-office.jpg', label: '实景 · 室内职场（女）', short: '室内职场·女' },
  { imageUrl: '/seed/models/scene-male-street.jpg', label: '实景 · 潮流街拍（男）', short: '潮流街拍·男' },
  { imageUrl: '/seed/models/scene-male-studio.jpg', label: '实景 · 硬光质感（男）', short: '硬光质感·男' },
];

const SAMPLE_SIZE_CHART = [
  { size: 'S', lengthCm: 69, chestCm: 118, shoulderCm: 50, sleeveCm: 57 },
  { size: 'M', lengthCm: 71, chestCm: 124, shoulderCm: 52, sleeveCm: 58.5 },
  { size: 'L', lengthCm: 73, chestCm: 130, shoulderCm: 54, sleeveCm: 60 },
  { size: 'XL', lengthCm: 75, chestCm: 136, shoulderCm: 56, sleeveCm: 61.5 },
];

const jobs = new Map();

let personUrl = '';
let basePersonUrl = '';
let personLabel = '女 · 标准体型';
let personGenderTab = 'female';
let activeSlotIndex = 0;
let compareSplit = 50;
let viewMode = 'slider'; // 'slider' | 'sidebyside' | 'after' | 'before'
const measurements = { gender: 'female', weightKg: '62', heightCm: '170' };
const layerHistory = [];
let autoLayerQueue = [];
let criticScene = '日常通勤';
let criticResult = null;
let criticLoading = false;
let activationPrice = '';
let requirement = 'unknown';
let currentImage = null;
let chartSource = '示例尺码表';
let reviewedKey = '';
let activationKey = '';
let activationResult = null;
let activationLoading = false;
let sizeChart = SAMPLE_SIZE_CHART.map((r) => ({ ...r }));
let selectedSize = 'M';
let showSizeRuler = false;
let sizeChartBusy = false;
let ledgerData = null;
let decisionBusy = false;
let posterBusy = false;
let analyzingSlotIndex = -1;

function computeSizeFit(chart, activeSize, heightCm, weightKg, gender) {
  const h = Math.max(145, Math.min(205, Number(heightCm) || (gender === 'male' ? 175 : 165)));
  const w = Math.max(40, Math.min(130, Number(weightKg) || (gender === 'male' ? 68 : 54)));
  const estChest = gender === 'male' ? 76 + (w - 50) * 0.72 : 74 + (w - 45) * 0.68;
  const estShoulder = gender === 'male' ? 41 + (h - 165) * 0.18 + (w - 60) * 0.08 : 37 + (h - 155) * 0.14 + (w - 50) * 0.06;
  const shoulderHeightFromTop = h * 0.182; // top of head to shoulder line in cm
  const hipHeightFromTop = h * 0.485;

  const evaluated = chart.map((row) => {
    const lengthCm = Number(row.lengthCm) || 70;
    const chestEase = row.chestCm ? Math.round(row.chestCm - estChest) : null;
    const shoulderDiff = row.shoulderCm ? Math.round((row.shoulderCm - estShoulder) * 10) / 10 : null;
    const hemFromTopCm = shoulderHeightFromTop + lengthCm;
    const bodyRatio = hemFromTopCm / h;
    // Full-body studio/model photo spans roughly 6% top margin to 95% bottom feet
    const hemPercent = Math.max(28, Math.min(82, Math.round((0.06 + bodyRatio * 0.88) * 1000) / 10));
    const deltaHip = Math.round(hemFromTopCm - hipHeightFromTop);
    const hemZone = deltaHip <= -5
      ? `高于胯线 ${Math.abs(deltaHip)}cm（短款利落显腿长）`
      : deltaHip <= 4
      ? `落于胯部附近（黄金常规比例）`
      : deltaHip <= 12
      ? `覆盖臀部中下（胯下 ${deltaHip}cm · 休闲遮胯）`
      : `盖过臀部较多（胯下 ${deltaHip}cm · Oversize 长款）`;
    const fitLabel = chestEase === null
      ? '标准参考'
      : chestEase < 6
      ? '偏紧预警'
      : chestEase <= 16
      ? '利落合身'
      : chestEase <= 28
      ? '微宽松舒适'
      : '明显 Oversize';
    const score = (chestEase === null ? 0 : Math.abs(chestEase - 18)) + Math.abs(deltaHip - 4) * 1.1;
    return { ...row, chestEase, shoulderDiff, hemPercent, hemZone, fitLabel, score };
  });

  const recommended = [...evaluated].sort((a, b) => a.score - b.score)[0] || evaluated[0];
  const current = evaluated.find((r) => r.size === activeSize) || recommended;
  return { heightCm: h, weightKg: w, estChest: Math.round(estChest), estShoulder: Math.round(estShoulder * 10) / 10, evaluated, recommended, current };
}

const slots = [
  {
    id: 'A',
    label: '款色 A',
    imageUrl: '',
    rawDataUrl: '',
    name: '',
    category: 'top',
    photoType: 'auto',
  },
];

function jobKey(person, slot) {
  return JSON.stringify([person, slot.imageUrl, slot.category, slot.photoType]);
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(file);
  });
}

function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = src;
  });
}

async function openCropperSheet(imageSrc, title = '框选目标衣服（去掉价格与背景更清晰）') {
  const img = await loadImg(imageSrc);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const { sheet, close } = openSheet(
      `<div class="cropper-sheet">
        <div class="sheet-head">
          <h3>${esc(title)}</h3>
          <button type="button" class="link" data-sheet-close>取消</button>
        </div>
        <p class="muted">在图上拖动框选你想试穿的衣服区域，去掉截图上的标题文字和价格栏，上身效果会更精准。</p>
        <div class="cropper-stage-wrap">
          <canvas class="cropper-canvas" width="360" height="440"></canvas>
        </div>
        <div class="cropper-actions">
          <button type="button" class="btn btn--ghost btn--sm" data-crop-full>保留全图</button>
          <button type="button" class="btn btn--primary btn--sm" data-crop-apply>确认裁剪并使用</button>
        </div>
      </div>`,
      { onClose: () => finish(null) }
    );

    const canvas = sheet.querySelector('.cropper-canvas');
    const ctx = canvas.getContext('2d');
    const maxW = Math.min(360, window.innerWidth - 48);
    const maxH = 420;
    const scale = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
    canvas.width = Math.max(180, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(180, Math.round(img.naturalHeight * scale));

    let box = {
      x: Math.round(canvas.width * 0.08),
      y: Math.round(canvas.height * 0.08),
      w: Math.round(canvas.width * 0.84),
      h: Math.round(canvas.height * 0.84),
    };
    let dragStart = null;

    function draw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(18, 16, 12, 0.48)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.beginPath();
      ctx.rect(box.x, box.y, box.w, box.h);
      ctx.clip();
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      ctx.restore();
      ctx.strokeStyle = '#f1522d';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      // Corner handles
      ctx.fillStyle = '#fffdf8';
      for (const [cx, cy] of [
        [box.x, box.y],
        [box.x + box.w, box.y],
        [box.x, box.y + box.h],
        [box.x + box.w, box.y + box.h],
      ]) {
        ctx.fillRect(cx - 5, cy - 5, 10, 10);
        ctx.strokeRect(cx - 5, cy - 5, 10, 10);
      }
    }

    function pointOf(e) {
      const rect = canvas.getBoundingClientRect();
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      return {
        x: Math.max(0, Math.min(canvas.width, ((clientX - rect.left) / rect.width) * canvas.width)),
        y: Math.max(0, Math.min(canvas.height, ((clientY - rect.top) / rect.height) * canvas.height)),
      };
    }

    const onDown = (e) => {
      e.preventDefault();
      dragStart = pointOf(e);
    };
    const onMove = (e) => {
      if (!dragStart) return;
      e.preventDefault();
      const p = pointOf(e);
      const x = Math.min(dragStart.x, p.x);
      const y = Math.min(dragStart.y, p.y);
      const w = Math.max(24, Math.abs(p.x - dragStart.x));
      const h = Math.max(24, Math.abs(p.y - dragStart.y));
      box = { x, y, w: Math.min(w, canvas.width - x), h: Math.min(h, canvas.height - y) };
      draw();
    };
    const onUp = () => {
      dragStart = null;
    };

    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    sheet.querySelector('[data-crop-full]')?.addEventListener('click', () => {
      cleanup();
      close();
      finish(imageSrc);
    });

    sheet.querySelector('[data-crop-apply]')?.addEventListener('click', () => {
      const sx = Math.max(0, Math.round(box.x / scale));
      const sy = Math.max(0, Math.round(box.y / scale));
      const sw = Math.max(64, Math.round(box.w / scale));
      const sh = Math.max(64, Math.round(box.h / scale));
      const out = document.createElement('canvas');
      const maxEdge = 1536;
      const outScale = Math.min(1, maxEdge / Math.max(sw, sh));
      out.width = Math.max(256, Math.round(sw * outScale));
      out.height = Math.max(256, Math.round(sh * outScale));
      const octx = out.getContext('2d');
      octx.fillStyle = '#ffffff';
      octx.fillRect(0, 0, out.width, out.height);
      octx.drawImage(img, sx, sy, sw, sh, 0, 0, out.width, out.height);
      cleanup();
      close();
      finish(out.toDataURL('image/jpeg', 0.94));
    });

    draw();
  });
}

export async function renderVirtualTryon(root) {
  const popup = Boolean(window.DalemeNative?.minimizePopup);
  root.innerHTML = `<section class="page vt-live${popup ? ' vt-popup' : ''}">
    <header class="page-head">
      <a class="back" href="#/home">${icon('chevron', 16)} 首页</a>
      <div class="page-title">
        <h1>AI 真人试穿</h1>
        <p>选一张人像和一件衣服，预览上身效果</p>
      </div>
      <a class="btn btn--ghost btn--sm" href="#/eval">评测看板</a>
    </header>
    <div class="vt-live-body"><span class="studio-loader">正在打开试衣间…</span></div>
  </section>`;

  const body = root.querySelector('.vt-live-body');
  const [{ models, tryon }, initLedger] = await Promise.all([
    api.getProfile(),
    api.getDecisionLedger().catch(() => null),
  ]);
  if (initLedger) ledgerData = initLedger;
  if (!body.isConnected) return;

  if (!personUrl) {
    const defaultModel = models.find((m) => m.gender === 'female' && m.build === 'standard') || models[0];
    personUrl = defaultModel.imageUrl;
    basePersonUrl = defaultModel.imageUrl;
    personLabel = defaultModel.label || '女 · 标准';
  }

  // Handle query params (?item=... from catalog, ?dual=1 for dual-color comparison)
  const query = new URLSearchParams(location.hash.split('?')[1]);
  if (query.get('dual') === '1' && slots.length < 2) {
    slots.push({
      id: 'B',
      label: '款色 B',
      imageUrl: '',
      rawDataUrl: '',
      name: '',
      category: slots[0].category,
      photoType: slots[0].photoType,
    });
  }
  const pickedCatalog = state.catalog.find((p) => p.id === query.get('item'));
  if (pickedCatalog && !['earrings', 'shoes'].includes(pickedCatalog.category)) {
    slots[0].imageUrl = pickedCatalog.imageUrl;
    slots[0].name = pickedCatalog.name;
    slots[0].category = pickedCatalog.category === 'bottom' ? 'bottom' : 'top';
    slots[0].photoType = 'flat-lay';
    activeSlotIndex = 0;
  }

  // Handle ?outfit=W-01,W-04 from "今天怎么穿" -> automatic full-outfit sequential layering
  const outfitParam = query.get('outfit');
  let autoStartOutfit = false;
  if (outfitParam) {
    const ids = outfitParam.split(',').map((s) => s.trim()).filter(Boolean);
    const ordered = ids
      .map((id) => state.wardrobe.find((w) => w.id === id))
      .filter((w) => w && !['shoes', 'earrings'].includes(w.category) && /\.(png|jpe?g|webp)$/i.test(w.imageUrl))
      .sort((a, b) => {
        const rank = (c) => (c === 'top' ? 0 : c === 'outer' ? 1 : c === 'bottom' ? 2 : 3);
        return rank(a.category) - rank(b.category);
      });
    if (ordered.length) {
      layerHistory.length = 0;
      if (basePersonUrl) personUrl = basePersonUrl;
      slots.splice(1);
      activeSlotIndex = 0;
      const first = ordered[0];
      slots[0].imageUrl = first.imageUrl;
      slots[0].rawDataUrl = '';
      slots[0].name = first.name;
      slots[0].category = first.category === 'bottom' ? 'bottom' : 'top';
      slots[0].photoType = 'flat-lay';
      slots[0].aiMeta = { color: first.colors?.[0] || '中性色', style: '衣橱搭配', fit: '合身', wardrobeCategory: first.category };
      autoLayerQueue = ordered.slice(1).map((w) => ({
        id: w.id,
        name: w.name,
        imageUrl: w.imageUrl,
        category: w.category === 'bottom' ? 'bottom' : 'top',
        wardrobeCategory: w.category,
        color: w.colors?.[0] || '中性色',
      }));
      autoStartOutfit = true;
    }
  }

  let busy = '';
  let lastError = '';
  let pollTimer = null;
  let tickTimer = null;
  const runStartedAt = new Map();

  const hasNativeBridge = () => Boolean(window.DalemeNative);

  // Register Android WebView bridge callback for Taobao screenshot capture
  window.__dalemeReceiveNativeCapture = async (slotNumber, dataUrl, labelText) => {
    try {
      const idx = slotNumber === 2 ? 1 : 0;
      if (idx === 1 && slots.length < 2) {
        slots.push({ id: 'B', label: '款色 B', imageUrl: '', rawDataUrl: '', name: '', category: slots[0].category, photoType: 'auto' });
      }
      busy = '正在导入淘宝采集商品图…';
      render();
      const { url } = await api.uploadImage(dataUrl);
      slots[idx].imageUrl = url;
      slots[idx].rawDataUrl = dataUrl;
      if (labelText) slots[idx].name = labelText;
      activeSlotIndex = idx;
      toast(`已导入淘宝采集图到${slots[idx].label}`);
      void autoAnalyzeGarment(idx, url, labelText || '');
    } catch (err) {
      toast('导入采集图失败：' + err.message);
    } finally {
      busy = '';
      render();
    }
  };

  function currentSlot() {
    return slots[activeSlotIndex] || slots[0];
  }

  function currentTask(slot = currentSlot()) {
    if (!slot.imageUrl) return null;
    return jobs.get(jobKey(personUrl, slot)) || null;
  }

  function renderStage() {
    const slot = currentSlot();
    const task = currentTask(slot);
    const waiting = task?.status === 'running';
    const resultUrl = task?.status === 'succeeded' ? task.resultUrl : null;
    const elapsedSec = waiting
      ? Math.max(1, Math.round((Date.now() - (runStartedAt.get(task.id) || Date.now())) / 1000))
      : task?.elapsedMs
      ? (task.elapsedMs / 1000).toFixed(1)
      : null;

    const fitInfo = computeSizeFit(sizeChart, selectedSize, measurements.heightCm, measurements.weightKg, measurements.gender);
    const rulerOverlay = slot.category !== 'bottom' && showSizeRuler && fitInfo.current
      ? `<div class="vt-size-ruler" style="top:${fitInfo.current.hemPercent}%">
          <span class="vt-size-ruler-tag">${esc(fitInfo.current.size)} 码${chartSource} · 参考衣长 ${fitInfo.current.lengthCm}cm · ${esc(fitInfo.current.fitLabel)}</span>
        </div>`
      : '';

    const succeededSlots = slots
      .map((s) => ({ slot: s, task: currentTask(s) }))
      .filter(({ task: t }) => t?.status === 'succeeded' && t.resultUrl);

    let stageInner = '';
    if (viewMode === 'sidebyside' && succeededSlots.length >= 2) {
      const [firstS, secondS] = succeededSlots;
      const winnerId = criticResult?.winner || null;
      stageInner = `<div class="vt-sidebyside">
        ${[firstS, secondS]
          .map(({ slot: s, task: t }) => {
            const isWin = winnerId && winnerId === s.id;
            return `<figure class="vt-sbs-card${isWin ? ' is-winner' : ''}">
              <img class="vt-stage-img" src="${esc(t.resultUrl)}" alt="${esc(s.name || s.label)}" />
              <figcaption>
                <strong>${esc(s.label)} · ${esc(s.name || '待命名')}</strong>
                ${isWin ? '<span class="vt-sbs-win">AI 推荐胜出</span>' : ''}
              </figcaption>
            </figure>`;
          })
          .join('')}
      </div>`;
    } else if (resultUrl && viewMode === 'slider') {
      stageInner = `<div class="vt-compare-slider" data-slider>
        <img class="vt-stage-img" src="${esc(resultUrl)}" alt="试穿效果" />
        <div class="vt-compare-before" style="clip-path: inset(0 ${100 - compareSplit}% 0 0)">
          <img class="vt-stage-img" src="${esc(personUrl)}" alt="人物原照" />
        </div>
        <div class="vt-compare-handle" style="left:${compareSplit}%"><span>↔</span></div>
        <span class="vt-compare-tag is-left">原照</span>
        <span class="vt-compare-tag is-right">上身效果</span>
        ${rulerOverlay}
        <input class="vt-compare-range" type="range" min="0" max="100" value="${compareSplit}" aria-label="原图与试穿对比滑块" />
      </div>`;
    } else {
      const displaySrc = resultUrl && viewMode !== 'before' ? resultUrl : personUrl;
      stageInner = `<div class="vt-stage-single">
        <img class="stage-glow" src="${esc(displaySrc)}" alt="" aria-hidden="true">
        <img class="vt-stage-img" src="${esc(displaySrc)}" alt="${resultUrl && viewMode !== 'before' ? '试穿效果' : '人物原照'}" />
        ${rulerOverlay}
        ${!resultUrl && !waiting && !showSizeRuler ? `<button type="button" class="stage-garment" data-show-garments>
          ${slot.imageUrl ? `<img src="${esc(slot.imageUrl)}" alt="">更换单品` : icon('plus',21) + '选单品'}
        </button>` : ''}
        ${
          waiting
            ? `<div class="vt-stage-overlay">
                <span class="spinner"></span>
                <strong>AI 正在把衣服穿到人物身上…</strong>
                <span>已用时 ${elapsedSec} 秒（30 步高精模式，约 16 秒）</span>
              </div>`
            : ''
        }
      </div>`;
    }

    const canLayerNext = Boolean(resultUrl && slot.category !== 'dress');
    const nextLayerCat = slot.category === 'bottom' ? 'top' : 'bottom';
    const nextLayerLabel = nextLayerCat === 'bottom' ? '裤子 / 半裙' : '上装 / 外套';

    return `<section class="vt-stage-card">
      <div class="vt-engine-bar">
        <span class="vt-engine-dot${tryon.configured ? ' is-live' : ''}"></span>
        <strong>${esc(PROVIDER_LABELS[tryon.provider] || tryon.provider)}</strong>
        ${layerHistory.length ? `<span class="assistant-badge">已叠穿 ${layerHistory.length} 件</span>` : ''}
        ${elapsedSec && resultUrl ? `<span class="assistant-badge">本次 ${elapsedSec}s</span>` : ''}
      </div>

      ${
        layerHistory.length
          ? `<div class="vt-layer-bar">
              <div class="vt-layer-trail">
                <span class="vt-layer-node">原始人物</span>
                ${layerHistory.map((item, i) => `<span class="vt-layer-arrow">→</span><span class="vt-layer-node is-done">①${i > 0 ? '+' : ''} ${esc(item.garmentName)}</span>`).join('')}
                <span class="vt-layer-arrow">→</span>
                <span class="vt-layer-node is-current">叠穿下一件</span>
              </div>
              <div class="vt-layer-ops">
                <button type="button" class="link-btn" data-undo-layer>撤销上层</button>
                <button type="button" class="link-btn" data-reset-layers>还原原照</button>
              </div>
            </div>`
          : ''
      }

      ${
        autoLayerQueue.length
          ? `<div class="vt-queue-banner">
              <span><strong>整套自动叠穿队列：</strong>当前穿完「${esc(slot.name || slot.label)}」后，将自动继续叠穿 ${autoLayerQueue.map((q) => `「${esc(q.name)}」`).join(' → ')}</span>
              <button type="button" class="link-btn" data-clear-queue>取消队列</button>
            </div>`
          : ''
      }

      <div class="vt-stage-frame">${stageInner}</div>

      ${
        slots.length > 1
          ? `<div class="vt-slot-switcher">
              ${slots
                .map((s, idx) => {
                  const st = currentTask(s);
                  const badge = st?.status === 'succeeded' ? '已生成' : st?.status === 'running' ? '生成中' : s.imageUrl ? '待生成' : '未选图';
                  return `<button type="button" class="vt-slot-pill${idx === activeSlotIndex ? ' is-active' : ''}" data-switch-slot="${idx}">
                    ${s.imageUrl ? `<img src="${esc(s.imageUrl)}" alt="" />` : ''}
                    <span><strong>${esc(s.label)}</strong><small>${badge}</small></span>
                  </button>`;
                })
                .join('')}
            </div>`
          : ''
      }

      ${
        resultUrl
          ? `<div class="vt-result-actions">
              <div class="vt-mode-pills">
                ${
                  succeededSlots.length >= 2
                    ? `<button type="button" class="chip${viewMode === 'sidebyside' ? ' is-active' : ''}" data-view-mode="sidebyside">A | B 并排同屏</button>`
                    : ''
                }
                <button type="button" class="chip${viewMode === 'slider' ? ' is-active' : ''}" data-view-mode="slider">滑块对比</button>
                <button type="button" class="chip${viewMode === 'after' ? ' is-active' : ''}" data-view-mode="after">看试穿图</button>
                <button type="button" class="chip${viewMode === 'before' ? ' is-active' : ''}" data-view-mode="before">看原照</button>
              </div>
              <a class="btn btn--ghost btn--sm" href="${esc(resultUrl)}" download="daleme-tryon.png">保存高清图</a>
            </div>
            <div class="vt-innov-bar">
              ${
                canLayerNext
                  ? `<button type="button" class="btn btn--dark btn--sm" data-layer-next="${nextLayerCat}">
                      ${icon('plus', 14)} 穿好这件，继续叠穿${nextLayerLabel} →
                    </button>`
                  : ''
              }
              <button type="button" class="btn btn--primary btn--sm" data-run-critic ${criticLoading ? 'disabled' : ''}>
                ${icon('sparkle', 14)} ${
                  criticLoading
                    ? 'AI 正在复审上身图…'
                    : succeededSlots.length >= 2
                    ? 'AI 双色上身决胜评选（A vs B）'
                    : 'AI 诊断上身效果'
                }
              </button>
            </div>
            ${decisionPanel()}
            <div class="vt-decision-bar">
              <button type="button" class="btn btn--dark btn--sm" data-decide="buy" ${decisionBusy ? 'disabled' : ''}>
                ✓ 决定入手（入衣橱）
              </button>
              <button type="button" class="btn btn--ghost btn--sm vt-skip-btn" data-decide="skip" ${decisionBusy ? 'disabled' : ''}>
                ✕ 暂不购买
              </button>
              <button type="button" class="btn btn--ghost btn--sm" data-build-poster ${posterBusy ? 'disabled' : ''}>
                ${posterBusy ? '正在排版海报…' : '生成买前决策海报'}
              </button>
            </div>`
          : `<p class="muted vt-stage-caption">当前人物：${esc(personLabel)}${slot.imageUrl ? ` · 已选衣服：${esc(slot.name || slot.label)}` : ' · 选一件商品开始试穿'}</p>`
      }
      ${task?.status === 'failed' ? `<p class="vt-error-msg">${esc(task.error || '试穿生成失败，请重试')}</p>` : ''}
    </section>
    ${renderCriticPanel(succeededSlots)}`;
  }

  function renderLedgerPanel() {
    if (!ledgerData) return '';
    return `<section class="card vt-ledger-card">
      <div class="vt-critic-head">
        <div>
          <strong>我的购买决定</strong>
          <p class="muted">按填写的标价汇总，未填价格不计入金额。该金额不代表实际节省。</p>
        </div>
        <a class="link-btn" href="#/eval">查看完整评测 →</a>
      </div>
      <div class="vt-kpi-grid">
        <div class="vt-kpi vt-kpi--emerald">
          <strong>¥${ledgerData.savedYuan}</strong>
          <span>未购商品标价合计</span>
        </div>
        <div class="vt-kpi">
          <strong>${ledgerData.avoidedDuplicates} 次</strong>
          <span>有重复提示且未购</span>
        </div>
        <div class="vt-kpi">
          <strong>${ledgerData.skippedCount} 次</strong>
          <span>记录暂不购买</span>
        </div>
      </div>
      ${
        ledgerData.recent?.length
          ? `<ul class="vt-ledger-list">
              ${ledgerData.recent
                .slice(0, 4)
                .map(
                  (d) => `<li class="vt-ledger-item">
                    <span class="vt-ledger-tag ${d.action === 'skip' ? 'is-skip' : 'is-buy'}">${d.action === 'skip' ? '暂不购买' : '理性入手'}</span>
                    <div class="vt-ledger-info">
                      <strong>${esc(d.garmentName)} · ${d.priceYuan ? '¥' + d.priceYuan : '未填价格'}</strong>
                      <span>${esc(d.reason)}</span>
                    </div>
                  </li>`
                )
                .join('')}
            </ul>`
          : ''
      }
    </section>`;
  }

  function renderSizeFitPanel() {
    if (currentSlot().category === 'bottom') return '<p class="muted">下装请核对裤长、腰围和臀围，上衣比例估算不适用于下装。</p>';
    const fit = computeSizeFit(sizeChart, selectedSize, measurements.heightCm, measurements.weightKg, measurements.gender);
    const cur = fit.current;
    return `<section class="card vt-step-card vt-size-card">
      <div class="vt-step-head">
        <span class="vt-step-num">3</span>
        <div>
          <h3>${chartSource} · 衣长估算与尺码参考</h3>
          <p class="muted">按身高和固定人体比例估算，适用于站立全身照。坐姿、裁剪和透视会影响位置，请核对实物尺寸。</p>
        </div>
      </div>

      <div class="vt-size-top-ops">
        <label class="btn btn--dark btn--sm vt-file-label">
          ${icon('camera', 14)} ${sizeChartBusy ? 'AI 正在识别尺码表…' : '上传淘宝尺码表截图（AI OCR）'}
          <input type="file" accept="image/*" data-size-chart-file ${sizeChartBusy ? 'disabled' : ''} />
        </label>
        <button type="button" class="btn btn--ghost btn--sm" data-toggle-ruler>
          ${showSizeRuler ? '隐藏试穿图落点标尺线' : '在试穿图上叠加衣长落点线'}
        </button>
      </div>

      <div class="vt-size-body-inputs">
        <label>你的身高 (cm)<input type="number" min="145" max="205" data-size-height value="${esc(fit.heightCm)}" /></label>
        <label>你的体重 (kg)<input type="number" min="40" max="130" data-size-weight value="${esc(fit.weightKg)}" /></label>
      </div>

      <div class="chips" role="group" aria-label="切换预览尺码">
        ${fit.evaluated
          .map(
            (r) => `<button type="button" class="chip${r.size === cur.size ? ' is-active' : ''}" data-select-size="${esc(r.size)}">
              ${esc(r.size)} 码（${chartSource} · 参考衣长 ${r.lengthCm}cm）${r.size === fit.recommended.size ? ' · 推荐' : ''}
            </button>`
          )
          .join('')}
      </div>

      <div class="vt-size-diagnosis">
        <div class="assistant-result-meta">
          <span class="pill vt-verdict-pill">估算参考 ${esc(fit.recommended.size)} 码</span>
          <span class="pill">当前预览 ${esc(cur.size)} 码 · ${esc(cur.fitLabel)}</span>
        </div>
        <p><strong>估算下摆位置 </strong>${esc(cur.hemZone)}</p>
        <p class="muted">
          估算净胸围 ${fit.estChest}cm / 净肩宽 ${fit.estShoulder}cm
          ${cur.chestEase !== null ? ` · 成衣胸围余量 +${cur.chestEase}cm` : ''}
          ${cur.shoulderDiff !== null ? ` · 肩宽差 ${cur.shoulderDiff >= 0 ? '+' : ''}${cur.shoulderDiff}cm` : ''}
        </p>
      </div>
    </section>`;
  }

  function renderCriticPanel(succeededSlots) {
    if (!succeededSlots.length && !criticResult) return '';
    const scenes = ['日常通勤', '见客户', '约会聚会', '周末休闲'];
    return `<section class="card vt-critic-card">
      <div class="vt-critic-head">
        <div>
          <strong>这套适合要去的场合吗？</strong>
          <p class="muted">模型根据生成图评价外观。分数仅作搭配参考，不能验证实际松紧或面料性能。</p>
        </div>
      </div>
      <div class="chips">
        ${scenes.map((sc) => `<button type="button" class="chip${criticScene === sc ? ' is-active' : ''}" data-critic-scene="${sc}">${sc}</button>`).join('')}
      </div>
      ${
        criticResult
          ? `<div class="vt-critic-body">
              <div class="assistant-result-meta">
                <span class="pill vt-verdict-pill">${esc(criticResult.verdict)}</span>
                <span class="pill">${criticResult.demo ? '未评分' : '华为云 MaaS 视觉复审'}</span>
                ${criticResult.winnerLabel ? `<span class="pill vt-winner-pill">决胜推荐：${esc(criticResult.winnerLabel)}</span>` : ''}
              </div>
              <p class="vt-critic-summary">${esc(criticResult.summary)}</p>
              ${criticResult.winnerReason ? `<div class="vt-winner-box"><strong>双色上身决胜理由：</strong>${esc(criticResult.winnerReason)}</div>` : ''}
              <div class="vt-score-grid">
                ${[
                  ['版型观感', criticResult.scores?.fit],
                  ['色彩协调度', criticResult.scores?.colorHarmony],
                  ['场景适配度', criticResult.scores?.sceneFit],
                ]
                  .filter(([, score]) => !criticResult.demo && Number.isFinite(score))
                  .map(
                    ([label, score]) => `<div class="vt-score-item">
                      <div class="vt-score-row"><span>${label}</span><strong>${score} 分</strong></div>
                      <div class="vt-score-track"><div class="vt-score-fill" style="width:${score}%"></div></div>
                    </div>`
                  )
                  .join('')}
              </div>
              ${
                criticResult.highlights?.length
                  ? `<div class="vt-critic-list"><strong>上身亮点</strong><ul>${criticResult.highlights.map((h) => `<li>✓ ${esc(h)}</li>`).join('')}</ul></div>`
                  : ''
              }
              ${
                criticResult.risks?.length
                  ? `<div class="vt-critic-list is-risk"><strong>注意与避坑</strong><ul>${criticResult.risks.map((r) => `<li>! ${esc(r)}</li>`).join('')}</ul></div>`
                  : ''
              }
              ${criticResult.stylingTip ? `<p class="muted"><strong>搭法微调：</strong>${esc(criticResult.stylingTip)}</p>` : ''}
            </div>`
          : `<p class="muted">选择使用场景后，点击上方「${succeededSlots.length >= 2 ? 'AI 双色上身决胜评选' : 'AI 诊断上身效果'}」即可生成量化上身复审报告。</p>`
      }
    </section>`;
  }

  function renderActivationPanel(slot) {
    if (!slot?.imageUrl && !activationResult) return '';
    return `<section class="card vt-activation-card">
      <div class="vt-critic-head">
        <div>
          <strong>这件衣服能和几件旧衣搭？</strong>
          <p class="muted">统计可参与搭配的旧衣和不同组合。重复预警按品类、颜色和名称打分。</p>
        </div>
      </div>
      <div class="vt-activation-form">
        <label class="vt-price-label">
          <span>商品标价（选填 ¥）</span>
          <input type="number" min="1" max="99999" step="1" data-activation-price value="${esc(activationPrice)}" placeholder="299" />
        </label>
        <button type="button" class="btn btn--dark btn--sm" data-run-activation ${activationLoading ? 'disabled' : ''}>
          ${activationLoading ? '测算中…' : '测算衣橱激活率'}
        </button>
      </div>
      ${
        activationResult
          ? `<div class="vt-activation-body">
              <div class="vt-kpi-grid">
                <div class="vt-kpi">
                  <strong>${activationResult.activationRate}%</strong>
                  <span>激活衣橱 ${activationResult.activatedCount}/${activationResult.totalWardrobe} 件</span>
                </div>
                <div class="vt-kpi">
                  <strong>${activationResult.outfitCount} 套</strong>
                  <span>可配不重样穿搭</span>
                </div>
                <div class="vt-kpi">
                  <strong>${activationResult.costPerWear ? `¥${activationResult.costPerWear}` : `${activationResult.coveredScenes.length} 场景`}</strong>
                  <span>${activationResult.costPerWear ? `按预计穿 ${activationResult.estimatedSeasonWears} 次估算` : '覆盖高频场景'}</span>
                </div>
              </div>
              <div class="assistant-result-meta">
                <span class="pill vt-verdict-pill">${esc(activationResult.grade)}</span>
                ${
                  activationResult.duplicates?.length
                    ? `<span class="pill vt-dup-pill">撞衫雷达预警 · 规则匹配 ${activationResult.duplicates[0].similarity} 分</span>`
                    : `<span class="pill">防撞衫雷达：衣橱零重复 ✓</span>`
                }
                ${activationResult.coveredScenes.map((s) => `<span class="pill">${esc(s)}</span>`).join('')}
              </div>
              ${
                activationResult.duplicates?.length
                  ? `<div class="vt-dup-alert">
                      <strong>防重复购买雷达预警</strong>
                      <p>${esc(activationResult.duplicationWarning)}</p>
                      <div class="vt-dup-list">
                        ${activationResult.duplicates
                          .map(
                            (d) => `<div class="vt-dup-item">
                              <img src="${esc(d.imageUrl)}" alt="${esc(d.name)}" />
                              <div><strong>${esc(d.name)}（${esc(d.id)}）</strong><span>规则匹配 ${d.similarity} 分 · ${esc(d.reason)}</span></div>
                            </div>`
                          )
                          .join('')}
                      </div>
                    </div>`
                  : ''
              }
              <p class="muted">${esc(activationResult.tip)}</p>
              ${
                activationResult.sampleCombos?.length
                  ? `<ul class="vt-combo-list">${activationResult.sampleCombos
                      .map((c) => `<li><strong>[${esc(c.scene)}]</strong> 与已有 ${esc(c.items.join(' + '))} 组合</li>`)
                      .join('')}</ul>`
                  : ''
              }
            </div>`
          : ''
      }
    </section>`;
  }

  function reviewKey() {
    return JSON.stringify([criticScene, slots.map(s => [s.name, currentTask(s)?.resultUrl])]);
  }

  function decision() {
    return purchaseAdvice({ requirement, activation: activationResult, critic: criticResult,
      otherColor: criticResult?.winner && criticResult.winner !== currentSlot()?.id });
  }

  function decisionPanel() {
    const [title, reason] = decision();
    return `<div class="vt-critic-body">
      <label>这件商品符合你的必备条件吗？
        <select data-requirement class="chip">
          ${[['unknown','资料待核对'], ['conflict','确认不符合'], ['met','已核对，符合'], ['none','无特殊要求']]
            .map(([value,label]) => `<option value="${value}" ${value === requirement ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </label>
      <p><strong>${esc(title)}</strong>　${esc(reason)}</p>
      <a href="#/assistant" class="link-btn">用商品图和商家资料核对穿着场合 →</a>
    </div>`;
  }

  function candidateKey() {
    const s = currentSlot();
    return JSON.stringify([s?.imageUrl, s?.name, s?.category, s?.aiMeta?.color, activationPrice]);
  }

  function render() {
    if (currentImage !== currentSlot()?.imageUrl) {
      currentImage = currentSlot()?.imageUrl;
      requirement = 'unknown';
      activationPrice = '';
      sizeChart = SAMPLE_SIZE_CHART.map(r => ({ ...r }));
      chartSource = '示例尺码表';
      selectedSize = 'M';
      showSizeRuler = false;
    }
    if (reviewedKey !== reviewKey()) criticResult = null;
    if (activationKey !== candidateKey()) activationResult = null;
    clearTimeout(pollTimer);
    clearInterval(tickTimer);
    if (!body.isConnected) return;

    const visibleModels = models.filter((m) => m.gender === personGenderTab);
    const slot = currentSlot();
    const anyRunning = slots.some((s) => currentTask(s)?.status === 'running');
    const readyCount = slots.filter((s) => Boolean(s.imageUrl)).length;
    const wardrobeImgs = state.wardrobe.filter(
      (w) => !['shoes', 'earrings'].includes(w.category) && /\.(png|jpe?g|webp)$/i.test(w.imageUrl)
    );
    const catalogImgs = state.catalog.filter((c) => !['shoes', 'earrings'].includes(c.category)).slice(0, 12);

    const previousPerson = body.querySelector('.vt-stage-img')?.getAttribute('src');
    body.innerHTML = `<div class="vt-workspace">
      <div class="vt-col-stage">
        ${renderStage()}
      </div>

      <div class="vt-col-controls">
      ${
        hasNativeBridge()
          ? `<section class="vt-native-bar">
              <button type="button" class="btn btn--primary btn--sm" ${popup ? 'data-pick-product' : 'data-native-taobao'}>${popup ? '选商品图' : '淘宝悬浮窗'}</button>
            </section>`
          : ''
      }

      <section class="card vt-step-card">
        <div class="vt-step-head">
          <span class="vt-step-num">1</span>
          <div>
            <h3>选择试穿人像</h3>
            <p class="muted">选择模特，或使用自己的正面全身照</p>
          </div>
        </div>

        <div class="vt-person-actions">
          <label class="btn btn--dark btn--sm vt-file-label">
            ${icon('plus', 15)} 相册选图
            <input type="file" accept="image/*" data-person-file="album" ${busy ? 'disabled' : ''} />
          </label>
          <label class="btn btn--ghost btn--sm vt-file-label">
            ${icon('camera', 15)} 拍全身照
            <input type="file" accept="image/*" capture="user" data-person-file="camera" ${busy ? 'disabled' : ''} />
          </label>
          <div class="vt-gender-tabs">
            <button type="button" class="chip${personGenderTab === 'female' ? ' is-active' : ''}" data-gender="female">女模特</button>
            <button type="button" class="chip${personGenderTab === 'male' ? ' is-active' : ''}" data-gender="male">男模特</button>
            <button type="button" class="chip${personGenderTab === 'scene' ? ' is-active' : ''}" data-gender="scene">实景真人</button>
          </div>
        </div>

        ${
          personGenderTab === 'scene'
            ? `<p class="muted" style="font-size:12px">选一张街拍或室内照，看看不同光线下的上身效果。</p>`
            : ''
        }

        ${
          personUrl.startsWith('/uploads/') || basePersonUrl.startsWith('/uploads/')
            ? `<div class="vt-privacy-bar">
                <span>🔒 隐私保护：本人全身照仅用于本次试穿，支持手动删除上传原图，生成图另计</span>
                <button type="button" class="btn btn--ghost btn--sm vt-burn-btn" data-purge-person>删除上传原图</button>
              </div>`
            : ''
        }

        <div class="vt-model-strip">
          ${(personGenderTab === 'scene' ? SCENE_MODELS : visibleModels)
            .map((m) => {
              const shortLabel = m.short || (m.label || '').split('·')[1]?.trim() || m.label || m.build;
              return `<button type="button" class="vt-model-card${personUrl === m.imageUrl ? ' is-active' : ''}" data-select-model="${esc(m.imageUrl)}" data-model-label="${esc(m.label || shortLabel)}">
                <img src="${esc(m.imageUrl)}" alt="${esc(shortLabel)}" loading="lazy" />
                <span>${esc(shortLabel)}</span>
              </button>`;
            })
            .join('')}
        </div>

        <details class="vt-sub-details">
          <summary>不知道选哪款？输入身高体重自动匹配身材</summary>
          <form class="vt-fit-form" data-fit-form>
            <label>性别<select name="gender"><option value="female" ${measurements.gender === 'female' ? 'selected' : ''}>女</option><option value="male" ${measurements.gender === 'male' ? 'selected' : ''}>男</option></select></label>
            <label>体重(kg)<input type="number" name="weightKg" required min="25" max="200" placeholder="60" value="${esc(measurements.weightKg)}" /></label>
            <label>身高(cm)<input type="number" name="heightCm" min="100" max="230" placeholder="170" value="${esc(measurements.heightCm)}" /></label>
            <button type="submit" class="btn btn--dark btn--sm">匹配</button>
          </form>
        </details>
      </section>

      <section class="card vt-step-card">
        <div class="vt-step-head">
          <span class="vt-step-num">2</span>
          <div>
            <h3>选择商品图</h3>
            <p class="muted">支持平铺图、商品截图或模特图，可裁剪和对比两色</p>
          </div>
        </div>

        <div class="vt-garment-slots">
          ${slots
            .map(
              (s, idx) => `<div class="vt-garment-box${idx === activeSlotIndex ? ' is-active' : ''}" data-focus-slot="${idx}">
                <div class="vt-garment-box-head">
                  <strong>${esc(s.label)}</strong>
                  <div class="vt-garment-box-ops">
                    ${s.imageUrl ? `<button type="button" class="link-btn" data-analyze-slot="${idx}" ${analyzingSlotIndex === idx ? 'disabled' : ''}>${analyzingSlotIndex === idx ? '识图中…' : 'AI识图'}</button>` : ''}
                    ${s.imageUrl ? `<button type="button" class="link-btn" data-crop-slot="${idx}">裁剪</button>` : ''}
                    ${idx === 1 ? `<button type="button" class="link-btn" data-remove-slot="1">移除</button>` : ''}
                  </div>
                </div>
                <label class="vt-garment-drop" data-drop-slot="${idx}">
                  ${
                    s.imageUrl
                      ? `<img src="${esc(s.imageUrl)}" alt="${esc(s.label)}" /><span class="vt-garment-replace">点击更换</span>`
                      : `<span>${icon('plus', 20)}<br />添加商品图</span>`
                  }
                  <input type="file" accept="image/*" data-garment-file="${idx}" ${busy ? 'disabled' : ''} />
                </label>
                <input type="text" class="vt-garment-name" data-slot-name="${idx}" value="${esc(s.name)}" placeholder="上传后 AI 自动识别款型与颜色" />
                ${
                  s.aiMeta
                    ? `<div class="vt-ai-tags">
                        <span>${esc(s.aiMeta.color)}</span>
                        <span>${esc(s.aiMeta.style)}</span>
                        <span>${esc(s.aiMeta.fit)}</span>
                      </div>`
                    : ''
                }
              </div>`
            )
            .join('')}
          ${
            slots.length < 2
              ? `<button type="button" class="vt-add-second" data-add-slot ${busy ? 'disabled' : ''}>
                  ${icon('plus', 20)}
                  <strong>添加同款第二色</strong>
                  <span>并排看上身效果</span>
                </button>`
              : ''
          }
        </div>

        <form class="vt-url-form" data-url-form>
          <input type="url" name="imageUrl" placeholder="粘贴商品图片链接" autocomplete="off" ${busy ? 'disabled' : ''} />
          <button type="submit" class="btn btn--dark btn--sm" ${busy ? 'disabled' : ''}>链接拉图</button>
        </form>

        <div class="vt-options-grid">
          <div class="field">
            <label>衣物部位（当前：${esc(slot.label)}）</label>
            <div class="chips">
              ${TRYON_CATEGORIES.map(
                (c) => `<button type="button" class="chip${slot.category === c.value ? ' is-active' : ''}" data-set-cat="${c.value}">${esc(c.label)}</button>`
              ).join('')}
            </div>
          </div>
          <div class="field">
            <label>淘宝原图类型</label>
            <div class="chips">
              ${PHOTO_TYPES.map(
                (t) => `<button type="button" class="chip${slot.photoType === t.value ? ' is-active' : ''}" data-set-ptype="${t.value}">${esc(t.label)}</button>`
              ).join('')}
            </div>
          </div>
        </div>

        <button type="button" class="btn btn--primary btn--block vt-go-btn" data-run-tryon ${!tryon.configured || !readyCount || busy || anyRunning ? 'disabled' : ''}>
          ${icon('sparkle', 17)} ${
            busy
              ? esc(busy)
              : anyRunning
              ? '正在生成真实试穿图…'
              : slots.length > 1 && readyCount === 2
              ? '立即生成两色真实上身对比'
              : '立即生成真实上身效果'
          }
        </button>

        ${lastError ? `<p class="vt-error-msg">${esc(lastError)}</p>` : ''}
        ${!tryon.configured ? `<p class="vt-error-msg">当前试穿引擎未配置：${esc(tryon.missing?.join('、') || '')}</p>` : ''}

        <details class="vt-sub-details">
          <summary>从衣橱或成衣库选择</summary>
          <div class="vt-quick-picker">
            ${[...wardrobeImgs, ...catalogImgs]
              .map(
                (piece) => `<button type="button" class="vt-quick-item" data-pick-quick="${esc(piece.imageUrl)}" data-quick-name="${esc(piece.name)}" data-quick-cat="${piece.category === 'bottom' ? 'bottom' : 'top'}">
                  <img src="${esc(piece.imageUrl)}" alt="${esc(piece.name)}" loading="lazy" />
                  <span>${esc(piece.name)}</span>
                </button>`
              )
              .join('')}
          </div>
        </details>
      </section>

      ${renderActivationPanel(slot)}
      ${renderSizeFitPanel()}
      ${renderLedgerPanel()}
      </div>
    </div>`;

    const portrait = body.querySelector('.vt-stage-single .vt-stage-img');
    if (portrait && portrait.getAttribute('src') !== previousPerson) portrait.classList.add('portrait-enter');

    // Bind slider range
    const range = body.querySelector('.vt-compare-range');
    if (range) {
      range.addEventListener('input', () => {
        compareSplit = Number(range.value);
        const beforeBox = body.querySelector('.vt-compare-before');
        const handle = body.querySelector('.vt-compare-handle');
        if (beforeBox) beforeBox.style.clipPath = `inset(0 ${100 - compareSplit}% 0 0)`;
        if (handle) handle.style.left = `${compareSplit}%`;
      });
    }

    // Bind native file inputs directly (reliable across desktop, mobile & embedded WebViews)
    body.querySelectorAll('[data-person-file]').forEach((input) => {
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        input.value = '';
        if (file) void handlePersonUpload(file);
      });
    });

    body.querySelectorAll('[data-garment-file]').forEach((input) => {
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        const idx = Number(input.dataset.garmentFile);
        input.value = '';
        if (file) void handleGarmentUpload(idx, file);
      });
    });

    // Support dragging local/browser images straight into garment slots
    body.querySelectorAll('[data-drop-slot]').forEach((zone) => {
      const idx = Number(zone.dataset.dropSlot);
      zone.addEventListener('dragover', (e) => {
        e.preventDefault();
        zone.classList.add('is-dragover');
      });
      zone.addEventListener('dragleave', () => zone.classList.remove('is-dragover'));
      zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('is-dragover');
        const file = e.dataTransfer?.files?.[0];
        if (file) void handleGarmentUpload(idx, file);
      });
    });

    // Bind slot name & activation price inputs
    body.querySelectorAll('[data-slot-name]').forEach((input) => {
      input.addEventListener('input', () => {
        slots[Number(input.dataset.slotName)].name = input.value;
        criticResult = null;
        activationResult = null;
        body.querySelector('.vt-activation-body')?.remove();
        body.querySelector('.vt-critic-card .vt-critic-body')?.remove();
        const advice = body.querySelector('[data-requirement]')?.closest('.vt-critic-body')?.querySelector('p');
        if (advice) advice.textContent = decision().join('　');
      });
    });
    body.querySelector('[data-requirement]')?.addEventListener('change', e => {
      requirement = e.target.value;
      render();
    });
    const priceInput = body.querySelector('[data-activation-price]');
    priceInput?.addEventListener('input', () => {
      activationPrice = priceInput.value;
      if (activationResult) {
        const price = Number(activationPrice);
        activationResult.costPerWear = price > 0 && price <= 99999
          ? Number((price / activationResult.estimatedSeasonWears).toFixed(2)) : null;
        activationKey = candidateKey();
        const kpi = body.querySelector('.vt-activation-body .vt-kpi:nth-child(3)');
        if (kpi) kpi.innerHTML = activationResult.costPerWear
          ? `<strong>¥${activationResult.costPerWear}</strong><span>按预计穿 ${activationResult.estimatedSeasonWears} 次估算</span>`
          : `<strong>${activationResult.coveredScenes.length} 场景</strong><span>覆盖高频场景</span>`;
      }
    });


    const sizeHeight = body.querySelector('[data-size-height]');
    sizeHeight?.addEventListener('change', () => {
      measurements.heightCm = sizeHeight.value;
      showSizeRuler = true;
      render();
    });
    const sizeWeight = body.querySelector('[data-size-weight]');
    sizeWeight?.addEventListener('change', () => {
      measurements.weightKg = sizeWeight.value;
      showSizeRuler = true;
      render();
    });
    const sizeChartInput = body.querySelector('[data-size-chart-file]');
    sizeChartInput?.addEventListener('change', async () => {
      const file = sizeChartInput.files?.[0];
      sizeChartInput.value = '';
      if (!file) return;
      sizeChartBusy = true;
      render();
      try {
        const prepared = await prepareImage(file, { maxEdge: 1400, quality: 0.92, background: '#fff' });
        const parsed = await api.parseSizeChart({ dataUrl: prepared.dataUrl });
        if (parsed.garmentType === 'bottom') throw new Error('请上传上衣尺码表，裤长不能按肩部起算。');
        chartSource = '识别结果，请核对原表';
        sizeChart = parsed.sizes;
        selectedSize = sizeChart[Math.min(1, sizeChart.length - 1)].size;
        showSizeRuler = true;
        toast(`已通过华为云 MaaS 识别 ${sizeChart.length} 个尺码并叠加衣长落点线`);
      } catch (err) {
        toast(err.message);
      } finally {
        sizeChartBusy = false;
        render();
      }
    });

    // Bind URL image fetch form
    const urlForm = body.querySelector('[data-url-form]');
    urlForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = urlForm.querySelector('input[name="imageUrl"]');
      const rawUrl = String(input?.value || '').trim();
      if (!rawUrl) {
        toast('请先粘贴商品图片的 https:// 链接');
        return;
      }
      await handleGarmentUrlFetch(activeSlotIndex, rawUrl);
      if (input) input.value = '';
    });

    // Bind fit form
    const fitForm = body.querySelector('[data-fit-form]');
    fitForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      Object.assign(measurements, Object.fromEntries(new FormData(fitForm)));
      try {
        busy = '正在匹配身材模特…';
        render();
        const { profile } = await api.matchProfile(measurements);
        personUrl = profile.modelImageUrl;
        personGenderTab = profile.gender;
        personLabel = `${profile.genderLabel} · ${profile.buildLabel}（${profile.weightKg}kg）`;
        toast(`已为你匹配：${personLabel}`);
      } catch (err) {
        toast(err.message);
      } finally {
        busy = '';
        render();
      }
    });

    // Delegate button clicks
    body.onclick = async (event) => {
      const btn = event.target.closest('button');
      if (!btn || btn.disabled) return;

      if (btn.hasAttribute('data-show-garments')) {
        body.querySelector('.vt-garment-slots')?.closest('section')?.scrollIntoView({
          block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
        });
        return;
      }
      if (btn.hasAttribute('data-pick-product')) {
        body.querySelector('[data-garment-file="' + activeSlotIndex + '"]')?.click();
        return;
      }
      if (btn.hasAttribute('data-native-taobao')) {
        window.DalemeNative?.captureFromTaobao?.();
        return;
      }
      if (btn.dataset.viewMode) {
        viewMode = btn.dataset.viewMode;
        render();
        return;
      }
      if (btn.hasAttribute('data-clear-queue')) {
        autoLayerQueue = [];
        toast('已取消后续自动叠穿队列');
        render();
        return;
      }
      if (btn.hasAttribute('data-purge-person')) {
        await purgeUploadedPersonPhotos();
        return;
      }
      if (btn.dataset.analyzeSlot !== undefined) {
        const idx = Number(btn.dataset.analyzeSlot);
        const target = slots[idx];
        if (target?.imageUrl) await autoAnalyzeGarment(idx, target.imageUrl, target.name || '');
        return;
      }
      if (btn.dataset.decide) {
        await submitDecision(btn.dataset.decide);
        return;
      }
      if (btn.hasAttribute('data-build-poster')) {
        await openDecisionPoster();
        return;
      }
      if (btn.hasAttribute('data-toggle-ruler')) {
        showSizeRuler = !showSizeRuler;
        render();
        return;
      }
      if (btn.dataset.selectSize) {
        selectedSize = btn.dataset.selectSize;
        showSizeRuler = true;
        render();
        return;
      }
      if (btn.dataset.switchSlot !== undefined) {
        activeSlotIndex = Number(btn.dataset.switchSlot);
        render();
        return;
      }
      if (btn.dataset.gender) {
        personGenderTab = btn.dataset.gender;
        render();
        return;
      }
      if (btn.dataset.selectModel) {
        personUrl = btn.dataset.selectModel;
        basePersonUrl = btn.dataset.selectModel;
        layerHistory.length = 0;
        criticResult = null;
        personLabel = btn.dataset.modelLabel || '参考模特';
        render();
        return;
      }
      if (btn.dataset.layerNext) {
        const curSlot = currentSlot();
        const curTask = currentTask(curSlot);
        if (!curTask?.resultUrl) return;
        layerHistory.push({
          personUrl,
          garmentName: curSlot.name || curSlot.label,
          category: curSlot.category,
          resultUrl: curTask.resultUrl,
        });
        personUrl = curTask.resultUrl;
        personLabel = `${personLabel.split('（已穿')[0]}（已穿 ${layerHistory.map((l) => l.garmentName).join(' + ')}）`;
        slots.splice(1);
        activeSlotIndex = 0;
        slots[0].imageUrl = '';
        slots[0].rawDataUrl = '';
        slots[0].name = '';
        slots[0].category = btn.dataset.layerNext;
        slots[0].photoType = 'auto';
        criticResult = null;
        toast(`已固定上身效果，请上传下一件${btn.dataset.layerNext === 'bottom' ? '裤子/半裙' : '上装/外套'}继续全身叠穿！`);
        render();
        return;
      }
      if (btn.hasAttribute('data-undo-layer')) {
        const prev = layerHistory.pop();
        if (prev) {
          personUrl = prev.personUrl;
          criticResult = null;
          if (!layerHistory.length) personLabel = personLabel.split('（已穿')[0];
          toast('已撤销上一层叠穿');
          render();
        }
        return;
      }
      if (btn.hasAttribute('data-reset-layers')) {
        if (basePersonUrl) personUrl = basePersonUrl;
        layerHistory.length = 0;
        personLabel = personLabel.split('（已穿')[0];
        criticResult = null;
        toast('已还原为原始人物照');
        render();
        return;
      }
      if (btn.dataset.criticScene) {
        criticScene = btn.dataset.criticScene;
        criticResult = null;
        render();
        return;
      }
      if (btn.hasAttribute('data-run-critic')) {
        await runTryonCritic();
        return;
      }
      if (btn.hasAttribute('data-run-activation')) {
        await runWardrobeActivation();
        return;
      }
      if (btn.dataset.cropSlot !== undefined) {
        const idx = Number(btn.dataset.cropSlot);
        const s = slots[idx];
        const src = s.rawDataUrl || s.imageUrl;
        if (!src) return;
        const cropped = await openCropperSheet(src);
        if (cropped) {
          await saveCroppedGarment(idx, cropped);
        }
        return;
      }
      if (btn.dataset.removeSlot !== undefined) {
        slots.splice(Number(btn.dataset.removeSlot), 1);
        activeSlotIndex = 0;
        render();
        return;
      }
      if (btn.hasAttribute('data-add-slot')) {
        slots.push({
          id: 'B',
          label: '款色 B',
          imageUrl: '',
          rawDataUrl: '',
          name: '',
          category: slots[0].category,
          photoType: slots[0].photoType,
        });
        activeSlotIndex = 1;
        render();
        return;
      }
      if (btn.dataset.setCat) {
        currentSlot().category = btn.dataset.setCat;
        render();
        return;
      }
      if (btn.dataset.setPtype) {
        currentSlot().photoType = btn.dataset.setPtype;
        render();
        return;
      }
      if (btn.dataset.pickQuick) {
        const s = currentSlot();
        s.imageUrl = btn.dataset.pickQuick;
        s.rawDataUrl = '';
        s.name = btn.dataset.quickName || '';
        s.category = btn.dataset.quickCat || 'top';
        s.photoType = 'flat-lay';
        toast(`已选入「${s.name}」到${s.label}`);
        render();
        return;
      }
      if (btn.hasAttribute('data-run-tryon')) {
        await runTryonForReadySlots();
        return;
      }
    };

    if (anyRunning) {
      pollTimer = setTimeout(pollRunningJobs, 2000);
      tickTimer = setInterval(() => {
        const overlaySpan = body.querySelector('.vt-stage-overlay span:last-child');
        const task = currentTask();
        if (overlaySpan && task?.status === 'running') {
          const sec = Math.max(1, Math.round((Date.now() - (runStartedAt.get(task.id) || Date.now())) / 1000));
          overlaySpan.textContent = `已用时 ${sec} 秒（约需 15–25 秒）`;
        }
      }, 1000);
    }
  }

  async function handlePersonUpload(file) {
    lastError = '';
    busy = '正在上传你的全身照…';
    render();
    try {
      const prepared = await prepareImage(file, { maxEdge: 1600, quality: 0.94, background: '#fff' });
      if (Math.min(prepared.width, prepared.height) < 120) {
        throw new Error('照片分辨率太低，请使用更清晰的全身照');
      }
      const { url } = await api.uploadImage(prepared.dataUrl);
      if (!body.isConnected) return;
      personUrl = url;
      basePersonUrl = url;
      layerHistory.length = 0;
      criticResult = null;
      personLabel = '本人全身照';
      toast('已切换为你上传的全身照');
    } catch (err) {
      lastError = '人物照上传失败：' + err.message;
      toast(lastError);
    } finally {
      busy = '';
      render();
    }
  }

  async function saveCroppedGarment(idx, dataUrl, defaultName = '') {
    lastError = '';
    busy = '正在保存商品图…';
    render();
    try {
      const { url } = await api.uploadImage(dataUrl);
      if (!body.isConnected) return;
      slots[idx].imageUrl = url;
      activeSlotIndex = idx;
      if (defaultName && !slots[idx].name) slots[idx].name = defaultName;
      toast('商品图已显示！可直接点「立即生成真实上身效果」，或点右上角「裁剪」去背景');
    } catch (err) {
      lastError = '商品图上传失败：' + err.message;
      toast(lastError);
    } finally {
      busy = '';
      render();
    }
  }

  async function handleGarmentUrlFetch(idx, rawUrl) {
    lastError = '';
    activeSlotIndex = idx;
    busy = '正在从链接拉取商品图片…';
    render();
    try {
      const { url } = await api.uploadFromUrl(rawUrl);
      if (!body.isConnected) return;
      slots[idx].imageUrl = url;
      slots[idx].rawDataUrl = '';
      toast('远程商品图已拉取成功！正在通过华为云 MaaS 自动识别品类与主色…');
      void autoAnalyzeGarment(idx, url, '');
    } catch (err) {
      lastError = '链接拉图失败：' + err.message;
      toast(lastError);
    } finally {
      busy = '';
      render();
    }
  }

  async function handleGarmentUpload(idx, file) {
    lastError = '';
    activeSlotIndex = idx;
    busy = '正在处理并上传商品图…';
    render();
    try {
      const prepared = await prepareImage(file, { maxEdge: 1600, quality: 0.94, background: '#fff' });
      slots[idx].rawDataUrl = prepared.dataUrl;
      const rawName = file.name ? file.name.replace(/\.[^.]+$/, '').slice(0, 24) : '';
      const defaultName = /[\u4e00-\u9fa5]/.test(rawName) ? rawName : '';
      const { url } = await api.uploadImage(prepared.dataUrl);
      if (!body.isConnected) return;
      slots[idx].imageUrl = url;
      if (defaultName && !slots[idx].name) slots[idx].name = defaultName;
      toast('商品图已上传！正在通过华为云 MaaS 自动识别品类、主色与风格…');
      void autoAnalyzeGarment(idx, url, defaultName);
    } catch (err) {
      lastError = '商品图上传失败：' + err.message;
      toast(lastError);
    } finally {
      busy = '';
      render();
    }
  }

  async function runTryonForReadySlots() {
    const targets = slots.filter((s) => Boolean(s.imageUrl));
    if (!targets.length) {
      toast('请先上传至少一件衣服的商品图');
      return;
    }
    busy = '正在提交试穿任务…';
    render();
    try {
      for (const s of targets) {
        const pair = jobKey(personUrl, s);
        const { task } = await api.createVirtualTryon({
          personImageUrl: personUrl,
          garmentImageUrl: s.imageUrl,
          garmentCategory: s.category,
          garmentPhotoType: s.photoType,
          garmentName: s.name || s.label,
          forceLive: true,
        });
        jobs.set(pair, task);
        if (task.status === 'running') runStartedAt.set(task.id, Date.now());
      }
      viewMode = 'slider';
    } catch (err) {
      toast(err.message);
    } finally {
      busy = '';
      render();
    }
  }

  async function pollRunningJobs() {
    if (!body.isConnected) return;
    let changed = false;
    for (const s of slots) {
      if (!s.imageUrl) continue;
      const pair = jobKey(personUrl, s);
      const task = jobs.get(pair);
      if (task?.status !== 'running') continue;
      try {
        const { task: latest } = await api.getVirtualTryon(task.id);
        jobs.set(pair, latest);
        changed = true;
        if (latest.status === 'succeeded') {
          toast(`${s.label} 试穿效果已生成！`);
          void runWardrobeActivation(true);
          const doneNow = slots.filter((x) => currentTask(x)?.status === 'succeeded');
          if (doneNow.length >= 2) {
            viewMode = 'sidebyside';
          }
          // Auto-continue sequential full-outfit queue from "今天怎么穿"
          if (autoLayerQueue.length && s === slots[0]) {
            const nextPiece = autoLayerQueue.shift();
            layerHistory.push({
              personUrl,
              garmentName: s.name || s.label,
              category: s.category,
              resultUrl: latest.resultUrl,
            });
            personUrl = latest.resultUrl;
            personLabel = `${personLabel.split('（已穿')[0]}（已穿 ${layerHistory.map((l) => l.garmentName).join(' + ')}）`;
            slots[0].imageUrl = nextPiece.imageUrl;
            slots[0].rawDataUrl = '';
            slots[0].name = nextPiece.name;
            slots[0].category = nextPiece.category;
            slots[0].photoType = 'flat-lay';
            slots[0].aiMeta = { color: nextPiece.color, style: '衣橱搭配', fit: '合身', wardrobeCategory: nextPiece.wardrobeCategory };
            toast(`第 ${layerHistory.length} 件已穿好，自动继续叠穿「${nextPiece.name}」…`);
            render();
            void runTryonForReadySlots();
            return;
          }
        }
      } catch {
        // Keep polling on transient error
      }
    }
    if (changed || slots.some((s) => currentTask(s)?.status === 'running')) render();
  }

  async function runTryonCritic() {
    const succeeded = slots
      .map((s) => ({ slot: s, task: currentTask(s) }))
      .filter(({ task: t }) => t?.status === 'succeeded' && t.resultUrl);
    if (!succeeded.length) {
      toast('请先生成试穿效果图');
      return;
    }
    criticLoading = true;
    render();
    try {
      reviewedKey = reviewKey();
      criticResult = await api.tryonCritic({
        personSummary: personLabel,
        scene: criticScene,
        items: succeeded.map(({ slot: s, task: t }) => ({
          id: s.id,
          label: s.name || s.label,
          garmentName: s.name || s.label,
          category: s.category,
          resultImageUrl: t.resultUrl,
        })),
      });
      toast(criticResult.demo ? '视觉复审暂不可用，未评分' : succeeded.length >= 2 ? 'AI 双色上身决胜评选完成' : 'AI 上身视觉诊断完成');
    } catch (err) {
      toast('上身诊断失败：' + err.message);
    } finally {
      criticLoading = false;
      render();
    }
  }

  async function runWardrobeActivation(silent = false) {
    const slot = currentSlot();
    if (!slot?.imageUrl) return;
    activationLoading = true;
    if (!silent) render();
    try {
      activationKey = candidateKey();
      activationResult = await api.wardrobeActivation({
        garmentCategory: slot.aiMeta?.wardrobeCategory || (slot.category === 'bottom' ? 'bottom' : 'top'),
        garmentName: slot.name || slot.label,
        garmentColors: slot.aiMeta?.color ? [slot.aiMeta.color] : undefined,
        priceYuan: activationPrice ? Number(activationPrice) : undefined,
      });
    } catch (err) {
      if (!silent) toast(err.message);
    } finally {
      activationLoading = false;
      render();
    }
  }

  async function autoAnalyzeGarment(idx, imageUrl, fileHint = '') {
    if (!slots[idx]) return;
    analyzingSlotIndex = idx;
    render();
    try {
      const info = await api.analyzeGarment({ imageUrl, fileHint });
      if (!body.isConnected || !slots[idx]) return;
      const oldPair = jobKey(personUrl, slots[idx]);
      const existingJob = jobs.get(oldPair);
      slots[idx].category = info.category || slots[idx].category;
      if (info.photoType && info.photoType !== 'auto') slots[idx].photoType = info.photoType;
      if (existingJob) {
        const newPair = jobKey(personUrl, slots[idx]);
        if (newPair !== oldPair) {
          jobs.delete(oldPair);
          jobs.set(newPair, existingJob);
        }
      }
      if (info.name) slots[idx].name = info.name;
      slots[idx].aiMeta = {
        color: info.color,
        style: info.style,
        material: info.material,
        season: info.season,
        fit: info.fit,
        wardrobeCategory: info.wardrobeCategory,
      };
      toast(`AI 已自动建档：${info.name}（${info.color} · ${info.style}）`);
      if (idx === activeSlotIndex) {
        void runWardrobeActivation(true);
      }
    } catch {
      // Keep uploaded image usable even if vision tagging fails
    } finally {
      if (analyzingSlotIndex === idx) analyzingSlotIndex = -1;
      render();
    }
  }

  async function purgeUploadedPersonPhotos() {
    const toDelete = [...new Set([personUrl, basePersonUrl].filter((u) => typeof u === 'string' && u.startsWith('/uploads/')))];
    if (!toDelete.length) return;
    try {
      const res = await api.purgePersonPhotos({ urls: toDelete });
      const fallbackModel = models.find((m) => m.gender === (personGenderTab === 'male' ? 'male' : 'female')) || models[0];
      personUrl = fallbackModel.imageUrl;
      basePersonUrl = fallbackModel.imageUrl;
      personLabel = fallbackModel.label || '女 · 标准体型';
      layerHistory.length = 0;
      criticResult = null;
      toast(res.message || '已删除本人照原图');
      render();
    } catch (err) {
      toast('删除失败：' + err.message);
    }
  }

  async function submitDecision(action) {
    const slot = currentSlot();
    const task = currentTask(slot);
    decisionBusy = true;
    render();
    try {
      const priceNum = Number(activationPrice) || null;
      const dupRisk = Boolean(activationResult?.duplicates?.length);
      const reason =
        action === 'skip'
          ? dupRisk
            ? `撞衫雷达预警（规则匹配 ${activationResult.duplicates[0].similarity} 分），暂不购买`
            : `试穿后暂不购买`
          : `决定购买（${activationResult ? `激活 ${activationResult.activationRate}%` : '未测算衣橱'}）`;
      const res = await api.recordDecision({
        action,
        garmentName: slot.name || slot.label,
        color: slot.aiMeta?.color || '中性色',
        category: slot.aiMeta?.wardrobeCategory || slot.category,
        priceYuan: priceNum,
        duplicateRisk: dupRisk,
        reason: decision()[0] + ' · ' + reason,
        imageUrl: slot.imageUrl || task?.resultUrl || null,
        addToWardrobe: action === 'buy',
      });
      ledgerData = res.ledger;
      if (res.addedWardrobeItem) {
        void refresh();
        toast(`已记入理性入手并同步加入衣橱（${res.addedWardrobeItem.id}）`);
      } else {
        toast(action === 'skip' ? `已记录。未购商品标价合计 ¥${ledgerData.savedYuan}` : '已记录买前决策');
      }
    } catch (err) {
      toast('记录失败：' + err.message);
    } finally {
      decisionBusy = false;
      render();
    }
  }

  async function openDecisionPoster() {
    const succeeded = slots
      .map((s) => ({ slot: s, task: currentTask(s) }))
      .filter(({ task: t }) => t?.status === 'succeeded' && t.resultUrl);
    if (!succeeded.length) {
      toast('请先生成试穿效果图');
      return;
    }
    posterBusy = true;
    render();
    try {
      const isDual = succeeded.length >= 2;
      const first = succeeded[0];
      const second = succeeded[1];
      const fitInfo = computeSizeFit(sizeChart, selectedSize, measurements.heightCm, measurements.weightKg, measurements.gender);
      const curFit = currentSlot().category === 'bottom' ? null : fitInfo.current;
      const dataUrl = await generateDecisionPoster({
        leftUrl: isDual ? first.task.resultUrl : personUrl,
        rightUrl: isDual ? second.task.resultUrl : first.task.resultUrl,
        leftLabel: isDual ? first.slot.name || first.slot.label : '人物原照',
        rightLabel: isDual ? second.slot.name || second.slot.label : first.slot.name || '真人上身效果',
        title: isDual ? '双色真人试穿对比决策卡' : `${first.slot.name || '候选单品'} · 买前决策卡`,
        scene: criticScene,
        priceYuan: activationPrice || '',
        advice: decision(),
        critic: criticResult,
        activation: activationResult,
        sizeSummary: curFit ? `${curFit.size}码（${chartSource} · 参考衣长 ${curFit.lengthCm}cm · ${curFit.hemZone}）` : '',
      });
      const { sheet, close } = openSheet(
        `<div class="poster-sheet">
          <div class="sheet-head">
            <h3>买前决策对比海报（可发给好友帮选色）</h3>
            <button type="button" class="link" data-sheet-close>关闭</button>
          </div>
          <div class="poster-preview-wrap">
            <img src="${dataUrl}" alt="买前决策对比海报" class="poster-preview-img" />
          </div>
          <div class="cropper-actions">
            <button type="button" class="btn btn--ghost btn--sm" data-sheet-close>返回试穿台</button>
            <a class="btn btn--primary btn--sm" href="${dataUrl}" download="daleme-decision-poster.png">下载高清海报 PNG</a>
          </div>
        </div>`
      );
      sheet.querySelectorAll('[data-sheet-close]').forEach((el) => el.addEventListener('click', close));
    } catch (err) {
      toast('海报生成失败：' + err.message);
    } finally {
      posterBusy = false;
      render();
    }
  }

  // Support Ctrl+V pasting a Taobao screenshot straight onto the page
  const onPaste = (e) => {
    const item = Array.from(e.clipboardData?.items || []).find((i) => i.type.startsWith('image/'));
    if (!item) return;
    const file = item.getAsFile();
    if (file) void handleGarmentUpload(activeSlotIndex, file);
  };
  window.addEventListener('paste', onPaste);

  render();

  if (autoStartOutfit && tryon.configured && slots[0].imageUrl) {
    toast(`已导入整套搭配，正在自动为您逐层真人试穿「${slots[0].name}」…`);
    void runTryonForReadySlots();
  }

  return () => {
    clearTimeout(pollTimer);
    clearInterval(tickTimer);
    window.removeEventListener('paste', onPaste);
    delete window.__dalemeReceiveNativeCapture;
  };
}
