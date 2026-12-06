import { loadEnv } from './env.js';

loadEnv();

const baseUrl = String(process.env.MODEL_BASE_URL || '').trim().replace(/\/+$/, '');
const apiKey = String(process.env.MODEL_API_KEY || '').trim();
const model = String(process.env.MODEL_NAME || 'gpt-4o-mini').trim();
const visionModel = String(process.env.VISION_MODEL_NAME || model).trim();

const publicBaseUrl = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');

export const config = {
  port: Number(process.env.PORT) || 3000,
  host: String(process.env.HOST || '').trim() || undefined,
  ai: {
    baseUrl,
    apiKey,
    model,
    visionModel,
  },
  aiConfigured: Boolean(baseUrl && apiKey),
  weatherApiKey: String(process.env.OPEN_METEO_API_KEY || '').trim(),
  tryon: {
    accessKeyId: String(process.env.AIDGE_ACCESS_KEY_ID || '').trim(),
    accessKeySecret: String(process.env.AIDGE_ACCESS_KEY_SECRET || '').trim(),
  },
  publicBaseUrl,
  comparison: {
    databaseUrl: String(process.env.TRYON_DATABASE_URL || '').trim(),
    databaseCa: String(process.env.TRYON_DATABASE_CA_FILE || '').trim(),
    databaseVerifyIp: process.env.TRYON_DATABASE_TLS_MODE === 'verify-ca',
    obsEndpoint: String(process.env.TRYON_OBS_ENDPOINT || '').trim(),
    obsBucket: String(process.env.TRYON_OBS_BUCKET || '').trim(),
    obsAccessKey: String(process.env.TRYON_OBS_ACCESS_KEY || '').trim(),
    obsSecretKey: String(process.env.TRYON_OBS_SECRET_KEY || '').trim(),
    obsSecurityToken: String(process.env.TRYON_OBS_SECURITY_TOKEN || '').trim(),
    providerOrigin: String(process.env.TRYON_PROVIDER_ORIGIN || '').trim(),
  },
  maxUploadBytes: 8 * 1024 * 1024,
  maxBodyBytes: 16 * 1024 * 1024,
};
