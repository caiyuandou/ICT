const paths = {
  home: '<path d="M3.5 10.4 12 3.5l8.5 6.9"/><path d="M5.8 9.4V20.5h12.4V9.4"/><path d="M9.8 20.5v-5.6h4.4v5.6"/>',
  search: '<circle cx="10.5" cy="10.5" r="7.25"/><path d="m16 16 5 5"/>',
  menu: '<path d="M3 6.5h18M3 12h18M3 17.5h13"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.1 5.1l1.6 1.6M17.3 17.3l1.6 1.6M18.9 5.1l-1.6 1.6M6.7 17.3l-1.6 1.6"/>',
  bag: '<path d="M5.2 8.2h13.6l-1.1 12.3H6.3L5.2 8.2Z"/><path d="M8.8 8.2V6.4a3.2 3.2 0 0 1 6.4 0v1.8"/>',
  closet: '<rect x="4" y="3" width="16" height="18" rx="2.2"/><path d="M12 3v18"/><path d="M9.2 10.4v2.4M14.8 10.4v2.4"/>',
  camera: '<path d="M4 8.4h3.2L8.7 6h6.6l1.5 2.4H20V20H4V8.4Z"/><circle cx="12" cy="14" r="3.4"/>',
  plus: '<path d="M12 5.2v13.6M5.2 12h13.6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="M4.8 12.6 9.4 17 19.2 6.8"/>',
  heart: '<path d="M12 20.2s-7.1-4.4-7.1-9.6A4.6 4.6 0 0 1 12 7.2a4.6 4.6 0 0 1 7.1 3.4c0 5.2-7.1 9.6-7.1 9.6Z"/>',
  refresh: '<path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5"/><path d="M20 4v4.8h-4.8"/><path d="M20 12a8 8 0 0 1-13.7 5.6L4 15.5"/><path d="M4 20v-4.8h4.8"/>',
  trash: '<path d="M4.2 7h15.6M9.4 7V4.8h5.2V7M6.8 7l1 12.4h8.4L17.2 7"/>',
  sparkle: '<path d="M12 3.4 13.8 8.4 18.8 10.2 13.8 12 12 17 10.2 12 5.2 10.2 10.2 8.4 12 3.4Z"/><path d="M18.4 15.4l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2Z"/>',
  info: '<circle cx="12" cy="12" r="8.6"/><path d="M12 11v5.4M12 7.8v.4"/>',
  chevron: '<path d="M9.4 5.4 16 12l-6.6 6.6"/>',
  hanger: '<path d="M12 4.6a2 2 0 1 1 2.2 2v1.6l7 5.8H2.8l7-5.8V6.6"/>',
  arrow: '<path d="M4.5 12h14M13 6.5l5.5 5.5-5.5 5.5"/>',
  eye: '<path d="M2.8 12s3.3-5.2 9.2-5.2S21.2 12 21.2 12s-3.3 5.2-9.2 5.2S2.8 12 2.8 12Z"/><circle cx="12" cy="12" r="2.6"/>',
};

export function icon(name, size = 22) {
  const content = paths[name];
  if (!content) return '';
  return `<svg class="icon" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${content}</svg>`;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let toastTimer = null;

export function toast(message) {
  const node = document.getElementById('toast');
  if (!node) return;
  node.textContent = message;
  node.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('is-show'), 2400);
}

export function showBusy(text = '处理中…') {
  const busy = document.getElementById('busy');
  const label = document.getElementById('busy-text');
  if (label) label.textContent = text;
  if (busy) busy.hidden = false;
  document.body.classList.add('is-locked');
}

export function hideBusy() {
  const busy = document.getElementById('busy');
  if (busy) busy.hidden = true;
  updateLock();
}

const sheets = [];
function updateLock() {
  const busy = document.getElementById('busy');
  document.body.classList.toggle('is-locked', sheets.length > 0 || Boolean(busy && !busy.hidden));
}

function closeTopSheet() {
  if (!sheets.length) return false;
  sheets[sheets.length - 1]();
  return true;
}
window.__dalemeCloseSheet = closeTopSheet;
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && closeTopSheet()) event.preventDefault();
});
window.addEventListener('hashchange', () => {
  for (const close of sheets.slice().reverse()) close();
});

export function openSheet(contentHtml, { onClose } = {}) {
  const mask = document.createElement('div');
  mask.className = 'sheet-mask';
  mask.innerHTML = `<section class="sheet" role="dialog" aria-modal="true"><div class="sheet-grip"></div>${contentHtml}</section>`;
  document.body.appendChild(mask);
  document.body.classList.add('is-locked');
  requestAnimationFrame(() => { if (!closed) mask.classList.add('is-open'); });

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    mask.classList.remove('is-open');
    sheets.splice(sheets.indexOf(close), 1);
    updateLock();
    setTimeout(() => mask.remove(), 240);
    if (onClose) onClose();
  };

  sheets.push(close);
  mask.addEventListener('click', (event) => {
    if (event.target === mask) close();
  });
  const closeBtn = mask.querySelector('[data-sheet-close]');
  if (closeBtn) closeBtn.addEventListener('click', close);

  return { mask, sheet: mask.querySelector('.sheet'), close };
}

export function confirmDialog({ title, message, confirmText = '确认', tone = 'primary' }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      close();
      setTimeout(() => resolve(value), 180);
    };
    const { sheet, close } = openSheet(
      `<div class="sheet-head">
        <div>
          <h2>${escapeHtml(title)}</h2>
          <p>${escapeHtml(message)}</p>
        </div>
        <button class="sheet-close" type="button" data-sheet-close aria-label="关闭">${icon('close', 18)}</button>
      </div>
      <div class="sheet-actions">
        <button class="btn btn--ghost" type="button" data-cancel>再想想</button>
        <button class="btn ${tone === 'dark' ? 'btn--dark' : 'btn--primary'}" type="button" data-confirm>${escapeHtml(confirmText)}</button>
      </div>`,
      { onClose: () => finish(false) }
    );
    sheet.querySelector('[data-cancel]').addEventListener('click', () => finish(false));
    sheet.querySelector('[data-confirm]').addEventListener('click', () => finish(true));
  });
}

export function formatDate(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      month: 'long',
      day: 'numeric',
      weekday: 'short',
    }).format(date);
  } catch {
    return '';
  }
}

export function pluralItems(count) {
  return `${count} 件`;
}