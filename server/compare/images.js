import ObsClient from 'esdk-obs-nodejs';
import sharp from 'sharp';
import { Readable } from 'node:stream';

const formats = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export const imageLimit = 8 * 1024 * 1024;

export function decodeImage(dataUrl) {
  const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl || ''));
  if (!match) throw new Error('请上传 JPG、PNG 或 WebP 图片');
  const bytes = Buffer.from(match[1], 'base64');
  if (bytes.length > imageLimit) throw new Error('图片不能超过 8 MB');
  return bytes;
}

export async function inspectImage(bytes) {
  if (!bytes.length || bytes.length > imageLimit) throw new Error('图片大小不符合要求');
  const image = sharp(bytes, { limitInputPixels: 2048 * 2048 });
  const result = await image.metadata();
  if (!formats[result.format] || result.pages > 1 || Math.min(result.width, result.height) < 256 ||
      Math.max(result.width, result.height) > 2048) {
    throw new Error('请选择宽和高均为 256–2048 像素的单张 JPG、PNG 或 WebP 图片');
  }
  return { image, width: result.width, height: result.height, contentType: formats[result.format] };
}

export async function privateUpload(bytes) {
  const { image } = await inspectImage(bytes);
  return image.autoOrient().flatten({ background: '#fff' }).jpeg({ quality: 94 }).toBuffer();
}

export async function providerImage(bytes) {
  const { image, width, height } = await inspectImage(bytes);
  if (width * height >= 1024 ** 2) return null;
  const scale = Math.min(2048 / Math.max(width, height), Math.sqrt((1024 ** 2 + 8192) / (width * height)));
  return image.resize({ width: Math.round(width * scale) }).jpeg({ quality: 94 }).toBuffer();
}

export async function limitedBuffer(stream) {
  const parts = [];
  let size = 0;
  for await (const part of stream) {
    parts.push(Buffer.from(part));
    size += part.length;
    if (size > imageLimit) throw new Error('图片超过 8 MB');
  }
  return Buffer.concat(parts);
}

export function privateObs(settings) {
  const endpoint = new URL(settings.obsEndpoint);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.pathname !== '/' ||
      endpoint.search || endpoint.hash || !/^obs\.[a-z0-9-]+\.myhuaweicloud\.com$/.test(endpoint.hostname)) {
    throw new Error('请配置 HTTPS 华为云区域 OBS 终端节点');
  }
  const client = new ObsClient({ server: endpoint.origin, access_key_id: settings.obsAccessKey,
    secret_access_key: settings.obsSecretKey, security_token: settings.obsSecurityToken || undefined,
    ssl_verify: true, timeout: 15, max_retry_count: 1 });
  async function call(method, params) {
    const response = await client[method]({ Bucket: settings.obsBucket, ...params });
    if (!response?.CommonMsg || response.CommonMsg.Status >= 300) {
      throw new Error(`OBS ${method} 失败（${response?.CommonMsg?.Status || '无响应'}）`);
    }
    return response.InterfaceResult;
  }
  return {
    put: (key, bytes, type) => call('putObject', { Key: key, Body: Readable.from([bytes]),
      ContentLength: bytes.length, ContentType: type, ACL: 'private' }),
    async get(key) {
      const result = await call('getObject', { Key: key, SaveAsStream: true });
      return limitedBuffer(result.Content);
    },
    remove: (key) => call('deleteObject', { Key: key }),
  };
}
