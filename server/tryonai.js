import { createHash, createHmac, randomUUID } from 'node:crypto';
import { config } from './config.js';

const host = 'aidge.cn-beijing.aliyuncs.com';
const algorithm = 'ACS3-HMAC-SHA256';
const clothTypes = { top: 'tops', bottom: 'bottoms', outer: 'outerwear', shoes: 'shoes' };

export function missingConfig() {
  return [
    !config.tryon.accessKeyId && 'AIDGE_ACCESS_KEY_ID',
    !config.tryon.accessKeySecret && 'AIDGE_ACCESS_KEY_SECRET',
    !config.publicBaseUrl && 'PUBLIC_BASE_URL',
  ].filter(Boolean);
}

function encode(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export async function generate({ personImageUrl, garmentImageUrl, garmentCategory }) {
  const { imageUrl } = await generateImages({
    personImageUrl: config.publicBaseUrl + personImageUrl,
    garmentImageUrl: config.publicBaseUrl + garmentImageUrl,
    garmentCategory,
  });
  return imageUrl;
}

export async function generateImages({ personImageUrl, garmentImageUrl, garmentCategory }) {
  const params = {
    ModelImageUrl: personImageUrl,
    ClothImageUrl: garmentImageUrl,
    ClothType: clothTypes[garmentCategory],
    TryonType: 'singletryon',
    Mode: 'lite',
    Resolution: '1K',
  };
  // Aidge OpenAPI uses POST with RPC parameters in the query and an empty body.
  const query = Object.keys(params).sort().map(key => key + '=' + encode(params[key])).join('&');
  const payloadHash = sha256('');
  const headers = {
    host,
    'x-acs-action': 'AiTryOn',
    'x-acs-version': '2026-04-28',
    'x-acs-date': new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    'x-acs-signature-nonce': randomUUID(),
    'x-acs-content-sha256': payloadHash,
  };
  const keys = Object.keys(headers).sort();
  const signedHeaders = keys.join(';');
  const canonicalHeaders = keys.map(key => key + ':' + headers[key] + '\n').join('');
  const canonical = ['POST', '/', query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const signature = createHmac('sha256', config.tryon.accessKeySecret)
    .update(algorithm + '\n' + sha256(canonical)).digest('hex');
  headers.authorization = `${algorithm} Credential=${config.tryon.accessKeyId},SignedHeaders=${signedHeaders},Signature=${signature}`;

  const response = await fetch(`https://${host}/?${query}`, {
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
  return { imageUrl: url, requestId: data.RequestId };
}
