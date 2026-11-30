import { api } from '../api.js';
import { state } from '../store.js';
import { prepareImage } from '../image.js';
import { cutoutImage } from '../cutout.js';
import { icon, escapeHtml, toast, showBusy, hideBusy } from '../ui.js';
import { CATEGORIES, categoryLabelOf } from '../components.js';

let profile = null;
let customModelUrl = '';
let draftGender = '';
let selected = { imageUrl: '', name: '', category: 'top', colors: [] };
let lastTask = null;
let pollTimer = null;

export async function renderVirtualTryon(root) {
  clearTimeout(pollTimer);
  root.innerHTML = `<div class="page">
    <header class="page-head">
      <span class="eyebrow">虚拟试穿</span>
      <h1>让小人先穿上看看</h1>
      <p>填身高体重匹配体型，选一件衣服，生成试穿效果。</p>
    </header>
    <input type="file" accept="image/*" id="vt-model-file" hidden />
    <input type="file" accept="image/*" id="vt-garment-file" hidden />
    <section id="vt-body"><div class="fatal"><span class="spinner"></span><p>正在准备试穿…</p></div></section>
  </div>`;
  bind(root);
  await loadProfile(root);
}

function bind(root) {
  const modelFile = root.querySelector('#vt-model-file');
  modelFile.addEventListener('change', () => {
    const file = modelFile.files && modelFile.files[0];
    modelFile.value = '';
    if (file) uploadModel(file, root);
  });

  const garmentFile = root.querySelector('#vt-garment-file');
  garmentFile.addEventListener('change', () => {
    const file = garmentFile.files && garmentFile.files[0];
    garmentFile.value = '';
    if (file) uploadGarment(file, root);
  });

  root.querySelector('#vt-body').addEventListener('click', (event) => handleClick(event, root));
}

async function loadProfile(root) {
  try {
    const data = await api.getProfile();
    profile = data.profile || null;
    draftGender = profile?.gender || '';
    renderBody(root);
  } catch (err) {
    renderBody(root);
    toast(err.message);
  }
}

function currentGender() {
  return draftGender || profile?.gender || 'female';
}

function renderBody(root) {
  const body = root.querySelector('#vt-body');
  if (!body) return;
  const modelUrl = customModelUrl || profile?.modelImageUrl || '';
  const picked = state.wardrobe.slice(0, 12);

  body.innerHTML = `<div style="display:flex;flex-direction:column;gap:16px">
    <section class="panel">
      <div class="field">
        <span class="field-label">性别</span>
        <div class="chips">
          <button class="chip${currentGender() === 'female' ? ' is-active' : ''}" type="button" data-model-gender="female">女</button>
          <button class="chip${currentGender() === 'male' ? ' is-active' : ''}" type="button" data-model-gender="male">男</button>
        </div>
      </div>
      <div class="vt-measure">
        <label class="vt-field">
          <span class="field-label">身高 cm</span>
          <input id="vt-height" type="number" inputmode="numeric" min="100" max="230" value="${profile?.heightCm || 165}" />
        </label>
        <label class="vt-field">
          <span class="field-label">体重 kg</span>
          <input id="vt-weight" type="number" inputmode="numeric" min="25" max="200" value="${profile?.weightKg || 52}" />
        </label>
      </div>
      <div class="vt-model-row">
        <div class="vt-model-thumb">
          ${
            modelUrl
              ? `<img src="${escapeHtml(modelUrl)}" alt="虚拟模特" />`
              : '<span class="muted">未设置</span>'
          }
        </div>
        <div class="vt-model-copy">
          <strong>${
            profile
              ? `${profile.genderLabel} · ${profile.buildLabel}（BMI ${profile.bmi ?? '—'}）`
              : '还没设置体型'
          }</strong>
          <p class="muted">${
            customModelUrl ? '正在用你上传的照片当模特' : '按身高体重匹配示意体型'
          }</p>
          <div class="vt-model-actions">
            <button class="btn btn--ghost btn--tiny" type="button" data-upload-model>换本人照片</button>
            <button class="btn btn--dark btn--tiny" type="button" data-save-profile>保存体型</button>
          </div>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="section-head">
        <h3>选一件衣服</h3>
        <button class="link" type="button" data-upload-garment>上传照片</button>
      </div>
      ${
        selected.imageUrl
          ? `<div class="vt-selected">
              <img src="${escapeHtml(selected.imageUrl)}" alt="${escapeHtml(selected.name || '衣服')}" />
              <div>
                <strong>${escapeHtml(selected.name || '这件衣服')}</strong>
                <p class="muted">${escapeHtml(categoryLabelOf(selected.category))}${
                  selected.colors?.length ? ` · ${escapeHtml(selected.colors.join(' / '))}` : ''
                }</p>
              </div>
            </div>`
          : `<p class="muted">从下面的衣橱里点一件，或上传一张衣服照片。</p>`
      }
      <div class="chips">
        ${CATEGORIES.map(
          (entry) =>
            `<button class="chip${selected.category === entry.value ? ' is-active' : ''}" type="button" data-garment-category="${entry.value}">${entry.label}</button>`
        ).join('')}
      </div>
      ${
        picked.length
          ? `<div class="vt-wardrobe">
              ${picked
                .map(
                  (item) => `<button class="vt-thumb${selected.imageUrl === item.imageUrl ? ' is-active' : ''}" type="button" data-pick-garment="${escapeHtml(item.id)}">
                    <img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" />
                    <span>${escapeHtml(item.name)}</span>
                  </button>`
                )
                .join('')}
            </div>`
          : ''
      }
      <button class="btn btn--primary btn--block" type="button" data-generate>生成试穿</button>
    </section>

    ${lastTask ? renderTask(lastTask) : ''}
  </div>`;
}

function renderTask(task) {
  if (task.status === 'running' || task.status === 'pending') {
    return `<section class="vt-result">
      <div class="vt-loading">
        <span class="spinner"></span>
        <p>正在让模特穿上这件衣服…</p>
        <p class="muted">通常需要几秒到几十秒</p>
      </div>
    </section>`;
  }
  if (task.status === 'failed') {
    return `<section class="vt-result">
      <div class="empty empty--plain">
        <div class="empty-art">${icon('info', 24)}</div>
        <h3>这次没生成出来</h3>
        <p>${escapeHtml(task.error || '请稍后重试')}</p>
        <button class="btn btn--dark btn--sm" type="button" data-generate>再试一次</button>
      </div>
    </section>`;
  }
  return `<section class="vt-result">
    ${
      task.demo
        ? `<div class="notice notice--warn">${icon('info', 15)}<span>这是演示合成图：配置百炼 AI 试衣密钥和公网地址后，会生成真实试穿效果图。</span></div>`
        : ''
    }
    <figure class="vt-figure">
      <img src="${escapeHtml(task.resultUrl)}" alt="试穿效果" />
      <figcaption>${escapeHtml(task.garmentName || '试穿效果')}${task.demo ? ' · 演示合成' : ''}</figcaption>
    </figure>
    <button class="btn btn--ghost btn--block" type="button" data-generate>再试一件</button>
  </section>`;
}

async function handleClick(event, root) {
  const genderBtn = event.target.closest('[data-model-gender]');
  if (genderBtn) {
    draftGender = genderBtn.dataset.modelGender;
    renderBody(root);
    return;
  }
  const categoryBtn = event.target.closest('[data-garment-category]');
  if (categoryBtn) {
    selected.category = categoryBtn.dataset.garmentCategory;
    renderBody(root);
    return;
  }
  const pickBtn = event.target.closest('[data-pick-garment]');
  if (pickBtn) {
    const item = state.wardrobe.find((entry) => entry.id === pickBtn.dataset.pickGarment);
    if (item) {
      selected = {
        imageUrl: item.imageUrl,
        name: item.name,
        category: item.category,
        colors: item.colors || [],
      };
      lastTask = null;
      renderBody(root);
    }
    return;
  }
  if (event.target.closest('[data-upload-garment]')) {
    root.querySelector('#vt-garment-file').click();
    return;
  }
  if (event.target.closest('[data-upload-model]')) {
    root.querySelector('#vt-model-file').click();
    return;
  }
  if (event.target.closest('[data-save-profile]')) {
    await saveProfile(root);
    return;
  }
  if (event.target.closest('[data-generate]')) {
    await generate(root);
  }
}

async function saveProfile(root) {
  const height = Number(root.querySelector('#vt-height')?.value);
  const weight = Number(root.querySelector('#vt-weight')?.value);
  if (!Number.isFinite(height) || !Number.isFinite(weight)) {
    toast('请填写身高和体重');
    return;
  }
  showBusy('正在匹配体型…');
  try {
    const data = await api.saveProfile({
      gender: currentGender(),
      heightCm: height,
      weightKg: weight,
    });
    profile = data.profile;
    draftGender = profile.gender;
    renderBody(root);
    toast(`已匹配「${profile.buildLabel}」体型`);
  } catch (err) {
    toast(err.message);
  } finally {
    hideBusy();
  }
}

async function uploadModel(file, root) {
  showBusy('正在处理照片…');
  try {
    const prepared = await prepareImage(file);
    const uploaded = await api.uploadImage(prepared.dataUrl);
    customModelUrl = uploaded.url;
    renderBody(root);
    toast('已用这张照片当模特');
  } catch (err) {
    toast(err.message);
  } finally {
    hideBusy();
  }
}

async function uploadGarment(file, root) {
  showBusy('正在去背景并识别衣服…');
  try {
    const prepared = await cutoutImage(file);
    const uploaded = await api.uploadImage(prepared.dataUrl);
    let suggestion = {};
    try {
      suggestion = await api.recognize(uploaded.url, prepared.palette);
    } catch {
      suggestion = {};
    }
    selected = {
      imageUrl: uploaded.url,
      name: suggestion.name || '新衣服',
      category: CATEGORIES.some((entry) => entry.value === suggestion.category)
        ? suggestion.category
        : 'top',
      colors: Array.isArray(suggestion.colors) ? suggestion.colors : [],
    };
    lastTask = null;
    renderBody(root);
    toast('衣服已就绪');
  } catch (err) {
    toast(err.message);
  } finally {
    hideBusy();
  }
}

async function generate(root) {
  if (!selected.imageUrl) {
    toast('先选一件衣服');
    return;
  }
  if (!profile && !customModelUrl) {
    toast('先填写身高体重并保存体型');
    return;
  }
  showBusy('正在生成试穿…');
  try {
    const data = await api.createVirtualTryon({
      garmentImageUrl: selected.imageUrl,
      garmentCategory: selected.category,
      garmentName: selected.name,
      garmentColors: selected.colors,
      personImageUrl: customModelUrl || profile?.modelImageUrl,
    });
    hideBusy();
    lastTask = data.task;
    renderBody(root);
    if (lastTask.status === 'running') poll(lastTask.id, root);
    else if (lastTask.status === 'failed') toast(lastTask.error || '试穿失败');
  } catch (err) {
    hideBusy();
    toast(err.message);
  }
}

function poll(id, root) {
  clearTimeout(pollTimer);
  const startedAt = Date.now();
  const tick = async () => {
    if (!document.body.contains(root)) return;
    if (Date.now() - startedAt > 90000) {
      toast('试穿超时了，请稍后重试');
      return;
    }
    try {
      const data = await api.getVirtualTryon(id);
      lastTask = data.task;
      renderBody(root);
      if (lastTask.status === 'running') pollTimer = setTimeout(tick, 2000);
    } catch (err) {
      toast(err.message);
      pollTimer = setTimeout(tick, 4000);
    }
  };
  pollTimer = setTimeout(tick, 1500);
}