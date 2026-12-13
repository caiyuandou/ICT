import { api } from '../api.js';
import { refresh, rememberCandidate, state } from '../store.js';
import { icon, escapeHtml, toast, showBusy, hideBusy, confirmDialog } from '../ui.js';
import {
  CATEGORIES,
  categoryLabelOf,
  openItemEditor,
  photoToItemDraft,
} from '../components.js';

let activeTab = 'closet';
let activeFilter = 'all';

const TABS = [
  { key: 'closet', label: '衣橱' },
  { key: 'candidates', label: '候选' },
  { key: 'favorites', label: '收藏' },
];

const FILTERS = [{ value: 'all', label: '全部' }, ...CATEGORIES];

export function renderWardrobe(root) {
  paint(root);
}

function paint(root) {
  root.innerHTML = `<div class="page wardrobe-page">
    <header class="page-head page-head--bar">
      <div class="page-title">
        <span class="eyebrow">MY WARDROBE · 我的衣橱</span>
        <h1>${state.wardrobe.length} 件衣服，${state.favorites.length} 套收藏</h1>
        <p>每件衣物都有唯一编号，搭配与购前激活测算均按编号回显真实照片。</p>
      </div>
      <div class="wardrobe-actions">
        <label class="btn btn--primary btn--sm vt-file-label">
          ${icon('plus', 15)} 上传衣物
          <input type="file" accept="image/*" id="wardrobe-file" />
        </label>
        <a class="btn btn--ghost btn--sm" href="#/catalog">成衣库 ${icon('arrow', 14)}</a>
        <a class="btn btn--ghost btn--sm" href="#/cart">${icon('bag', 14)} 购物袋${
          state.cart.length ? ` · ${state.cart.length}` : ''
        }</a>
      </div>
    </header>
    <div class="wardrobe-toolbar">
      <div class="segmented">
        ${TABS.map(
          (tab) =>
            `<button type="button" class="${tab.key === activeTab ? 'is-active' : ''}" data-tab="${tab.key}">${tab.label}</button>`
        ).join('')}
      </div>
    </div>
    <section id="wardrobe-body"></section>
  </div>`;
  bind(root);
  renderTab(root);
}

function bind(root) {
  const fileInput = root.querySelector('#wardrobe-file');
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (file) addItem(file, root);
  });

  root.querySelectorAll('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      activeTab = button.dataset.tab;
      paint(root);
    });
  });

  root.querySelector('#wardrobe-body').addEventListener('click', (event) => {
    handleClick(root, event);
  });
}

async function handleClick(root, event) {
  const uploadButton = event.target.closest('[data-action="upload"]');
  if (uploadButton) {
    root.querySelector('#wardrobe-file')?.click();
    return;
  }
  const filterButton = event.target.closest('[data-filter]');
  if (filterButton) {
    activeFilter = filterButton.dataset.filter;
    renderTab(root);
    return;
  }
  const deleteItem = event.target.closest('[data-delete-item]');
  if (deleteItem) {
    await removeItem(deleteItem.dataset.deleteItem, root);
    return;
  }
  const purchase = event.target.closest('[data-purchase]');
  if (purchase) {
    await purchaseCandidate(purchase.dataset.purchase, root);
    return;
  }
  const openCandidate = event.target.closest('[data-open-candidate]');
  if (openCandidate) {
    rememberCandidate(openCandidate.dataset.openCandidate);
    state.tryon.result = null;
    location.hash = '#/tryon';
    return;
  }
  const deleteCandidate = event.target.closest('[data-delete-candidate]');
  if (deleteCandidate) {
    await removeCandidate(deleteCandidate.dataset.deleteCandidate, root);
    return;
  }
  const deleteFavorite = event.target.closest('[data-delete-favorite]');
  if (deleteFavorite) {
    await removeFavorite(deleteFavorite.dataset.deleteFavorite, root);
  }
}

function renderTab(root) {
  const body = root.querySelector('#wardrobe-body');
  if (!body) return;
  if (activeTab === 'candidates') {
    body.innerHTML = candidatesHtml();
    return;
  }
  if (activeTab === 'favorites') {
    body.innerHTML = favoritesHtml();
    return;
  }
  body.innerHTML = closetHtml();
}

function closetHtml() {
  const items =
    activeFilter === 'all'
      ? state.wardrobe
      : state.wardrobe.filter((item) => item.category === activeFilter);

  return `<div style="display:flex;flex-direction:column;gap:12px">
    <div class="filter-row">
      ${FILTERS.map(
        (filter) =>
          `<button class="chip${filter.value === activeFilter ? ' is-active' : ''}" type="button" data-filter="${filter.value}">${filter.label}</button>`
      ).join('')}
    </div>
    ${
      items.length
        ? `<div class="item-grid">${items.map((item, idx) => itemCard(item, idx)).join('')}</div>`
        : `<div class="empty">
            <div class="empty-art">${icon('closet', 24)}</div>
            <h3>${activeFilter === 'all' ? '衣橱还是空的' : '这个类别还没有衣服'}</h3>
            <p>${activeFilter === 'all' ? '上传一件常穿的衣服，搭配才能对回真实单品。' : '换一个类别看看，或者上传一件新衣服。'}</p>
            <button class="btn btn--dark btn--sm" type="button" data-action="upload">${icon('plus', 14)} 上传衣物</button>
          </div>`
    }
  </div>`;
}

function itemCard(item, idx = 0) {
  const wearable = !['shoes', 'earrings'].includes(item.category);
  return `<article class="item-card" style="--i:${Math.min(idx, 7)}">
    <div class="item-media">
      <img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" />
      <button class="item-del" type="button" data-delete-item="${escapeHtml(item.id)}" aria-label="删除 ${escapeHtml(item.name)}">${icon('close', 14)}</button>
      ${item.source === 'seed' ? '<span class="item-tag badge badge--seed">示例</span>' : ''}
      ${wearable ? `<a class="item-tryon-pill" href="#/vtryon?outfit=${encodeURIComponent(item.id)}">${icon('hanger', 15)} 试穿</a>` : ''}
    </div>
    <div class="item-meta">
      <h4>${escapeHtml(item.name)}</h4>
      <p>${escapeHtml(item.categoryLabel || categoryLabelOf(item.category))}${
        item.colors && item.colors.length ? ` · ${escapeHtml(item.colors.join(' / '))}` : ''
      }</p>
      <div class="item-foot-row">
        <span class="code">${escapeHtml(item.id)}</span>
        ${
          item.product
            ? `<a class="item-buy" href="${escapeHtml(item.product.buyUrl)}" target="_blank" rel="noopener noreferrer">同款 ¥${Number(item.product.price) || 0}</a>`
            : ''
        }
      </div>
    </div>
  </article>`;
}

function candidatesHtml() {
  if (!state.candidates.length) {
    return `<div class="empty">
      <div class="empty-art">${icon('bag', 24)}</div>
      <h3>还没有候选商品</h3>
      <p>在「买前试搭」上传想买的单品，候选会单独保存在这里，不会直接进入衣橱。</p>
      <a class="btn btn--dark btn--sm" href="#/tryon">去试搭一件</a>
    </div>`;
  }
  return `<div style="display:flex;flex-direction:column;gap:10px">
    ${state.candidates
      .map((candidate) => {
        const purchased = candidate.status === 'purchased';
        return `<article class="candidate-card">
          <div class="candidate-media">
            <img src="${escapeHtml(candidate.imageUrl)}" alt="${escapeHtml(candidate.name)}" loading="lazy" />
          </div>
          <div class="candidate-info">
            <div class="candidate-badges">
              ${purchased ? '<span class="badge badge--seed">已购入</span>' : '<span class="badge badge--want">想买的</span>'}
              <span class="badge badge--own">候选商品</span>
            </div>
            <h4>${escapeHtml(candidate.name)}</h4>
            <p>${escapeHtml(candidate.categoryLabel || categoryLabelOf(candidate.category))}${
              candidate.colors && candidate.colors.length
                ? ` · ${escapeHtml(candidate.colors.join(' / '))}`
                : ''
            }</p>
            <span class="code">${escapeHtml(candidate.id)}</span>
            <div class="candidate-actions">
              ${
                purchased
                  ? ''
                  : `<button class="btn btn--primary btn--tiny" type="button" data-purchase="${escapeHtml(candidate.id)}">已购入</button>`
              }
              <button class="btn btn--ghost btn--tiny" type="button" data-open-candidate="${escapeHtml(candidate.id)}">看搭配</button>
              <button class="icon-btn" type="button" data-delete-candidate="${escapeHtml(candidate.id)}" aria-label="删除候选">${icon('trash', 15)}</button>
            </div>
          </div>
        </article>`;
      })
      .join('')}
  </div>`;
}

function favoritesHtml() {
  if (!state.favorites.length) {
    return `<div class="empty">
      <div class="empty-art">${icon('heart', 24)}</div>
      <h3>还没有收藏搭配</h3>
      <p>在「今天怎么穿」或「买前试搭」里点「愿意穿」，搭配就会收进这里。</p>
      <a class="btn btn--dark btn--sm" href="#/today">去搭一套</a>
    </div>`;
  }
  return `<div style="display:flex;flex-direction:column;gap:10px">
    ${state.favorites
      .map((favorite) => {
        const thumbs = (favorite.items || [])
          .slice(0, 4)
          .map(
            (item) =>
              `<img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" />`
          )
          .join('');
        const sourceLabel = favorite.source === 'tryon' ? '买前试搭' : '今天怎么穿';
        return `<article class="favorite-card">
          <div class="favorite-thumbs">${thumbs}</div>
          <div class="favorite-body">
            <div class="candidate-badges">
              <span class="badge badge--seed">${sourceLabel}</span>
              ${favorite.demo ? '<span class="badge badge--demo">演示数据</span>' : ''}
            </div>
            <p>${escapeHtml(favorite.reason || '收藏的搭配')}</p>
            <div class="favorite-foot">
              <span>${favorite.itemIds.length} 件</span>
              <button class="icon-btn" type="button" data-delete-favorite="${escapeHtml(favorite.id)}" aria-label="删除收藏">${icon('trash', 15)}</button>
            </div>
          </div>
        </article>`;
      })
      .join('')}
  </div>`;
}

async function addItem(file, root) {
  try {
    showBusy('正在去背景并识别衣物…');
    let draft;
    try {
      draft = await photoToItemDraft(file);
    } finally {
      hideBusy();
    }
    const payload = await openItemEditor({
      imageUrl: draft.imageUrl,
      suggestion: draft.suggestion,
      eyebrow: '添加到衣橱',
      title: '确认这件衣物',
      submitLabel: '保存到衣橱',
    });
    if (!payload) return;
    showBusy('正在保存…');
    try {
      await api.saveItem(payload);
      await refresh();
      activeTab = 'closet';
      activeFilter = 'all';
      paint(root);
      toast('已加入我的衣橱');
    } finally {
      hideBusy();
    }
  } catch (err) {
    hideBusy();
    toast(err.message);
  }
}

async function removeItem(id, root) {
  const item = state.wardrobe.find((entry) => entry.id === id);
  const ok = await confirmDialog({
    title: '从衣橱移除？',
    message: `「${item?.name || '这件衣物'}」会从衣橱和相关收藏里一起移除。`,
    confirmText: '移除',
    tone: 'dark',
  });
  if (!ok) return;
  try {
    await api.deleteItem(id);
    await refresh();
    paint(root);
    toast('已从衣橱移除');
  } catch (err) {
    toast(err.message);
  }
}

async function purchaseCandidate(id, root) {
  const candidate = state.candidates.find((entry) => entry.id === id);
  const ok = await confirmDialog({
    title: '已经买下了？',
    message: `「${candidate?.name || '这件商品'}」会加入衣橱，候选记录会保留。`,
    confirmText: '已购入',
  });
  if (!ok) return;
  showBusy('正在放进衣橱…');
  try {
    await api.purchase(id);
    await refresh();
    paint(root);
    toast('已加入我的衣橱');
  } catch (err) {
    toast(err.message);
  } finally {
    hideBusy();
  }
}

async function removeCandidate(id, root) {
  const ok = await confirmDialog({
    title: '删除候选商品？',
    message: '只会删除候选记录，不会影响衣橱里的衣物。',
    confirmText: '删除',
    tone: 'dark',
  });
  if (!ok) return;
  try {
    await api.deleteCandidate(id);
    await refresh();
    paint(root);
    toast('候选已删除');
  } catch (err) {
    toast(err.message);
  }
}

async function removeFavorite(id, root) {
  const ok = await confirmDialog({
    title: '取消这条收藏？',
    message: '搭配记录会从收藏里删除。',
    confirmText: '删除',
    tone: 'dark',
  });
  if (!ok) return;
  try {
    await api.deleteFavorite(id);
    await refresh();
    paint(root);
    toast('已取消收藏');
  } catch (err) {
    toast(err.message);
  }
}
