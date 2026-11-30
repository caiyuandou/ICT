import { api } from '../api.js';
import { refresh, rememberCandidate, state } from '../store.js';
import { icon, escapeHtml, toast, showBusy, hideBusy } from '../ui.js';
import {
  candidateHero,
  candidateRail,
  demoBadge,

  excludedRow,
  missingNotice,
  openDislikeSheet,
  openItemEditor,
  openMoreSheet,
  outfitCard,
  photoToItemDraft,
  sameItemSet,
} from '../components.js';

export async function renderTryon(root) {
  root.innerHTML = `<div class="page">
    <header class="page-head">
      <span class="eyebrow">买前试搭</span>
      <h1>先搭得上，再下单</h1>
      <p>上传想买的单品，看看它和衣橱里的哪些衣服能搭起来。</p>
    </header>
    <input type="file" accept="image/*" id="tryon-file" hidden />
    <section id="tryon-body"></section>
  </div>`;

  const fileInput = root.querySelector('#tryon-file');
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (file) startTryon(file, root);
  });

  root.querySelector('#tryon-body').addEventListener('click', (event) => {
    const pick = event.target.closest('[data-action="pick"]');
    if (pick) {
      fileInput.click();
      return;
    }
    const pill = event.target.closest('[data-candidate]');
    if (pill) {
      loadCandidate(pill.dataset.candidate, root);
      return;
    }
    const restore = event.target.closest('[data-restore]');
    if (restore) {
      restoreItem(restore.dataset.restore, root);
      return;
    }
    const actionButton = event.target.closest('[data-action]');
    if (!actionButton) return;
    const action = actionButton.dataset.action;
    if (action === 'purchase') {
      purchaseCandidate(root, state.tryon.result?.candidate.id);
      return;
    }
    if (action === 'more') {
      openMore();
      return;
    }
    if (action === 'shuffle') {
      shuffleOutfit(root);
      return;
    }
    const card = actionButton.closest('.outfit-card');
    const outfit = state.tryon.result?.outfits.find((entry) => entry.id === card?.dataset.outfitId);
    if (!outfit) return;
    if (action === 'love') {
      if (actionButton.dataset.done) {
        toast('这套已经收藏过了');
        return;
      }
      loveOutfit(outfit, root);
    } else if (action === 'dislike') {
      dislikeOutfit(outfit, root);
    }
  });

  if (
    state.tryon.candidateId &&
    (!state.tryon.result || state.tryon.result.candidate?.id !== state.tryon.candidateId)
  ) {
    await loadCandidate(state.tryon.candidateId, root, { silent: true });
  } else {
    renderBody(root);
  }
}

function renderBody(root) {
  const body = root.querySelector('#tryon-body');
  if (!body) return;
  const result = state.tryon.result;
  const pending = state.candidates.filter((candidate) => candidate.status === 'candidate');

  if (!result) {
    body.innerHTML = `<div style="display:flex;flex-direction:column;gap:16px">
      <button class="upload-card" type="button" data-action="pick">
        <span class="upload-card-icon">${icon('camera', 24)}</span>
        <span class="upload-card-copy">
          <strong>上传想买的商品图</strong>
          <span>拍一张或从相册选，先识别它是什么。</span>
        </span>
        ${icon('chevron', 18)}
      </button>
      ${
        pending.length
          ? candidateRail(pending, '')
          : `<div class="empty empty--plain">
              <div class="empty-art">${icon('bag', 24)}</div>
              <h3>还没有在试搭的候选</h3>
              <p>候选商品会单独保存，不会直接进衣橱。</p>
            </div>`
      }
      <div class="notice">${icon('info', 15)}<span>试搭结果只会使用衣橱里真实存在的衣物。候选商品标「想买」，已有衣物标「已有」，点击「已购入」后才会进入衣橱。</span></div>
    </div>`;
    return;
  }

  const candidate = result.candidate;
  const liveCandidate = state.candidates.find((entry) => entry.id === candidate.id) || candidate;
  const purchased = liveCandidate.status === 'purchased';
  const excludedItems = (result.excludedItemIds || liveCandidate.excludedItemIds || [])
    .map((id) => state.wardrobe.find((item) => item.id === id))
    .filter(Boolean);

  const cards = result.outfits
    .map((outfit, index) =>
      outfitCard(outfit, {
        index,
        candidateId: candidate.id,
        candidateOwned: purchased,
        demo: result.demo,
        favorited: state.favorites.some(
          (favorite) =>
            favorite.candidateId === candidate.id && sameItemSet(favorite.itemIds, outfit.itemIds)
        ),
      })
    )
    .join('');

  body.innerHTML = `<div style="display:flex;flex-direction:column;gap:16px">
    ${candidateHero(liveCandidate, {
      purchased,
      wardrobeCount: state.wardrobe.length,
      outfitCount: result.outfits.length,
    })}
    <div class="result-head">
      <h2>${result.outfits.length ? `和衣橱搭出 ${result.outfits.length} 套` : '暂时搭不出整套'}</h2>
      <div class="result-meta">
        ${demoBadge(result.demo)}
        <button class="btn btn--ghost btn--sm" type="button" data-action="shuffle">${icon('refresh', 13)} 换一套</button>
      </div>
    </div>
    ${
      result.demoReason
        ? `<div class="notice">${icon('info', 15)}<span>${escapeHtml(result.demoReason)}</span></div>`
        : ''
    }
    <p class="muted">${escapeHtml(
      result.outfits.length
        ? '每套都包含这件候选商品，图片上分别标了「想买」和「已有」。'
        : '候选商品已保存。衣橱里至少需要一件上装（或外套）和一件下装，才能组成一套。'
    )}</p>
    ${missingNotice(result.missing)}
    ${excludedRow(excludedItems)}
    ${cards ? `<div class="outfit-list">${cards}</div>` : emptyState()}
    <button class="btn btn--dark btn--block" type="button" data-action="more">${icon('sparkle', 14)} 更多搭配 · 看看能买什么</button>
    ${pending.length ? candidateRail(pending, candidate.id) : ''}
    <button class="upload-card" type="button" data-action="pick">
      <span class="upload-card-icon">${icon('camera', 24)}</span>
      <span class="upload-card-copy">
        <strong>再试一件想买的</strong>
        <span>候选商品各自保存，互不影响。</span>
      </span>
      ${icon('chevron', 18)}
    </button>
  </div>`;
}

function emptyState() {
  return `<div class="empty">
    <div class="empty-art">${icon('closet', 24)}</div>
    <h3>衣橱还凑不齐一套</h3>
    <p>候选商品已经单独保存。去衣橱补一件上装、下装或鞋子，再回来看看。</p>
    <a class="btn btn--dark btn--sm" href="#/wardrobe">去我的衣橱</a>
  </div>`;
}

async function startTryon(file, root) {
  try {
    showBusy('正在去背景并识别商品…');
    let draft;
    try {
      draft = await photoToItemDraft(file);
    } finally {
      hideBusy();
    }

    const payload = await openItemEditor({
      imageUrl: draft.imageUrl,
      suggestion: draft.suggestion,
      matched: draft.matched,
      eyebrow: '买前试搭',
      title: '这件想买的，先搭一下',
      submitLabel: '看看能搭什么',
    });
    if (!payload) return;

    showBusy('正在和衣橱组合…');
    try {
      const result = await api.createTryon(payload);
      state.tryon.result = result;
      rememberCandidate(result.candidate.id);
      await refresh();
      renderBody(root);
      if (result.outfits.length) {
        toast(`候选已保存，搭出 ${result.outfits.length} 套`);
      } else {
        toast('候选已保存，先补几件衣服再回来');
      }
    } finally {
      hideBusy();
    }
  } catch (err) {
    hideBusy();
    toast(err.message);
  }
}

async function loadCandidate(id, root, { silent = false } = {}) {
  if (!id) return;
  if (!silent) showBusy('正在打开这套试搭…');
  try {
    const data = await api.getTryon(id);
    state.tryon.result = data;
    rememberCandidate(id);
    renderBody(root);
  } catch (err) {
    if (!silent) toast(err.message);
    rememberCandidate('');
    state.tryon.result = null;
    renderBody(root);
  } finally {
    if (!silent) hideBusy();
  }
}

async function purchaseCandidate(root, id) {
  if (!id) return;
  showBusy('正在放进衣橱…');
  try {
    const data = await api.purchase(id);
    if (state.tryon.result?.candidate.id === id) {
      state.tryon.result.candidate = data.candidate;
    }
    await refresh();
    renderBody(root);
    toast(`「${data.item.name}」已加入我的衣橱`);
  } catch (err) {
    toast(err.message);
  } finally {
    hideBusy();
  }
}

async function loveOutfit(outfit, root) {
  const candidate = state.tryon.result?.candidate;
  if (!candidate) return;
  showBusy('正在收藏…');
  try {
    const data = await api.tryonFeedback(candidate.id, {
      action: 'love',
      outfitItemIds: outfit.itemIds,
      reason: outfit.reason,
      demo: state.tryon.result.demo,
    });
    state.tryon.result = data;
    await refresh();
    renderBody(root);
    toast('已收进收藏');
  } catch (err) {
    toast(err.message);
  } finally {
    hideBusy();
  }
}

async function dislikeOutfit(outfit, root) {
  const candidate = state.tryon.result?.candidate;
  if (!candidate) return;
  const disliked = await openDislikeSheet({ outfit, candidateId: candidate.id });
  if (!disliked?.length) return;
  showBusy('正在避开刚选的单品…');
  try {
    const data = await api.tryonFeedback(candidate.id, {
      action: 'dislike',
      outfitItemIds: outfit.itemIds,
      dislikedItemIds: disliked,
      demo: state.tryon.result.demo,
    });
    state.tryon.result = data;
    renderBody(root);
    toast(data.outfits.length ? '换了一套，已避开刚选的单品' : '暂时没有更多组合，可恢复排除的单品');
  } catch (err) {
    toast(err.message);
  } finally {
    hideBusy();
  }
}

async function restoreItem(itemId, root) {
  const candidate = state.tryon.result?.candidate;
  if (!candidate || !itemId) return;
  showBusy('正在恢复这件单品…');
  try {
    const data = await api.tryonFeedback(candidate.id, {
      action: 'restore',
      restoreItemIds: [itemId],
    });
    state.tryon.result = data;
    renderBody(root);
  } catch (err) {
    toast(err.message);
  } finally {
    hideBusy();
  }
}
async function shuffleOutfit(root) {
  const candidate = state.tryon.result?.candidate;
  if (!candidate) return;
  showBusy('正在换一套…');
  try {
    const data = await api.tryonFeedback(candidate.id, { action: 'shuffle' });
    state.tryon.result = data;
    renderBody(root);
    toast('换了一套');
  } catch (err) {
    toast(err.message);
  } finally {
    hideBusy();
  }
}

async function openMore() {
  const candidate = state.tryon.result?.candidate;
  if (!candidate) {
    toast('先上传一件想买的商品');
    return;
  }
  showBusy('正在找更多搭配…');
  try {
    const data = await api.recommendProducts({
      anchor: {
        id: candidate.id,
        name: candidate.name,
        category: candidate.category,
        colors: candidate.colors || [],
      },
      limit: 6,
    });
    hideBusy();
    await openMoreSheet({ products: data.products || [], anchorLabel: candidate.name });
  } catch (err) {
    hideBusy();
    toast(err.message);
  }
}