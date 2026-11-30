import { loadEnv } from './env.js';

loadEnv();

const baseUrl = String(process.env.MODEL_BASE_URL || '').trim().replace(/\/+$/, '');
const apiKey = String(process.env.MODEL_API_KEY || '').trim();
const model = String(process.env.MODEL_NAME || 'gpt-4o-mini').trim();
const visionModel = String(process.env.VISION_MODEL_NAME || model).trim();

const tryonApiKey = String(process.env.TRYON_API_KEY || '').trim();
const tryonBaseUrl = String(
  process.env.TRYON_BASE_URL ||
    'https://dashscope.aliyuncs.com/api/v1/services/aigc/image2image/image-synthesis'
)
  .trim()
  .replace(/\/+$/, '');
const tryonModel = String(process.env.TRYON_MODEL || 'aitryon').trim();
const publicBaseUrl = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');

export const config = {
  port: Number(process.env.PORT) || 3000,
  ai: {
    baseUrl,
    apiKey,
    model,
    visionModel,
  },
  aiConfigured: Boolean(baseUrl && apiKey),
  tryon: {
    baseUrl: tryonBaseUrl,
    apiKey: tryonApiKey,
    model: tryonModel,
  },
  tryonConfigured: Boolean(tryonApiKey && publicBaseUrl),
  publicBaseUrl,
  maxUploadBytes: 8 * 1024 * 1024,
  maxBodyBytes: 16 * 1024 * 1024,
};