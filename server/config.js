import { loadEnv } from './env.js';

loadEnv();

const baseUrl = String(process.env.MODEL_BASE_URL || '').trim().replace(/\/+$/, '');
const apiKey = String(process.env.MODEL_API_KEY || '').trim();
const model = String(process.env.MODEL_NAME || 'gpt-4o-mini').trim();
const visionModel = String(process.env.VISION_MODEL_NAME || model).trim();

export const config = {
  port: Number(process.env.PORT) || 3000,
  ai: {
    baseUrl,
    apiKey,
    model,
    visionModel,
  },
  aiConfigured: Boolean(baseUrl && apiKey),
  maxUploadBytes: 8 * 1024 * 1024,
  maxBodyBytes: 16 * 1024 * 1024,
};