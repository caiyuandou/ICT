// Classic script so the same carousel also runs from Android's file:///android_asset/.
(() => {
  const photos = [
    ['trench', '风衣与皮质肩包', 'AI FITTING ROOM', '先试穿，再决定', '换上自己的照片，看看喜欢的衣服穿在身上的样子。', '开始试穿', '#/vtryon'],
    ['denim', '深蓝夹克与白色短袖', 'DAILY STYLING', '今天，穿什么？', '根据天气和场合，从你的衣橱里挑一套搭配。', '查看今日搭配', '#/today'],
    ['knit', '酒红色针织衫与白衬衫', 'PERSONAL STYLIST', '挑对这一件', '发来两件纠结的单品，和 AI 一起比较颜色与版型。', '问问穿搭助手', '#/assistant'],
  ];
  const localCopy = [
    ['IN-TAOBAO OVERLAY', '逛淘宝，直接试穿', '开启悬浮窗，在淘宝商品页一键抓图并排对比。', '开启悬浮窗'],
    ['SIDE BY SIDE', '两款，放一起看', '从相册中挑两张照片，比较颜色和版型。', '对比款式'],
    ['STYLE NOTES', '这件值得买吗？', '从一件夹克开始，看看不同场合怎么选。', '体验案例']
  ];
  const arrow = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>';
  const star = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="M12 0Q13 11 24 12Q13 13 12 24Q11 13 0 12Q11 11 12 0"/></svg>';
  window.mountDalemeCover = (host, {local = false, onLook, onLocal} = {}) => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let active = 0;
    let paused = motion.matches;
    let down = null;
    let timer;
    const blocked = new Set();
    host.className = 'campaign';
    host.setAttribute('aria-label', '穿搭灵感');
    host.setAttribute('aria-roledescription', '轮播图');
    host.tabIndex = 0;
    host.innerHTML = photos.map(([id, alt, ...web], i) => {
      const [kicker, title, text, action, link] = local ? localCopy[i] : web;
      return `<div class="campaign-slide${i ? '' : ' current'}" aria-hidden="${!!i}" ${i ? 'inert' : ''}>
        <img src="${local ? '' : '/editorial/'}${id}.webp" alt="${alt}" draggable="false" fetchpriority="${i ? 'low' : 'high'}">
        <div class="campaign-copy">
          <div class="overline">${star} ${kicker}</div>
          <h1>${title}</h1><p>${text}</p>
          <a class="campaign-action" href="${link || '#/vtryon'}">${action} ${arrow}</a>
        </div>
        ${onLook ? '<button class="look-spot" aria-label="查看相似单品"><span>+</span><em>查看搭配</em></button>' : ''}
      </div>`;
    }).join('') + `<div class="campaign-controls">
      <div class="campaign-track"><span>01</span>
        ${photos.map(([,alt], i) => `<button aria-label="第 ${i + 1} 张，${alt}"><i></i></button>`).join('')}
        <span>03</span><button class="playback"></button>
      </div>
      <div class="campaign-arrows">
        <button aria-label="上一张">${arrow}</button><button aria-label="下一张">${arrow}</button>
      </div></div>`;
    const slides = [...host.querySelectorAll('.campaign-slide')];
    const track = host.querySelector('.campaign-track');
    const indicators = [...track.querySelectorAll('i')];
    const play = host.querySelector('.playback');
    function sync() {
      const stopped = paused || blocked.size > 0;
      host.classList.toggle('hold', stopped);
      if (timer) stopped ? timer.pause() : timer.play();
      play.setAttribute('aria-label', paused ? '播放轮播' : '暂停轮播');
      play.classList.toggle('stopped', paused);
    }
    function block(reason, on) {
      if (on) blocked.add(reason);
      else blocked.delete(reason);
      sync();
    }
    function show(index) {
      if (timer) timer.cancel();
      active = (index + photos.length) % photos.length;
      slides.forEach((slide, i) => {
        const selected = i === active;
        slide.classList.toggle('current', selected);
        slide.setAttribute('aria-hidden', String(!selected));
        slide.toggleAttribute('inert', !selected);
        slide.querySelectorAll('a,button').forEach(el => el.tabIndex = selected ? 0 : -1);
        indicators[i].parentNode.setAttribute('aria-current', String(selected));
        indicators[i].style.transform = 'scaleX(' + (i < active ? 1 : 0) + ')';
      });
      track.firstElementChild.textContent = '0' + (active + 1);
      timer = indicators[active].animate({ transform: ['scaleX(0)', 'scaleX(1)'] }, { duration: 8500, fill: 'forwards' });
      timer.onfinish = () => show(active + 1);
      sync();
    }
    play.onclick = () => { paused = !paused; sync(); };
    indicators.forEach((bar, i) => bar.parentNode.onclick = () => show(i));
    host.querySelectorAll('.campaign-arrows button').forEach((b, i) => b.onclick = () => show(active + (i ? 1 : -1)));
    host.querySelectorAll('.look-spot').forEach(b => b.onclick = () => {
      block('sheet', true);
      onLook(active, () => block('sheet', false));
    });
    if (local) host.querySelectorAll('.campaign-action').forEach(a => a.onclick = e => {
      e.preventDefault();
      onLocal(active);
    });
    host.onkeydown = e => {
      if (!['ArrowRight', 'ArrowLeft'].includes(e.key)) return;
      e.preventDefault();
      show(active + (e.key === 'ArrowRight' ? 1 : -1));
    };
    host.onpointerdown = e => {
      if (!e.isPrimary || e.target.closest('a,button')) return;
      down = [e.clientX, e.clientY];
      host.setPointerCapture(e.pointerId);
      block('touch', true);
    };
    host.onlostpointercapture = () => { down = null; block('touch', false); };
    host.onpointerup = e => {
      if (!down) return;
      const dx = e.clientX - down[0];
      if (Math.abs(dx) > 38 && Math.abs(dx) > Math.abs(e.clientY - down[1])) show(active + (dx < 0 ? 1 : -1));
    };
    host.addEventListener('focusin', e => block('focus', e.target.matches('.campaign-action,.look-spot')));
    host.addEventListener('focusout', () => block('focus', false));
    host.addEventListener('pointerover', e => {
      if (e.pointerType === 'mouse') block('hover', !!e.target.closest('.campaign-copy,.look-spot'));
    });
    host.addEventListener('mouseleave', () => block('hover', false));
    const visible = () => block('hidden', document.hidden);
    document.addEventListener('visibilitychange', visible);
    const observer = new IntersectionObserver(([entry]) => block('scroll', !entry.isIntersecting));
    observer.observe(host);
    show(0);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', visible);
      timer.cancel();
    };
  };
})();
