import { refresh, state } from './store.js';
import { icon, openSheet } from './ui.js';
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
  { key: 'vtryon', label: '试穿', icon: 'camera' },
  { key: 'assistant', label: 'AI 助手', icon: 'sparkle' },
  { key: 'today', label: '今日搭配', icon: 'sun' },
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

const bridge = window.DalemeNative;
const popup = Boolean(bridge?.minimizePopup);
document.body.classList.toggle('floating-studio', popup);
document.body.classList.toggle('native-app', Boolean(bridge));
const head = document.getElementById('site-head');
const bar = document.getElementById('tabbar');
const actions = `
  <a href="#/catalog" aria-label="搜索成衣库">${icon('search',22)}</a>
  <a href="#/cart" aria-label="购物袋">${icon('bag',23)}<span class="cart-dot" hidden></span></a>
  <button aria-label="更多功能" data-menu>${icon('menu',23)}</button>`;

function moreMenu() {
  const {sheet, close} = openSheet(`<div class="sheet-head"><h2>更多功能</h2>
    <button class="sheet-close" data-sheet-close aria-label="关闭">${icon('close',18)}</button></div>
    <div class="tool-list">
      ${bridge ? `<button data-action="captureFromTaobao">淘宝悬浮窗</button>
      <button data-action="openArCamera">相机 AR 试穿</button>
      <button data-action="openUrlDialog">连接设置与本地模式</button>
      <button data-action="openNativeTools">手机工具</button>` : ''}
      <a href="#/catalog">成衣库</a><a href="#/assistant?tab=shopping">淘宝口碑检索</a>
      <a href="/pitch/case.html">一件夹克的购买决定</a><a href="#/eval">评测与证据</a></div>`);
  sheet.addEventListener('click', e => {
    const action = e.target.closest('[data-action]');
    if (action) { close(); bridge[action.dataset.action](); }
    else if (e.target.closest('a')) close();
  });
}

function renderTabbar(active) {
  if (!bar || !head) return;
  if (!bar.children.length) {
    const links = TABS.map(tab => `<a class="tab" href="#/${tab.key}" data-route="${tab.key}">
      <span class="tab-icon">${icon(tab.icon,23)}</span><span>${tab.label}</span></a>`).join('');
    bar.innerHTML = links + '<i class="nav-cursor"></i>';
    head.innerHTML = `<div class="head-in">
      <a class="signature" href="#/home">DALEME<span>搭了么</span></a>
      <nav class="head-nav" aria-label="主导航">${links}<i class="nav-cursor"></i></nav>
      <div class="head-tools">${actions}</div></div>`;
    head.querySelector('[data-menu]').onclick = moreMenu;
  }
  head.querySelector('.cart-dot').hidden = !state.cart.length;
  const index = TABS.findIndex(tab => tab.key === active);
  for (const nav of [bar, head.querySelector('nav')]) {
    nav.style.setProperty('--tab', Math.max(index,0));
    nav.classList.toggle('no-cursor', index < 0);
    nav.querySelectorAll('.tab').forEach(link => {
      const current = link.dataset.route === active;
      link.classList.toggle('is-active', current);
      if (current) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }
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
  root.dataset.route = route;
  root.classList.toggle('app--studio3d', route === 'studio3d' || route === 'cinema');
  root.classList.toggle('app--wide', route === 'vtryon' || route === 'eval');
  root.innerHTML = '';
  window.scrollTo(0, 0);
  try {
    const dispose = await VIEWS[route](root, { navigate: (next) => (location.hash = `#/${next}`) });
    if (token === renderToken) {
      window.__dalemeMotion?.observeRoute(root);
    }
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

const syncHeadScroll = () => {
  if (head) head.classList.toggle('is-scrolled', window.scrollY > 10);
};
window.addEventListener('scroll', syncHeadScroll, { passive: true });
syncHeadScroll();

if (state.ready) {
  render();
} else {
  boot();
}
