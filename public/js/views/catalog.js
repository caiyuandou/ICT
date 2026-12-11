import { api } from '../api.js';
import { state } from '../store.js';
import { CATEGORIES } from '../components.js';
import { escapeHtml as esc, icon, toast } from '../ui.js';

const filters = [{ value: 'all', label: '全部' }, ...CATEGORIES, { value: 'earrings', label: '耳饰' }];

export function renderCatalog(root) {
  let filter = 'all';
  let query = '';
  const pending = new Set();
  root.innerHTML = `<div class="page catalog-page">
    <header class="page-head">
      <h1>成衣库</h1>
      <p>挑选上装、下装、外套、鞋子和耳饰，直接加入衣橱或去试衣间预览。</p>
    </header>
    <div class="catalog-controls">
      <label for="catalog-search">搜索款式、颜色或材质</label>
      <input id="catalog-search" type="search" maxlength="32" placeholder="例如：亚麻、蓝色、风衣">
      <div class="chips" aria-label="成衣类别">
        ${filters.map(({ value, label }) => `<button class="chip" type="button" data-filter="${value}" aria-pressed="${value === 'all'}">${label}</button>`).join('')}
      </div>
    </div>
    <div class="catalog-results">
      <p class="catalog-count" role="status"></p>
      <div class="catalog-grid"></div>
    </div>
  </div>`;
  const page = root.querySelector('.catalog-page');
  const grid = page.querySelector('.catalog-grid');
  const count = page.querySelector('.catalog-count');

  function paint() {
    const owned = new Set(state.wardrobe.map((item) => item.catalogId));
    const results = state.catalog.filter((item) => (filter === 'all' || item.category === filter) &&
      [item.name, item.material, ...item.colors].join(' ').toLowerCase().includes(query));
    count.textContent = results.length ? `共 ${results.length} 款` : '没有找到符合条件的款式';
    grid.innerHTML = results.map((item) => {
      const id = esc(item.id);
      const accessory = item.category === 'earrings';
      const isShoes = item.category === 'shoes';
      const added = owned.has(item.id);
      const saving = pending.has(item.id);
      const tryonHref = accessory ? '#/studio3d' : isShoes ? '#/today' : `#/vtryon?item=${id}`;
      const tryonLabel = accessory ? '3D 试戴' : isShoes ? '去搭配' : '真试穿';
      return `<article class="catalog-card${accessory ? ' catalog-card--accessory' : ''}">
        <a class="catalog-photo" href="${tryonHref}" aria-label="预览${esc(item.name)}">
          <img src="${esc(item.imageUrl)}" alt="${esc(item.name)}" width="512" height="512" loading="lazy">
        </a>
        <div class="catalog-details">
          <h2>${esc(item.name)}</h2>
          <p>${esc(item.material)}</p>
          <div class="catalog-actions">
            ${accessory ? '' : `<button class="btn btn--dark btn--sm" type="button" data-add="${id}" ${added || saving ? 'disabled' : ''}>${added ? '已在衣橱' : saving ? '加入中…' : '加入衣橱'}</button>`}
            <a class="link" href="${tryonHref}">${tryonLabel} ${icon('arrow', 12)}</a>
          </div>
        </div>
      </article>`;
    }).join('');
  }

  page.querySelector('#catalog-search').addEventListener('input', (event) => {
    query = event.target.value.trim().toLowerCase();
    paint();
  });
  page.addEventListener('click', async (event) => {
    const filterButton = event.target.closest('[data-filter]');
    if (filterButton) {
      filter = filterButton.dataset.filter;
      page.querySelectorAll('[data-filter]').forEach((button) => {
        button.setAttribute('aria-pressed', String(button === filterButton));
      });
      paint();
      return;
    }
    const addButton = event.target.closest('[data-add]');
    if (!addButton) return;
    const catalogId = addButton.dataset.add;
    pending.add(catalogId);
    paint();
    try {
      const { item } = await api.saveItem({ catalogId });
      if (!state.wardrobe.some((piece) => piece.id === item.id)) state.wardrobe.unshift(item);
      if (page.isConnected) toast('已加入衣橱');
    } catch (err) {
      if (page.isConnected) toast(err.message);
    } finally {
      pending.delete(catalogId);
      if (page.isConnected) paint();
    }
  });
  paint();
}
