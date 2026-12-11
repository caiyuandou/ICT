import { config } from './config.js';

function endpoint() {
  const base = config.ai.baseUrl.replace(/\/+$/, '');
  if (base.endsWith('/chat/completions')) return base;
  return `${base}/chat/completions`;
}

async function chat({ model, messages, temperature = 0.4, maxTokens = 2000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  const url = endpoint();
  const isMaasV2 = url.includes('modelarts-maas.com/v2');
  const body = {
    model,
    messages,
    temperature,
    ...(isMaasV2 ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
    ...(isMaasV2 && model === 'deepseek-v4.1-flash-1017' ? { reasoning_effort: 'none' } : {}),
  };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.ai.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`模型接口返回 ${res.status}${detail ? `：${detail.slice(0, 180)}` : ''}`);
    }
    const payload = await res.json();
    const message = payload?.choices?.[0]?.message;
    const content = typeof message?.content === 'string' ? message.content : '';
    const reasoning = typeof message?.reasoning_content === 'string' ? message.reasoning_content : '';
    const text = content.trim() ? content : reasoning;
    if (!text || typeof text !== 'string') throw new Error('模型返回内容为空');
    return text;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('模型响应超时');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function extractJson(text) {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const source = (fenced ? fenced[1] : text).trim();
  const start = source.indexOf('{');
  const end = source.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型没有返回 JSON');
  return JSON.parse(source.slice(start, end + 1));
}

const CATEGORY_ALIASES = {
  top: 'top',
  bottom: 'bottom',
  outer: 'outer',
  shoes: 'shoes',
  上装: 'top',
  上衣: 'top',
  下装: 'bottom',
  裤子: 'bottom',
  裤: 'bottom',
  半裙: 'bottom',
  裙: 'bottom',
  裙子: 'bottom',
  外套: 'outer',
  鞋子: 'shoes',
  鞋: 'shoes',
};

export function normalizeCategory(value) {
  if (typeof value !== 'string') return null;
  return CATEGORY_ALIASES[value.trim().toLowerCase()] || CATEGORY_ALIASES[value.trim()] || null;
}

function normalizeColors(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return [...new Set(list.map((v) => String(v).replace(/\s+/g, '').slice(0, 8)).filter(Boolean))].slice(0, 2);
}

export function normalizeSuggestion(raw) {
  const name = String(raw?.name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  return {
    name: name || '新衣物',
    category: normalizeCategory(raw?.category),
    colors: normalizeColors(raw?.colors),
    demo: false,
  };
}

export async function recognizeClothing({ dataUrl }) {
  const content = await chat({
    model: config.ai.visionModel,
    temperature: 0.2,
    maxTokens: 1200,
    messages: [
      {
        role: 'system',
        content:
          '你是服装识别助手。请观察图片里的一件服装或鞋子，输出 JSON，不要输出任何其它文字。',
      },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text:
              '识别这件单品。只返回 JSON，格式：{"name":"蓝色牛仔外套","category":"outer","colors":["蓝色"]}。' +
              'category 只能是 top（上装）、bottom（下装）、outer（外套）、shoes（鞋子）之一。' +
              'name 是 2 到 12 个字的中文衣物名称，colors 是 1 到 2 个中文主色词。',
          },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
  });
  return normalizeSuggestion(extractJson(content));
}

export async function suggestOutfits({ wardrobe, candidate, occasion, note, excludedItemIds, weather }) {
  const catalog = wardrobe.map((item) => ({
    id: item.id,
    name: item.name,
    category: item.category,
    colors: item.colors,
  }));
  const lines = [
    '你是中文穿搭助手「搭了么」，只从衣橱中挑选真实存在的衣物。',
    `衣橱（JSON）：${JSON.stringify(catalog)}`,
    `场合：${occasion || '未指定'}`,
    `用户偏好：${note || '无'}`,
  ];
  if (weather) {
    lines.push('今日天气：' + weather.condition + '，体感 ' + weather.apparent + '°C，' +
      weather.min + '–' + weather.max + '°C。' + weather.advice);
  }
  if (candidate) {
    lines.push(
      `候选商品（每一套都必须包含它）：${JSON.stringify({
        id: candidate.id,
        name: candidate.name,
        category: candidate.category,
        colors: candidate.colors,
      })}`
    );
  }
  if (excludedItemIds?.length) {
    lines.push(`绝对不要使用的衣物编号：${JSON.stringify(excludedItemIds)}`);
  }
  lines.push(
    '规则：',
    '1. 每套 2 到 4 件，必须包含下装（bottom），并且包含上装（top）或外套（outer）；每类最多 1 件。',
    '2. itemIds 必须来自衣橱或候选商品，禁止编造编号。',
    '3. 最多 3 套，风格要有差异。',
    '4. reason 是一句 40 字以内的中文理由，说明适合的场合或搭配逻辑。',
    '只返回 JSON，格式：{"outfits":[{"itemIds":["W-XXXXXX","W-YYYYYY"],"reason":"..."}]}'
  );

  const content = await chat({
    model: config.ai.model,
    temperature: 0.6,
    maxTokens: 3000,
    messages: [
      { role: 'system', content: '你只输出合法 JSON，不输出解释、前言或 Markdown 代码块以外的内容。' },
      { role: 'user', content: lines.join('\n') },
    ],
  });
  const raw = extractJson(content);
  return Array.isArray(raw.outfits) ? raw.outfits : [];
}
