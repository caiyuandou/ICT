import { bottoms, jewellery, tops } from '../studio3d/selection.js';
import { escapeHtml, icon } from '../ui.js';

const viewOptions = [
  ['full', '全身'],
  ['fabric', '衣料细节'],
  ['ears', '耳饰特写'],
];

function buttons(group, options) {
  return options.map((item) => `<button type="button" class="studio3d-option"
    data-group="${group}" data-value="${item.id}" aria-pressed="false">
    ${item.shade ? `<span class="studio3d-swatch" style="--swatch:${item.shade}" aria-hidden="true"></span>` : ''}
    <span><b>${escapeHtml(item.label)}</b>${item.detail ? `<small>${escapeHtml(item.detail)}</small>` : ''}</span>
  </button>`).join('');
}

export function renderStudio3d(root) {
  root.innerHTML = `<div class="page studio3d">
    <header class="studio3d-header">
      <div><h1>3D 试衣间</h1><p>旋转模特，看衣服的剪裁、接缝和材质细节。</p></div>
      <a class="btn btn--ghost btn--sm" href="#/vtryon">照片试穿 ${icon('arrow', 14)}</a>
    </header>
    <div class="studio3d-layout">
      <section class="studio3d-preview" aria-label="试穿预览">
        <div class="studio3d-stage" aria-busy="true">
          <p class="studio3d-loading" role="status">正在加载 3D 模型…</p>
          <p class="studio3d-hint">拖动旋转 · 滚轮或双指缩放</p>
        </div>
        <div class="studio3d-controls">
          <div class="studio3d-switch" role="group" aria-label="镜头">
            ${viewOptions.map(([id, label]) => `<button type="button" data-group="view" data-value="${id}" aria-pressed="false">${label}</button>`).join('')}
          </div>
          <div class="studio3d-switch" role="group" aria-label="灯光">
            <button type="button" data-group="light" data-value="studio" aria-pressed="false">暖光</button>
            <button type="button" data-group="light" data-value="daylight" aria-pressed="false">日光</button>
          </div>
        </div>
      </section>
      <aside class="studio3d-wardrobe" aria-label="选择 3D 模型">
        <div class="studio3d-group">
          <h2>上身</h2>
          <div class="studio3d-options">${buttons('top', tops)}</div>
        </div>
        <div class="studio3d-group">
          <h2>下装</h2>
          <div class="studio3d-options">${buttons('bottom', bottoms)}</div>
        </div>
        <div class="studio3d-group">
          <h2>耳饰</h2>
          <div class="studio3d-options">${buttons('ear', jewellery)}</div>
        </div>
      </aside>
    </div>
  </div>`;
  const page = root.querySelector('.studio3d');
  const stage = page.querySelector('.studio3d-stage');
  const status = page.querySelector('.studio3d-loading');
  const chosen = { top: tops[0].id, bottom: bottoms[0].id, ear: 'pearl-stud', view: 'full', light: 'studio' };
  const controls = [...page.querySelectorAll('[data-group]')];
  let scene;
  let disposed = false;
  let generation = 0;

  function syncButtons() {
    for (const button of controls) {
      button.setAttribute('aria-pressed', String(button.dataset.value === chosen[button.dataset.group]));
      button.disabled = !scene;
    }
  }

  function showStatus(message, loading = false) {
    status.textContent = message;
    status.hidden = !message;
    stage.setAttribute('aria-busy', String(loading));
  }

  async function dress() {
    const run = ++generation;
    const top = tops.find((item) => item.id === chosen.top);
    const bottom = bottoms.find((item) => item.id === chosen.bottom);
    showStatus('正在加载 ' + top.label + '…', true);
    try {
      if (await scene.dress(top, bottom) && !disposed && generation === run) showStatus('');
    } catch {
      if (!disposed && generation === run) showStatus('模型加载失败，点款式重试。');
    }
  }

  page.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-group]');
    if (!button || !scene) return;
    const { group, value } = button.dataset;
    chosen[group] = value;
    if (group === 'view') scene.fit(value);
    else if (group === 'light') scene.setLighting(value);
    else if (group === 'ear') {
      scene.setJewellery(value);
      chosen.view = 'ears';
      scene.fit('ears');
    } else {
      void dress();
    }
    syncButtons();
  });
  syncButtons();

  void import('../studio3d/scene.js').then(({ createStudioScene }) => {
    if (disposed) return;
    scene = createStudioScene(stage, () => {
      generation++;
      scene.destroy();
      scene = null;
      syncButtons();
      showStatus('图形连接已断开，刷新页面可以重试。');
    });
    scene.setJewellery(chosen.ear);
    syncButtons();
    void dress();
  }).catch(() => {
    if (!disposed) showStatus('当前浏览器未能启动 3D 渲染。可刷新重试或切换到照片试穿。');
  });

  return () => {
    disposed = true;
    scene?.destroy();
  };
}
