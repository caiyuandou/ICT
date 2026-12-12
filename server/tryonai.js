import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';
import { ROOT } from './env.js';

const aidgeHost = 'aidge.cn-beijing.aliyuncs.com';
const algorithm = 'ACS3-HMAC-SHA256';
const clothTypes = { top: 'tops', bottom: 'bottoms', outer: 'tops', dress: 'one-pieces', shoes: 'shoes' };
const categoryLabels = { top: '上装', bottom: '下装', outer: '外套', dress: '连衣裙/套装', shoes: '鞋子' };

export function activeProvider() {
  const forced = config.tryon.provider;
  if (forced && forced !== 'auto') return forced;
  if (config.tryon.modelArtsUrl) return 'huaweicloud-modelarts';
  if (config.maas?.apiKey) return 'huaweicloud-maas';
  if (config.tryon.accessKeyId && config.tryon.accessKeySecret) return 'aidge';
  return 'unconfigured';
}

export function providerConfigured() {
  const provider = activeProvider();
  if (provider === 'huaweicloud-modelarts') return Boolean(config.tryon.modelArtsUrl);
  if (provider === 'huaweicloud-maas') return Boolean(config.maas?.apiKey);
  if (provider === 'aidge') return Boolean(config.tryon.accessKeyId && config.tryon.accessKeySecret);
  return false;
}

export function missingConfig() {
  const provider = activeProvider();
  if (provider === 'huaweicloud-modelarts') {
    return [!config.tryon.modelArtsUrl && 'MODELARTS_TRYON_URL'].filter(Boolean);
  }
  if (provider === 'huaweicloud-maas') {
    return [!config.maas?.apiKey && 'MAAS_API_KEY'].filter(Boolean);
  }
  if (provider === 'aidge') {
    return [
      !config.tryon.accessKeyId && 'AIDGE_ACCESS_KEY_ID',
      !config.tryon.accessKeySecret && 'AIDGE_ACCESS_KEY_SECRET',
      !config.publicBaseUrl && 'PUBLIC_BASE_URL',
    ].filter(Boolean);
  }
  return ['MAAS_API_KEY（或 MODELARTS_TRYON_URL）'];
}

function encode(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function mimeFromExt(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

async function resolveAsDataUrl(urlOrPath) {
  const value = String(urlOrPath || '').trim();
  if (value.startsWith('data:image/')) return value;
  if (/^https?:\/\//i.test(value)) {
    const res = await fetch(value, { signal: AbortSignal.timeout(25000), redirect: 'error' });
    if (!res.ok) throw new Error(`读取试穿输入图失败（${res.status}）`);
    const contentType = res.headers.get('content-type')?.split(';')[0].trim() || 'image/jpeg';
    const bytes = Buffer.from(await res.arrayBuffer());
    return `data:${contentType};base64,${bytes.toString('base64')}`;
  }
  if (value.startsWith('/uploads/') || value.startsWith('/seed/')) {
    const baseDir = value.startsWith('/uploads/') ? path.join(ROOT, 'uploads') : path.join(ROOT, 'public');
    const rel = value.startsWith('/uploads/') ? value.slice('/uploads'.length) : value;
    const full = path.resolve(baseDir, '.' + rel);
    if (!full.startsWith(path.resolve(baseDir) + path.sep)) throw new Error('无效的本地图片路径');
    const bytes = await readFile(full);
    return `data:${mimeFromExt(full)};base64,${bytes.toString('base64')}`;
  }
  throw new Error('不支持的试穿图片地址格式');
}

async function generateWithMaas({ personImageUrl, garmentImageUrl, garmentCategory, garmentName }) {
  const [personDataUrl, garmentDataUrl] = await Promise.all([
    resolveAsDataUrl(personImageUrl),
    resolveAsDataUrl(garmentImageUrl),
  ]);
  const label = categoryLabels[garmentCategory] || '服装';
  const prompt = [
    `将第二张图中的${garmentName || label}自然穿在第一张图的人物身上，保持人物面部、身材比例、姿势、全身取景和背景完全不变。`,
    '严格还原第二张服装图的真实颜色、领型、门襟、口袋、版型与面料质感，不要改变衣物的颜色或随意增加无关配饰。',
  ].join('');
  const response = await fetch(config.maas.imageEditUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.maas.apiKey}`,
    },
    body: JSON.stringify({
      model: config.maas.imageEditModel,
      prompt,
      image: [personDataUrl, garmentDataUrl],
      size: '512x1024',
      response_format: 'b64_json',
    }),
    signal: AbortSignal.timeout(120000),
  });
  const data = await response.json().catch(() => ({}));
  const requestId = response.headers.get('x-request-id') || data.id || randomUUID();
  if (!response.ok) {
    const code = data?.error?.code || response.status;
    const error = new Error(`华为云 MaaS 试穿失败（${code}）`);
    error.providerCode = String(code);
    error.requestId = requestId;
    throw error;
  }
  const first = data?.data?.[0] || data?.output?.choices?.[0];
  if (first?.b64_json) {
    const imageBuffer = Buffer.from(first.b64_json, 'base64');
    return {
      provider: 'huaweicloud-maas',
      requestId,
      imageBuffer,
      imageUrl: `data:image/png;base64,${first.b64_json}`,
    };
  }
  const url = first?.url;
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    return { provider: 'huaweicloud-maas', requestId, imageUrl: url };
  }
  throw new Error('华为云 MaaS 未返回试穿结果图片');
}

async function generateWithModelArts({ personImageUrl, garmentImageUrl, garmentCategory, garmentPhotoType = 'auto', seed }) {
  const [personDataUrl, garmentDataUrl] = await Promise.all([
    resolveAsDataUrl(personImageUrl),
    resolveAsDataUrl(garmentImageUrl),
  ]);
  const headers = { 'Content-Type': 'application/json' };
  if (config.tryon.modelArtsToken) {
    headers['X-Auth-Token'] = config.tryon.modelArtsToken;
    headers.Authorization = `Bearer ${config.tryon.modelArtsToken}`;
  }
  const response = await fetch(config.tryon.modelArtsUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      person_image: personDataUrl,
      garment_image: garmentDataUrl,
      category: clothTypes[garmentCategory] || 'tops',
      garment_photo_type: garmentPhotoType || 'auto',
      ...(seed !== undefined ? { seed } : {}),
    }),
    signal: AbortSignal.timeout(180000),
  });
  const data = await response.json().catch(() => ({}));
  const requestId = response.headers.get('x-request-id') || data.request_id || randomUUID();
  if (!response.ok) {
    const code = data?.error_code || response.status;
    const error = new Error(`试穿推理失败（${code}）：${data?.error || '请检查模型服务'}`);
    error.providerCode = String(code);
    error.requestId = requestId;
    throw error;
  }
  const base64 = data.image_base64 || data.b64_json;
  if (typeof base64 === 'string' && base64.length > 0) {
    const pure = base64.replace(/^data:image\/[a-z]+;base64,/i, '');
    return {
      provider: 'huaweicloud-modelarts',
      model: data.model || 'fashn-vton-1.5',
      elapsedSeconds: data.elapsed_seconds ?? null,
      requestId,
      imageBuffer: Buffer.from(pure, 'base64'),
      imageUrl: `data:image/png;base64,${pure}`,
    };
  }
  const url = data.image_url || data.url;
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    return { provider: 'huaweicloud-modelarts', requestId, imageUrl: url };
  }
  throw new Error('ModelArts 试穿服务未返回试穿图片');
}

async function generateWithAidge({ personImageUrl, garmentImageUrl, garmentCategory }) {
  const params = {
    ModelImageUrl: personImageUrl,
    ClothImageUrl: garmentImageUrl,
    ClothType: clothTypes[garmentCategory],
    TryonType: 'singletryon',
    Mode: 'lite',
    Resolution: '1K',
  };
  // Aidge OpenAPI uses POST with RPC parameters in the query and an empty body.
  const query = Object.keys(params).sort().map((key) => key + '=' + encode(params[key])).join('&');
  const payloadHash = sha256('');
  const headers = {
    host: aidgeHost,
    'x-acs-action': 'AiTryOn',
    'x-acs-version': '2026-04-28',
    'x-acs-date': new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    'x-acs-signature-nonce': randomUUID(),
    'x-acs-content-sha256': payloadHash,
  };
  const keys = Object.keys(headers).sort();
  const signedHeaders = keys.join(';');
  const canonicalHeaders = keys.map((key) => key + ':' + headers[key] + '\n').join('');
  const canonical = ['POST', '/', query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const signature = createHmac('sha256', config.tryon.accessKeySecret)
    .update(algorithm + '\n' + sha256(canonical)).digest('hex');
  headers.authorization = `${algorithm} Credential=${config.tryon.accessKeyId},SignedHeaders=${signedHeaders},Signature=${signature}`;

  const response = await fetch(`https://${aidgeHost}/?${query}`, {
    method: 'POST', headers, signal: AbortSignal.timeout(180000), redirect: 'error',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.Success !== true) {
    const code = data.Code || response.status;
    const request = data.RequestId ? '，请求号 ' + data.RequestId : '';
    const error = new Error(`Aidge 试穿失败（${code}${request}）`);
    error.providerCode = code;
    error.requestId = data.RequestId;
    throw error;
  }
  const url = data.Data?.ImageUrl;
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error('Aidge 未返回试穿图片地址');
  return { provider: 'aidge', imageUrl: url, requestId: data.RequestId };
}

function hasAidgeFallback() {
  return Boolean(config.tryon.accessKeyId && config.tryon.accessKeySecret && config.publicBaseUrl);
}

function toPublicImageUrl(urlOrPath) {
  const value = String(urlOrPath || '').trim();
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith('/')) return config.publicBaseUrl + value;
  return value;
}

export async function generate({ personImageUrl, garmentImageUrl, garmentCategory, garmentName, garmentPhotoType, seed }) {
  const { imageUrl } = await generateImages({
    personImageUrl,
    garmentImageUrl,
    garmentCategory,
    garmentName,
    garmentPhotoType,
    seed,
  });
  return imageUrl;
}

export async function generateImages({ personImageUrl, garmentImageUrl, garmentCategory, garmentName, garmentPhotoType, seed }) {
  const provider = activeProvider();
  if (provider === 'huaweicloud-modelarts') {
    try {
      return await generateWithModelArts({
        personImageUrl, garmentImageUrl, garmentCategory, garmentName, garmentPhotoType, seed,
      });
    } catch (err) {
      const canFallback = config.tryon.provider === 'auto' && hasAidgeFallback();
      if (!canFallback) throw err;
      return generateWithAidge({
        personImageUrl: toPublicImageUrl(personImageUrl),
        garmentImageUrl: toPublicImageUrl(garmentImageUrl),
        garmentCategory,
      });
    }
  }
  if (provider === 'huaweicloud-maas') {
    if (hasAidgeFallback() && config.tryon.provider === 'auto') {
      try {
        return await generateWithMaas({ personImageUrl, garmentImageUrl, garmentCategory, garmentName });
      } catch {
        return generateWithAidge({
          personImageUrl: toPublicImageUrl(personImageUrl),
          garmentImageUrl: toPublicImageUrl(garmentImageUrl),
          garmentCategory,
        });
      }
    }
    return generateWithMaas({ personImageUrl, garmentImageUrl, garmentCategory, garmentName });
  }
  if (provider === 'aidge') {
    return generateWithAidge({
      personImageUrl: toPublicImageUrl(personImageUrl),
      garmentImageUrl: toPublicImageUrl(garmentImageUrl),
      garmentCategory,
    });
  }
  throw new Error('未配置虚拟试穿服务（请配置 MAAS_API_KEY 或 MODELARTS_TRYON_URL）');
}
