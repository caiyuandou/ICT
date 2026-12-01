import { api } from '../api.js';
import { icon } from '../ui.js';

const cameras = [['full', '全身'], ['portrait', '脸部近景'], ['back', '背面']];
const lighting = [['studio', '棚拍'], ['daylight', '日光']];
const accessories = [['none', '无耳饰'], ['pearl', '珍珠耳钉']];

function options(group, entries) {
  return entries.map(([id, label]) =>
    `<button type="button" data-group="${group}" data-value="${id}" aria-pressed="false" disabled>${label}</button>`).join('');
}

export function renderCinema(root) {
  root.innerHTML = `<div class="page cinema-page">
    <header class="studio3d-header">
      <div><h1>真人 3D 渲染</h1><p>从扫描网格出发，用路径追踪计算灯光、材质和镜头。</p></div>
      <a class="btn btn--ghost btn--sm" href="#/studio3d">交互试穿 ${icon('arrow', 14)}</a>
    </header>
    <div class="cinema-layout">
      <section class="cinema-frame" aria-label="路径追踪画面">
        <img hidden alt="">
        <p class="cinema-status" role="status">正在连接本机渲染器…</p>
      </section>
      <aside class="cinema-controls">
        <section>
          <h2>机位</h2>
          <div class="studio3d-switch" role="group" aria-label="机位">${options('shot', cameras)}</div>
        </section>
        <section>
          <h2>灯光</h2>
          <div class="studio3d-switch" role="group" aria-label="灯光">${options('lighting', lighting)}</div>
        </section>
        <section class="cinema-earrings" hidden>
          <h2>耳饰</h2>
          <div class="studio3d-switch" role="group" aria-label="耳饰">${options('earring', accessories)}</div>
        </section>
        <p class="cinema-info" hidden></p>
        <a class="btn btn--ghost btn--sm cinema-original" target="_blank" rel="noopener" hidden>查看原尺寸 ${icon('arrow', 14)}</a>
        <a class="cinema-credit" target="_blank" rel="noopener noreferrer" hidden></a>
      </aside>
    </div>
  </div>`;
  const page = root.querySelector('.cinema-page');
  const status = page.querySelector('.cinema-status');
  const frame = page.querySelector('.cinema-frame img');
  const original = page.querySelector('.cinema-original');
  const info = page.querySelector('.cinema-info');
  const credit = page.querySelector('.cinema-credit');
  const buttons = [...page.querySelectorAll('button[data-group]')];
  const selection = { shot: 'full', lighting: 'studio', earring: 'none' };
  let generation = 0;
  let pollTimer;
  let ready = false;

  function showMessage(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function selectButtons() {
    for (const button of buttons) {
      button.disabled = !ready;
      button.setAttribute('aria-pressed', String(selection[button.dataset.group] === button.dataset.value));
    }
  }

  async function display(render, token) {
    if (!page.isConnected || token !== generation) return;
    if (render.status === 'succeeded') {
      const picture = new Image();
      picture.src = render.url;
      await picture.decode();
      if (!page.isConnected || token !== generation) return;
      frame.src = render.url;
      const cameraLabel = cameras.find(([id]) => id === selection.shot)[1];
      frame.alt = '真人扫描的路径追踪画面 · ' + cameraLabel;
      frame.hidden = false;
      original.href = render.url;
      original.hidden = false;
      info.textContent = render.engine + ' / ' + render.backend + ' · ' + render.width + ' × ' + render.height;
      info.hidden = false;
      showMessage('');
      return;
    }
    if (render.status === 'failed') throw new Error(render.error || '渲染失败，点机位重试');
    showMessage(render.status === 'queued' ? '正在等待本机 GPU…' : '正在用本机 GPU 追踪光线…');
    pollTimer = setTimeout(async () => {
      try {
        if (!page.isConnected || token !== generation) return;
        const next = await api.getCinemaRender(render.id);
        await display(next.render, token);
      } catch (error) {
        if (page.isConnected && token === generation) showMessage(error.message);
      }
    }, 1500);
  }

  async function changeView() {
    clearTimeout(pollTimer);
    const token = ++generation;
    original.hidden = true;
    info.hidden = true;
    showMessage('正在准备画面…');
    try {
      const { render } = await api.createCinemaRender(selection);
      await display(render, token);
    } catch (error) {
      if (page.isConnected && token === generation) showMessage(error.message);
    }
  }

  page.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-group]');
    if (!button || !ready) return;
    selection[button.dataset.group] = button.dataset.value;
    if (button.dataset.group === 'earring' && button.dataset.value === 'pearl') selection.shot = 'portrait';
    selectButtons();
    void changeView();
  });

  selectButtons();
  void api.cinema().then((profile) => {
    if (!page.isConnected) return;
    if (!profile.configured) {
      showMessage('需要配置本机 Blender 和带材质的扫描场景。');
      return;
    }
    if (profile.credit && profile.sourceUrl) {
      credit.href = profile.sourceUrl;
      credit.textContent = profile.credit;
      credit.hidden = false;
    }
    ready = true;
    page.querySelector('.cinema-earrings').hidden = !profile.earringAvailable;
    selectButtons();
    void changeView();
  }).catch((error) => {
    if (page.isConnected) showMessage(error.message);
  });

  return () => {
    generation++;
    clearTimeout(pollTimer);
  };
}
