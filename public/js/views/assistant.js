import { api } from '../api.js';
import { icon, escapeHtml, toast, showBusy, hideBusy } from '../ui.js';

const PRESET_EXAMPLES = {
  dual: {
    product: '优衣库 U 工装茄克 486816',
    scene: '见客户',
    note: '日常办公室与见客户，想对比黑色和深棕色哪款更百搭。',
    fabric: '70% 聚酯纤维，30% 粘胶纤维',
    sku: '486816 宽松工装茄克，正面翻盖口袋',
    city: 'shanghai',
    photos: [
      { merchantColor: '09 黑色', imageUrl: '/seed/assistant/486816-09.jpg' },
      { merchantColor: '38 深棕色', imageUrl: '/seed/assistant/486816-38.jpg' },
    ],
  },
  hardConstraint: {
    product: '优衣库 U 工装茄克 486816',
    scene: '见客户',
    note: '室内客户会面，对方明确要求成套商务西装。',
    fabric: '70% 聚酯纤维，30% 粘胶纤维',
    sku: '486816 宽松工装茄克，正面翻盖口袋',
    city: '',
    photos: [
      { merchantColor: '38 深棕色', imageUrl: '/seed/assistant/486816-38.jpg' },
    ],
  },
};

const MERCHANT_REF_LABELS = {
  sku: '商家·款号版型',
  fabric: '商家·面料成分',
  lining: '商家·内衬夹层',
  weight: '商家·克重薄厚',
  sizing: '商家·尺码说明',
  waterResistance: '商家·防水说明',
  care: '商家·洗护说明',
};

function formatEvidenceTag(ref, knowledgeMap, variantMap) {
  if (ref === 'weather') return '当日实时天气';
  if (ref.startsWith('image:')) {
    const id = ref.slice(6);
    const label = variantMap.get(id);
    return label ? `实拍图·${label}` : `实拍图 ${id}`;
  }
  if (ref.startsWith('merchant:color:')) {
    const id = ref.slice('merchant:color:'.length);
    return `商家色号 ${variantMap.get(id) || id}`;
  }
  if (ref.startsWith('merchant:')) {
    return MERCHANT_REF_LABELS[ref.slice(9)] || '商家资料';
  }
  if (ref.startsWith('kb:')) {
    const id = ref.slice(3);
    const title = knowledgeMap.get(id);
    return title ? `规则·${title}` : '服装知识库';
  }
  return ref;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(file);
  });
}

function renderStatusBanner(status) {
  const isCloud = status.configured;
  return `<div class="assistant-banner${isCloud ? ' is-cloud' : ''}">
    <div class="assistant-banner-head">
      <span class="assistant-dot"></span>
      <strong>${isCloud ? '华为云 MaaS 实时推理' : '本地知识库演示模式'}</strong>
      <span class="assistant-badge">${escapeHtml(status.workflowVersion)}</span>
    </div>
    <p class="assistant-banner-meta">
      模型：<code>${escapeHtml(status.model)}</code> · 规则库 v${escapeHtml(status.knowledgeVersion)}（${status.knowledgeCount} 条规则 / ${status.scenes.length} 预设场景）
    </p>
  </div>`;
}

export async function renderAssistant(root) {
  let status;
  try {
    status = await api.assistantStatus();
  } catch (err) {
    root.innerHTML = `<div class="page">
      <div class="empty">
        <div class="empty-art">${icon('info', 24)}</div>
        <h3>暂时无法加载服装助手</h3>
        <p>${escapeHtml(err.message)}</p>
      </div>
    </div>`;
    return;
  }

  const hashQuery = new URLSearchParams(location.hash.split('?')[1]);
  let activeTab = ['review', 'chat', 'dayplan', 'shopping'].includes(hashQuery.get('tab'))
    ? hashQuery.get('tab')
    : 'review';

  // Review tab state
  const reviewState = {
    product: PRESET_EXAMPLES.dual.product,
    scene: PRESET_EXAMPLES.dual.scene,
    note: PRESET_EXAMPLES.dual.note,
    fabric: PRESET_EXAMPLES.dual.fabric,
    sku: PRESET_EXAMPLES.dual.sku,
    city: PRESET_EXAMPLES.dual.city,
    photos: PRESET_EXAMPLES.dual.photos.map((p) => ({ ...p, dataUrl: '' })),
    confirmed: true,
    result: null,
  };

  // Chat tab state
  const chatState = {
    weatherCity: 'shanghai',
    targetSlot: '',
    card: null,
    changed: [],
    weatherNote: '',
    messages: [],
  };

  // Day plan tab state
  const dayState = {
    anchor: '优衣库 U 工装茄克 486816 · 38 深棕色',
    morning: 'client-casual',
    afternoon: 'rain',
    evening: 'date',
    result: null,
  };

  // Shopping insights tab state (mirrors Android ShoppingInsightsActivity)
  const shoppingState = {
    share: hashQuery.get('share') || '',
    query: '',
    currentPrice: '',
    material: '',
    reviews: '',
    reviewScreenshot: '',
    result: null,
  };

  window.__dalemeReceiveShare = (sharedText) => {
    shoppingState.share = String(sharedText || '');
    activeTab = 'shopping';
    paint();
    toast('已接收淘宝分享信息');
  };

  function paint() {
    root.innerHTML = `<div class="page page--assistant">
      <header class="page-head">
        <a class="back" href="#/home">${icon('chevron', 16)} 首页</a>
        <div class="page-title">
          <h1>AI 服装助手</h1>
          <p>知识库买前防坑点评 · 6 部位局部换装 · 全天行程规划</p>
        </div>
      </header>

      ${renderStatusBanner(status)}

      <div class="assistant-tabs assistant-tabs--4" role="tablist">
        <button type="button" class="assistant-tab${activeTab === 'review' ? ' is-active' : ''}" data-tab="review">买前点评</button>
        <button type="button" class="assistant-tab${activeTab === 'chat' ? ' is-active' : ''}" data-tab="chat">穿搭聊天</button>
        <button type="button" class="assistant-tab${activeTab === 'dayplan' ? ' is-active' : ''}" data-tab="dayplan">一天搭配</button>
        <button type="button" class="assistant-tab${activeTab === 'shopping' ? ' is-active' : ''}" data-tab="shopping">口碑检索</button>
      </div>

      <div id="assistant-panel"></div>
    </div>`;

    root.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        paint();
      });
    });

    const panel = root.querySelector('#assistant-panel');
    if (activeTab === 'review') paintReview(panel);
    else if (activeTab === 'chat') paintChat(panel);
    else if (activeTab === 'dayplan') paintDayPlan(panel);
    else paintShopping(panel);
  }

  function paintReview(panel) {
    const sceneOptions = status.scenes
      .map((s) => `<option value="${escapeHtml(s.label)}" ${reviewState.scene === s.label ? 'selected' : ''}>${escapeHtml(s.label)}</option>`)
      .join('');
    const cityOptions = [
      `<option value="">不参考天气</option>`,
      ...status.weatherCities.map(
        (c) => `<option value="${escapeHtml(c.id)}" ${reviewState.city === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
      ),
    ].join('');

    panel.innerHTML = `<section class="card assistant-card">
      <div class="assistant-quick-row">
        <button type="button" class="chip" id="preset-dual">示例：双色对比（09黑 vs 38深棕）</button>
        <button type="button" class="chip" id="preset-hard">示例：硬性正装约束拦截</button>
      </div>

      <div class="field">
        <label>商品名称</label>
        <input id="rv-product" type="text" value="${escapeHtml(reviewState.product)}" placeholder="例如：优衣库 U 工装茄克 486816" />
      </div>

      <div class="assistant-photo-grid">
        ${reviewState.photos
          .map((photo, index) => {
            const label = index === 0 ? '款色 A' : '款色 B';
            const src = photo.dataUrl || photo.imageUrl;
            return `<div class="assistant-photo-slot">
              <div class="assistant-photo-head">
                <strong>${label}</strong>
                ${index === 1 ? '<button type="button" class="link-btn" data-remove-b>改为单图</button>' : ''}
              </div>
              <label class="assistant-photo-preview">
                ${src ? `<img src="${escapeHtml(src)}" alt="${label}" />` : `<span>点击上传商品图</span>`}
                <input type="file" accept="image/jpeg,image/png,image/webp" data-photo-file="${index}" hidden />
              </label>
              <input type="text" data-photo-color="${index}" value="${escapeHtml(photo.merchantColor)}" placeholder="商家色号，如 09 黑色" />
            </div>`;
          })
          .join('')}
        ${
          reviewState.photos.length === 1
            ? `<button type="button" class="assistant-add-b" id="add-photo-b">${icon('plus', 18)}<span>添加同款第二色对比</span></button>`
            : ''
        }
      </div>

      <div class="assistant-two-col">
        <div class="field">
          <label>使用场景（支持自定义）</label>
          <input id="rv-scene" list="rv-scene-list" value="${escapeHtml(reviewState.scene)}" placeholder="如：见客户 / 草坪婚礼 / 落地直接见客户" />
          <datalist id="rv-scene-list">${sceneOptions}</datalist>
        </div>
        <div class="field">
          <label>参考城市天气</label>
          <select id="rv-city">${cityOptions}</select>
        </div>
      </div>

      <div class="field">
        <label>补充条件 / 着装硬要求</label>
        <textarea id="rv-note" rows="2" placeholder="例如：明确要求成套商务西装；或明确要求商家标明防水">${escapeHtml(reviewState.note)}</textarea>
      </div>

      <div class="assistant-two-col">
        <div class="field">
          <label>商家成分（选填）</label>
          <input id="rv-fabric" type="text" value="${escapeHtml(reviewState.fabric)}" placeholder="如：70% 聚酯纤维，30% 粘胶纤维" />
        </div>
        <div class="field">
          <label>款号 / 版型说明（选填）</label>
          <input id="rv-sku" type="text" value="${escapeHtml(reviewState.sku)}" placeholder="如：486816 宽松工装茄克" />
        </div>
      </div>

      <label class="assistant-check">
        <input type="checkbox" id="rv-confirmed" ${reviewState.confirmed ? 'checked' : ''} />
        <span>我已核对商品图与商家色号，同款对比图属于同一商品</span>
      </label>

      <button type="button" class="btn btn--primary btn--block" id="rv-submit">
        ${icon('sparkle', 16)} 生成知识库买前点评
      </button>
    </section>
    <div id="rv-result">${reviewState.result ? renderReviewResult(reviewState.result) : ''}</div>`;

    panel.querySelector('#preset-dual')?.addEventListener('click', () => {
      Object.assign(reviewState, {
        ...PRESET_EXAMPLES.dual,
        photos: PRESET_EXAMPLES.dual.photos.map((p) => ({ ...p, dataUrl: '' })),
        confirmed: true,
      });
      paintReview(panel);
      toast('已填入双色对比示例');
    });

    panel.querySelector('#preset-hard')?.addEventListener('click', () => {
      Object.assign(reviewState, {
        ...PRESET_EXAMPLES.hardConstraint,
        photos: PRESET_EXAMPLES.hardConstraint.photos.map((p) => ({ ...p, dataUrl: '' })),
        confirmed: true,
      });
      paintReview(panel);
      toast('已填入硬性着装约束示例');
    });

    panel.querySelector('[data-remove-b]')?.addEventListener('click', () => {
      reviewState.photos = reviewState.photos.slice(0, 1);
      paintReview(panel);
    });

    panel.querySelector('#add-photo-b')?.addEventListener('click', () => {
      reviewState.photos.push({ merchantColor: '38 深棕色', imageUrl: '/seed/assistant/486816-38.jpg', dataUrl: '' });
      paintReview(panel);
    });

    panel.querySelectorAll('[data-photo-file]').forEach((input) => {
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return;
        const idx = Number(input.dataset.photoFile);
        try {
          reviewState.photos[idx].dataUrl = await readFileAsDataUrl(file);
          paintReview(panel);
        } catch (err) {
          toast(err.message);
        }
      });
    });

    panel.querySelectorAll('[data-photo-color]').forEach((input) => {
      input.addEventListener('input', () => {
        reviewState.photos[Number(input.dataset.photoColor)].merchantColor = input.value;
      });
    });

    const syncFields = () => {
      reviewState.product = panel.querySelector('#rv-product').value.trim();
      reviewState.scene = panel.querySelector('#rv-scene').value.trim();
      reviewState.city = panel.querySelector('#rv-city').value;
      reviewState.note = panel.querySelector('#rv-note').value.trim();
      reviewState.fabric = panel.querySelector('#rv-fabric').value.trim();
      reviewState.sku = panel.querySelector('#rv-sku').value.trim();
      reviewState.confirmed = panel.querySelector('#rv-confirmed').checked;
    };

    panel.querySelector('#rv-submit')?.addEventListener('click', async () => {
      syncFields();
      showBusy('正在识图并检索服装知识库…');
      try {
        const result = await api.outfitReview({
          product: reviewState.product,
          scene: reviewState.scene,
          note: reviewState.note,
          city: reviewState.city || undefined,
          confirmed: reviewState.confirmed,
          useKnowledge: true,
          details: {
            fabric: reviewState.fabric || undefined,
            sku: reviewState.sku || undefined,
          },
          photos: reviewState.photos.map((p) => ({
            merchantColor: p.merchantColor,
            ...(p.dataUrl ? { dataUrl: p.dataUrl } : { imageUrl: p.imageUrl }),
          })),
        });
        reviewState.result = result;
        panel.querySelector('#rv-result').innerHTML = renderReviewResult(result);
        toast('买前点评已生成');
      } catch (err) {
        toast(err.message);
      } finally {
        hideBusy();
      }
    });
  }

  function renderReviewResult(data) {
    const knowledgeMap = new Map((data.knowledge || []).map((k) => [k.id, k.title]));
    const variantMap = new Map((data.variants || []).map((v) => [v.id, v.label]));
    const notices = (data.colorNotices || [])
      .map(
        (n) => `<div class="assistant-alert assistant-alert--warn">
          <strong>色差核对提醒（${escapeHtml(n.label)}）</strong>
          <p>${escapeHtml(n.message)}</p>
        </div>`
      )
      .join('');
    const details = (data.imageDetails || [])
      .map((d) => `<li>${escapeHtml(d.label)}：${escapeHtml(d.message)}</li>`)
      .join('');
    const reviewsHtml = (data.reviews || [])
      .map(
        (rv) => `<div class="assistant-scene-block">
          <div class="assistant-scene-head">
            <h4>${escapeHtml(rv.label)}</h4>
            <div class="assistant-ref-row">
              ${(rv.references || [])
                .map((ref) => `<span class="assistant-ref">${escapeHtml(formatEvidenceTag(ref, knowledgeMap, variantMap))}</span>`)
                .join('')}
            </div>
          </div>
          ${(rv.options || [])
            .map(
              (opt) => `<div class="assistant-option">
                <div class="assistant-option-top">
                  ${opt.condition ? `<span class="assistant-cond">${escapeHtml(opt.condition)}</span>` : '<span class="assistant-cond is-main">直接结论</span>'}
                  <strong class="assistant-rec${opt.recommendedIds?.length ? '' : ' is-reject'}">${escapeHtml(opt.recommendation)}</strong>
                </div>
                <p><strong>理由：</strong>${escapeHtml(opt.reason)}</p>
                <p><strong>搭配 / 替代：</strong>${escapeHtml(opt.pairing)}</p>
              </div>`
            )
            .join('')}
        </div>`
      )
      .join('');
    const kbChips = (data.knowledge || [])
      .slice(0, 8)
      .map((k) => `<span class="assistant-kb-chip" title="${escapeHtml(k.source)}">${escapeHtml(k.title)}</span>`)
      .join('');
    const missing = (data.missingDetails || []).map((m) => m.label).join('、');

    return `<section class="card assistant-result">
      <div class="assistant-result-meta">
        <span class="pill">${data.demo ? '演示模式' : '华为云 MaaS'}</span>
        <span class="pill">${escapeHtml(data.workflowVersion)}</span>
        ${data.repairAttempts ? `<span class="pill">自修复 ${data.repairAttempts} 次</span>` : ''}
        ${data.weather?.status === 'available' ? `<span class="pill">${escapeHtml(data.weather.city.name)} ${data.weather.data.min}–${data.weather.data.max}°C</span>` : ''}
      </div>
      <h3>${escapeHtml(data.summary)}</h3>
      ${notices}
      ${details ? `<details class="assistant-details"><summary>展开图片观感详情（不替代商家款色）</summary><ul>${details}</ul></details>` : ''}
      ${reviewsHtml}
      ${kbChips ? `<div class="assistant-kb-box"><strong>本次召回的服装规则依据（${data.knowledge.length} 条）</strong><div class="assistant-kb-list">${kbChips}</div></div>` : ''}
      ${missing ? `<p class="muted">商品资料待补项：${escapeHtml(missing)}</p>` : ''}
      ${
        data.followUp?.length
          ? `<div class="assistant-followup"><strong>建议核对</strong><ul>${data.followUp.map((q) => `<li>• ${escapeHtml(q)}</li>`).join('')}</ul></div>`
          : ''
      }
    </section>`;
  }

  function paintChat(panel) {
    const cityOptions = [
      `<option value="">不参考天气</option>`,
      ...status.weatherCities.map(
        (c) => `<option value="${escapeHtml(c.id)}" ${chatState.weatherCity === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
      ),
    ].join('');

    const cardHtml = chatState.card
      ? `<div class="assistant-card-grid">
          ${chatState.card
            .map((piece) => {
              const isChanged = chatState.changed.includes(piece.slot);
              const isTarget = chatState.targetSlot === piece.slot;
              return `<div class="assistant-slot-card${isChanged ? ' is-changed' : ''}${isTarget ? ' is-target' : ''}">
                <div class="assistant-slot-top">
                  <strong>${escapeHtml(piece.label)}</strong>
                  ${isChanged ? '<span class="assistant-changed-tag">本次更新</span>' : ''}
                </div>
                <div class="assistant-slot-item">${escapeHtml(piece.item)}</div>
                <p class="assistant-slot-tip">${escapeHtml(piece.tip)}</p>
                <button type="button" class="link-btn" data-target-slot="${escapeHtml(piece.slot)}">
                  ${isTarget ? '已选中：只换这项' : '只换这项'}
                </button>
              </div>`;
            })
            .join('')}
        </div>`
      : `<div class="empty empty--plain">
          <div class="empty-art">${icon('sparkle', 24)}</div>
          <h3>从一句话开始配一套</h3>
          <p>支持 6 部位（外套/上衣/下装/鞋/包/饰品）局部换件，未选部位原样保留。</p>
        </div>`;

    panel.innerHTML = `<section class="card assistant-card">
      <div class="assistant-chat-bar">
        <label class="assistant-inline-select">
          <span>天气参考</span>
          <select id="chat-city">${cityOptions}</select>
        </label>
        <button type="button" class="link-btn" id="chat-reset">开启新聊天</button>
      </div>

      ${chatState.weatherNote ? `<p class="assistant-weather-note">${escapeHtml(chatState.weatherNote)}</p>` : ''}

      <div class="assistant-quick-row">
        <button type="button" class="chip" data-chat-prompt="上班商务休闲，配一套全身">上班商务休闲，配一套</button>
        <button type="button" class="chip" data-chat-prompt="只换雨天的鞋，其他别动">只换雨天的鞋，其他别动</button>
        <button type="button" class="chip" data-chat-prompt="保留外套，改成下班后约会的搭配">保留外套，改下班约会</button>
      </div>

      ${
        chatState.messages.length
          ? `<div class="assistant-thread">
              ${chatState.messages
                .map(
                  (m) => `<div class="assistant-bubble is-${m.role}">
                    <span>${escapeHtml(m.text)}</span>
                  </div>`
                )
                .join('')}
            </div>`
          : ''
      }

      ${cardHtml}

      <div class="assistant-chat-form">
        ${
          chatState.targetSlot
            ? `<div class="assistant-target-pill">当前仅替换：${escapeHtml(chatState.card?.find((c) => c.slot === chatState.targetSlot)?.label || chatState.targetSlot)} <button type="button" id="clear-target">×</button></div>`
            : ''
        }
        <div class="assistant-chat-input-row">
          <input id="chat-input" type="text" placeholder="输入穿搭需求，如：只换一双不怕雨的鞋" />
          <button type="button" class="btn btn--primary btn--sm" id="chat-send">发送</button>
        </div>
      </div>
    </section>`;

    panel.querySelector('#chat-city')?.addEventListener('change', (e) => {
      chatState.weatherCity = e.target.value;
    });

    panel.querySelector('#chat-reset')?.addEventListener('click', () => {
      chatState.card = null;
      chatState.changed = [];
      chatState.messages = [];
      chatState.targetSlot = '';
      chatState.weatherNote = '';
      paintChat(panel);
    });

    panel.querySelector('#clear-target')?.addEventListener('click', () => {
      chatState.targetSlot = '';
      paintChat(panel);
    });

    panel.querySelectorAll('[data-target-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slot = btn.dataset.targetSlot;
        chatState.targetSlot = chatState.targetSlot === slot ? '' : slot;
        paintChat(panel);
      });
    });

    const sendChat = async (text) => {
      const msg = text.trim();
      if (!msg) return;
      showBusy('正在计算局部换装方案…');
      try {
        const history = chatState.messages.filter((m) => m.role === 'user').map((m) => m.text);
        const res = await api.outfitChat({
          message: msg,
          history,
          card: chatState.card || undefined,
          target: chatState.targetSlot || undefined,
          weatherCity: chatState.weatherCity || undefined,
        });
        chatState.messages.push({ role: 'user', text: msg });
        chatState.messages.push({ role: 'assistant', text: res.reply });
        chatState.card = res.card;
        chatState.changed = res.changed || [];
        chatState.weatherNote = res.weatherNote || '';
        chatState.targetSlot = '';
        paintChat(panel);
      } catch (err) {
        toast(err.message);
      } finally {
        hideBusy();
      }
    };

    panel.querySelectorAll('[data-chat-prompt]').forEach((btn) => {
      btn.addEventListener('click', () => sendChat(btn.dataset.chatPrompt));
    });

    const inputEl = panel.querySelector('#chat-input');
    panel.querySelector('#chat-send')?.addEventListener('click', () => sendChat(inputEl.value));
    inputEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') sendChat(inputEl.value);
    });
  }

  function paintDayPlan(panel) {
    const optionsFor = (selected) =>
      status.dayScenes
        .map((s) => `<option value="${escapeHtml(s.id)}" ${selected === s.id ? 'selected' : ''}>${escapeHtml(s.label)}</option>`)
        .join('');

    panel.innerHTML = `<section class="card assistant-card">
      <p class="muted">锁定一件全天保留外套，自动计算上午、下午、晚上三个时段的最少换件策略（纯规则确定性引擎，无需等待大模型）。</p>
      <div class="field">
        <label>全天保留外套</label>
        <input id="dp-anchor" type="text" value="${escapeHtml(dayState.anchor)}" placeholder="例如：优衣库 U 工装茄克 486816 · 38 深棕色" />
      </div>
      <div class="assistant-three-col">
        <div class="field">
          <label>上午场合</label>
          <select id="dp-morning">${optionsFor(dayState.morning)}</select>
        </div>
        <div class="field">
          <label>下午场合</label>
          <select id="dp-afternoon">${optionsFor(dayState.afternoon)}</select>
        </div>
        <div class="field">
          <label>晚上场合</label>
          <select id="dp-evening">${optionsFor(dayState.evening)}</select>
        </div>
      </div>
      <button type="button" class="btn btn--primary btn--block" id="dp-submit">
        ${icon('sun', 16)} 计算一天换件方案
      </button>
    </section>
    <div id="dp-result">${dayState.result ? renderDayPlanResult(dayState.result) : ''}</div>`;

    panel.querySelector('#dp-submit')?.addEventListener('click', async () => {
      dayState.anchor = panel.querySelector('#dp-anchor').value.trim();
      dayState.morning = panel.querySelector('#dp-morning').value;
      dayState.afternoon = panel.querySelector('#dp-afternoon').value;
      dayState.evening = panel.querySelector('#dp-evening').value;
      try {
        dayState.result = await api.outfitDayPlan({
          anchor: dayState.anchor,
          scenes: [dayState.morning, dayState.afternoon, dayState.evening],
          ...(chatState.card ? { card: chatState.card } : {}),
        });
        panel.querySelector('#dp-result').innerHTML = renderDayPlanResult(dayState.result);
        toast('全天换件方案已生成');
      } catch (err) {
        toast(err.message);
      }
    });
  }

  function renderDayPlanResult(plan) {
    const lockedLabel = Array.isArray(plan.locked) && plan.locked.length
      ? plan.locked.map((entry) => entry.item).join('、')
      : dayState.anchor;
    return `<section class="card assistant-result">
      <div class="assistant-result-meta">
        <span class="pill">全天共换件 ${plan.totalChanges} 处</span>
        <span class="pill">锁定：${escapeHtml(lockedLabel)}</span>
      </div>
      <div class="assistant-stage-list">
        ${plan.stages
          .map((stage) => {
            const sceneTitle = stage.label || stage.sceneLabel || stage.scene;
            const stageNote = stage.note || stage.summary || '';
            const changesHtml = stage.changes?.length
              ? `<ul class="assistant-change-list">${stage.changes
                  .map((c) => `<li><strong>换${escapeHtml(c.label)}：</strong>${escapeHtml(c.from)} → <em>${escapeHtml(c.to)}</em></li>`)
                  .join('')}</ul>`
              : '<p class="muted">本段无需换件，沿用上一段全身搭配。</p>';
            return `<div class="assistant-stage">
              <div class="assistant-stage-head">
                <strong>${escapeHtml(stage.period)} · ${escapeHtml(sceneTitle)}</strong>
                <span class="assistant-cond">${stage.changes.length ? `换 ${stage.changes.length} 处` : '沿用前段'}</span>
              </div>
              ${stageNote ? `<p>${escapeHtml(stageNote)}</p>` : ''}
              ${changesHtml}
              ${stage.carry ? `<p class="muted">随身携带：${escapeHtml(stage.carry)}</p>` : ''}
              ${
                stage.conflicts?.length
                  ? `<div class="assistant-alert assistant-alert--warn">${stage.conflicts.map((c) => `<p>${escapeHtml(c)}</p>`).join('')}</div>`
                  : ''
              }
              <details class="assistant-details">
                <summary>查看本段 6 部位明细</summary>
                <ul>
                  ${stage.card.map((piece) => `<li><strong>${escapeHtml(piece.label)}：</strong>${escapeHtml(piece.item)}${piece.fixed ? '（已锁定）' : ''}</li>`).join('')}
                </ul>
              </details>
            </div>`;
          })
          .join('')}
      </div>
    </section>`;
  }

  function paintShopping(panel) {
    panel.innerHTML = `<section class="card assistant-card">
      <p class="muted">粘贴淘宝分享口令/链接、面料说明与买家评价（或传评价截图），自动生成相似款搜索入口与可追溯去重口碑分析。</p>
      <div class="field">
        <label>淘宝分享文案或链接（选填）</label>
        <textarea id="sp-share" rows="2" placeholder="直接粘贴淘宝分享文本，例如：【淘宝】https://item.taobao.com/...">${escapeHtml(shoppingState.share)}</textarea>
      </div>
      <div class="assistant-two-col">
        <div class="field">
          <label>相似款关键词</label>
          <input id="sp-query" type="text" value="${escapeHtml(shoppingState.query)}" placeholder="例如：深棕翻领工装外套" />
        </div>
        <div class="field">
          <label>当前标价（元，选填）</label>
          <input id="sp-price" type="text" value="${escapeHtml(shoppingState.currentPrice)}" placeholder="如 299" />
        </div>
      </div>
      <div class="field">
        <label>商家面料成分（选填）</label>
        <input id="sp-material" type="text" value="${escapeHtml(shoppingState.material)}" placeholder="如：70% 聚酯纤维，30% 粘胶纤维" />
      </div>
      <div class="field">
        <label>粘贴买家评价（每行一条，选填）</label>
        <textarea id="sp-reviews" rows="3" placeholder="袖子略长但版型很正&#10;深棕色实物偏暗，适合秋冬">${escapeHtml(shoppingState.reviews)}</textarea>
      </div>
      <div class="assistant-chat-bar">
        <label class="btn btn--ghost btn--sm">
          ${shoppingState.reviewScreenshot ? '已附评价截图（点此更换）' : '上传评价截图（选填）'}
          <input type="file" id="sp-shot" accept="image/jpeg,image/png,image/webp" hidden />
        </label>
        ${shoppingState.reviewScreenshot ? '<button type="button" class="link-btn" id="sp-clear-shot">移除截图</button>' : ''}
      </div>
      <button type="button" class="btn btn--primary btn--block" id="sp-submit">
        ${icon('sparkle', 16)} 分析买家口碑并生成同款检索
      </button>
    </section>
    <div id="sp-result">${shoppingState.result ? renderShoppingResult(shoppingState.result) : ''}</div>`;

    panel.querySelector('#sp-shot')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        shoppingState.reviewScreenshot = await readFileAsDataUrl(file);
        paintShopping(panel);
      } catch (err) {
        toast(err.message);
      }
    });
    panel.querySelector('#sp-clear-shot')?.addEventListener('click', () => {
      shoppingState.reviewScreenshot = '';
      paintShopping(panel);
    });
    panel.querySelector('#sp-submit')?.addEventListener('click', async () => {
      shoppingState.share = panel.querySelector('#sp-share').value.trim();
      shoppingState.query = panel.querySelector('#sp-query').value.trim();
      shoppingState.currentPrice = panel.querySelector('#sp-price').value.trim();
      shoppingState.material = panel.querySelector('#sp-material').value.trim();
      shoppingState.reviews = panel.querySelector('#sp-reviews').value.trim();
      showBusy('正在解析淘宝链接与评价口碑…');
      try {
        shoppingState.result = await api.shoppingInsights({
          share: shoppingState.share || undefined,
          query: shoppingState.query || undefined,
          currentPrice: shoppingState.currentPrice || undefined,
          material: shoppingState.material || undefined,
          reviews: shoppingState.reviews || undefined,
          reviewScreenshot: shoppingState.reviewScreenshot || undefined,
        });
        panel.querySelector('#sp-result').innerHTML = renderShoppingResult(shoppingState.result);
        toast('买前比价与评价分析已完成');
      } catch (err) {
        toast(err.message);
      } finally {
        hideBusy();
      }
    });
  }

  function renderShoppingResult(data) {
    const products = (data.candidates?.products || [])
      .map(
        (p) => `<div class="assistant-option">
          <div class="assistant-option-top">
            <strong>${escapeHtml(p.title)}</strong>
            ${p.estimatedPrice ? `<span class="assistant-rec">¥${escapeHtml(p.estimatedPrice)}</span>` : ''}
          </div>
          <p class="muted">${escapeHtml(p.shop || '')}${p.priceDifference ? ` · 差价 ¥${escapeHtml(p.priceDifference)}` : ''}</p>
          <a class="link-btn" href="${escapeHtml(p.url)}" target="_blank" rel="noopener">前往淘宝查看 →</a>
        </div>`
      )
      .join('');
    const samples = (data.analysis?.samples || [])
      .map((s) => `<li><strong>[${escapeHtml(s.evidence)}]</strong> ${escapeHtml(s.quote)}</li>`)
      .join('');
    return `<section class="card assistant-result">
      <div class="assistant-result-meta">
        ${data.currentPrice ? `<span class="pill">当前标价 ¥${escapeHtml(data.currentPrice)}</span>` : ''}
        <span class="pill">有效去重评价 ${data.analysis?.sampleCount ?? 0} 条</span>
      </div>
      ${data.searchUrl ? `<a class="btn btn--dark btn--sm" href="${escapeHtml(data.searchUrl)}" target="_blank" rel="noopener">在淘宝搜索同款对比 →</a>` : ''}
      ${data.analysis?.materialSummary ? `<p><strong>面料分析：</strong>${escapeHtml(data.analysis.materialSummary)}</p>` : ''}
      ${samples ? `<div class="assistant-followup"><strong>可追溯评价摘录</strong><ul>${samples}</ul></div>` : ''}
      ${products ? `<div class="assistant-scene-block"><h4>相似款候选</h4>${products}</div>` : ''}
    </section>`;
  }

  paint();
  return () => {
    delete window.__dalemeReceiveShare;
  };
}
