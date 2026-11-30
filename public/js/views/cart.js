import { api } from '../api.js';
import { refresh, state } from '../store.js';
import { icon, escapeHtml, toast, showBusy, hideBusy, openSheet } from '../ui.js';

export function renderCart(root) {
  root.innerHTML = `<div class="page">
    <header class="page-head">
      <span class="eyebrow">购物车</span>
      <h1 id="cart-title">${state.cart.length ? `${countOf()} 件想买` : '购物车还是空的'}</h1>
      <p>从「更多搭配」里加入的商品先放在这里，结算时再跳去商品页。</p>
    </header>
    <section id="cart-body"></section>
  </div>`;
  paint(root);
  root.querySelector('#cart-body').addEventListener('click', (event) => handleClick(event, root));
}

function countOf() {
  return state.cart.reduce((sum, item) => sum + (Number(item.qty) || 1), 0);
}

function totalOf() {
  return state.cart.reduce(
    (sum, item) => sum + (Number(item.product?.price) || 0) * (Number(item.qty) || 1),
    0
  );
}

function paint(root) {
  const body = root.querySelector('#cart-body');
  if (!body) return;
  const title = root.querySelector('#cart-title');
  if (title) title.textContent = state.cart.length ? `${countOf()} 件想买` : '购物车还是空的';

  if (!state.cart.length) {
    body.innerHTML = `<div class="empty">
      <div class="empty-art">${icon('bag', 24)}</div>
      <h3>购物车还是空的</h3>
      <p>去「买前试搭」点「更多搭配」，把能搭的商品先加进来。</p>
      <a class="btn btn--dark btn--sm" href="#/tryon">去试搭</a>
    </div>`;
    return;
  }

  body.innerHTML = `<div class="cart-list">
    ${state.cart.map(cartItem).join('')}
  </div>
  <div class="cart-summary">
    <div>
      <span>合计</span>
      <strong>¥${totalOf()}</strong>
    </div>
    <button class="btn btn--primary" type="button" data-checkout>去结算</button>
  </div>`;
}

function cartItem(item) {
  const product = item.product || {};
  const price = Number(product.price) || 0;
  const qty = Number(item.qty) || 1;
  return `<article class="cart-item" data-cart-id="${escapeHtml(item.id)}">
    <div class="cart-media">
      <img src="${escapeHtml(product.imageUrl)}" alt="${escapeHtml(product.name)}" loading="lazy" />
    </div>
    <div class="cart-info">
      <div class="cart-title">
        <h4>${escapeHtml(product.name || '商品')}</h4>
        <span class="code">${escapeHtml(product.id || '')}</span>
      </div>
      <p class="cart-meta">${escapeHtml(product.shop || '示例商品')} · ¥${price}</p>
      <div class="cart-foot">
        <div class="cart-qty">
          <button type="button" data-qty="${escapeHtml(item.id)}" data-step="-1" aria-label="减少">−</button>
          <span>${qty}</span>
          <button type="button" data-qty="${escapeHtml(item.id)}" data-step="1" aria-label="增加">+</button>
        </div>
        <div class="cart-actions">
          ${
            product.buyUrl
              ? `<a class="btn btn--ghost btn--tiny" href="${escapeHtml(product.buyUrl)}" target="_blank" rel="noopener noreferrer">看链接</a>`
              : ''
          }
          <button class="icon-btn" type="button" data-remove-cart="${escapeHtml(item.id)}" aria-label="移除">${icon('trash', 15)}</button>
        </div>
      </div>
    </div>
  </article>`;
}

async function handleClick(event, root) {
  const qtyBtn = event.target.closest('[data-qty]');
  if (qtyBtn) {
    const id = qtyBtn.dataset.qty;
    const step = Number(qtyBtn.dataset.step) || 0;
    const item = state.cart.find((entry) => entry.id === id);
    if (!item) return;
    await changeQty(id, (Number(item.qty) || 1) + step, root);
    return;
  }
  const removeBtn = event.target.closest('[data-remove-cart]');
  if (removeBtn) {
    await removeItem(removeBtn.dataset.removeCart, root);
    return;
  }
  if (event.target.closest('[data-checkout]')) {
    await checkout();
  }
}

async function changeQty(id, qty, root) {
  try {
    if (qty <= 0) await api.removeCart(id);
    else await api.updateCart(id, { qty });
    await refresh();
    paint(root);
  } catch (err) {
    toast(err.message);
  }
}

async function removeItem(id, root) {
  try {
    await api.removeCart(id);
    await refresh();
    paint(root);
    toast('已从购物车移除');
  } catch (err) {
    toast(err.message);
  }
}

async function checkout() {
  showBusy('正在准备购买链接…');
  try {
    const data = await api.checkout();
    hideBusy();
    const urls = Array.isArray(data.buyUrls) ? data.buyUrls : [];
    if (!urls.length) {
      toast('这些商品还没有购买链接');
      return;
    }
    openSheet(`<div class="sheet-head">
      <div>
        <h2>去商品页下单</h2>
        <p>本应用不代收支付，点下面的链接到商家页面完成购买。</p>
      </div>
      <button class="sheet-close" type="button" data-sheet-close aria-label="关闭">${icon('close', 18)}</button>
    </div>
    <div class="buy-links">
      ${urls
        .map(
          (url, index) =>
            `<a class="btn btn--ghost btn--block" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">商品 ${index + 1} · 去购买</a>`
        )
        .join('')}
    </div>`);
  } catch (err) {
    hideBusy();
    toast(err.message);
  }
}