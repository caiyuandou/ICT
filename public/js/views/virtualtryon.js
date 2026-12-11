import { api } from '../api.js';
import { state } from '../store.js';
import { prepareImage } from '../image.js';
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

const jobs = new Map();

let personUrl = '';
let basePersonUrl = '';
let personLabel = '女 · 标准体型';
let personGenderTab = 'female';
let activeSlotIndex = 0;
let compareSplit = 50;
let viewMode = 'slider'; // 'slider' | 'after' | 'before'
const measurements = { gender: 'female', weightKg: '', heightCm: '' };
const layerHistory = [];
let criticScene = '日常通勤';
let criticResult = null;
let criticLoading = false;
let activationPrice = '299';
let activationResult = null;
let activationLoading = false;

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
  root.innerHTML = `<section class="page vt-live">
    <header class="page-head">
      <a class="back" href="#/home">${icon('chevron', 16)} 首页</a>
      <div class="page-title">
        <h1>AI 真人试穿</h1>
        <p>选身材模特或传自己全身照 · 上传任意淘宝商品图真实上身</p>
      </div>
    </header>
    <div class="vt-live-body">正在连接试穿引擎…</div>
  </section>`;

  const body = root.querySelector('.vt-live-body');
  const { models, tryon } = await api.getProfile();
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

    let stageInner = '';
    if (resultUrl && viewMode === 'slider') {
      stageInner = `<div class="vt-compare-slider" data-slider>
        <img class="vt-stage-img" src="${esc(resultUrl)}" alt="试穿效果" />
        <div class="vt-compare-before" style="clip-path: inset(0 ${100 - compareSplit}% 0 0)">
          <img class="vt-stage-img" src="${esc(personUrl)}" alt="人物原照" />
        </div>
        <div class="vt-compare-handle" style="left:${compareSplit}%"><span>↔</span></div>
        <span class="vt-compare-tag is-left">原照</span>
        <span class="vt-compare-tag is-right">上身效果</span>
        <input class="vt-compare-range" type="range" min="0" max="100" value="${compareSplit}" aria-label="原图与试穿对比滑块" />
      </div>`;
    } else {
      const displaySrc = resultUrl && viewMode !== 'before' ? resultUrl : personUrl;
      stageInner = `<div class="vt-stage-single">
        <img class="vt-stage-img" src="${esc(displaySrc)}" alt="${resultUrl && viewMode !== 'before' ? '试穿效果' : '人物原照'}" />
        ${
          waiting
            ? `<div class="vt-stage-overlay">
                <span class="spinner"></span>
                <strong>AI 正在把衣服穿到人物身上…</strong>
                <span>已用时 ${elapsedSec} 秒（约需 15–25 秒）</span>
              </div>`
            : ''
        }
      </div>`;
    }

    const succeededSlots = slots
      .map((s) => ({ slot: s, task: currentTask(s) }))
      .filter(({ task: t }) => t?.status === 'succeeded' && t.resultUrl);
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
            </div>`
          : `<p class="muted vt-stage-caption">当前人物：${esc(personLabel)}${slot.imageUrl ? ` · 已选衣服：${esc(slot.name || slot.label)}` : ' · 请在下方上传任意淘宝商品图'}</p>`
      }
      ${task?.status === 'failed' ? `<p class="vt-error-msg">${esc(task.error || '试穿生成失败，请重试')}</p>` : ''}
    </section>
    ${renderCriticPanel(succeededSlots)}
    ${renderActivationPanel(slot)}`;
  }

  function renderCriticPanel(succeededSlots) {
    if (!succeededSlots.length && !criticResult) return '';
    const scenes = ['日常通勤', '见客户', '约会聚会', '周末休闲'];
    return `<section class="card vt-critic-card">
      <div class="vt-critic-head">
        <div>
          <strong>AI 上身视觉复审（生成 → 判别闭环）</strong>
          <p class="muted">将真实生成的上身效果图回传视觉模型，从版型、配色、场景给出买前决策</p>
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
                <span class="pill">${criticResult.demo ? '本地知识库复审' : '华为云 MaaS 视觉复审'}</span>
                ${criticResult.winnerLabel ? `<span class="pill vt-winner-pill">决胜推荐：${esc(criticResult.winnerLabel)}</span>` : ''}
              </div>
              <p class="vt-critic-summary">${esc(criticResult.summary)}</p>
              ${criticResult.winnerReason ? `<div class="vt-winner-box"><strong>双色上身决胜理由：</strong>${esc(criticResult.winnerReason)}</div>` : ''}
              <div class="vt-score-grid">
                ${[
                  ['版型合身度', criticResult.scores?.fit ?? 85],
                  ['色彩协调度', criticResult.scores?.colorHarmony ?? 85],
                  ['场景适配度', criticResult.scores?.sceneFit ?? 85],
                ]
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
          <strong>购前衣橱激活指数（理性消费 · 减少退货闲置）</strong>
          <p class="muted">实时测算这件想买的衣服能激活你现有衣橱多少件单品与不重样套数</p>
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
                  <span>${activationResult.costPerWear ? `预估单次穿着成本` : '覆盖高频场景'}</span>
                </div>
              </div>
              <div class="assistant-result-meta">
                <span class="pill vt-verdict-pill">${esc(activationResult.grade)}</span>
                ${activationResult.coveredScenes.map((s) => `<span class="pill">${esc(s)}</span>`).join('')}
              </div>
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

  function render() {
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

    body.innerHTML = `
      ${renderStage()}

      ${
        hasNativeBridge()
          ? `<section class="vt-native-bar">
              <button type="button" class="btn btn--primary btn--sm" data-native-taobao>去淘宝浮窗采图</button>
              <button type="button" class="btn btn--dark btn--sm" data-native-ar>相机实时 AR 试穿</button>
            </section>`
          : ''
      }

      <section class="card vt-step-card">
        <div class="vt-step-head">
          <span class="vt-step-num">1</span>
          <div>
            <h3>选模特 或 拍/传本人全身照</h3>
            <p class="muted">直接点选下方身材模特，或上传自己正面站立全身照</p>
          </div>
        </div>

        <div class="vt-person-actions">
          <label class="btn btn--dark btn--sm vt-file-label">
            ${icon('plus', 15)} 上传本人全身照
            <input type="file" accept="image/*" data-person-file="album" ${busy ? 'disabled' : ''} />
          </label>
          <label class="btn btn--ghost btn--sm vt-file-label">
            ${icon('camera', 15)} 手机拍全身照
            <input type="file" accept="image/*" capture="user" data-person-file="camera" ${busy ? 'disabled' : ''} />
          </label>
          <div class="vt-gender-tabs">
            <button type="button" class="chip${personGenderTab === 'female' ? ' is-active' : ''}" data-gender="female">女模特</button>
            <button type="button" class="chip${personGenderTab === 'male' ? ' is-active' : ''}" data-gender="male">男模特</button>
          </div>
        </div>

        <div class="vt-model-strip">
          ${visibleModels
            .map((m) => {
              const shortLabel = (m.label || '').split('·')[1]?.trim() || m.label || m.build;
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
            <h3>上传任意淘宝商品图（支持框选裁剪 & 双色对比）</h3>
            <p class="muted">支持商品白底图、淘宝详情截图或模特穿搭图，支持 Ctrl+V 直接粘贴</p>
          </div>
        </div>

        <div class="vt-garment-slots">
          ${slots
            .map(
              (s, idx) => `<div class="vt-garment-box${idx === activeSlotIndex ? ' is-active' : ''}" data-focus-slot="${idx}">
                <div class="vt-garment-box-head">
                  <strong>${esc(s.label)}</strong>
                  <div class="vt-garment-box-ops">
                    ${s.imageUrl ? `<button type="button" class="link-btn" data-crop-slot="${idx}">裁剪</button>` : ''}
                    ${idx === 1 ? `<button type="button" class="link-btn" data-remove-slot="1">移除</button>` : ''}
                  </div>
                </div>
                <label class="vt-garment-drop" data-drop-slot="${idx}">
                  ${
                    s.imageUrl
                      ? `<img src="${esc(s.imageUrl)}" alt="${esc(s.label)}" /><span class="vt-garment-replace">点击更换</span>`
                      : `<span>${icon('plus', 20)}<br />点击选图或拖入淘宝商品图</span>`
                  }
                  <input type="file" accept="image/*" data-garment-file="${idx}" ${busy ? 'disabled' : ''} />
                </label>
                <input type="text" class="vt-garment-name" data-slot-name="${idx}" value="${esc(s.name)}" placeholder="备注名称（如 黑色工装外套）" />
              </div>`
            )
            .join('')}
          ${
            slots.length < 2
              ? `<button type="button" class="vt-add-second" data-add-slot ${busy ? 'disabled' : ''}>
                  ${icon('plus', 20)}
                  <strong>添加同款第二色</strong>
                  <span>两色同时穿在身上对比</span>
                </button>`
              : ''
          }
        </div>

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
          <summary>也可从我的衣橱或成衣库快速挑一件试穿（同样走真实 AI 生成）</summary>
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
    `;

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
      });
    });
    const priceInput = body.querySelector('[data-activation-price]');
    priceInput?.addEventListener('input', () => {
      activationPrice = priceInput.value;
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

      if (btn.hasAttribute('data-native-taobao')) {
        window.DalemeNative?.captureFromTaobao?.();
        return;
      }
      if (btn.hasAttribute('data-native-ar')) {
        window.DalemeNative?.openArCamera?.();
        return;
      }
      if (btn.dataset.viewMode) {
        viewMode = btn.dataset.viewMode;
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
      toast('商品图已上传！可直接试穿，如需切掉淘宝截图多余区域可点右上角「裁剪」');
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
    busy = '正在提交真实试穿任务…';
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
      toast(succeeded.length >= 2 ? 'AI 双色上身决胜评选完成' : 'AI 上身视觉诊断完成');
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
      activationResult = await api.wardrobeActivation({
        garmentCategory: slot.category === 'bottom' ? 'bottom' : 'top',
        garmentName: slot.name || slot.label,
        priceYuan: activationPrice ? Number(activationPrice) : undefined,
      });
    } catch (err) {
      if (!silent) toast(err.message);
    } finally {
      activationLoading = false;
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

  return () => {
    clearTimeout(pollTimer);
    clearInterval(tickTimer);
    window.removeEventListener('paste', onPaste);
    delete window.__dalemeReceiveNativeCapture;
  };
}
