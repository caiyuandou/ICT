import { api } from './api.js';
import { prepareImage } from './image.js';
import { cutoutImage } from './cutout.js';
import { refresh } from './store.js';
import { icon, escapeHtml, openSheet, toast } from './ui.js';

export const CATEGORIES = [
  { value: 'top', label: '上装' },
  { value: 'bottom', label: '下装' },
  { value: 'outer', label: '外套' },
  { value: 'shoes', label: '鞋子' },
];

const SWATCHES = [
  { name: '白色', dot: '#f1ece0' },
  { name: '黑色', dot: '#23211d' },
  { name: '灰色', dot: '#9b988e' },
  { name: '米色', dot: '#e3d5b8' },
  { name: '卡其色', dot: '#c6a87d' },
  { name: '棕色', dot: '#8a5f3c' },
  { name: '蓝色', dot: '#5b7fa8' },
  { name: '牛仔蓝', dot: '#53708f' },
  { name: '红色', dot: '#c8443b' },
  { name: '粉色', dot: '#e5a3af' },
  { name: '绿色', dot: '#5e8461' },
  { name: '黄色', dot: '#d9b84e' },
];

const CATEGORY_LABELS = { top: '上装', bottom: '下装', outer: '外套', shoes: '鞋子' };

export function categoryLabelOf(value) {
  return CATEGORY_LABELS[value] || '单品';
}

export function sameItemSet(a = [], b = []) {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((id) => setA.has(id));
}

export function demoBadge(demo) {
  return demo ? '<span class="badge badge--demo">演示数据</span>' : '';
}

export function itemMini(item, { role = null, showSeed = true } = {}) {
  const tag =
    role === 'want'
      ? '<span class="mini-tag mini-tag--want">想买</span>'
      : role === 'own'
        ? '<span class="mini-tag">已有</span>'
        : role === 'owned'
          ? '<span class="mini-tag">已拥有</span>'
          : '';
  return `<figure class="mini">
    <div class="mini-media">
      <img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" />
      ${tag}
      ${showSeed && item.source === 'seed' ? '<span class="mini-seed">示例</span>' : ''}
    </div>
    <figcaption>${escapeHtml(item.name)}<span class="code">${escapeHtml(item.id)}</span></figcaption>
  </figure>`;
}

export function outfitBoard(outfit, { candidateId = null, candidateOwned = false } = {}) {
  const groups = {};
  for (const item of outfit.items || []) {
    const slot = ['outer', 'top', 'bottom', 'shoes'].includes(item.category)
      ? item.category
      : 'other';
    if (!groups[slot]) groups[slot] = item;
  }
  const piece = (item, slot) => {
    if (!item) return '';
    const want = candidateId && item.id === candidateId;
    return `<figure class="board-piece board-piece--${slot}">
      <img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" loading="eager" decoding="sync" />
      <span class="board-tag">${escapeHtml(item.categoryLabel || categoryLabelOf(item.category))}</span>
      ${want ? `<span class="board-want">${candidateOwned ? '已购入' : '想买的'}</span>` : ''}
    </figure>`;
  };
  const pieces = ['outer', 'top', 'bottom', 'shoes', 'other']
    .map((slot) => piece(groups[slot], slot))
    .join('');
  const legend = (outfit.items || [])
    .map(
      (item) =>
        `<span class="board-legend-item">${escapeHtml(item.name)}<em class="mono">${escapeHtml(item.id)}</em></span>`
    )
    .join('');
  return `<div class="outfit-board">${pieces}</div><div class="board-legend">${legend}</div>`;
}

export function outfitCard(outfit, { index, candidateId = null, candidateOwned = false, demo = false, favorited = false, showTryon = false }) {
  return `<article class="outfit-card" data-outfit-id="${escapeHtml(outfit.id)}">
    <div class="outfit-head">
      <span class="outfit-index">搭配 ${String(index + 1).padStart(2, '0')}</span>
      ${demo ? demoBadge(true) : ''}
    </div>
    ${outfitBoard(outfit, { candidateId, candidateOwned })}
    <p class="outfit-reason">${escapeHtml(outfit.reason)}</p>
    <div class="outfit-actions">
      <button class="btn ${favorited ? 'btn--soft' : 'btn--primary'}" type="button" data-action="love" ${favorited ? 'data-done="1"' : ''}>${favorited ? '已收藏' : '愿意穿'}</button>
      ${
        showTryon
          ? `<button class="btn btn--dark" type="button" data-action="tryon-outfit">${icon('sparkle', 14)} 穿到我身上看看</button>`
          : ''
      }
      <button class="btn btn--ghost" type="button" data-action="dislike">不太喜欢</button>
    </div>
  </article>`;
}

export function candidateHero(candidate, { purchased = false, wardrobeCount = 0, outfitCount = 0 }) {
  return `<section class="tryon-hero">
    <img src="${escapeHtml(candidate.imageUrl)}" alt="${escapeHtml(candidate.name)}" />
    <div class="tryon-hero-top">
      <span class="badge badge--want">${purchased ? '已购入' : '想买的'}</span>
      <span class="badge badge--seed">候选商品</span>
    </div>
    <div class="tryon-hero-overlay">
      <h2>${escapeHtml(candidate.name)}</h2>
      <div class="tryon-hero-meta">
        <span>${escapeHtml(categoryLabelOf(candidate.category))}</span>
        <span>·</span>
        <span class="mono">${escapeHtml(candidate.id)}</span>
        <span>·</span>
        <span>衣橱 ${wardrobeCount} 件</span>
      </div>
      <div class="tryon-hero-actions">
        ${
          purchased
            ? '<button class="btn btn--ghost" type="button" disabled>已放进衣橱</button>'
            : '<button class="btn btn--primary" type="button" data-action="purchase">已购入，放进衣橱</button>'
        }
      </div>
    </div>
  </section>
  <p class="muted">这套候选商品已单独保存，点「已购入」才会进入衣橱。</p>`;
}

export function candidateRail(candidates, activeId) {
  if (!candidates.length) return '';
  return `<section class="glance">
    <div class="section-head">
      <h3>试搭中的候选</h3>
      <span class="muted">点一件继续看</span>
    </div>
    <div class="candidate-rail">
      ${candidates
        .slice(0, 8)
        .map(
          (candidate) => `<button class="candidate-pill${candidate.id === activeId ? ' is-active' : ''}" type="button" data-candidate="${escapeHtml(candidate.id)}">
            <img src="${escapeHtml(candidate.imageUrl)}" alt="${escapeHtml(candidate.name)}" loading="lazy" />
            <span>${escapeHtml(candidate.name)}<br /><em class="mono" style="font-style:normal;color:var(--ink-3);font-size:9.5px">${escapeHtml(candidate.id)}</em></span>
          </button>`
        )
        .join('')}
    </div>
  </section>`;
}

export async function photoToItemDraft(file) {
  let prepared;
  try {
    prepared = await cutoutImage(file);
  } catch {
    prepared = await prepareImage(file);
  }
  const uploaded = await api.uploadImage(prepared.dataUrl);
  let suggestion;
  try {
    suggestion = await api.recognize(uploaded.url, prepared.palette);
  } catch (err) {
    suggestion = {
      name: '新衣物',
      category: null,
      colors: [],
      demo: true,
      demoReason: err.message,
    };
  }
  let matched = null;
  try {
    const result = await api.matchProduct({
      name: suggestion?.name,
      category: suggestion?.category,
      colors: suggestion?.colors,
    });
    matched = result?.product || null;
  } catch {
    matched = null;
  }
  return { imageUrl: uploaded.url, suggestion, matched };
}

function normalizeColor(value) {
  const text = String(value || '').replace(/\s+/g, '').slice(0, 8);
  if (!text) return '';
  if (text.endsWith('色') || text === '牛仔蓝' || text === '藏青') return text;
  if (text.length === 1) return `${text}色`;
  return text;
}

function colorKey(value) {
  return String(value || '').replace(/色$/, '');
}

export function openItemEditor({
  imageUrl,
  suggestion = {},
  eyebrow = '新单品',
  title = '确认这件单品',
  submitLabel = '保存',
  demoNote = '',
  matched = null,
}) {
  return new Promise((resolve) => {
    let currentImageUrl = imageUrl;
    const demo = Boolean(suggestion.demo) || Boolean(suggestion.aiError);
    const suggestedColors = (Array.isArray(suggestion.colors) ? suggestion.colors : [])
      .map(normalizeColor)
      .filter(Boolean)
      .slice(0, 2);

    const swatchNames = SWATCHES.map((swatch) => swatch.name);
    const extras = suggestedColors.filter(
      (name) => !swatchNames.some((swatchName) => colorKey(swatchName) === colorKey(name))
    );
    const colorOptions = [
      ...SWATCHES,
      ...extras.map((name) => ({ name, dot: '#cfc8b9' })),
    ];
    const selected = new Set(suggestedColors);
    let category = CASUAL_CATEGORY(suggestion.category);

    const categoryButtons = CATEGORIES.map(
      (entry) =>
        `<button type="button" class="chip${category === entry.value ? ' is-active' : ''}" data-category="${entry.value}">${entry.label}</button>`
    ).join('');

    const colorButtons = colorOptions
      .map(
        (option) =>
          `<button type="button" class="chip chip--color${selected.has(option.name) ? ' is-active' : ''}" data-color="${escapeHtml(option.name)}"><span class="swatch" style="background:${option.dot}"></span>${escapeHtml(option.name)}</button>`
      )
      .join('');

    const hint = demo
      ? suggestion.aiError
        ? `AI 识别暂时不可用（${suggestion.aiError}），请手动填写名称和类别。`
        : demoNote || '还没有接入 AI 识别，以下是演示建议，请手动确认名称和类别。'
      : 'AI 识别结果可以修改，确认后保存。';

    const { mask, sheet, close } = openSheet(
      `<form class="editor" novalidate>
        <div class="sheet-head">
          <div>
            <span class="eyebrow">${escapeHtml(eyebrow)}</span>
            <h2>${escapeHtml(title)}</h2>
            <p>${hint}</p>
          </div>
          <button class="sheet-close" type="button" data-sheet-close aria-label="关闭">${icon('close', 18)}</button>
        </div>
        <div class="editor-head">
          <div class="editor-photo"><img src="${escapeHtml(currentImageUrl)}" alt="待确认的单品照片" /></div>
          <div class="editor-copy">
            ${demo ? '<span class="badge badge--demo">演示建议</span>' : '<span class="badge badge--ai">AI 识别</span>'}
            <p>照片会按原图保存，搭配结果也按这件单品回显。</p>
          </div>
        </div>
        ${
          matched
            ? `<div class="match-card">
                <img src="${escapeHtml(matched.imageUrl)}" alt="${escapeHtml(matched.name)}" />
                <div class="match-body">
                  <span class="badge badge--seed">商品库同款</span>
                  <strong>${escapeHtml(matched.name)}</strong>
                  <p>¥${Number(matched.price) || 0} · ${escapeHtml(matched.shop || '示例商品')}</p>
                  <div class="match-actions">
                    <button class="btn btn--ghost btn--tiny" type="button" data-use-match-image>用商品白底图</button>
                    ${
                      matched.buyUrl
                        ? `<a class="btn btn--ghost btn--tiny" href="${escapeHtml(matched.buyUrl)}" target="_blank" rel="noopener noreferrer">看链接</a>`
                        : ''
                    }
                    <button class="btn btn--primary btn--tiny" type="button" data-add-match-cart>加入购物车</button>
                  </div>
                </div>
              </div>`
            : ''
        }
        <div class="field">
          <label class="field-label" for="item-name">衣物名称</label>
          <input id="item-name" name="name" type="text" maxlength="24" value="${escapeHtml(suggestion.name && suggestion.name !== '新衣物' ? suggestion.name : '')}" placeholder="比如：卡其色外套" autocomplete="off" />
        </div>
        <div class="field">
          <span class="field-label">类别</span>
          <div class="chips" data-role="categories">${categoryButtons}</div>
        </div>
        <div class="field">
          <span class="field-label">主色（最多 2 个）</span>
          <div class="chips" data-role="colors">${colorButtons}</div>
          <input class="color-input" name="customColor" type="text" maxlength="8" placeholder="其他颜色，如 酒红" autocomplete="off" />
        </div>
        <button class="btn btn--primary btn--block" type="submit">${escapeHtml(submitLabel)}</button>
      </form>`,
      {
        onClose: () => finish(null),
      }
    );

    let settled = false;
    function finish(payload) {
      if (settled) return;
      settled = true;
      close();
      resolve(payload);
    }

    const form = sheet.querySelector('form');
    const nameInput = form.querySelector('input[name="name"]');
    const customInput = form.querySelector('input[name="customColor"]');

    sheet.querySelectorAll('[data-category]').forEach((button) => {
      button.addEventListener('click', () => {
        category = button.dataset.category;
        sheet
          .querySelectorAll('[data-category]')
          .forEach((other) => other.classList.toggle('is-active', other === button));
      });
    });

    sheet.querySelectorAll('[data-color]').forEach((button) => {
      button.addEventListener('click', () => {
        const name = button.dataset.color;
        if (selected.has(name)) {
          selected.delete(name);
          button.classList.remove('is-active');
          return;
        }
        if (selected.size >= 2) {
          toast('主色最多选 2 个');
          return;
        }
        selected.add(name);
        button.classList.add('is-active');
      });
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const name = nameInput.value.replace(/\s+/g, ' ').trim();
      if (!name) {
        toast('给它起个名字吧');
        nameInput.focus();
        return;
      }
      if (!category) {
        toast('选一下它属于哪一类');
        return;
      }
      const colors = [...selected];
      const custom = normalizeColor(customInput.value);
      if (custom && !colors.includes(custom) && colors.length < 2) colors.push(custom);
      finish({ name, category, colors, imageUrl: currentImageUrl, productId: matched ? matched.id : null });
    });

    if (matched) {
      const useButton = sheet.querySelector('[data-use-match-image]');
      if (useButton) {
        useButton.addEventListener('click', () => {
          if (currentImageUrl === matched.imageUrl) return;
          currentImageUrl = matched.imageUrl;
          const photo = sheet.querySelector('.editor-photo img');
          if (photo) photo.src = matched.imageUrl;
          useButton.textContent = '已用商品图';
          useButton.disabled = true;
        });
      }
      const cartButton = sheet.querySelector('[data-add-match-cart]');
      if (cartButton) {
        cartButton.addEventListener('click', async () => {
          if (cartButton.dataset.done) {
            toast('已经加入过购物车了');
            return;
          }
          cartButton.disabled = true;
          try {
            await api.addCart({ productId: matched.id });
            cartButton.dataset.done = '1';
            cartButton.textContent = '已加入购物车';
            toast('已加入购物车');
          } catch (err) {
            toast(err.message);
          } finally {
            cartButton.disabled = false;
          }
        });
      }
    }

    setTimeout(() => nameInput.focus({ preventScroll: true }), 340);
  });
}

function CASUAL_CATEGORY(value) {
  return CATEGORIES.some((entry) => entry.value === value) ? value : '';
}

export function openDislikeSheet({ outfit, candidateId = null }) {
  return new Promise((resolve) => {
    const fixed = candidateId ? outfit.items.find((item) => item.id === candidateId) : null;
    const options = outfit.items.filter((item) => item.id !== candidateId);
    const optionHtml = options
      .map(
        (item) => `<label class="pick" data-pick="${escapeHtml(item.id)}">
          <img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" />
          <span class="pick-copy">
            <strong>${escapeHtml(item.name)}</strong>
            <span>${escapeHtml(item.id)}</span>
          </span>
          <input type="checkbox" value="${escapeHtml(item.id)}" />
        </label>`
      )
      .join('');

    const { sheet, close } = openSheet(
      `<div class="sheet-head">
        <div>
          <h2>这套哪里不合适？</h2>
          <p>勾选不想穿的单品，换一套时会避开它们。</p>
        </div>
        <button class="sheet-close" type="button" data-sheet-close aria-label="关闭">${icon('close', 18)}</button>
      </div>
      ${
        fixed
          ? `<div class="pick-fixed"><img src="${escapeHtml(fixed.imageUrl)}" alt="${escapeHtml(fixed.name)}" /><span>想买的「${escapeHtml(fixed.name)}」会自动保留</span></div>`
          : ''
      }
      ${
        options.length
          ? `<div class="pick-list">${optionHtml}</div>`
          : '<p class="muted">这套里没有可以剔除的已有单品。</p>'
      }
      <div class="sheet-actions">
        <button class="btn btn--ghost" type="button" data-cancel>取消</button>
        <button class="btn btn--primary" type="button" data-confirm>换一套</button>
      </div>`,
      { onClose: () => finish(null) }
    );

    let settled = false;
    function finish(value) {
      if (settled) return;
      settled = true;
      close();
      resolve(value);
    }

    const picks = [...sheet.querySelectorAll('.pick')];
    picks.forEach((pick) => {
      const box = pick.querySelector('input');
      pick.addEventListener('click', (event) => {
        if (event.target === box) return;
        event.preventDefault();
        box.checked = !box.checked;
        pick.classList.toggle('is-picked', box.checked);
      });
      box.addEventListener('change', () => {
        pick.classList.toggle('is-picked', box.checked);
      });
    });

    sheet.querySelector('[data-cancel]').addEventListener('click', () => finish(null));
    sheet.querySelector('[data-confirm]').addEventListener('click', () => {
      const ids = picks.filter((pick) => pick.querySelector('input').checked).map((pick) => pick.dataset.pick);
      if (!ids.length) {
        toast('先勾选至少一件不想穿的单品');
        return;
      }
      finish(ids);
    });
  });
}

export function excludedRow(items) {
  if (!items.length) return '';
  return `<div class="excluded-row">
    <span>已排除：</span>
    ${items
      .map(
        (item) =>
          `<span class="exclude-chip">${escapeHtml(item.name)}<button type="button" data-restore="${escapeHtml(item.id)}" aria-label="恢复 ${escapeHtml(item.name)}">${icon('close', 11)}</button></span>`
      )
      .join('')}
  </div>`;
}

export function missingNotice(missing) {
  if (!missing?.length) return '';
  const labels = missing.map((entry) => entry.label).join('、');
  return `<div class="notice notice--warn">${icon('info', 15)}<span>还缺「${escapeHtml(labels)}」，补齐后会多出更多组合。</span></div>`;
}
export function productCard(product) {
  const price = Number(product.price) || 0;
  const colors = Array.isArray(product.colors) ? product.colors : [];
  return `<article class="product-card" data-product-id="${escapeHtml(product.id)}">
    <div class="product-media">
      <img src="${escapeHtml(product.imageUrl)}" alt="${escapeHtml(product.name)}" loading="lazy" />
      <span class="product-price">¥${price}</span>
    </div>
    <div class="product-body">
      <div class="product-title">
        <h4>${escapeHtml(product.name)}</h4>
        <span class="code">${escapeHtml(product.id)}</span>
      </div>
      <p class="product-meta">${escapeHtml(product.shop || '示例商品')}${
        colors.length ? ` · ${escapeHtml(colors.join(' / '))}` : ''
      }</p>
      ${product.reason ? `<p class="product-reason">${escapeHtml(product.reason)}</p>` : ''}
      <div class="product-actions">
        ${
          product.buyUrl
            ? `<a class="btn btn--ghost btn--tiny" href="${escapeHtml(product.buyUrl)}" target="_blank" rel="noopener noreferrer">看链接</a>`
            : ''
        }
        <button class="btn btn--primary btn--tiny" type="button" data-add-cart="${escapeHtml(product.id)}">加入购物车</button>
      </div>
    </div>
  </article>`;
}

export function openMoreSheet({ products = [], anchorLabel = '' }) {
  return new Promise((resolve) => {
    const list = products.length
      ? `<div class="product-list">${products.map(productCard).join('')}</div>`
      : `<div class="empty empty--plain">
          <div class="empty-art">${icon('bag', 24)}</div>
          <h3>暂时没有更多搭配</h3>
          <p>商品池里还没找到合适的组合，换个单品再试试。</p>
        </div>`;

    const { sheet, close } = openSheet(
      `<div class="sheet-head">
        <div>
          <span class="eyebrow">更多搭配</span>
          <h2>${anchorLabel ? `和「${escapeHtml(anchorLabel)}」能搭的商品` : '可以一起入手的商品'}</h2>
          <p>点「加入购物车」先收进来，点「看链接」去商品页。</p>
        </div>
        <button class="sheet-close" type="button" data-sheet-close aria-label="关闭">${icon('close', 18)}</button>
      </div>
      ${list}
      <div class="sheet-actions">
        <button class="btn btn--ghost" type="button" data-more-cart>查看购物车</button>
        <button class="btn btn--dark" type="button" data-more-continue>继续看看</button>
      </div>`,
      { onClose: () => finish() }
    );

    let settled = false;
    function finish() {
      if (settled) return;
      settled = true;
      close();
      resolve();
    }

    sheet.querySelectorAll('[data-add-cart]').forEach((button) => {
      button.addEventListener('click', async () => {
        if (button.dataset.done) {
          toast('已经加入过购物车了');
          return;
        }
        button.disabled = true;
        try {
          await api.addCart({ productId: button.dataset.addCart });
          await refresh();
          button.dataset.done = '1';
          button.textContent = '已加入';
          button.classList.remove('btn--primary');
          button.classList.add('btn--soft');
          toast('已加入购物车');
        } catch (err) {
          toast(err.message);
        } finally {
          button.disabled = false;
        }
      });
    });

    sheet.querySelector('[data-more-cart]').addEventListener('click', () => {
      finish();
      location.hash = '#/cart';
    });
    sheet.querySelector('[data-more-continue]').addEventListener('click', () => close());
  });
}