import { state } from '../store.js';
import { icon, escapeHtml, formatDate } from '../ui.js';

export function renderHome(root) {
  const wardrobe = state.wardrobe;
  const preview = wardrobe.slice(0, 7);
  const extra = wardrobe.length - preview.length;

  root.innerHTML = `<div class="page page--home">
    <header class="topbar">
      <div class="brand"><span class="brand-mark">${icon('hanger', 18)}</span>搭了么</div>
      <div class="topbar-date">${formatDate()}</div>
    </header>

    <section class="hero">
      <span class="eyebrow">AI 真人试穿 · 华为云创新应用</span>
      <h1>任意淘宝好衣，<br />先<em>穿身上</em>看看。</h1>
      <p class="hero-sub">选身材模特或拍自己全身照，上传任意淘宝商品图真实上身；搭配 AI 买前防坑点评。</p>
    </section>

    <section class="entry-grid">
      <a class="entry entry--today" href="#/vtryon">
        <div class="entry-copy">
          <span class="entry-kicker">FASHN VTON 30步高精 · 实景原位换装</span>
          <h2>AI 真人试穿</h2>
          <p>8 款身材模特 + 5 位实景真人或传自己全身照，支持双色同屏对比与尺码衣长红线。</p>
          <span class="entry-cta">开始真人试穿 ${icon('sparkle', 14)}</span>
        </div>
        <span class="entry-art">${icon('sparkle', 88)}</span>
      </a>
      <a class="entry entry--tryon" href="#/assistant">
        <div class="entry-copy">
          <span class="entry-kicker">华为云 MaaS · 60 条服装规则库</span>
          <h2>AI 买前点评与穿搭助手</h2>
          <p>双色色差防坑点评、6 部位局部换装聊天、早午晚一天搭配与淘宝评价对比。</p>
          <span class="entry-cta">进入 AI 助手 ${icon('arrow', 14)}</span>
        </div>
        <span class="entry-art">${icon('bag', 88)}</span>
      </a>
      <a class="entry entry--vtryon" href="#/today">
        <div class="entry-copy">
          <span class="entry-kicker">已有衣橱</span>
          <h2>今天怎么穿</h2>
          <p>结合当日天气与场合，从真实衣橱编号对回最多三套方案。</p>
          <span class="entry-cta">查看今日搭配 ${icon('arrow', 14)}</span>
        </div>
        <span class="entry-art">${icon('sun', 88)}</span>
      </a>
    </section>

    <div class="home-quick-links">
      <a class="home-quick-card" href="#/eval">
        <strong>评测与防幻觉看板</strong>
        <span>v5→v6 100% 实测与减碳账本</span>
      </a>
      <a class="home-quick-card" href="#/assistant?tab=shopping">
        <strong>淘宝口碑检索</strong>
        <span>分析评价并直达同款搜索</span>
      </a>
      <a class="home-quick-card" href="/pitch/index.html" target="_blank" rel="noopener">
        <strong>在线路演 PPT</strong>
        <span>10 页大赛核心亮点展示</span>
      </a>
    </div>

    <a class="catalog-entry" href="#/catalog">
      <div>
        <h2>逛逛成衣库</h2>
        <p>挑喜欢的款式，加入衣橱或直接试穿。</p>
        <span>选衣服和耳饰 ${icon('arrow', 14)}</span>
      </div>
      <div class="catalog-entry-photos" aria-hidden="true">
        <img src="/seed/catalog/gray-knit.jpg" alt="" loading="lazy">
        <img src="/seed/catalog/blue-jeans.jpg" alt="" loading="lazy">
        <img src="/seed/catalog/white-sneakers.jpg" alt="" loading="lazy">
      </div>
    </a>

    <section class="glance">
      <div class="section-head">
        <h3>我的衣橱</h3>
        <a class="link" href="#/wardrobe">全部 ${wardrobe.length} 件 ${icon('chevron', 14)}</a>
      </div>
      ${
        preview.length
          ? `<div class="thumb-row">
              ${preview
                .map(
                  (item) => `<a class="thumb" href="#/wardrobe">
                    <img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" />
                    <span>${escapeHtml(item.name)}</span>
                  </a>`
                )
                .join('')}
              ${
                extra > 0
                  ? `<a class="thumb-more" href="#/wardrobe">+${extra}</a>`
                  : `<a class="thumb-more" href="#/wardrobe">+ 添加</a>`
              }
            </div>`
          : `<div class="empty empty--plain">
              <div class="empty-art">${icon('closet', 24)}</div>
              <h3>衣橱还是空的</h3>
              <p>上传几件常穿的衣服，搭配才能对回真实单品。</p>
              <a class="btn btn--dark btn--sm" href="#/wardrobe">${icon('plus', 15)} 添加衣物</a>
            </div>`
      }
    </section>

    ${
      state.demoMode
        ? `<div class="home-note">${icon('info', 16)}<span>当前未配置模型：识别与推荐会以「演示数据」标记，按 README 配置模型密钥后自动启用 AI。</span></div>`
        : ''
    }

    <p class="muted">每件衣物都有唯一编号。推荐结果由服务端按编号回显你上传的原图，不会编造不存在的单品。</p>
  </div>`;
}
