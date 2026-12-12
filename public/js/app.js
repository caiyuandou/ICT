import { refresh, state } from './store.js';
import { icon } from './ui.js';
import { renderHome } from './views/home.js';
import { renderToday } from './views/today.js';
import { renderTryon } from './views/tryon.js';
import { renderWardrobe } from './views/wardrobe.js';
import { renderCart } from './views/cart.js';
import { renderCatalog } from './views/catalog.js';
import { renderVirtualTryon } from './views/virtualtryon.js';
import { renderComparison } from './views/comparison.js';
import { renderStudio3d } from './views/studio3d.js';
import { renderCinema } from './views/cinema.js';
import { renderAssistant } from './views/assistant.js';
import { renderEval } from './views/eval.js';

const TABS = [
  { key: 'home', label: '首页', icon: 'home' },
  { key: 'vtryon', label: '真试穿', icon: 'camera' },
  { key: 'assistant', label: 'AI助手', icon: 'sparkle' },
  { key: 'today', label: '今天', icon: 'sun' },
  { key: 'wardrobe', label: '衣橱', icon: 'closet' },
];

const VIEWS = {
  home: renderHome,
  today: renderToday,
  assistant: renderAssistant,
  tryon: renderTryon,
  wardrobe: renderWardrobe,
  cart: renderCart,
  catalog: renderCatalog,
  vtryon: renderVirtualTryon,
  compare: renderComparison,
  studio3d: renderStudio3d,
  cinema: renderCinema,
  eval: renderEval,
};

function currentRoute() {
  const raw = location.hash.replace(/^#\/?/, '').split('?')[0].trim();
  return VIEWS[raw] ? raw : 'home';
}

function renderTabbar(active) {
  const bar = document.getElementById('tabbar');
  if (!bar) return;
  bar.innerHTML = TABS.map(
    (tab) => `<a class="tab${tab.key === active ? ' is-active' : ''}" href="#/${tab.key}" ${
      tab.key === active ? 'aria-current="page"' : ''
    }>
      <span class="tab-icon">${icon(tab.icon, 21)}</span>
      <span>${tab.label}</span>
    </a>`
  ).join('');
}

let renderToken = 0;
let disposeView = null;

async function render() {
  const route = currentRoute();
  const token = ++renderToken;
  disposeView?.();
  disposeView = null;
  renderTabbar(route);
  const root = document.getElementById('app');
  if (!root) return;
  root.classList.toggle('app--studio3d', route === 'studio3d' || route === 'cinema');
  root.classList.toggle('app--wide', route === 'vtryon' || route === 'eval');
  root.innerHTML = '';
  window.scrollTo(0, 0);
  try {
    const dispose = await VIEWS[route](root, { navigate: (next) => (location.hash = `#/${next}`) });
    if (typeof dispose === 'function') {
      if (token === renderToken) disposeView = dispose;
      else dispose();
    }
  } catch (err) {
    if (token !== renderToken) return;
    const node = document.getElementById('app');
    if (!node) return;
    node.innerHTML = `<div class="fatal">
      <div class="empty-art">${icon('info', 24)}</div>
      <h1>页面加载失败</h1>
      <p>${String(err.message || err)}</p>
      <button class="btn btn--dark" type="button" id="retry-render">重新加载</button>
    </div>`;
    node.querySelector('#retry-render').addEventListener('click', () => render());
  }
}

async function boot() {
  const root = document.getElementById('app');
  root.innerHTML = `<div class="fatal">
    <span class="spinner" style="width:24px;height:24px"></span>
    <p>正在打开你的衣橱…</p>
  </div>`;
  try {
    await refresh();
  } catch (err) {
    root.innerHTML = `<div class="fatal">
      <div class="empty-art">${icon('info', 24)}</div>
      <h1>暂时连不上服务</h1>
      <p>${String(err.message || '请确认服务已启动，再刷新页面。')}</p>
      <button class="btn btn--dark" type="button" id="retry-boot">重试</button>
    </div>`;
    root.querySelector('#retry-boot')?.addEventListener('click', boot);
    return;
  }
  render();
}

window.addEventListener('hashchange', render);

if (state.ready) {
  render();
} else {
  boot();
}
