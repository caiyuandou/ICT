import { state } from '../store.js';
import { icon, escapeHtml as esc, openSheet, toast } from '../ui.js';

const looks = [
  ['风衣的层次感', '用浅色内搭提亮领口，沙色长裤延续风衣的暖色调。', 'beige-coat', 'cream-tee', 'sand-chinos'],
  ['深蓝与白', '短夹克露出一点白色内搭，直筒牛仔裤让下半身的线条更干净。', 'denim-jacket', 'cream-tee', 'blue-jeans'],
  ['针织叠穿', '用衬衫领口和袖口做点缀。喜欢低饱和度，也可以换成炭灰色针织衫。', 'gray-knit', 'white-shirt', 'pleated-skirt'],
];
const picks = ['beige-coat','stripe-knit','denim-jacket','pleated-skirt','green-hoodie','blue-linen'];
const filters = [['edit','精选'],['outer','外套'],['top','上装'],['bottom','下装'],['saved','已收藏']];
const favoritesKey = 'daleme:favorite-garments';
const href = item => '#/vtryon?item=' + encodeURIComponent(item.id);

const TICKER_ITEMS = [
  'FASHN VTON V1.5 · 30 步无损推理',
  '136 题实测 · 100% 过检 · 0 误判',
  '双色 A | B 同屏上身对比',
  '阴雨街景 · 实景原位换装零抠边',
  '预算与库存 · 程序确定性核验',
  '华为云 MAAS · RDS · OBS',
  '淘宝内悬浮弹窗 · 一键抓图试穿',
];

const SHOWCASE_MODES = {
  dual: {
    left: '/pitch/img/dual-black.png',
    right: '/pitch/img/dual-brown.png',
    leftLabel: 'A / 09 黑色',
    rightLabel: 'B / 38 深棕 · 推荐',
    tag: 'DUAL-COLOR A | B',
    title: '同一个人，双色同屏实测',
    desc: '同一身材、同一光照下左右拖动对比 09 黑色与 38 深棕色上身质感，不再被电商滤镜和模特身材误导。',
    metrics: [
      ['试穿均速', '16.72s'],
      ['激活衣橱', '5 / 5 件'],
      ['重复购买', '0 撞款'],
    ],
  },
  rain: {
    left: '/seed/models/scene-female-rainstreet.jpg',
    right: '/pitch/img/scene-rain-jacket.png',
    leftLabel: '原始街景人像',
    rightLabel: '30 步原位换装',
    tag: 'REAL-SCENE NATIVE TRY-ON',
    title: '真实街景原位换装，拒绝假白棚',
    desc: '直接在阴雨街边、欧式拱廊、室内职场等真实光影人像上原位生成衣服褶皱与阴影，告别粗糙抠图 P 图。',
    metrics: [
      ['推理步数', '30 STEPS'],
      ['光影一致', '原位重绘'],
      ['出图稳定', '12 / 12'],
    ],
  },
};

function productList(items) {
  return items.map(item => `<a class="look-row" href="${href(item)}">
    <img src="${esc(item.imageUrl)}" alt=""><div><strong>${esc(item.name)}</strong>
    <small>${esc(item.material)}</small></div><span>试穿 ${icon('arrow',16)}</span></a>`).join('');
}

function showLook(i, onClose) {
  const [title, description, ...ids] = looks[i];
  const items = ids.map(id => state.catalog.find(item => item.id === id)).filter(Boolean);
  openSheet(`<div class="sheet-head"><div><h2>${title}</h2><p>${description}</p></div>
    <button class="sheet-close" data-sheet-close aria-label="关闭">${icon('close',18)}</button></div>
    <div class="look-list"><h3>成衣库相似款</h3>${productList(items) || '<a href="#/catalog">浏览成衣库</a>'}</div>`, { onClose });
}

export function renderHome(root) {
  const clothes = state.catalog.filter(item => ['top','outer','bottom'].includes(item.category));
  let saved = new Set();
  try { saved = new Set(JSON.parse(localStorage.getItem(favoritesKey) || '[]')); } catch { /* session only */ }
  let category = 'edit';
  let showcaseMode = 'dual';

  const tickerHtml = [...TICKER_ITEMS, ...TICKER_ITEMS]
    .map(text => `<span class="k-ticker-item"><i></i>${text}</span>`)
    .join('');

  root.innerHTML = `<div class="boutique">
    <section id="feature"></section>

    <div class="k-marquee" aria-label="系统核心能力指标">
      <div class="k-marquee-track">${tickerHtml}</div>
    </div>

    <section class="collection" aria-label="试穿单品">
      <div class="collection-head">
        <div class="collection-title">
          <span class="k-index">01</span>
          <h2>精选试穿单品</h2>
        </div>
        <div class="edit-filters">${filters.map(([id, label]) =>
          `<button data-kind="${id}">${id === 'saved' ? icon('heart',14) : ''}${label}</button>`).join('')}</div>
        <a href="#/catalog">全部单品 ${icon('arrow',16)}</a>
      </div>
      <div class="rack"></div>
    </section>

    <section class="k-showcase k-reveal" aria-label="双色与实景交互实测">
      <div class="k-showcase-stage">
        <div class="k-split" id="home-split">
          <img id="home-split-r" src="${SHOWCASE_MODES.dual.right}" alt="试穿后" />
          <img id="home-split-l" src="${SHOWCASE_MODES.dual.left}" alt="对比款" style="clip-path:inset(0 50% 0 0)" />
          <div class="k-split-line" id="home-split-line"></div>
          <div class="k-split-knob" id="home-split-knob">⇄</div>
          <span class="k-split-tag l" id="home-split-lbl-l">${SHOWCASE_MODES.dual.leftLabel}</span>
          <span class="k-split-tag r" id="home-split-lbl-r">${SHOWCASE_MODES.dual.rightLabel}</span>
          <input class="k-split-range" id="home-split-range" type="range" min="6" max="94" value="50" aria-label="拖动对比前后效果" />
        </div>
      </div>
      <div class="k-showcase-copy">
        <div class="k-showcase-top">
          <span class="k-index" id="home-sc-tag">02 / ${SHOWCASE_MODES.dual.tag}</span>
          <div class="k-mode-switch" id="home-sc-tabs">
            <button type="button" class="is-active" data-sc="dual">双色 A|B</button>
            <button type="button" data-sc="rain">阴雨实景</button>
          </div>
        </div>
        <div class="k-showcase-main">
          <h2 id="home-sc-title">${SHOWCASE_MODES.dual.title}</h2>
          <p id="home-sc-desc">${SHOWCASE_MODES.dual.desc}</p>
          <div class="k-showcase-metrics" id="home-sc-metrics">
            ${SHOWCASE_MODES.dual.metrics.map(([k, v]) => `<div><span>${k}</span><strong>${v}</strong></div>`).join('')}
          </div>
        </div>
        <div class="k-showcase-actions">
          <a class="btn btn--primary a-magnetic" href="#/vtryon">进入真人试穿台 ${icon('arrow', 16)}</a>
          <a class="btn btn--ghost" href="#/assistant">体验 AI 买前防坑</a>
        </div>
      </div>
    </section>

    <div class="stories">
      <a class="k-reveal" href="/pitch/case.html">
        <div class="story-copy">
          <small>03 / CASE STUDY</small>
          <h3>同一件夹克，两种购买决定</h3>
          <p>硬性场合、预算与库存优先于视觉评分——看系统如何拦下不该买的订单。</p>
          <span>查看决策回放 ${icon('arrow',16)}</span>
        </div>
        <div class="story-media"><img src="/pitch/img/dual-brown.png" alt="深棕夹克试穿" loading="lazy"></div>
      </a>
      <a class="k-reveal" href="#/wardrobe">
        <div class="story-copy">
          <small>04 / MY WARDROBE</small>
          <h3>我的衣橱 · ${state.wardrobe.length} 件真实单品</h3>
          <p>按唯一编号回显真实单品，测算每件新衣能激活衣橱几套不重样搭配。</p>
          <span>打开衣橱档案 ${icon('arrow',16)}</span>
        </div>
        <div class="closet-sample">${state.wardrobe.slice(0,3).map(item => `<img src="${esc(item.imageUrl)}" alt="${esc(item.name)}" loading="lazy">`).join('')}</div>
      </a>
    </div>

    <footer class="boutique-foot">
      <span>${state.demoMode ? 'DALEME · 演示模式' : 'DALEME · 搭了么'}</span>
      <a href="#/assistant?tab=shopping">淘宝口碑</a>
      <a href="#/eval">评测与证据</a>
      <a href="/pitch/index.html" target="_blank" rel="noopener">在线路演 PPT ↗</a>
    </footer>
  </div>`;

  // Interactive homepage split slider
  const range = root.querySelector('#home-split-range');
  const splitL = root.querySelector('#home-split-l');
  const splitLine = root.querySelector('#home-split-line');
  const splitKnob = root.querySelector('#home-split-knob');
  const syncSplit = () => {
    const v = Number(range.value);
    splitL.style.clipPath = `inset(0 ${100 - v}% 0 0)`;
    splitLine.style.left = `${v}%`;
    splitKnob.style.left = `${v}%`;
  };
  range.addEventListener('input', syncSplit);
  syncSplit();

  // Interactive showcase mode toggle
  const scTabs = root.querySelector('#home-sc-tabs');
  scTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sc]');
    if (!btn || btn.dataset.sc === showcaseMode) return;
    showcaseMode = btn.dataset.sc;
    const cfg = SHOWCASE_MODES[showcaseMode];
    scTabs.querySelectorAll('[data-sc]').forEach(b => b.classList.toggle('is-active', b === btn));
    root.querySelector('#home-split-l').src = cfg.left;
    root.querySelector('#home-split-r').src = cfg.right;
    root.querySelector('#home-split-lbl-l').textContent = cfg.leftLabel;
    root.querySelector('#home-split-lbl-r').textContent = cfg.rightLabel;
    root.querySelector('#home-sc-tag').textContent = '02 / ' + cfg.tag;
    root.querySelector('#home-sc-title').textContent = cfg.title;
    root.querySelector('#home-sc-desc').textContent = cfg.desc;
    root.querySelector('#home-sc-metrics').innerHTML = cfg.metrics
      .map(([k, v]) => `<div><span>${k}</span><strong>${v}</strong></div>`)
      .join('');
    range.value = '50';
    syncSplit();
  });

  const rack = root.querySelector('.rack');
  const tabs = root.querySelectorAll('[data-kind]');
  function paint() {
    tabs.forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.kind === category)));
    const view = category === 'edit' ? picks.map(id => clothes.find(item => item.id === id)).filter(Boolean)
      : clothes.filter(item => category === 'saved' ? saved.has(item.id) : item.category === category);
    rack.innerHTML = view.length ? view.map((item,i) => `<article class="piece" style="--i:${Math.min(i,5)}">
      <a href="${href(item)}" aria-label="试穿${esc(item.name)}">
        <div class="piece-img"><img src="${esc(item.imageUrl)}" alt="${esc(item.name)}">
          <span>试穿这件 ${icon('arrow', 14)}</span></div>
        <div class="piece-meta">
          <strong>${esc(item.name)}</strong>
          <small>${esc(item.material)}</small>
        </div>
      </a>
      <button data-save="${esc(item.id)}" aria-label="收藏${esc(item.name)}" aria-pressed="${saved.has(item.id)}">${icon('heart',18)}</button>
    </article>`).join('') : '<div class="rack-empty">点单品上的爱心，把想试的衣服存到这里。<button>去挑选</button></div>';
    window.__dalemeMotion?.observeRoute(rack);
  }
  tabs.forEach(tab => tab.onclick = () => {
    if (category === tab.dataset.kind) return;
    category = tab.dataset.kind;
    paint();
  });
  rack.onclick = e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const id = btn.dataset.save;
    if (!id) { tabs[0].click(); return; }
    if (saved.has(id)) saved.delete(id);
    else saved.add(id);
    try { localStorage.setItem(favoritesKey, JSON.stringify([...saved])); }
    catch { toast('当前收藏仅在本页保留'); }
    btn.setAttribute('aria-pressed', String(saved.has(id)));
    if (category === 'saved') paint();
  };
  paint();
  return window.mountDalemeCover(root.querySelector('#feature'), { onLook: showLook });
}
