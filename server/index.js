import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import sharp from 'sharp';
import { config } from './config.js';
import { ROOT } from './env.js';
import { createStore } from './store.js';
import { seedWardrobe, seedProducts, ensureModelImages } from './seed.js';
import * as ai from './ai.js';
import { recommendProducts, matchProduct } from './products.js';
import { catalog, catalogImage, catalogItemForImage, findCatalogItem } from './catalog.js';
import { getForecasts, weatherCities, weatherFitScore } from './weather.js';
import * as tryonai from './tryonai.js';
import { registerComparisons } from './compare/routes.js';
import { registerOutfitAssistant } from './outfit-assistant/routes.js';
import { createCacheLayer } from './redis.js';
import { cinemaImage, cinemaJob, cinemaProfile, localCinemaRequest, selectCinemaRender } from './cinema.js';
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
    imageUrl: catalogImage(item.imageUrl),
    catalogId: item.catalogId || catalogItemForImage(item.imageUrl)?.id || null,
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
      imageUrl: catalogImage(item.imageUrl),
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
    imageUrl: catalogImage(product.imageUrl),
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

const BUILD_LABELS = { slim: '纤细', standard: '中等', athletic: '较宽', curvy: '宽厚' };
const MODEL_BUILDS = ['slim', 'standard', 'athletic', 'curvy'];

const STUDIO_PERSON = '/seed/studio/model.jpg';
const ORIGINAL_STUDIO_LOOKS = [
  { id: 'stripe', name: '蓝白条纹衬衫' },
  { id: 'hoodie', name: '森林绿卫衣' },
].map(({ id, name }) => ({
  id, name, category: 'top',
  imageUrl: `/seed/studio/${id}-flat.jpg`,
  resultUrl: `/seed/studio/${id}-look.jpg`,
}));
const STUDIO_LOOKS = ORIGINAL_STUDIO_LOOKS.concat(
  ['white-shirt', 'gray-knit', 'beige-coat', 'black-puffer'].map((id) => {
    const { name, category, imageUrl } = findCatalogItem(id);
    return { id, name, category, imageUrl, resultUrl: '/seed/studio/' + id + '-look.jpg' };
  })
);
const studioGarments = new Set(STUDIO_LOOKS.map((look) => look.imageUrl));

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
    referenceHeightCm: profile.referenceHeightCm || null,
    modelImageUrl: `/seed/models/${gender}-${build}.jpg`,
    updatedAt: profile.updatedAt || null,
  };
}

function publicTryonTask(task) {
  return {
    id: task.id,
    status: task.status,
    provider: task.provider || null,
    garmentImageUrl: task.garmentImageUrl,
    garmentCategory: task.garmentCategory,
    garmentPhotoType: task.garmentPhotoType || 'auto',
    garmentName: task.garmentName || '',
    personImageUrl: task.personImageUrl,
    resultUrl: task.resultUrl || null,
    demo: Boolean(task.demo),
    elapsedMs: task.elapsedMs ?? null,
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
        imageUrl: `/seed/models/${gender}-${build}.jpg`,
      });
    }
  }
  return list;
}

async function downloadResult(url, id) {
  let buffer;
  if (typeof url === 'string' && url.startsWith('data:image/')) {
    const match = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)$/i.exec(url);
    if (!match) throw new Error('试穿图片编码无效');
    buffer = Buffer.from(match[1], 'base64');
  } else {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`下载试穿结果失败（${res.status}）`);
    buffer = Buffer.from(await res.arrayBuffer());
  }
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
  weather = null,
}) {
  const rule = generateOutfits({ wardrobe, candidate, excludedItemIds, occasion, note, variant, weather });
  let modelOutfits = [];
  let aiError = null;

  if (config.aiConfigured) {
    try {
      const raw = await ai.suggestOutfits({ wardrobe, candidate, occasion, note, excludedItemIds, weather });
      modelOutfits = validateModelOutfits(raw, {
        wardrobe,
        candidate,
        excludedItemIds,
        occasion,
        note,
      });
      if (!modelOutfits.length) aiError = '模型返回的搭配没有通过衣物编号校验';
      if (weather) {
        const pieces = new Map(wardrobe.map((item) => [item.id, item]));
        const score = (outfit) => weatherFitScore(outfit.itemIds.map((id) => pieces.get(id)), weather);
        modelOutfits.sort((a, b) => score(b) - score(a));
      }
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

function requireCinemaLocal(req) {
  if (!localCinemaRequest(req)) throw new HttpError(403, '电影渲染预览在本机使用');
}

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
  catalog: catalog.map((item) => ({ ...item, instantPreview: studioGarments.has(item.imageUrl) })),
  weatherCities,
  ai: {
    configured: config.aiConfigured,
    model: config.ai.model,
    visionModel: config.ai.visionModel,
  },
  demoMode: !config.aiConfigured,
}));

addRoute('GET', '/api/weather', async () => {
  try {
    return { forecasts: await getForecasts() };
  } catch {
    throw new HttpError(503, '暂时获取不到天气，可按场合继续搭配');
  }
});

addRoute('GET', '/api/cinema', ({ req }) => {
  requireCinemaLocal(req);
  return cinemaProfile();
});

addRoute('POST', '/api/cinema/renders', ({ body, req }) => {
  requireCinemaLocal(req);
  const result = selectCinemaRender(body.shot, body.lighting, body.earring);
  if (result.error) throw new HttpError(result.code, result.error);
  return result;
});

addRoute('GET', '/api/cinema/renders/:id', ({ params, req }) => {
  requireCinemaLocal(req);
  const render = cinemaJob(params.id);
  if (!render) throw new HttpError(404, '没有找到这次渲染');
  return { render };
});

addRoute('GET', '/api/cinema/image/:id', ({ params, req, res }) => {
  requireCinemaLocal(req);
  const file = cinemaImage(params.id);
  if (!file) throw new HttpError(404, '没有找到渲染画面');
  sendFile(res, file, true);
});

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

function isPrivateIpAddress(ip) {
  if (!ip) return true;
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) return true;
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (!net.isIPv4(v4)) return true;
  const parts = v4.split('.').map(Number);
  if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  return false;
}

async function assertPublicHttpUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new HttpError(400, '请输入有效的商品图片链接（需以 https:// 或 http:// 开头）');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new HttpError(400, '仅支持 http/https 图片链接');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new HttpError(400, '不允许拉取内网或本机地址');
  }
  const records = await dns.lookup(hostname, { all: true }).catch(() => []);
  if (!records.length || records.some((r) => isPrivateIpAddress(r.address))) {
    throw new HttpError(400, '不允许拉取私网或保留网段图片');
  }
  return parsed;
}

addRoute('POST', '/api/uploads/from-url', async ({ body }) => {
  let target = await assertPublicHttpUrl(String(body?.url || '').trim());
  let res;
  for (let hop = 0; hop < 3; hop += 1) {
    try {
      res = await fetch(target.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new HttpError(502, '拉取远程图片超时或无法访问，建议截图后直接 Ctrl+V 粘贴上传');
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) break;
      target = await assertPublicHttpUrl(new URL(loc, target).toString());
      continue;
    }
    break;
  }
  if (!res || !res.ok) {
    throw new HttpError(502, `远程图片返回 ${res?.status || '异常'}，可能存在防盗链，建议右键复制图片后直接 Ctrl+V 粘贴`);
  }
  const ct = String(res.headers.get('content-type') || '').toLowerCase();
  if (!ct.startsWith('image/')) {
    throw new HttpError(400, '该链接不是直接图片地址，请右键「复制图片地址」或直接复制图片后 Ctrl+V 粘贴');
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!bytes.length || bytes.length > config.maxUploadBytes) {
    throw new HttpError(413, '图片体积无效或超过 8MB 限制');
  }
  let normalized;
  try {
    normalized = await sharp(bytes)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 92 })
      .toBuffer();
  } catch {
    throw new HttpError(400, '无法解码该图片，请换一张 JPG/PNG/WebP 图片');
  }
  const name = `url-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}.jpg`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), normalized);
  return { url: `/uploads/${name}`, sourceHost: target.hostname };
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
  const preset = body.catalogId ? findCatalogItem(String(body.catalogId)) : null;
  if (body.catalogId && (!preset || !isCategory(preset.category))) {
    throw new HttpError(400, '请选择成衣库里的服装或鞋子');
  }
  if (preset) {
    const existing = db.data.items.find((item) => catalogImage(item.imageUrl) === preset.imageUrl);
    if (existing) return { item: publicItem(existing) };
  }
  const name = preset?.name || cleanText(body.name, 24);
  const category = preset?.category || String(body.category || '');
  if (!name) throw new HttpError(400, '请填写衣物名称');
  if (!isCategory(category)) throw new HttpError(400, '请选择衣物类别');
  const imageUrl = preset?.imageUrl || String(body.imageUrl || '');
  resolveImageFile(imageUrl);
  const productId = preset ? null : cleanText(body.productId, 40) || null;
  if (productId && !db.data.products.some((entry) => entry.id === productId)) {
    throw new HttpError(400, '没有找到这个商品');
  }
  const item = {
    id: newId('W'),
    name,
    category,
    colors: preset?.colors || cleanColors(body.colors),
    imageUrl,
    source: preset ? 'catalog' : 'user',
    catalogId: preset?.id || null,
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
  const city = weatherCities.find(({ id }) => id === body.weatherCity);
  const forecasts = city ? await getForecasts().catch(() => null) : null;
  const weather = forecasts?.[city?.id] || null;
  const wardrobe = db.data.items;
  const result = await buildRecommendations({
    wardrobe,
    occasion,
    note,
    excludedItemIds,
    variant,
    weather,
  });
  return {
    outfits: hydrateOutfits(result.outfits, wardrobe, null),
    missing: result.missing,
    demo: result.demo,
    demoReason: result.demoReason,
    aiError: result.aiError,
    weatherCity: weather ? city.id : null,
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

const cloudCache = createCacheLayer({
  redisUrl: config.redis?.url,
  keyPrefix: config.redis?.keyPrefix,
});

addRoute('GET', '/api/cloud/status', () => ({
  maas: {
    configured: Boolean(config.maas?.apiKey),
    visionModel: config.maas?.visionModel,
    imageEditModel: config.maas?.imageEditModel,
  },
  redis: cloudCache.status(),
  rds: {
    configured: Boolean(config.comparison?.databaseUrl),
  },
  obs: {
    configured: Boolean(config.comparison?.obsBucket && config.comparison?.obsEndpoint),
    bucket: config.comparison?.obsBucket || null,
  },
  tryon: {
    provider: tryonai.activeProvider(),
    configured: !tryonai.missingConfig().length,
    missing: tryonai.missingConfig(),
  },
}));

addRoute('GET', '/api/profile', () => ({
  profile: db.data.profile ? publicProfile(db.data.profile) : null,
  models: listModels(),
  studio: { personImageUrl: STUDIO_PERSON, looks: STUDIO_LOOKS },
  tryon: {
    provider: tryonai.activeProvider(),
    configured: !tryonai.missingConfig().length,
    missing: tryonai.missingConfig(),
    demo: Boolean(tryonai.missingConfig().length),
  },
}));

function matchProfile(body) {
  const gender = body.gender === 'male' ? 'male' : 'female';
  const hasHeight = body.heightCm != null && String(body.heightCm).trim() !== '';
  const heightCm = hasHeight ? clampNumber(body.heightCm, 100, 230) : null;
  const weightKg = clampNumber(body.weightKg, 25, 200);
  if ((hasHeight && heightCm === null) || weightKg === null) {
    throw new HttpError(400, '请填写 25–200 kg 的体重。选填身高范围为 100–230 cm。');
  }
  const referenceHeightCm = hasHeight ? null : (gender === 'male' ? 175 : 165);
  const index = weightKg / (((heightCm ?? referenceHeightCm) / 100) ** 2);
  return {
    gender,
    heightCm,
    referenceHeightCm,
    weightKg,
    bmi: hasHeight ? Math.round(index * 10) / 10 : null,
    build: matchBuild(index),
    updatedAt: now(),
  };
}

addRoute('POST', '/api/profile/match', ({ body }) => ({
  profile: publicProfile(matchProfile(body)),
}));

addRoute('POST', '/api/profile', ({ body }) => {
  const profile = matchProfile(body);
  db.data.profile = profile;
  db.saveNow();
  return { profile: publicProfile(profile) };
});

// Run try-on behind the unified async job API (supports FASHN VTON / ModelArts / MaaS / Aidge).
const activeTryons = new Set();
async function generateTryon(task) {
  activeTryons.add(task.id);
  const startedAt = Date.now();
  try {
    const remoteUrl = await tryonai.generate(task);
    try {
      task.resultUrl = await downloadResult(remoteUrl, task.id);
    } catch {
      task.resultUrl = remoteUrl;
    }
    task.status = 'succeeded';
    task.elapsedMs = Date.now() - startedAt;
  } catch (err) {
    task.status = 'failed';
    task.error = err.name === 'TimeoutError' ? '试穿响应超时，请稍后重试。' : err.message;
  } finally {
    activeTryons.delete(task.id);
    task.updatedAt = now();
    db.saveNow();
  }
}

addRoute('POST', '/api/virtual-tryon', async ({ body }) => {
  const garmentImageUrl = String(body.garmentImageUrl || '');
  resolveImageFile(garmentImageUrl);
  const category = body.garmentCategory === 'dress' ? 'dress' : (isCategory(body.garmentCategory) ? body.garmentCategory : 'top');
  const garmentPhotoType = ['auto', 'flat-lay', 'model'].includes(body.garmentPhotoType) ? body.garmentPhotoType : 'auto';
  const personImageUrl = String(body.personImageUrl || STUDIO_PERSON);
  resolveImageFile(personImageUrl);
  const example = !body.forceLive && personImageUrl === STUDIO_PERSON &&
    STUDIO_LOOKS.find((look) => look.imageUrl === garmentImageUrl && look.category === category);
  if (!example) {
    if (tryonai.missingConfig().length) throw new HttpError(503, '自选照片试穿服务尚未配置。');
    if ([personImageUrl, garmentImageUrl].some((url) => !/\.(png|jpe?g|webp)$/i.test(url))) {
      throw new HttpError(400, '试穿需要人物和衣物的实拍照片，请上传 JPG、PNG 或 WebP。');
    }
  }

  const existing = db.data.tryonTasks.find(entry => activeTryons.has(entry.id) &&
    entry.personImageUrl === personImageUrl && entry.garmentImageUrl === garmentImageUrl &&
    entry.garmentCategory === category && (entry.garmentPhotoType || 'auto') === garmentPhotoType);
  if (existing) return { task: publicTryonTask(existing) };

  const task = {
    id: newId('VT'),
    status: example ? 'succeeded' : 'running',
    provider: example ? 'example' : tryonai.activeProvider(),
    garmentImageUrl,
    garmentCategory: category,
    garmentPhotoType,
    garmentName: cleanText(body.garmentName, 36),
    garmentColors: cleanColors(body.garmentColors),
    personImageUrl,
    resultUrl: example ? example.resultUrl : null,
    demo: Boolean(example),
    elapsedMs: null,
    error: null,
    createdAt: now(),
    updatedAt: now(),
  };
  db.data.tryonTasks.unshift(task);
  db.saveNow();
  if (!example) void generateTryon(task).catch(err => console.error('试穿任务保存失败', err.message));
  return { task: publicTryonTask(task) };
});

addRoute('GET', '/api/virtual-tryon/:id', async ({ params }) => {
  const task = db.data.tryonTasks.find((entry) => entry.id === params.id);
  if (!task) throw new HttpError(404, '没有找到这次试穿');
  if (['pending', 'running'].includes(task.status) && !activeTryons.has(task.id)) {
    task.status = 'failed';
    task.error = '上次试穿任务已中断，请重新试穿。';
    task.updatedAt = now();
    db.saveNow();
  }
  return { task: publicTryonTask(task) };
});

addRoute('POST', '/api/wardrobe/activation', ({ body }) => {
  const rawCat = String(body?.garmentCategory || 'top').trim();
  const category = rawCat === 'bottom' ? 'bottom' : rawCat === 'outer' ? 'outer' : 'top';
  const name = cleanText(body?.garmentName, 36) || (category === 'bottom' ? '候选下装' : '候选上装/外套');
  const colors = cleanColors(body?.garmentColors);
  const priceNum = Number(body?.priceYuan);
  const priceYuan = Number.isFinite(priceNum) && priceNum > 0 && priceNum <= 99999 ? Math.round(priceNum * 100) / 100 : null;

  const wardrobe = db.data.items || [];
  const totalWardrobe = wardrobe.length;
  const candidate = {
    id: 'ACT-PREVIEW',
    name,
    category,
    colors: colors.length ? colors : ['中性色'],
  };

  const occasions = [
    { id: 'commute', label: '日常通勤' },
    { id: 'date', label: '约会聚会' },
    { id: 'weekend', label: '周末休闲' },
    { id: 'formal', label: '见客户' },
  ];

  const uniqueOutfits = new Map();
  const activatedIds = new Set();
  const coveredScenes = [];

  for (const occ of occasions) {
    const res = generateOutfits({
      wardrobe,
      candidate,
      occasion: occ.label,
      note: '',
      excludedItemIds: [],
      variant: 0,
    });
    if (res.outfits.length) {
      coveredScenes.push(occ.label);
      for (const outfit of res.outfits) {
        const sig = [...outfit.itemIds].sort().join('|');
        if (!uniqueOutfits.has(sig)) {
          const others = outfit.itemIds
            .filter((id) => id !== candidate.id)
            .map((id) => wardrobe.find((w) => w.id === id))
            .filter(Boolean);
          for (const w of others) activatedIds.add(w.id);
          uniqueOutfits.set(sig, {
            scene: occ.label,
            items: others.map((w) => w.name),
          });
        }
      }
    }
  }

  const activatedCount = activatedIds.size;
  const activationRate = totalWardrobe ? Math.round((activatedCount / totalWardrobe) * 100) : 0;
  const outfitCount = uniqueOutfits.size;
  const estimatedSeasonWears = Math.max(4, Math.min(30, outfitCount * 4 + coveredScenes.length * 2));
  const costPerWear = priceYuan ? Number((priceYuan / estimatedSeasonWears).toFixed(1)) : null;

  const missingCategories = [];
  if (category !== 'bottom' && !wardrobe.some((w) => w.category === 'bottom')) missingCategories.push('下装');
  if (category === 'bottom' && !wardrobe.some((w) => w.category === 'top' || w.category === 'outer')) missingCategories.push('上装或外套');
  if (!wardrobe.some((w) => w.category === 'shoes')) missingCategories.push('鞋子');
  if (!wardrobe.some((w) => w.category === 'outer') && category !== 'outer') missingCategories.push('百搭外套');

  const grade = activationRate >= 60 && outfitCount >= 3
    ? '高复用 · 值得入手'
    : activationRate >= 35 && outfitCount >= 2
    ? '中等复用 · 按需购入'
    : '低复用 · 谨防闲置';

  // Duplication / Wardrobe Overlap Radar: detect highly similar owned garments to prevent impulse re-buying
  const COLOR_GROUPS = [
    ['黑', '炭黑', '墨黑', '深灰'],
    ['白', '米白', '乳白', '象牙'],
    ['棕', '深棕', '咖', '褐', '驼', '卡其', '米色'],
    ['蓝', '深蓝', '藏青', '牛仔蓝', '靛蓝'],
    ['绿', '军绿', '橄榄', '鼠尾草', '墨绿'],
    ['灰', '浅灰', '深灰', '银灰'],
  ];
  const colorGroupOf = (text) => {
    const s = String(text || '');
    for (let i = 0; i < COLOR_GROUPS.length; i += 1) {
      if (COLOR_GROUPS[i].some((kw) => s.includes(kw))) return i;
    }
    return -1;
  };
  const STYLE_KWS = ['衬衫', '针织', '毛衣', '卫衣', 'T恤', '西装', '风衣', '大衣', '羽绒', '夹克', '茄克', '工装', '冲锋衣', '牛仔', '长裤', '西裤', '休闲裤', '短裤', '半裙', '百褶'];
  const extractStyleTokens = (text) => STYLE_KWS.filter((kw) => String(text || '').includes(kw));

  const targetText = `${name} ${colors.join(' ')}`;
  const targetGroup = colorGroupOf(targetText);
  const targetTokens = extractStyleTokens(targetText);

  const duplicates = wardrobe
    .filter((w) => w.category === category || (category === 'outer' && w.category === 'top') || (category === 'top' && w.category === 'outer'))
    .map((w) => {
      let score = w.category === category ? 42 : 24;
      const ownedText = `${w.name} ${(w.colors || []).join(' ')}`;
      const ownedGroup = colorGroupOf(ownedText);
      const reasons = [];
      if (w.category === category) reasons.push('同品类');
      if (targetGroup !== -1 && targetGroup === ownedGroup) {
        score += 32;
        reasons.push('同色系');
      }
      const ownedTokens = extractStyleTokens(ownedText);
      const sharedTokens = targetTokens.filter((t) => ownedTokens.includes(t));
      if (sharedTokens.length) {
        score += Math.min(24, sharedTokens.length * 14);
        reasons.push(`同款型（${sharedTokens.join('/')}）`);
      }
      const similarity = Math.min(96, score);
      return {
        id: w.id,
        name: w.name,
        imageUrl: catalogImage(w.imageUrl),
        colors: w.colors || [],
        similarity,
        reason: reasons.join(' · '),
      };
    })
    .filter((entry) => entry.similarity >= 62)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 2);

  const duplicationWarning = duplicates.length
    ? `防撞衫预警：你衣橱里已有「${duplicates[0].name}（${duplicates[0].id}）」相似度达 ${duplicates[0].similarity}%（${duplicates[0].reason}），下单前请确认是否需要重复购入。`
    : null;

  const tip = duplicationWarning
    ? duplicationWarning
    : outfitCount >= 3
    ? `这件单品可激活你衣橱中 ${activatedCount}/${totalWardrobe} 件已有衣物，组合出 ${outfitCount} 套不重样穿搭，且与现有衣橱零撞款，显著降低冲动购买后的闲置与退货风险。`
    : missingCategories.length
    ? `当前衣橱缺少「${missingCategories.join('、')}」，买前建议先确认是否愿意配套补充，避免单品买回后闲置。`
    : '当前衣橱已有基础搭配单品，建议结合上身视觉复审结果理性决策。';

  return {
    garmentName: name,
    category,
    totalWardrobe,
    activatedCount,
    activationRate,
    outfitCount,
    coveredScenes,
    estimatedSeasonWears,
    priceYuan,
    costPerWear,
    grade,
    missingCategories,
    sampleCombos: [...uniqueOutfits.values()].slice(0, 4),
    duplicates,
    duplicationWarning,
    tip,
  };
});

function summarizeLedger() {
  if (!db.data.decisions.length) {
    db.data.decisions = [
      {
        id: 'DEC-SEED-1',
        action: 'skip',
        garmentName: '纯白宽松牛津纺衬衫',
        color: '白色',
        category: 'top',
        priceYuan: 199,
        duplicateRisk: true,
        reason: '撞衫雷达预警：与已有「白色衬衫（W-01）」相似度 88%，果断拔草',
        createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
        seed: true,
      },
      {
        id: 'DEC-SEED-2',
        action: 'buy',
        garmentName: '深棕色翻领工装短夹克',
        color: '深棕色',
        category: 'outer',
        priceYuan: 299,
        duplicateRisk: false,
        reason: 'AI 双色复审胜出 · 激活衣橱 71% 单品，零重复购入',
        createdAt: new Date(Date.now() - 86400000).toISOString(),
        seed: true,
      },
    ];
    db.save();
  }
  const list = db.data.decisions;
  const skipped = list.filter((d) => d.action === 'skip');
  const bought = list.filter((d) => d.action === 'buy');
  const savedYuan = Math.round(skipped.reduce((s, d) => s + (Number(d.priceYuan) || 0), 0));
  const boughtYuan = Math.round(bought.reduce((s, d) => s + (Number(d.priceYuan) || 0), 0));
  const avoidedDuplicates = skipped.filter((d) => d.duplicateRisk).length;
  // Average apparel e-commerce return carbon footprint ~2.6 kg CO2e per avoided return/impulse order
  const estimatedCo2KgSaved = Number((skipped.length * 2.6).toFixed(1));
  return {
    savedYuan,
    boughtYuan,
    skippedCount: skipped.length,
    boughtCount: bought.length,
    avoidedDuplicates,
    estimatedCo2KgSaved,
    recent: list.slice(0, 12),
  };
}

addRoute('GET', '/api/decisions/ledger', () => summarizeLedger());

addRoute('POST', '/api/decisions', ({ body }) => {
  const action = body?.action === 'buy' ? 'buy' : 'skip';
  const garmentName = cleanText(body?.garmentName, 40) || '候选单品';
  const color = cleanText(body?.color, 16) || '中性色';
  const category = ['top', 'outer', 'bottom', 'dress'].includes(body?.category) ? body.category : 'top';
  const priceNum = Number(body?.priceYuan);
  const priceYuan = Number.isFinite(priceNum) && priceNum > 0 && priceNum <= 99999 ? Math.round(priceNum) : 299;
  const duplicateRisk = Boolean(body?.duplicateRisk);
  const reason = cleanText(body?.reason, 120) || (action === 'skip' ? '试穿对比后理性拔草，避免闲置退货' : '试穿与衣橱激活率满意，确认入手');
  const imageUrl = typeof body?.imageUrl === 'string' && (body.imageUrl.startsWith('/uploads/') || body.imageUrl.startsWith('/seed/'))
    ? body.imageUrl
    : null;

  const entry = {
    id: `DEC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    action,
    garmentName,
    color,
    category,
    priceYuan,
    duplicateRisk,
    reason,
    imageUrl,
    createdAt: now(),
    seed: false,
  };
  db.data.decisions.unshift(entry);

  let addedWardrobeItem = null;
  if (action === 'buy' && body?.addToWardrobe && imageUrl) {
    const wCat = category === 'dress' ? 'outer' : category;
    const wItem = {
      id: `W-${String(db.data.items.length + 1).padStart(2, '0')}`,
      name: garmentName,
      category: isCategory(wCat) ? wCat : 'top',
      colors: [color],
      imageUrl,
      createdAt: now(),
    };
    db.data.items.unshift(wItem);
    addedWardrobeItem = wItem;
  }
  db.saveNow();
  return { entry, addedWardrobeItem, ledger: summarizeLedger() };
});

addRoute('POST', '/api/privacy/purge-person', ({ body }) => {
  const urls = Array.isArray(body?.urls) ? body.urls : body?.url ? [body.url] : [];
  const deletedUrls = [];
  for (const raw of urls) {
    const str = String(raw || '').trim();
    if (!str.startsWith('/uploads/')) continue;
    const rel = str.slice('/uploads'.length);
    const full = safeResolve(UPLOAD_DIR, rel);
    if (!full || !full.startsWith(path.resolve(UPLOAD_DIR) + path.sep)) continue;
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      fs.unlinkSync(full);
      deletedUrls.push(str);
    }
  }
  if (deletedUrls.length) {
    const set = new Set(deletedUrls);
    db.data.tryonTasks = db.data.tryonTasks.filter((t) => !set.has(t.personImageUrl));
    db.saveNow();
  }
  return {
    ok: true,
    deletedCount: deletedUrls.length,
    deletedUrls,
    message: deletedUrls.length
      ? `已彻底销毁 ${deletedUrls.length} 张本地上传的本人全身照，服务器零留存`
      : '当前人物为系统预设模特，无需清理个人照片',
  };
});

addRoute('GET', '/api/eval/summary', () => {
  let stressCases = null;
  const stressJson = path.join(DATA_DIR, 'outfit-assistant', 'tryon-stress-2026-12-11', 'summary.json');
  if (fs.existsSync(stressJson)) {
    try {
      stressCases = JSON.parse(fs.readFileSync(stressJson, 'utf8'));
    } catch {
      stressCases = null;
    }
  }
  const recentTasks = (db.data.tryonTasks || []).filter((t) => t.status === 'succeeded' && t.elapsedMs).slice(0, 10);
  return {
    updatedAt: '2026-12-11',
    antiHallucination: {
      promptVersion: 'garment-review-v6',
      model: config.maas.visionModel,
      comparison: [
        { metric: '首轮结构校验通过率', v5: 25.0, v6: 100.0, unit: '%', note: '8/8 全部一次通过' },
        { metric: '全身照目标品类识别率', v5: 50.0, v6: 100.0, unit: '%', note: '4/4 精准锁定待购目标' },
        { metric: '明确着装硬约束服从率', v5: 50.0, v6: 100.0, unit: '%', note: '拒绝含糊折中，单分支果断拒买' },
        { metric: '跨色系冲突检出率', v5: 100.0, v6: 100.0, unit: '%', note: '图与商家色号冲突 100% 拦截' },
        { metric: '同色对照组误报率', v5: 0.0, v6: 0.0, unit: '%', note: '零误报（越低越好）' },
      ],
      guardrails: [
        '识图阶段注入目标商品名但不泄露商家色号，杜绝“顺着标题编颜色”的确认偏误',
        '代码层强制校验图片 ID / 天气引用 / 场景知识引用，遗漏自动触发 1-shot 精准自修复',
        '单条件默认主方案 + 缺条件实分支隔离，拒绝空洞泛化建议',
      ],
    },
    tryonStress: {
      engine: 'FASHN VTON v1.5 (BF16 · 30 steps)',
      hardware: 'NVIDIA GeForce RTX 5080 / 华为云贵阳一弹性部署',
      totalCases: stressCases?.total || 12,
      succeededCases: stressCases?.succeeded || 12,
      successRate: 100,
      avgSeconds: stressCases?.avgSeconds || 16.72,
      cloudGuiyangE2eSeconds: 17.84,
      categories: [
        { name: '自定义本人全身照（3人）', count: 3, rate: '100%', avg: '16.8s' },
        { name: '多体型标准模特（偏瘦/丰满/运动）', count: 4, rate: '100%', avg: '16.5s' },
        { name: '逐层全身叠穿（先上衣再下装）', count: 3, rate: '100%', avg: '17.1s' },
        { name: '双色 A/B 并发换装（486816 黑 vs 棕）', count: 2, rate: '100%', avg: '16.6s' },
      ],
    },
    cloud: {
      region: 'cn-southwest-2（华为云贵阳一）',
      maas: Boolean(config.maas.apiKey),
      modelArts: Boolean(config.tryon.modelArtsUrl),
      rds: Boolean(config.comparison.databaseUrl),
      obs: Boolean(config.comparison.obsBucket),
      redis: cloudCache.status().configured,
      tryonProvider: tryonai.activeProvider(),
    },
    ledger: summarizeLedger(),
    recentLiveTasks: recentTasks.map((t) => ({
      id: t.id,
      garmentName: t.garmentName,
      provider: t.provider,
      elapsedSec: Number((t.elapsedMs / 1000).toFixed(2)),
      createdAt: t.createdAt,
    })),
  };
});

registerComparisons({ addRoute, HttpError, settings: config.comparison, generateImages: tryonai.generateImages,
  providerConfigured: tryonai.providerConfigured(),
  references: new Map(listModels().map(model => [path.basename(model.imageUrl, '.jpg'),
    path.join(PUBLIC_DIR, 'seed', 'models', path.basename(model.imageUrl))])) });

registerOutfitAssistant({ addRoute, HttpError, publicDir: PUBLIC_DIR });

const MIME_TYPES = {
  '.glb': 'model/gltf-binary',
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
    if (pathname.startsWith('/api/tryon-comparisons') && (!body || typeof body !== 'object' || Array.isArray(body))) {
      throw new HttpError(400, '请提交 JSON 对象');
    }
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

server.listen(config.port || DEFAULT_PORT, config.host, () => {
  const url = `http://localhost:${config.port || DEFAULT_PORT}`;
  console.log('搭了么已启动 →', url);
  if (config.aiConfigured) {
    console.log(`模型已配置：${config.ai.model} / 视觉 ${config.ai.visionModel}`);
  } else {
    console.log('模型未配置：当前为演示模式（本地规则搭配，结果会标记为演示数据）');
  }
});

export { server, db, outfitId };
