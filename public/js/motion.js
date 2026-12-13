/**
 * Daleme Flagship Kinetic Motion Engine (60fps, zero dependencies, prefers-reduced-motion safe)
 * Provides: scroll progress hairline, IntersectionObserver curtain reveals,
 * magnetic CTA micro-pull, card pointer sheen, and KPI numeric roll-up.
 */
(() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

  // 1. Razor-sharp top scroll progress hairline
  let progressBar = null;
  function updateScrollProgress() {
    if (!progressBar) progressBar = document.getElementById('scroll-progress');
    if (!progressBar) return;
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const ratio = Math.min(1, Math.max(0, window.scrollY / max));
    progressBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
  }
  window.addEventListener('scroll', updateScrollProgress, { passive: true });
  window.addEventListener('resize', updateScrollProgress, { passive: true });

  // 2. Scroll-triggered curtain & stagger reveals
  let io = null;
  function getObserver() {
    if (io) return io;
    io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target;
          el.classList.add('is-in');
          io.unobserve(el);
          if (el.dataset.countTarget) animateCount(el);
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -32px 0px' }
    );
    return io;
  }

  // 3. Smooth cubic-out numeric roll-up for KPIs (e.g. "16.72 秒", "8/8", "12/12")
  function animateCount(el) {
    if (reduced.matches || el.dataset.counted === '1') return;
    const raw = el.dataset.countTarget || '';
    const match = raw.match(/^(\d+(?:\.\d+)?)(.*)$/);
    if (!match) return;
    const target = Number(match[1]);
    const suffix = match[2] || '';
    if (!Number.isFinite(target) || target === 0) return;
    const decimals = match[1].includes('.') ? match[1].split('.')[1].length : 0;
    el.dataset.counted = '1';
    const start = performance.now();
    const duration = 760;
    function tick(now) {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = target * eased;
      el.textContent = (decimals ? current.toFixed(decimals) : Math.round(current)) + suffix;
      if (t < 1) requestAnimationFrame(tick);
      else el.textContent = raw;
    }
    requestAnimationFrame(tick);
  }

  // 4. Subtle magnetic pull on key CTA buttons (desktop fine pointer only)
  function attachMagnetic(root) {
    if (reduced.matches || !finePointer.matches) return;
    const targets = root.querySelectorAll('.campaign-action, .btn--primary, .a-magnetic');
    targets.forEach((btn) => {
      if (btn.dataset.magBound) return;
      btn.dataset.magBound = '1';
      btn.addEventListener('pointermove', (e) => {
        if (btn.disabled) return;
        const r = btn.getBoundingClientRect();
        const dx = ((e.clientX - (r.left + r.width / 2)) / (r.width / 2)) * 5;
        const dy = ((e.clientY - (r.top + r.height / 2)) / (r.height / 2)) * 3.5;
        btn.style.setProperty('--mag-x', `${dx.toFixed(1)}px`);
        btn.style.setProperty('--mag-y', `${dy.toFixed(1)}px`);
      });
      btn.addEventListener('pointerleave', () => {
        btn.style.setProperty('--mag-x', '0px');
        btn.style.setProperty('--mag-y', '0px');
      });
    });
  }

  // 5. Mouse-tracked subtle monochrome spotlight on architectural grid tiles
  function attachSpotlight(root) {
    if (reduced.matches || !finePointer.matches) return;
    const cards = root.querySelectorAll('.piece, .item-card, .eval-stat-card, .stories a, .k-spotlight');
    cards.forEach((card) => {
      if (card.dataset.spotBound) return;
      card.dataset.spotBound = '1';
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${Math.round(e.clientX - r.left)}px`);
        card.style.setProperty('--my', `${Math.round(e.clientY - r.top)}px`);
      });
    });
  }

  function observeRoute(root) {
    if (!root) return;
    updateScrollProgress();
    const targets = root.querySelectorAll(
      '.k-reveal, .piece, .item-card, .eval-stat-card, .eval-section, .outfit-card, .today-peek-item, .stories a, .k-showcase'
    );
    if (reduced.matches) {
      targets.forEach((el) => el.classList.add('is-in'));
      return;
    }
    const observer = getObserver();
    targets.forEach((el, idx) => {
      if (!el.style.getPropertyValue('--i')) {
        el.style.setProperty('--i', String(Math.min(idx % 6, 5)));
      }
      el.classList.add('k-watch');
      observer.observe(el);
    });
    // Also observe any KPI count-up targets inside the route
    root.querySelectorAll('[data-count-target]').forEach((el) => observer.observe(el));
    attachMagnetic(root);
    attachSpotlight(root);
  }

  window.__dalemeMotion = { observeRoute, updateScrollProgress };
})();
