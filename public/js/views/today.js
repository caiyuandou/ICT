import { api } from '../api.js';
import { refresh, state } from '../store.js';
import { icon, escapeHtml, toast, showBusy, hideBusy } from '../ui.js';
import { renderTodayWeather } from './today-weather.js';
import {
  demoBadge,
  outfitCard,
  missingNotice,
  excludedRow,
  sameItemSet,
  openDislikeSheet,
} from '../components.js';

const OCCASIONS = ['上课', '通勤', '聚会', '约会', '运动'];

export function renderToday(root) {
  if (!state.today.occasion) state.today.occasion = '通勤';
  root.innerHTML = `<div class="page today-page">
    <header class="page-head page-head--bar">
      <div class="page-title">
        <span class="eyebrow">DAILY STYLING · 今日搭配</span>
        <h1>给今天定个调</h1>
        <p>结合今日天气与日程，从你的真实衣橱里智能组合最多三套方案。</p>
      </div>
      <a class="btn btn--ghost btn--sm" href="#/wardrobe">我的衣橱（${state.wardrobe.length} 件）${icon('arrow', 14)}</a>
    </header>

    <div class="today-layout">
      <div class="today-controls">
        <div id="today-weather"></div>
        <section class="panel today-form-panel">
          <div class="field">
            <span class="field-label">今天去干嘛</span>
            <div class="chips" id="occasion-chips">
              ${OCCASIONS.map(
                (occasion) =>
                  `<button class="chip chip--occasion${state.today.occasion === occasion ? ' is-active' : ''}" type="button" data-occasion="${occasion}">${occasion}</button>`
              ).join('')}
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="today-note">还有一句想说的（可不填）</label>
            <input id="today-note" type="text" maxlength="60" value="${escapeHtml(state.today.note)}" placeholder="比如：今天想穿那条黑裙子、下午要见客户" autocomplete="off" />
          </div>
          <button class="btn btn--primary btn--block today-go-btn" type="button" id="today-generate">${icon('sparkle', 16)} 帮我配一套</button>
        </section>
      </div>

      ${
        state.wardrobe.length
          ? `<aside class="today-closet-peek">
              <div class="section-head">
                <h3>衣橱待命单品</h3>
                <a class="link" href="#/wardrobe">管理衣橱 ${icon('arrow', 13)}</a>
              </div>
              <div class="today-peek-grid">
                ${state.wardrobe
                  .slice(0, 6)
                  .map(
                    (item, idx) => `<a class="today-peek-item" style="--i:${idx}" href="#/vtryon?outfit=${encodeURIComponent(item.id)}">
                      <div class="today-peek-img"><img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" /></div>
                      <span>${escapeHtml(item.name)}</span>
                    </a>`
                  )
                  .join('')}
              </div>
            </aside>`
          : ''
      }
    </div>

    <section id="today-result"></section>
  </div>`;

  renderTodayWeather(root.querySelector('#today-weather'));
  root.querySelectorAll('[data-occasion]').forEach((button) => {
    button.addEventListener('click', () => {
      state.today.occasion = button.dataset.occasion;
      root
        .querySelectorAll('[data-occasion]')
        .forEach((other) => other.classList.toggle('is-active', other === button));
    });
  });

  const noteInput = root.querySelector('#today-note');
  noteInput.addEventListener('input', () => {
    state.today.note = noteInput.value;
  });

  root.querySelector('#today-generate').addEventListener('click', () => {
    if (!state.today.occasion) {
      toast('先选一个今天的场合');
      return;
    }
    generate();
  });

  const resultEl = root.querySelector('#today-result');
  resultEl.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action], [data-restore]');
    if (!button) return;
    if (button.dataset.restore) {
      state.today.excludedItemIds = state.today.excludedItemIds.filter(
        (id) => id !== button.dataset.restore
      );
      generate();
      return;
    }
    const action = button.dataset.action;
    if (action === 'refresh') {
      if (!state.today.occasion) {
        toast('先选一个今天的场合');
        return;
      }
      generate();
      return;
    }
    const card = button.closest('.outfit-card');
    const outfit = state.today.result?.outfits.find((entry) => entry.id === card?.dataset.outfitId);
    if (!outfit) return;
    if (action === 'love') {
      if (button.dataset.done) {
        toast('这套已经收藏过了');
        return;
      }
      favoriteOutfit(outfit);
    } else if (action === 'tryon-outfit') {
      const wearableIds = (outfit.itemIds || []).filter((id) => {
        const w = state.wardrobe.find((entry) => entry.id === id);
        return w && !['shoes', 'earrings'].includes(w.category);
      });
      if (!wearableIds.length) {
        toast('这套搭配缺少可试穿的服装照片');
        return;
      }
      location.hash = `#/vtryon?outfit=${encodeURIComponent(wearableIds.join(','))}`;
    } else if (action === 'dislike') {
      dislikeOutfit(outfit);
    }
  });

  renderResult();
}

function renderResult() {
  const container = document.getElementById('today-result');
  if (!container) return;
  const result = state.today.result;
  if (!result) {
    container.innerHTML = '';
    return;
  }

  const excludedItems = state.today.excludedItemIds
    .map((id) => state.wardrobe.find((item) => item.id === id))
    .filter(Boolean);

  const cards = result.outfits
    .map((outfit, index) =>
      outfitCard(outfit, {
        index,
        demo: result.demo,
        favorited: isFavorited(outfit),
        showTryon: true,
      })
    )
    .join('');

  const heading = result.outfits.length
    ? `为你搭了 ${result.outfits.length} 套`
    : '这一轮没有搭出整套';
  const weatherCity = state.weatherCities.find(({ id }) => id === result.weatherCity);

  container.innerHTML = `<div class="result-block" style="display:flex;flex-direction:column;gap:14px">
    <div class="result-head">
      <h2>${heading}</h2>
      <div class="result-meta">
        ${demoBadge(result.demo)}
        <button class="btn btn--ghost btn--sm" type="button" data-action="refresh">${icon('refresh', 13)} 换一套</button>
      </div>
    </div>
    ${weatherCity ? `<p class="muted">已参考${escapeHtml(weatherCity.name)}天气</p>` : ''}
    ${result.demoReason ? `<div class="notice">${icon('info', 15)}<span>${escapeHtml(result.demoReason)}</span></div>` : ''}
    ${missingNotice(result.missing)}
    ${excludedRow(excludedItems)}
    ${
      cards
        ? `<div class="outfit-list">${cards}</div>`
        : emptyState(result)
    }
  </div>`;
}

function emptyState(result) {
  const wardrobeEmpty = state.wardrobe.length === 0;
  const excluded = state.today.excludedItemIds.length > 0;
  return `<div class="empty">
    <div class="empty-art">${icon('hanger', 24)}</div>
    <h3>${wardrobeEmpty ? '衣橱里还没有衣服' : '暂时搭不出整套'}</h3>
    <p>${
      wardrobeEmpty
        ? '至少需要一件上装或外套，再加一件下装，才能组成一套。'
        : excluded
          ? '刚排除的单品让可用选择变少了，可以恢复它们或去衣橱补几件。'
          : '现有的类别还不够组成完整一套，补一件上装或下装再试试。'
    }</p>
    <a class="btn btn--dark btn--sm" href="#/wardrobe">去我的衣橱</a>
  </div>`;
}

function isFavorited(outfit) {
  return state.favorites.some(
    (favorite) => favorite.source === 'today' && sameItemSet(favorite.itemIds, outfit.itemIds)
  );
}

async function generate() {
  if (!state.today.occasion) {
    toast('先选一个今天的场合');
    return;
  }
  showBusy('正在翻你的衣橱…');
  try {
    const variant = state.today.variant || 0;
    state.today.variant = variant + 1;
    const data = await api.todayOutfits({
      occasion: state.today.occasion,
      note: state.today.note,
      excludedItemIds: state.today.excludedItemIds,
      weatherCity: state.today.weatherCity,
      variant,
    });
    state.today.result = data;
    renderResult();
    if (!data.outfits.length) toast('这个条件下暂时没有新组合');
  } catch (err) {
    toast(err.message);
  } finally {
    hideBusy();
  }
}

async function favoriteOutfit(outfit) {
  try {
    await api.addFavorite({
      itemIds: outfit.itemIds,
      reason: outfit.reason,
      source: 'today',
      demo: state.today.result?.demo,
    });
    await refresh();
    renderResult();
    toast('已收藏这套搭配');
  } catch (err) {
    toast(err.message);
  }
}

async function dislikeOutfit(outfit) {
  const disliked = await openDislikeSheet({ outfit });
  if (!disliked?.length) return;
  state.today.excludedItemIds = [...new Set([...state.today.excludedItemIds, ...disliked])];
  await generate();
  if (state.today.result?.outfits.length) toast('已避开这些单品，换了一套');
}
