import { api } from '../api.js';
import { prepareImage } from '../image.js';
import { escapeHtml as esc } from '../ui.js';
import { renderComparisonPerson } from './comparison-person.js';

const statuses = { queued: '排队中', running: '生成中', succeeded: '已生成', failed: '生成失败',
  unknown: '结果待核对', cancelled: '已取消', expired: '图片已失效' };

function colorFields(index, required = true) {
  return `<fieldset class="compare-color-input">
    <legend>款色 ${index}</legend>
    <label>款色名<input name="label${index}" maxlength="36" ${required ? 'required' : ''}></label>
    <label>该色单件外套图<input type="file" name="garment${index}" accept="image/jpeg,image/png,image/webp" ${required ? 'required' : ''}></label>
    <img class="compare-input-preview" alt="款色 ${index} 的单品图" hidden>
  </fieldset>`;
}

export async function renderComparison(root) {
  root.innerHTML = `<section class="page vt-studio compare-page"><header class="studio3d-header">
    <h1>同款两色试穿</h1><a class="btn btn--ghost btn--sm" href="#/vtryon">照片试穿</a></header>
    <div class="compare-content">正在打开试穿…</div></section>`;
  const panel = root.querySelector('.compare-content');
  const initial = await api.listComparisons();
  if (!panel.isConnected) return;
  if (!initial.enabled) {
    panel.innerHTML = '<p class="panel">私有双款色试穿尚未启用。可以继续浏览照片试穿的示例。</p>';
    return;
  }
  const { models, profile } = await api.getProfile();
  if (!panel.isConnected) return;
  panel.innerHTML = `
    <section class="panel compare-layout" data-recent hidden><label>查看本次会话中的对比<select data-sessions></select></label></section>
    <details class="panel compare-layout" data-editor open>
      <summary>新建对比</summary>
      <form class="compare-layout" data-start>
        <label>商品名称<input name="product" required maxlength="100" placeholder="例如 长款风衣"></label>
        <fieldset class="compare-layout" data-person-picker></fieldset>
        <div class="compare-color-grid">${colorFields(1)}${colorFields(2, false)}</div>
        <label class="compare-check"><input name="confirmed" type="checkbox" required>我已核对，所选单品图与款色对应，且属于同一件外套。</label>
        <button class="btn btn--primary" type="submit">提交已确认款色</button>
      </form>
    </details>
    <details class="panel compare-layout" data-result hidden><summary>查看试穿对比</summary><div data-body></div></details>
    <p class="muted" data-status role="status"></p>`;

  let sessions = initial.comparisons;
  let currentId = new URLSearchParams(location.hash.split('?')[1]).get('session') || sessions[0]?.id;
  let selectedColor;
  let timer;
  let busy = false;
  let destroyed = false;
  let queryVersion = 0;
  const localUrls = new Map();
  const editor = panel.querySelector('[data-editor]');
  const form = panel.querySelector('[data-start]');
  const result = panel.querySelector('[data-result]');
  const data = panel.querySelector('[data-body]');
  const status = panel.querySelector('[data-status]');
  const recent = panel.querySelector('[data-recent]');
  const picker = panel.querySelector('[data-sessions]');
  const personPicker = renderComparisonPerson(form.querySelector('[data-person-picker]'), models, profile);

  function showRecent() {
    recent.hidden = !sessions.length;
    picker.innerHTML = sessions.map(s => `<option value="${esc(s.id)}" ${s.id === currentId ? 'selected' : ''}>${esc(s.productName)}</option>`).join('');
  }

  function previewFile(input) {
    const preview = input.closest('fieldset').querySelector('img.compare-input-preview');
    if (localUrls.has(input)) URL.revokeObjectURL(localUrls.get(input));
    localUrls.delete(input);
    preview.hidden = !input.files[0];
    if (preview.hidden) { preview.removeAttribute('src'); return; }
    const url = URL.createObjectURL(input.files[0]);
    localUrls.set(input, url);
    preview.src = url;
  }

  form.onchange = event => {
    const field = event.target;
    if (field.type === 'file' && field.name.startsWith('garment')) previewFile(field);
  };

  async function upload(kind, file, extra = {}) {
    const { dataUrl } = await prepareImage(file, { maxEdge: 2048, quality: 0.94, background: '#fff' });
    return api.uploadComparisonImage({ kind, dataUrl, ...extra });
  }

  async function submit(action, formElement) {
    if (busy) return;
    busy = true;
    const button = formElement?.querySelector('[type=submit]');
    if (button) button.disabled = true;
    status.textContent = '正在保存并提交…';
    try {
      await action();
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      if (button) button.disabled = false;
    }
  }

  form.onsubmit = event => {
    event.preventDefault();
    void submit(async () => {
      const fields = form.elements;
      const personInput = personPicker.getInput();
      const productName = fields.product.value;
      const confirmed = fields.confirmed.checked;
      const colors = [1, 2].map(i => ({ label: fields[`label${i}`].value.trim(), file: fields[`garment${i}`].files[0] }))
        .filter(color => color.label || color.file);
      if (colors.some(color => !color.label || !color.file)) {
        throw new Error('请同时填写款色名和对应的单品图');
      }
      const created = [];
      let comparison;
      try {
        const person = await api.uploadComparisonImage({ kind: 'person', ...personInput });
        created.push(person.id);
        const submitted = [];
        for (const { label, file } of colors) {
          const garment = await upload('garment', file);
          created.push(garment.id);
          submitted.push({ label, garmentId: garment.id });
        }
        ({ comparison } = await api.createComparison({ productName, personId: person.id, confirmed, colors: submitted }));
      } catch (error) {
        await Promise.allSettled(created.map(id => api.deleteComparisonImage(id)));
        throw error;
      }
      if (destroyed) return;
      sessions = [{ id: comparison.id, productName: comparison.productName }, ...sessions];
      editor.open = false;
      select(comparison.id);
    }, form);
  };

  function select(id) {
    queryVersion++;
    currentId = id;
    selectedColor = undefined;
    clearTimeout(timer);
    history.replaceState(null, '', id ? `#/compare?session=${encodeURIComponent(id)}` : '#/compare');
    showRecent();
    result.hidden = !id;
    result.open = Boolean(id);
    data.textContent = id ? '正在查询结果…' : '';
    if (id) void refresh(id);
  }

  function draw(comparison) {
    const color = comparison.colors.find(color => color.id === selectedColor) || comparison.colors[0];
    selectedColor = color?.id;
    const addForm = data.querySelector('[data-add]');
    const body = `<h2>${esc(comparison.productName)}</h2>
      <p class="muted">${comparison.personSource === 'reference' ? '人物来源 · 搭了么参考模特' : '人物来源 · 上传全身照'}</p>
      <div class="compare-color-options" role="group" aria-label="切换款色">${comparison.colors.map(slot =>
        `<button type="button" data-color="${esc(slot.id)}" aria-pressed="${slot.id === selectedColor}">
          ${slot.garmentUrl ? `<img src="${esc(slot.garmentUrl)}" alt="${esc(slot.label)}单品图">` : ''}
          <span><strong>${esc(slot.label)}</strong><small>${esc(statuses[slot.status])}</small></span>
        </button>`).join('')}</div>
      <figure class="compare-result"><img src="${esc(color?.resultUrl || comparison.personUrl)}" alt="${esc(color?.resultUrl ? `${color.label}试穿图` : '人物原图')}">
        <figcaption>${esc(color?.resultUrl ? `${color.label} · AI 试穿结果` : '人物原图')}</figcaption></figure>
      ${color?.error ? `<p class="muted" role="status">${esc(color.error)}</p>` : ''}
      ${color?.status === 'failed' ? `<button type="button" class="btn btn--ghost btn--sm" data-retry="${esc(color.id)}">只重试${esc(color.label)}</button>` : ''}
      <button type="button" class="link" data-remove>删除人物照片和试穿结果</button>`;
    data.querySelector('[data-preview]')?.remove();
    const preview = document.createElement('div');
    preview.dataset.preview = '';
    preview.className = 'compare-layout';
    preview.innerHTML = body;
    data.prepend(preview);
    if (comparison.colors.length === 1 && !addForm) {
      data.insertAdjacentHTML('beforeend', `<form class="compare-layout" data-add>${colorFields(2)}
        <label class="compare-check"><input type="checkbox" name="confirmed" required>我已核对这是同一件外套的另一款色。</label>
        <button type="submit" class="btn btn--ghost">提交第二款色</button></form>`);
      const additional = data.querySelector('[data-add]');
      additional.onchange = event => { if (event.target.type === 'file') previewFile(event.target); };
      additional.onsubmit = event => {
        event.preventDefault();
        void submit(async () => {
          const garment = await upload('garment', additional.elements.garment2.files[0]);
          try {
            const next = await api.addComparisonColor(comparison.id, { garmentId: garment.id,
              label: additional.elements.label2.value, confirmed: additional.elements.confirmed.checked });
            if (currentId === comparison.id && !destroyed) draw(next.comparison);
          } catch (error) { await api.deleteComparisonImage(garment.id).catch(() => {}); throw error; }
          clearTimeout(timer);
          if (currentId === comparison.id) void refresh(comparison.id);
        }, additional);
      };
    }
    if (comparison.colors.length > 1) addForm?.remove();
    preview.onclick = event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.color) { selectedColor = button.dataset.color; draw(comparison); }
      if (button.dataset.retry) void submit(async () => {
        await api.retryComparisonColor(comparison.id, button.dataset.retry);
        clearTimeout(timer);
        if (currentId === comparison.id) await refresh(comparison.id);
      });
      if (button.hasAttribute('data-remove') && window.confirm('删除该人物照片及由它生成的所有试穿结果？')) void submit(async () => {
        await api.deleteComparisonImage(comparison.personId);
        sessions = (await api.listComparisons()).comparisons;
        select(undefined);
        editor.open = true;
      });
    };
  }

  async function refresh(id) {
    if (destroyed || currentId !== id) return;
    const version = ++queryVersion;
    try {
      const { comparison } = await api.getComparison(id);
      if (destroyed || currentId !== id || version !== queryVersion) return;
      draw(comparison);
      const wait = comparison.colors.some(color => ['queued', 'running'].includes(color.status)) ? 2500
        : Math.min(60000, Math.max(250, Date.parse(comparison.expiresAt) - Date.now()));
      clearTimeout(timer);
      timer = setTimeout(() => void refresh(id), wait);
    } catch (error) {
      if (destroyed || currentId !== id || version !== queryVersion) return;
      data.textContent = error.message;
    }
  }

  picker.onchange = () => select(picker.value);
  result.ontoggle = () => {
    if (result.open && currentId) { clearTimeout(timer); void refresh(currentId); }
  };
  if (currentId) editor.open = false;
  select(currentId);
  return () => {
    destroyed = true;
    personPicker.dispose();
    clearTimeout(timer);
    for (const url of localUrls.values()) URL.revokeObjectURL(url);
  };
}
