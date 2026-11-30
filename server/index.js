import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { ROOT } from './env.js';
import { createStore } from './store.js';
import { seedWardrobe, seedProducts, ensureModelImages } from './seed.js';
import * as ai from './ai.js';
import { recommendProducts, matchProduct } from './products.js';
import * as tryonai from './tryonai.js';
import {
  generateOutfits,
  validateModelOutfits,
  mergeOutfits,
  isCategory,
  categoryLabel,
  outfitId,
} from './recommend.js';

const DEFAULT_PORT = 3000;
const PUBLIC_DIR = path.join(ROOT, 'public');
const UPLOAD_DIR = path.join(ROOT, 'uploads');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_DIR, { recursive: true });

const db = createStore(DB_FILE);
seedWardrobe(db, PUBLIC_DIR);
seedProducts(db, PUBLIC_DIR);
ensureModelImages(PUBLIC_DIR);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const SUFFIX = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function randomToken(length = 6) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += SUFFIX[crypto.randomInt(SUFFIX.length)];
  return out;
}

function newId(prefix) {
  return `${prefix}-${randomToken(6)}`;
}

function now() {
  return new Date().toISOString();
}

function cleanText(value, max) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function cleanColors(value) {
  const list = Array.isArray(value) ? value : [];
  return [...new Set(list.map((color) => cleanText(color, 8)).filter(Boolean))].slice(0, 3);
}

function sanitizeIdList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((id) => String(id).trim()).filter(Boolean))].slice(0, 40);
}

function sanitizePalette(value) {
  if (!value || typeof value !== 'object') return null;
  const channel = (input) => {
    const number = Number(input);
    if (!Number.isFinite(number)) return null;
    return Math.max(0, Math.min(255, Math.round(number)));
  };
  const r = channel(value.r);
  const g = channel(value.g);
  const b = channel(value.b);
  if (r === null || g === null || b === null) return null;
  return { r, g, b };
}

function publicItem(item) {
  const linkedProduct = item.productId
    ? db.data.products.find((entry) => entry.id === item.productId) || null
    : null;
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    categoryLabel: categoryLabel(item.category),
    colors: Array.isArray(item.colors) ? item.colors : [],
    imageUrl: item.imageUrl,
    source: item.source || 'user',
    createdAt: item.createdAt || null,
    productId: item.productId || null,
    product: linkedProduct ? publicProduct(linkedProduct) : null,
  };
}

function itemSnapshot(item) {
  return publicItem(item);
}

function publicCandidate(candidate) {
  return {
    ...publicItem(candidate),
    status: candidate.status || 'candidate',
    excludedItemIds: Array.isArray(candidate.excludedItemIds) ? candidate.excludedItemIds : [],
    purchasedItemId: candidate.purchasedItemId || null,
  };
}

function publicFavorite(favorite) {
  return {
    id: favorite.id,
    itemIds: favorite.itemIds,
    items: (favorite.items || []).map((item) => ({
      ...item,
      categoryLabel: item.categoryLabel || categoryLabel(item.category),
    })),
    reason: favorite.reason || '',
    source: favorite.source || 'today',
    candidateId: favorite.candidateId || null,
    demo: Boolean(favorite.demo),
    createdAt: favorite.createdAt,
  };
}

function publicProduct(product) {
  return {
    id: product.id,
    name: product.name,
    category: product.category,
    categoryLabel: categoryLabel(product.category),
    colors: Array.isArray(product.colors) ? product.colors : [],
    imageUrl: product.imageUrl,
    price: Number(product.price) || 0,
    currency: product.currency || 'CNY',
    shop: product.shop || '',
    buyUrl: product.buyUrl || '',
    createdAt: product.createdAt || null,
  };
}

function cartTotal(items) {
  return items.reduce(
    (acc, item) => {
      const qty = Number(item.qty) || 0;
      acc.count += qty;
      acc.amount += (Number(item.product?.price) || 0) * qty;
      return acc;
    },
    { count: 0, amount: 0 }
  );
}

function publicCartItem(item) {
  return {
    id: item.id,
    productId: item.productId,
    product: publicProduct(item.product || {}),
    qty: item.qty || 1,
    addedAt: item.addedAt || null,
  };
}

function sanitizeAnchor(value) {
  if (!value || typeof value !== 'object') return null;
  const category = isCategory(value.category) ? value.category : null;
  const colors = cleanColors(value.colors);
  const id = cleanText(value.id, 40) || null;
  const name = cleanText(value.name, 24);
  if (!category && !colors.length && !id) return null;
  return { id, name, category, colors };
}

const BUILD_LABELS = { slim: '偏瘦', standard: '标准', athletic: '健壮', curvy: '丰满' };
const MODEL_BUILDS = ['slim', 'standard', 'athletic', 'curvy'];

const DEMO_COLORS = {
  白: '#f4efe4',
  黑: '#242220',
  灰: '#918e87',
  米: '#d9c8a8',
  卡其: '#c6a87d',
  棕: '#8a5f3c',
  蓝: '#5d7ba1',
  牛仔: '#53708f',
  红: '#c8443b',
  粉: '#e5a3af',
  绿: '#5e8461',
  黄: '#d9b84e',
  紫: '#8a6fa8',
  橙: '#e08a4a',
};

function clampNumber(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) return null;
  return Math.round(number);
}

function matchBuild(bmi) {
  if (!Number.isFinite(bmi)) return 'standard';
  if (bmi < 18.5) return 'slim';
  if (bmi < 24) return 'standard';
  if (bmi < 28) return 'athletic';
  return 'curvy';
}

function publicProfile(profile) {
  const gender = profile.gender === 'male' ? 'male' : 'female';
  const build = MODEL_BUILDS.includes(profile.build)
    ? profile.build
    : matchBuild(Number(profile.bmi) || 20);
  return {
    gender,
    genderLabel: gender === 'male' ? '男' : '女',
    heightCm: Number(profile.heightCm) || null,
    weightKg: Number(profile.weightKg) || null,
    bmi: Number(profile.bmi) || null,
    build,
    buildLabel: BUILD_LABELS[build],
    modelImageUrl: profile.modelImageUrl || `/seed/models/${gender}-${build}.svg`,
    updatedAt: profile.updatedAt || null,
  };
}

function publicTryonTask(task) {
  return {
    id: task.id,
    status: task.status,
    garmentImageUrl: task.garmentImageUrl,
    garmentCategory: task.garmentCategory,
    garmentName: task.garmentName || '',
    personImageUrl: task.personImageUrl,
    resultUrl: task.resultUrl || null,
    demo: Boolean(task.demo),
    error: task.error || null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function listModels() {
  const list = [];
  for (const gender of ['female', 'male']) {
    for (const build of MODEL_BUILDS) {
      list.push({
        gender,
        build,
        label: `${gender === 'female' ? '女' : '男'} · ${BUILD_LABELS[build]}`,
        imageUrl: `/seed/models/${gender}-${build}.svg`,
      });
    }
  }
  return list;
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function demoColor(colors) {
  const list = Array.isArray(colors) ? colors : [];
  for (const color of list) {
    const key = String(color || '').replace(/色$/, '').trim();
    if (DEMO_COLORS[key]) return DEMO_COLORS[key];
  }
  return '#b9b2a2';
}

function demoGarment(category, fill) {
  const stroke = 'rgba(0,0,0,0.18)';
  if (category === 'bottom') {
    return `<path d="M120 326 L180 326 L176 556 L142 556 L150 336 L158 556 L124 556 Z" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
  }
  if (category === 'shoes') {
    return `<ellipse cx="130" cy="566" rx="18" ry="9" fill="${fill}" stroke="${stroke}" stroke-width="2"/>
      <ellipse cx="170" cy="566" rx="18" ry="9" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
  }
  if (category === 'outer') {
    return `<path d="M108 148 L192 148 L198 250 L182 330 L118 330 L102 250 Z" fill="${fill}" opacity="0.92" stroke="${stroke}" stroke-width="2"/>
      <path d="M108 152 L96 166 L112 308 L126 306 L118 260 Z" fill="${fill}" opacity="0.92" stroke="${stroke}" stroke-width="2"/>
      <path d="M192 152 L204 166 L188 308 L174 306 L182 260 Z" fill="${fill}" opacity="0.92" stroke="${stroke}" stroke-width="2"/>
      <path d="M150 150 L150 330" stroke="${stroke}" stroke-width="2"/>`;
  }
  return `<path d="M110 150 L190 150 L180 268 L120 268 Z" fill="${fill}" opacity="0.92" stroke="${stroke}" stroke-width="2"/>
    <path d="M110 154 L100 164 L114 280 L124 278 L120 220 Z" fill="${fill}" opacity="0.92" stroke="${stroke}" stroke-width="2"/>
    <path d="M190 154 L200 164 L186 280 L176 278 L180 220 Z" fill="${fill}" opacity="0.92" stroke="${stroke}" stroke-width="2"/>`;
}

function buildDemoSvg({ garmentName, category, colors }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 640" role="img" aria-label="虚拟试穿演示合成图">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f7f3ea"/><stop offset="1" stop-color="#e7e1d4"/>
    </linearGradient>
  </defs>
  <rect width="300" height="640" fill="url(#bg)"/>
  <ellipse cx="150" cy="596" rx="74" ry="15" fill="#2b261c" opacity="0.12"/>
  <g stroke="#6f6858" stroke-width="2" stroke-linejoin="round">
    <circle cx="150" cy="88" r="37" fill="#dcc6a8"/>
    <path d="M136 126 h28 v22 h-28 Z" fill="#c4ab89"/>
    <path d="M111 150 L189 150 L177 250 L177 330 L123 330 L123 250 Z" fill="#dcc6a8"/>
    <path d="M111 154 L103 162 L119 306 L127 306 L123 250 Z" fill="#c4ab89"/>
    <path d="M189 154 L197 162 L181 306 L173 306 L177 250 Z" fill="#c4ab89"/>
    <path d="M123 330 L142 330 L140 560 L126 560 Z" fill="#dcc6a8"/>
    <path d="M177 330 L158 330 L160 560 L174 560 Z" fill="#dcc6a8"/>
    <ellipse cx="130" cy="568" rx="17" ry="9" fill="#c4ab89"/>
    <ellipse cx="170" cy="568" rx="17" ry="9" fill="#c4ab89"/>
  </g>
  ${demoGarment(category, demoColor(colors))}
  <text x="150" y="620" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="13" letter-spacing="2" fill="#8a8172">演示合成 · ${escapeXml(garmentName || '这件衣服')}</text>
</svg>`;
}

function writeDemoResult(task) {
  const filename = `demo-${String(task.id).replace(/[^A-Za-z0-9-]/g, '')}.svg`;
  fs.writeFileSync(
    path.join(UPLOAD_DIR, filename),
    buildDemoSvg({
      garmentName: task.garmentName,
      category: task.garmentCategory,
      colors: task.garmentColors,
    }),
    'utf8'
  );
  return `/uploads/${filename}`;
}

async function downloadResult(url, id) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`下载试穿结果失败（${res.status}）`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (!buffer.length) throw new Error('试穿结果为空');
  const ext = detectImage(buffer) || 'png';
  const filename = `vt-${String(id).replace(/[^A-Za-z0-9-]/g, '')}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer);
  return `/uploads/${filename}`;
}

function resolveImageFile(imageUrl) {
  const match = /^\/(uploads|seed)\/([A-Za-z0-9._/-]+)$/.exec(String(imageUrl || ''));
  if (!match) throw new HttpError(400, '图片地址无效，请重新上传');
  const dir = match[1] === 'uploads' ? UPLOAD_DIR : path.join(PUBLIC_DIR, 'seed');
  const base = path.resolve(dir);
  const file = path.resolve(base, match[2]);
  if (file !== base && !file.startsWith(`${base}${path.sep}`)) {
    throw new HttpError(400, '图片地址无效，请重新上传');
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new HttpError(404, '图片不存在，请重新上传');
  }
  return file;
}

function imageToDataUrl(imageUrl) {
  const file = resolveImageFile(imageUrl);
  const mime = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
  }[path.extname(file).toLowerCase()];
  if (!mime) throw new HttpError(400, '该图片格式无法用于识别');
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
}

function detectImage(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function demoColorName(palette) {
  if (!palette) return '白';
  const { r, g, b } = palette;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2 / 255;
  const saturation = delta === 0 ? 0 : delta / (255 - Math.abs(max + min - 255));

  if (lightness > 0.93 && saturation < 0.16) return '白';
  if (lightness < 0.12) return '黑';
  if (saturation < 0.1) return '灰';

  let hue = 0;
  if (delta !== 0) {
    if (max === r) hue = ((g - b) / delta + 6) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
  }

  if (hue >= 20 && hue < 55) {
    if (saturation < 0.38 && lightness > 0.58) return '卡其';
    if (lightness < 0.34) return '棕';
    return '米';
  }
  if (hue < 15 || hue >= 345) return '红';
  if (hue < 40) return '橙';
  if (hue < 70) return '黄';
  if (hue < 165) return '绿';
  if (hue < 200) return '青';
  if (hue < 250) return '蓝';
  if (hue < 300) return '紫';
  return '粉';
}

function demoRecognize(palette) {
  const color = demoColorName(palette);
  return {
    name: `${color}色单品`,
    category: null,
    colors: [`${color}色`],
    demo: true,
    demoReason: '当前为演示建议，请手动确认名称和类别',
  };
}

function hydrateOutfits(outfits, wardrobe, candidate) {
  const map = new Map(wardrobe.map((item) => [item.id, item]));
  if (candidate) map.set(candidate.id, candidate);
  const hydrated = [];
  for (const outfit of outfits) {
    const items = outfit.itemIds.map((id) => map.get(id)).filter(Boolean);
    if (items.length !== outfit.itemIds.length) continue;
    hydrated.push({
      id: outfit.id,
      itemIds: outfit.itemIds,
      reason: outfit.reason,
      source: outfit.source || 'rule',
      items: items.map(publicItem),
    });
  }
  return hydrated;
}

async function buildRecommendations({
  wardrobe,
  candidate,
  occasion,
  note,
  excludedItemIds,
  variant = 0,
}) {
  const rule = generateOutfits({ wardrobe, candidate, excludedItemIds, occasion, note, variant });
  let modelOutfits = [];
  let aiError = null;

  if (config.aiConfigured) {
    try {
      const raw = await ai.suggestOutfits({ wardrobe, candidate, occasion, note, excludedItemIds });
      modelOutfits = validateModelOutfits(raw, {
        wardrobe,
        candidate,
        excludedItemIds,
        occasion,
        note,
      });
      if (!modelOutfits.length) aiError = '模型返回的搭配没有通过衣物编号校验';
    } catch (err) {
      aiError = err.message;
    }
  }

  const outfits = mergeOutfits(modelOutfits, rule.outfits, 3);
  const usingModel = modelOutfits.length > 0;
  const demoReason = usingModel
    ? null
    : config.aiConfigured
      ? `模型暂不可用，以下为演示搭配${aiError ? `（${aiError}）` : ''}`
      : '未配置模型，以下为本地规则生成的演示搭配';

  return {
    outfits,
    missing: rule.missing,
    demo: !usingModel,
    aiError,
    demoReason,
  };
}

function findCandidate(id) {
  const candidate = db.data.candidates.find((item) => item.id === id);
  if (!candidate) throw new HttpError(404, '没有找到这个试搭商品');
  return candidate;
}

function saveFavorite({ itemIds, reason, source, candidateId, demo }) {
  const wardrobeMap = new Map(db.data.items.map((item) => [item.id, item]));
  const candidateMap = new Map(db.data.candidates.map((item) => [item.id, item]));
  const items = itemIds.map((id) => wardrobeMap.get(id) || candidateMap.get(id)).filter(Boolean);
  if (items.length !== itemIds.length) throw new HttpError(400, '搭配中有已经不存在的衣物，请重新生成');

  const signature = [...itemIds].sort().join('|');
  const existing = db.data.favorites.find(
    (favorite) => [...favorite.itemIds].sort().join('|') === signature && favorite.source === source
  );
  if (existing) return publicFavorite(existing);

  const favorite = {
    id: newId('F'),
    itemIds,
    items: items.map(itemSnapshot),
    reason: cleanText(reason, 160),
    source,
    candidateId: candidateId || null,
    demo: Boolean(demo),
    createdAt: now(),
  };
  db.data.favorites.unshift(favorite);
  db.saveNow();
  return publicFavorite(favorite);
}

const routes = [];

function addRoute(method, pattern, handler) {
  const keys = [];
  const source = pattern
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        keys.push(segment.slice(1));
        return '([^/]+)';
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  routes.push({ method, regex: new RegExp(`^${source}/?$`), keys, handler });
}

addRoute('GET', '/api/bootstrap', () => ({
  wardrobe: db.data.items.map(publicItem),
  candidates: db.data.candidates.map(publicCandidate),
  favorites: db.data.favorites.map(publicFavorite),
  cart: db.data.cart.map(publicCartItem),
  cartCount: db.data.cart.reduce((sum, item) => sum + (Number(item.qty) || 0), 0),
  ai: {
    configured: config.aiConfigured,
    model: config.ai.model,
    visionModel: config.ai.visionModel,
  },
  demoMode: !config.aiConfigured,
}));

addRoute('POST', '/api/uploads', ({ body }) => {
  const raw = String(body.dataUrl || '');
  const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(raw);
  if (!match) throw new HttpError(400, '只支持 JPG、PNG 或 WebP 图片');
  const buffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
  if (!buffer.length) throw new HttpError(400, '图片内容为空');
  if (buffer.length > config.maxUploadBytes) throw new HttpError(413, '图片太大了，请压缩后再上传');
  const ext = detectImage(buffer);
  if (!ext) throw new HttpError(400, '图片内容与格式不匹配');
  const filename = `u-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer);
  return { url: `/uploads/${filename}`, size: buffer.length };
});

addRoute('POST', '/api/recognize', async ({ body }) => {
  const imageUrl = String(body.imageUrl || '');
  resolveImageFile(imageUrl);
  const palette = sanitizePalette(body.palette);
  const fallback = demoRecognize(palette);
  if (!config.aiConfigured) return fallback;
  try {
    const dataUrl = imageToDataUrl(imageUrl);
    const suggestion = await ai.recognizeClothing({ dataUrl });
    return suggestion;
  } catch (err) {
    return { ...fallback, aiError: err.message };
  }
});

addRoute('POST', '/api/wardrobe', ({ body }) => {
  const name = cleanText(body.name, 24);
  const category = String(body.category || '');
  if (!name) throw new HttpError(400, '请填写衣物名称');
  if (!isCategory(category)) throw new HttpError(400, '请选择衣物类别');
  const imageUrl = String(body.imageUrl || '');
  resolveImageFile(imageUrl);
  const productId = cleanText(body.productId, 40) || null;
  if (productId && !db.data.products.some((entry) => entry.id === productId)) {
    throw new HttpError(400, '没有找到这个商品');
  }
  const item = {
    id: newId('W'),
    name,
    category,
    colors: cleanColors(body.colors),
    imageUrl,
    source: 'user',
    productId,
    createdAt: now(),
  };
  db.data.items.unshift(item);
  db.saveNow();
  return { item: publicItem(item) };
});

addRoute('DELETE', '/api/wardrobe/:id', ({ params }) => {
  const exists = db.data.items.some((item) => item.id === params.id);
  if (!exists) throw new HttpError(404, '没有找到这件衣物');
  db.data.items = db.data.items.filter((item) => item.id !== params.id);
  db.data.favorites = db.data.favorites.filter((favorite) => !favorite.itemIds.includes(params.id));
  for (const candidate of db.data.candidates) {
    candidate.excludedItemIds = (candidate.excludedItemIds || []).filter((id) => id !== params.id);
  }
  db.saveNow();
  return { ok: true };
});

addRoute('POST', '/api/outfits/today', async ({ body }) => {
  const occasion = cleanText(body.occasion, 20);
  const note = cleanText(body.note, 80);
  const excludedItemIds = sanitizeIdList(body.excludedItemIds);
  const variant = Math.max(0, Math.min(9999, Number(body.variant) || 0));
  const wardrobe = db.data.items;
  const result = await buildRecommendations({
    wardrobe,
    occasion,
    note,
    excludedItemIds,
    variant,
  });
  return {
    outfits: hydrateOutfits(result.outfits, wardrobe, null),
    missing: result.missing,
    demo: result.demo,
    demoReason: result.demoReason,
    aiError: result.aiError,
    excludedItemIds,
  };
});

addRoute('POST', '/api/tryon', async ({ body }) => {
  const name = cleanText(body.name, 24);
  const category = String(body.category || '');
  if (!name) throw new HttpError(400, '请填写商品名称');
  if (!isCategory(category)) throw new HttpError(400, '请选择商品类别');
  const imageUrl = String(body.imageUrl || '');
  resolveImageFile(imageUrl);

  const candidate = {
    id: newId('CD'),
    name,
    category,
    colors: cleanColors(body.colors),
    imageUrl,
    status: 'candidate',
    excludedItemIds: [],
    createdAt: now(),
  };
  db.data.candidates.unshift(candidate);
  db.saveNow();

  const wardrobe = db.data.items;
  const result = await buildRecommendations({
    wardrobe,
    candidate,
    occasion: '',
    note: '',
    excludedItemIds: [],
  });

  return {
    candidate: publicCandidate(candidate),
    outfits: hydrateOutfits(result.outfits, wardrobe, candidate),
    missing: result.missing,
    demo: result.demo,
    demoReason: result.demoReason,
    aiError: result.aiError,
    wardrobeCount: wardrobe.length,
  };
});

addRoute('GET', '/api/tryon/:id', async ({ params }) => {
  const candidate = findCandidate(params.id);
  const wardrobe = db.data.items;
  const result = await buildRecommendations({
    wardrobe,
    candidate,
    occasion: '',
    note: '',
    excludedItemIds: candidate.excludedItemIds || [],
    variant: Number(candidate.variant) || 0,
  });
  return {
    candidate: publicCandidate(candidate),
    outfits: hydrateOutfits(result.outfits, wardrobe, candidate),
    missing: result.missing,
    demo: result.demo,
    demoReason: result.demoReason,
    aiError: result.aiError,
    excludedItemIds: candidate.excludedItemIds || [],
    wardrobeCount: wardrobe.length,
  };
});

addRoute('POST', '/api/tryon/:id/feedback', async ({ params, body }) => {
  const candidate = findCandidate(params.id);
  const action = ['love', 'dislike', 'restore', 'shuffle'].includes(body.action)
    ? body.action
    : 'dislike';
  const outfitItemIds = sanitizeIdList(body.outfitItemIds);
  const dislikedItemIds = sanitizeIdList(body.dislikedItemIds).filter((id) => id !== candidate.id);
  let favorite = null;

  if (action === 'restore') {
    const restoreIds = sanitizeIdList(body.restoreItemIds);
    candidate.excludedItemIds = (candidate.excludedItemIds || []).filter(
      (id) => !restoreIds.includes(id)
    );
    db.saveNow();
  } else if (action === 'dislike') {
    const toExclude = dislikedItemIds.length
      ? dislikedItemIds
      : outfitItemIds.filter((id) => id !== candidate.id);
    if (!toExclude.length) throw new HttpError(400, '请先选择不想搭配的单品');
    candidate.excludedItemIds = [...new Set([...(candidate.excludedItemIds || []), ...toExclude])];
    db.saveNow();
  } else if (action === 'shuffle') {
    candidate.variant = (Math.max(0, Math.min(9999, Number(candidate.variant) || 0)) + 1) % 9999;
    db.saveNow();
  } else {
    if (outfitItemIds.length < 2) throw new HttpError(400, '这套搭配的信息不完整');
    favorite = saveFavorite({
      itemIds: outfitItemIds,
      reason: body.reason,
      source: 'tryon',
      candidateId: candidate.id,
      demo: body.demo,
    });
  }

  const wardrobe = db.data.items;
  const result = await buildRecommendations({
    wardrobe,
    candidate,
    occasion: '',
    note: '',
    excludedItemIds: candidate.excludedItemIds || [],
    variant: Number(candidate.variant) || 0,
  });

  return {
    candidate: publicCandidate(candidate),
    outfits: hydrateOutfits(result.outfits, wardrobe, candidate),
    missing: result.missing,
    demo: result.demo,
    demoReason: result.demoReason,
    aiError: result.aiError,
    excludedItemIds: candidate.excludedItemIds || [],
    favorite,
  };
});

addRoute('POST', '/api/tryon/:id/purchase', ({ params }) => {
  const candidate = findCandidate(params.id);
  if (candidate.status === 'purchased') {
    const existing = db.data.items.find((item) => item.id === candidate.purchasedItemId);
    if (existing) return { item: publicItem(existing), candidate: publicCandidate(candidate) };
  }
  const item = {
    id: newId('W'),
    name: candidate.name,
    category: candidate.category,
    colors: candidate.colors || [],
    imageUrl: candidate.imageUrl,
    source: 'purchased',
    createdAt: now(),
  };
  db.data.items.unshift(item);
  candidate.status = 'purchased';
  candidate.purchasedItemId = item.id;
  candidate.purchasedAt = now();
  db.saveNow();
  return { item: publicItem(item), candidate: publicCandidate(candidate) };
});

addRoute('DELETE', '/api/candidates/:id', ({ params }) => {
  const exists = db.data.candidates.some((candidate) => candidate.id === params.id);
  if (!exists) throw new HttpError(404, '没有找到这个候选商品');
  db.data.candidates = db.data.candidates.filter((candidate) => candidate.id !== params.id);
  db.saveNow();
  return { ok: true };
});

addRoute('POST', '/api/favorites', ({ body }) => {
  const itemIds = sanitizeIdList(body.itemIds);
  if (itemIds.length < 2) throw new HttpError(400, '这套搭配的信息不完整');
  const favorite = saveFavorite({
    itemIds,
    reason: body.reason,
    source: body.source === 'tryon' ? 'tryon' : 'today',
    candidateId: body.candidateId,
    demo: body.demo,
  });
  return { favorite };
});

addRoute('DELETE', '/api/favorites/:id', ({ params }) => {
  const exists = db.data.favorites.some((favorite) => favorite.id === params.id);
  if (!exists) throw new HttpError(404, '没有找到这条收藏');
  db.data.favorites = db.data.favorites.filter((favorite) => favorite.id !== params.id);
  db.saveNow();
  return { ok: true };
});

addRoute('POST', '/api/products/recommend', ({ body }) => {
  const anchor = sanitizeAnchor(body.anchor);
  const excludeIds = sanitizeIdList(body.excludeIds);
  const limit = Math.max(1, Math.min(20, Number(body.limit) || 6));
  const variant = Math.max(0, Math.min(9999, Number(body.variant) || 0));
  return {
    products: recommendProducts({
      products: db.data.products,
      anchor,
      excludeIds,
      limit,
      variant,
    }),
  };
});

addRoute('POST', '/api/products/match', ({ body }) => {
  const matched = matchProduct({
    products: db.data.products,
    category: isCategory(body.category) ? body.category : '',
    colors: cleanColors(body.colors),
    name: cleanText(body.name, 24),
  });
  return {
    product: matched ? publicProduct(matched) : null,
    matchScore: matched?.matchScore || 0,
  };
});

addRoute('GET', '/api/cart', () => {
  const items = db.data.cart.map(publicCartItem);
  return { items, total: cartTotal(items) };
});

addRoute('POST', '/api/cart', ({ body }) => {
  const productId = cleanText(body.productId, 40);
  const product = db.data.products.find((entry) => entry.id === productId);
  if (!product) throw new HttpError(404, '没有找到这个商品');
  const qty = Math.max(1, Math.min(99, Number(body.qty) || 1));
  let item = db.data.cart.find((entry) => entry.productId === productId);
  if (item) {
    item.qty = Math.max(1, Math.min(99, (item.qty || 1) + qty));
  } else {
    item = {
      id: newId('C'),
      productId,
      product: { ...product },
      qty,
      addedAt: now(),
    };
    db.data.cart.unshift(item);
  }
  db.saveNow();
  return { item: publicCartItem(item), total: cartTotal(db.data.cart.map(publicCartItem)) };
});

addRoute('PATCH', '/api/cart/:id', ({ params, body }) => {
  const item = db.data.cart.find((entry) => entry.id === params.id);
  if (!item) throw new HttpError(404, '购物车里没有这件商品');
  const qty = Math.floor(Number(body.qty));
  if (!Number.isFinite(qty)) throw new HttpError(400, '数量不合法');
  if (qty <= 0) {
    db.data.cart = db.data.cart.filter((entry) => entry.id !== params.id);
    db.saveNow();
    return { removed: true, item: null, total: cartTotal(db.data.cart.map(publicCartItem)) };
  }
  item.qty = Math.max(1, Math.min(99, qty));
  db.saveNow();
  return { item: publicCartItem(item), total: cartTotal(db.data.cart.map(publicCartItem)) };
});

addRoute('DELETE', '/api/cart/:id', ({ params }) => {
  const exists = db.data.cart.some((entry) => entry.id === params.id);
  if (!exists) throw new HttpError(404, '购物车里没有这件商品');
  db.data.cart = db.data.cart.filter((entry) => entry.id !== params.id);
  db.saveNow();
  return { ok: true, total: cartTotal(db.data.cart.map(publicCartItem)) };
});

addRoute('POST', '/api/cart/checkout', () => {
  const items = db.data.cart.map(publicCartItem);
  const buyUrls = items.map((item) => item.product.buyUrl).filter(Boolean);
  return { buyUrls, total: cartTotal(items) };
});

addRoute('GET', '/api/profile', () => ({
  profile: db.data.profile ? publicProfile(db.data.profile) : null,
  models: listModels(),
  tryon: {
    configured: tryonai.isConfigured(),
    demo: !tryonai.isConfigured(),
  },
}));

addRoute('POST', '/api/profile', ({ body }) => {
  const gender = body.gender === 'male' ? 'male' : 'female';
  const heightCm = clampNumber(body.heightCm, 100, 230);
  const weightKg = clampNumber(body.weightKg, 25, 200);
  if (heightCm === null || weightKg === null) {
    throw new HttpError(400, '请填写有效身高（100-230cm）和体重（25-200kg）');
  }
  const bmi = Math.round((weightKg / ((heightCm / 100) ** 2)) * 10) / 10;
  const build = matchBuild(bmi);
  const profile = {
    gender,
    heightCm,
    weightKg,
    bmi,
    build,
    modelImageUrl: `/seed/models/${gender}-${build}.svg`,
    updatedAt: now(),
  };
  db.data.profile = profile;
  db.saveNow();
  return { profile: publicProfile(profile) };
});

addRoute('POST', '/api/virtual-tryon', async ({ body }) => {
  const garmentImageUrl = String(body.garmentImageUrl || '');
  resolveImageFile(garmentImageUrl);
  const category = isCategory(body.garmentCategory) ? body.garmentCategory : 'top';
  const personImageUrl = String(body.personImageUrl || db.data.profile?.modelImageUrl || '');
  if (!personImageUrl) throw new HttpError(400, '请先设置体型，或上传一张正面全身照');
  resolveImageFile(personImageUrl);
  if (tryonai.isConfigured() && /\.svg($|\?)/i.test(personImageUrl)) {
    throw new HttpError(400, '真实试穿需要本人正面全身照片，请上传一张照片（示意图仅用于演示）');
  }

  const task = {
    id: newId('VT'),
    status: 'pending',
    garmentImageUrl,
    garmentCategory: category,
    garmentName: cleanText(body.garmentName, 24),
    garmentColors: cleanColors(body.garmentColors),
    personImageUrl,
    providerTaskId: null,
    resultUrl: null,
    demo: false,
    error: null,
    createdAt: now(),
    updatedAt: now(),
  };
  db.data.tryonTasks.unshift(task);
  db.saveNow();

  if (tryonai.isConfigured()) {
    try {
      task.providerTaskId = await tryonai.submit({ personImageUrl, garmentImageUrl, category });
      task.status = 'running';
    } catch (err) {
      task.status = 'failed';
      task.error = err.message;
    }
  } else {
    task.demo = true;
    task.status = 'succeeded';
    task.resultUrl = writeDemoResult(task);
  }
  task.updatedAt = now();
  db.saveNow();
  return { task: publicTryonTask(task) };
});

addRoute('GET', '/api/virtual-tryon/:id', async ({ params }) => {
  const task = db.data.tryonTasks.find((entry) => entry.id === params.id);
  if (!task) throw new HttpError(404, '没有找到这次试穿');
  if (task.status === 'running' && task.providerTaskId) {
    try {
      const outcome = await tryonai.poll(task.providerTaskId);
      if (outcome.status === 'succeeded') {
        let saved = null;
        try {
          saved = await downloadResult(outcome.resultUrl, task.id);
        } catch {
          saved = null;
        }
        task.resultUrl = saved || outcome.resultUrl;
        task.status = 'succeeded';
        task.error = null;
      } else if (outcome.status === 'failed') {
        task.status = 'failed';
        task.error = outcome.error;
      }
      task.updatedAt = now();
      db.saveNow();
    } catch (err) {
      task.error = err.message;
      task.updatedAt = now();
      db.saveNow();
    }
  }
  return { task: publicTryonTask(task) };
});

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function safeResolve(root, relative) {
  const base = path.resolve(root);
  const full = path.resolve(base, `.${relative}`);
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

function sendFile(res, file, cache) {
  const stat = fs.statSync(file);
  const mime = MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': stat.size,
    'Cache-Control': cache ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}

function serveStatic(res, pathname) {
  const isUpload = pathname.startsWith('/uploads/');
  const root = isUpload ? UPLOAD_DIR : PUBLIC_DIR;
  const relative = isUpload ? pathname.slice('/uploads'.length) : pathname;
  const file = safeResolve(root, relative === '/' ? '/index.html' : relative);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    if (!isUpload && !path.extname(relative)) {
      const fallback = path.join(PUBLIC_DIR, 'index.html');
      if (fs.existsSync(fallback)) {
        sendFile(res, fallback, false);
        return;
      }
    }
    sendJson(res, 404, { error: '页面或文件不存在' });
    return;
  }
  sendFile(res, file, isUpload || pathname.startsWith('/seed/'));
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJson(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, '请求内容过大');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, '请求内容不是合法 JSON');
  }
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    sendJson(res, 400, { error: '请求地址无效' });
    return;
  }

  if (!pathname.startsWith('/api/')) {
    try {
      serveStatic(res, pathname);
    } catch (err) {
      console.error('[static]', err);
      if (!res.headersSent) sendJson(res, 500, { error: '静态资源读取失败' });
    }
    return;
  }

  const route = routes.find((entry) => entry.method === req.method && entry.regex.test(pathname));
  if (!route) {
    sendJson(res, 404, { error: '接口不存在' });
    return;
  }

  try {
    const match = route.regex.exec(pathname);
    const params = {};
    route.keys.forEach((key, index) => {
      params[key] = decodeURIComponent(match[index + 1]);
    });
    const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJson(req, config.maxBodyBytes) : {};
    const payload = await route.handler({ params, body, req, res });
    if (payload !== undefined && !res.writableEnded) sendJson(res, 200, payload);
  } catch (err) {
    if (err instanceof HttpError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    console.error('[api]', err);
    if (!res.writableEnded) sendJson(res, 500, { error: '服务器开小差了，请稍后再试' });
  }
});

server.listen(config.port || DEFAULT_PORT, () => {
  const url = `http://localhost:${config.port || DEFAULT_PORT}`;
  console.log('搭了么已启动 →', url);
  if (config.aiConfigured) {
    console.log(`模型已配置：${config.ai.model} / 视觉 ${config.ai.visionModel}`);
  } else {
    console.log('模型未配置：当前为演示模式（本地规则搭配，结果会标记为演示数据）');
  }
});

export { server, db, outfitId };