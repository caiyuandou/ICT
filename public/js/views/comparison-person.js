import { api } from '../api.js';
import { prepareImage } from '../image.js';
import { escapeHtml as esc } from '../ui.js';

const groups = [{ id: 'female', label: '女模特' }, { id: 'male', label: '男模特' }];
const modelId = model => `${model.gender}-${model.build}`;
const matchHint = '按比例推荐参考模特，推荐后可以手动换一档。';

export function renderComparisonPerson(root, models, profile) {
  const availableGroups = groups.filter(group => models.some(model => model.gender === group.id));
  const example = models.find(model => model.build === 'standard') || models[0];
  let selected = models.find(model => profile && modelId(model) === modelId(profile)) || example;
  let personPhoto = null;
  let photoVersion = 0;
  let recommendationVersion = 0;
  let disposed = false;

  root.innerHTML = `<legend>选一张人物底图</legend>
    <div class="compare-source-options" role="group" aria-label="人物来源">
      <label class="compare-check"><input type="radio" name="source" value="reference" checked>参考模特</label>
      <label class="compare-check"><input type="radio" name="source" value="photo">用本人全身照</label>
    </div>
    <div class="compare-layout" data-reference>
      <label>模特分组<select data-model-group>${availableGroups.map(group =>
        `<option value="${group.id}"${group.id === selected?.gender ? ' selected' : ''}>${group.label}</option>`).join('')}</select></label>
      <div class="compare-model-grid" role="group" aria-label="参考模特身形" data-model-grid></div>
      <div class="compare-person-card" data-chosen-model hidden>
        <img alt="当前参考模特全身预览" data-model-preview>
        <div><strong data-model-caption></strong><p class="muted">先看肩、腰胯和腿身比例，点选与你最接近的身形。</p></div>
      </div>
      <details class="compare-layout compare-match">
        <summary>用身高和体重推荐一档</summary>
        <div class="compare-measurements">
          <label>身高（cm）<input type="number" inputmode="decimal" data-height></label>
          <label>体重（kg）<input type="number" inputmode="decimal" data-weight></label>
          <button type="button" class="btn btn--ghost btn--sm" data-match>推荐模特</button>
        </div>
        <p class="muted compare-picker-note" data-match-note role="status">${matchHint}</p>
      </details>
    </div>
    <div class="compare-layout" data-own hidden>
      <div class="compare-person-card" data-photo-guide>
        ${example ? `<img src="${esc(example.imageUrl)}" alt="正面站立的全身照示例">` : ''}
        <div><strong>正面全身照</strong><p class="muted">竖着拍，头和鞋都入镜。双臂稍离身体，肩、腰胯和腿部轮廓要看得清。</p></div>
      </div>
      <div class="compare-photo-pickers">
        <label class="btn btn--ghost compare-file-button">拍一张<input aria-label="拍摄正面全身照" type="file" name="personCamera" accept="image/*" capture="environment"></label>
        <label class="btn btn--ghost compare-file-button">从相册选择<input aria-label="从相册选择全身照" type="file" name="personGallery" accept="image/*"></label>
      </div>
      <div class="compare-person-card" data-photo-review hidden>
        <img alt="本人全身照本地预览" data-photo-preview>
        <div><strong>本地预览</strong><p class="muted">确认从头到脚完整，并能看到身体轮廓。</p>
          <button type="button" class="btn btn--ghost btn--sm" data-clear-person>移除照片</button></div>
      </div>
      <p class="muted compare-picker-note" data-photo-note role="status" hidden></p>
      <label class="compare-check"><input name="consent" type="checkbox" disabled>同意提交这张照片，由阿里云 Aidge 处理。本站私有保存原图和结果 24 小时，可在对比中提前删除。</label>
    </div>`;

  const group = root.querySelector('[data-model-group]');
  const grid = root.querySelector('[data-model-grid]');
  const modelPreview = root.querySelector('[data-model-preview]');
  const modelCaption = root.querySelector('[data-model-caption]');
  const matchButton = root.querySelector('[data-match]');
  const matchNote = root.querySelector('[data-match-note]');
  const photoPreview = root.querySelector('[data-photo-preview]');
  const photoNote = root.querySelector('[data-photo-note]');
  const consent = root.querySelector('[name=consent]');
  const source = () => root.querySelector('[name=source]:checked').value;

  function drawModels() {
    grid.innerHTML = models.filter(model => model.gender === group.value).map(model => `
      <button type="button" data-model-id="${esc(modelId(model))}" aria-pressed="${model === selected}">
        <img src="${esc(model.imageUrl)}" alt=""><span>${esc(model.label.replace(/^[男女]\s*·\s*/, ''))}</span>
      </button>`).join('');
    drawSelectedModel();
  }

  function drawSelectedModel() {
    root.querySelector('[data-chosen-model]').hidden = !selected;
    if (!selected) return;
    modelPreview.src = selected.imageUrl;
    modelCaption.textContent = `当前使用 · ${selected.label}`;
    for (const button of grid.querySelectorAll('[data-model-id]')) {
      button.setAttribute('aria-pressed', String(button.dataset.modelId === modelId(selected)));
    }
  }

  function syncConsent() {
    consent.disabled = source() !== 'photo' || !personPhoto;
    consent.required = !consent.disabled;
  }

  function showPhotoNote(message) {
    photoNote.textContent = message;
    photoNote.hidden = !message;
  }

  function clearPhoto() {
    photoVersion++;
    personPhoto = null;
    consent.checked = false;
    syncConsent();
    photoPreview.removeAttribute('src');
    root.querySelector('[data-photo-review]').hidden = true;
    root.querySelector('[data-photo-guide]').hidden = false;
    showPhotoNote('');
  }

  async function previewPhoto(file) {
    clearPhoto();
    const version = photoVersion;
    showPhotoNote('正在本机读取照片…');
    try {
      const photo = await prepareImage(file, { maxEdge: 2048, quality: 0.94, background: '#fff' });
      if (disposed || version !== photoVersion) return;
      if (photo.width < 256 || photo.height < 256) throw new Error('图片宽和高都需要至少 256 像素，请换一张清晰全身照');
      personPhoto = photo;
      photoPreview.src = photo.dataUrl;
      root.querySelector('[data-photo-review]').hidden = false;
      root.querySelector('[data-photo-guide]').hidden = true;
      showPhotoNote(photo.width > photo.height ? '这张是横图，请确认头、鞋和身体轮廓完整入镜。' : '');
      syncConsent();
    } catch (error) {
      if (!disposed && version === photoVersion) showPhotoNote(error.message);
    }
  }

  root.onchange = event => {
    const field = event.target;
    if (field.name === 'source') {
      const own = source() === 'photo';
      root.querySelector('[data-own]').hidden = !own;
      root.querySelector('[data-reference]').hidden = own;
      consent.checked = false;
      syncConsent();
    }
    if (field === group) {
      recommendationVersion++;
      matchNote.textContent = matchHint;
      const candidates = models.filter(model => model.gender === group.value);
      selected = candidates.find(model => model.build === 'standard') || candidates[0];
      drawModels();
    }
    if (field.type === 'file' && field.files[0]) {
      const file = field.files[0];
      field.value = '';
      void previewPhoto(file);
    }
  };

  grid.onclick = event => {
    const button = event.target.closest('[data-model-id]');
    if (!button) return;
    recommendationVersion++;
    matchNote.textContent = matchHint;
    selected = models.find(model => modelId(model) === button.dataset.modelId);
    drawSelectedModel();
  };

  matchButton.onclick = async () => {
    const version = ++recommendationVersion;
    matchButton.disabled = true;
    matchNote.textContent = '正在匹配参考身形…';
    try {
      const { profile: match } = await api.matchProfile({ gender: group.value,
        heightCm: root.querySelector('[data-height]').value, weightKg: root.querySelector('[data-weight]').value });
      if (disposed || version !== recommendationVersion) return;
      const suggested = models.find(model => modelId(model) === modelId(match));
      if (!suggested) throw new Error('暂时没有对应的参考模特，可从上面手动选择');
      selected = suggested;
      drawSelectedModel();
      const reference = match.referenceHeightCm ? `按参考身高 ${match.referenceHeightCm} cm 估算，` : '';
      matchNote.textContent = `${reference}推荐 ${suggested.label}，也可以手动换一档。`;
    } catch (error) {
      if (!disposed && version === recommendationVersion) matchNote.textContent = error.message;
    } finally {
      matchButton.disabled = false;
    }
  };

  root.querySelector('[data-clear-person]').onclick = clearPhoto;
  drawModels();
  return {
    getInput() {
      if (source() === 'photo') {
        if (!personPhoto) throw new Error('请先拍摄或选择可用的全身照');
        if (!consent.checked) throw new Error('请确认同意后再提交照片');
        return { source: 'photo', dataUrl: personPhoto.dataUrl, consent: true };
      }
      if (!selected) throw new Error('请选择参考模特');
      return { source: 'reference', referenceId: modelId(selected) };
    },
    dispose() { disposed = true; clearPhoto(); },
  };
}
