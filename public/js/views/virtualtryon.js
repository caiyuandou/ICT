import { api } from '../api.js';
import { state } from '../store.js';
import { prepareImage } from '../image.js';
import { CATEGORIES } from '../components.js';
import { escapeHtml as esc, toast } from '../ui.js';

const jobs = new Map();
let person = '';
let item = null;
const uploads = [];
let matchedModel = null;
const measurements = { gender: 'female', weightKg: '', heightCm: '' };

export async function renderVirtualTryon(root) {
  root.innerHTML = '<section class="page vt-studio"><header class="page-head"><h1>试衣间</h1></header><div class="vt-content">正在打开试衣间…</div></section>';
  const panel = root.querySelector('.vt-content');
  const { studio, tryon } = await api.getProfile();
  if (!panel.isConnected) return;
  person ||= studio.personImageUrl;
  item ||= studio.looks[0];
  let original = false;
  let busy = '';
  let pollTimer;
  let checking = false;
  let deadline = Date.now() + 180000;

  const key = () => JSON.stringify([person, item.imageUrl, item.category]);
  const sample = () => person === studio.personImageUrl && studio.looks.find(
    look => look.imageUrl === item.imageUrl && look.category === item.category
  );

  function render() {
    clearTimeout(pollTimer);
    if (!panel.isConnected) return;
    const example = sample();
    const task = jobs.get(key());
    const result = example?.resultUrl || task?.resultUrl;
    const waiting = task?.status === 'running';
    const timedOut = waiting && Date.now() > deadline;
    const caption = original && result ? '原始照片' : result ? item.name : '待试穿 · 人物原照';
    const wardrobe = state.wardrobe.filter(piece => piece.category !== 'shoes' && /\.(png|jpe?g|webp)$/i.test(piece.imageUrl));
    const choices = [...uploads, ...studio.looks, ...wardrobe];
    const uploadAttr = busy ? 'disabled' : '';
    const setupHint = tryon.missing?.length
      ? `实时试穿待配置：${tryon.missing.join('、')}。`
      : '实时试穿服务尚未启用。';
    const usingMatch = person === matchedModel?.modelImageUrl;
    const personLabel = usingMatch
      ? `${matchedModel.weightKg} kg · ${matchedModel.genderLabel}模特 · ${matchedModel.buildLabel}轮廓`
      : person === studio.personImageUrl ? '当前使用示例模特' : '当前使用你的照片';
    panel.innerHTML = `
      <figure class="vt-stage">
        <img src="${esc(original || !result ? person : result)}" alt="${esc(caption)}">
        <figcaption>${esc(caption)}${example ? ' · AI 示例样片' : result ? ' · AI 试穿' : ''}</figcaption>
      </figure>
      ${result ? `<div class="vt-switch" aria-label="试穿对比">
        <button type="button" data-view="before" aria-pressed="${original}">原始照片</button>
        <button type="button" data-view="after" aria-pressed="${!original}">试穿效果</button></div>` : ''}
      <section class="panel vt-picks"><div class="section-head"><h3>按身材选模特</h3>
        <button class="link" data-upload="person" ${uploadAttr}>上传本人照片</button></div>
        <form class="vt-fit-form">
          <label>模特<select name="gender"><option value="female" ${measurements.gender === 'female' ? 'selected' : ''}>女模特</option><option value="male" ${measurements.gender === 'male' ? 'selected' : ''}>男模特</option></select></label>
          <label>体重（kg）<input type="number" name="weightKg" required min="25" max="200" step="1" placeholder="如 60" value="${esc(measurements.weightKg)}"></label>
          <label>身高（选填，cm）<input type="number" name="heightCm" min="100" max="230" step="1" placeholder="如 170" value="${esc(measurements.heightCm)}"></label>
          <button type="submit" class="btn btn--dark" ${uploadAttr}>使用匹配模特</button>
        </form>
        <p class="muted">${esc(personLabel)}${usingMatch && matchedModel.referenceHeightCm ? `（按参考身高 ${matchedModel.referenceHeightCm} cm 估算）` : ''}</p>
        ${person !== studio.personImageUrl ? '<button class="link" data-model>查看示例模特</button>' : ''}
      </section>
      <section class="panel vt-picks"><div class="section-head"><h3>选衣试穿</h3>
        <button class="link" data-upload="garment" ${uploadAttr}>上传衣服</button></div>
        <div class="vt-wardrobe">${choices.map((piece, index) => `
          <button class="vt-thumb${piece.imageUrl === item.imageUrl ? ' is-active' : ''}" data-index="${index}" aria-pressed="${piece.imageUrl === item.imageUrl}" ${busy ? 'disabled' : ''}>
            <img src="${esc(piece.imageUrl)}" alt=""><span>${esc(piece.name)}</span></button>`).join('')}</div>
        ${uploads.includes(item) ? `<label>衣服类别 <select data-category ${uploadAttr}>${CATEGORIES.filter(c => c.value !== 'shoes').map(c => `<option value="${c.value}" ${item.category === c.value ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>` : ''}
        ${!result ? `<button class="btn btn--primary btn--block" data-generate ${!tryon.configured || busy || (waiting && !timedOut) ? 'disabled' : ''}>${timedOut ? '查询这次结果' : waiting ? '正在生成…' : task?.status === 'failed' ? '重新试穿' : '试穿这件衣服'}</button>` : ''}
        <p class="muted" role="status">${esc(busy || task?.error || (timedOut ? '生成时间较长，可继续查询。' : !tryon.configured ? '可以上传人物和衣物照片。' + setupHint : waiting ? '可以继续选衣，返回这件衣服即可查看结果。' : ''))}</p>
      </section>
      <input type="file" hidden accept="image/jpeg,image/png,image/webp"> `;
    panel.onclick = event => {
      const btn = event.target.closest('button');
      if (!btn || btn.disabled) return;
      if (btn.closest('form')) return;
      if (btn.dataset.view) original = btn.dataset.view === 'before';
      else if (busy) return;
      else if (btn.hasAttribute('data-index')) {
        item = choices[Number(btn.dataset.index)];
        original = false;
        deadline = Date.now() + 180000;
      } else if (btn.hasAttribute('data-model')) {
        person = studio.personImageUrl;
        original = false;
      } else if (btn.dataset.upload) {
        const input = panel.querySelector('input[type=file]');
        input.onchange = () => input.files[0] && upload(btn.dataset.upload, input.files[0]);
        input.click();
        return;
      } else if (btn.hasAttribute('data-generate')) {
        if (waiting) { deadline = Date.now() + 180000; render(); }
        else generate();
        return;
      }
      render();
    };
    const form = panel.querySelector('.vt-fit-form');
    form.oninput = event => { measurements[event.target.name] = event.target.value; };
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy) return;
      Object.assign(measurements, Object.fromEntries(new FormData(form)));
      busy = '正在匹配模特…';
      render();
      try {
        const { profile } = await api.matchProfile(measurements);
        if (!panel.isConnected) return;
        matchedModel = profile;
        person = profile.modelImageUrl;
        original = false;
      } catch (err) { if (panel.isConnected) toast(err.message); }
      finally { busy = ''; render(); }
    };
    const category = panel.querySelector('[data-category]');
    if (category) category.onchange = () => {
      item.category = category.value;
      original = false;
      render();
    };
    if (waiting && !timedOut && !checking) pollTimer = setTimeout(() => poll(key(), task.id), 2000);
  }

  async function upload(kind, file) {
    busy = '正在处理照片…';
    render();
    try {
      const photo = await prepareImage(file);
      const { url } = await api.uploadImage(photo.dataUrl);
      if (!panel.isConnected) return;
      if (kind === 'person') person = url;
      else {
        let suggestion = {};
        try { suggestion = await api.recognize(url, photo.palette); } catch { /* 用户可手动选择类别 */ }
        if (!panel.isConnected) return;
        item = { imageUrl: url, name: suggestion.demo ? file.name.replace(/\.[^.]+$/, '') : suggestion.name || '上传的衣服',
          category: ['top','outer','bottom'].includes(suggestion.category) ? suggestion.category : 'top' };
        uploads.unshift(item);
      }
      original = false;
    } catch (err) { if (panel.isConnected) toast(err.message); }
    finally { busy = ''; render(); }
  }

  async function generate() {
    const pair = key();
    busy = '正在提交试穿…';
    render();
    try {
      const { task } = await api.createVirtualTryon({ personImageUrl: person, garmentImageUrl: item.imageUrl,
        garmentCategory: item.category, garmentName: item.name });
      jobs.set(pair, task);
      deadline = Date.now() + 180000;
      original = false;
    } catch (err) { if (panel.isConnected) toast(err.message); }
    finally { busy = ''; render(); }
  }

  async function poll(pair, id) {
    if (!panel.isConnected) return;
    checking = true;
    try {
      const { task } = await api.getVirtualTryon(id);
      jobs.set(pair, task);
    } catch (err) {
      const task = jobs.get(pair);
      if (task) task.error = err.message;
    } finally {
      checking = false;
      render();
    }
  }
  render();
}
