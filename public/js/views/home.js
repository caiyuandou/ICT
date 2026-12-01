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
      <span class="eyebrow">AI 穿搭搭子</span>
      <h1>今天，<br />穿得<em>刚刚好</em>。</h1>
      <p class="hero-sub">用已有的衣服搭今天；想买的新衣，先和衣柜碰一碰。</p>
    </section>

    <section class="entry-grid">
      <a class="entry entry--today" href="#/today">
        <div class="entry-copy">
          <span class="entry-kicker">已有衣服</span>
          <h2>今天怎么穿</h2>
          <p>选个场合，从衣橱里配出最多三套，照着穿就行。</p>
          <span class="entry-cta">开始搭配 ${icon('arrow', 14)}</span>
        </div>
        <span class="entry-art">${icon('sun', 88)}</span>
      </a>
      <a class="entry entry--tryon" href="#/tryon">
        <div class="entry-copy">
          <span class="entry-kicker">买前先看</span>
          <h2>买前试搭</h2>
          <p>上传想买的单品，看看它和你衣橱里的衣服能搭成什么样。</p>
          <span class="entry-cta">上传商品图 ${icon('arrow', 14)}</span>
        </div>
        <span class="entry-art">${icon('bag', 88)}</span>
      </a>
      <a class="entry entry--vtryon" href="#/cinema">
        <div class="entry-copy">
          <span class="entry-kicker">先看效果</span>
          <h2>真人 3D 渲染</h2>
          <p>用真人扫描和路径追踪看皮肤、面料与光影。</p>
          <span class="entry-cta">查看渲染 ${icon('sparkle', 14)}</span>
        </div>
        <span class="entry-art">${icon('sparkle', 88)}</span>
      </a>
    </section>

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
