import { loadEnv } from './env.js';

loadEnv();

const maasApiKey = String(process.env.MAAS_API_KEY || '').trim();
const maasVersion = String(process.env.MAAS_API_VERSION || 'v2').trim() || 'v2';
const maasVisionModel = String(process.env.MAAS_VISION_MODEL || 'deepseek-v4.1-flash-1017').trim();
const maasTextModel = String(process.env.MAAS_TEXT_MODEL || '').trim();

const explicitBaseUrl = String(process.env.MODEL_BASE_URL || '').trim().replace(/\/+$/, '');
const explicitApiKey = String(process.env.MODEL_API_KEY || '').trim();
const useMaasFallback = Boolean(!explicitApiKey && maasApiKey);

const baseUrl = useMaasFallback ? `https://api.modelarts-maas.com/${maasVersion}` : explicitBaseUrl;
const apiKey = useMaasFallback ? maasApiKey : explicitApiKey;
const model = useMaasFallback
  ? (maasTextModel || maasVisionModel)
  : String(process.env.MODEL_NAME || 'gpt-4o-mini').trim();
const visionModel = useMaasFallback
  ? maasVisionModel
  : String(process.env.VISION_MODEL_NAME || model).trim();

const publicBaseUrl = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
const redisUrl = String(process.env.REDIS_URL || process.env.DCS_REDIS_URL || '').trim();
const redisKeyPrefix = String(process.env.REDIS_KEY_PREFIX || 'daleme:').trim() || 'daleme:';

export const config = {
  port: Number(process.env.PORT) || 3000,
  host: String(process.env.HOST || '').trim() || undefined,
  ai: {
    baseUrl,
    apiKey,
    model,
    visionModel,
    provider: useMaasFallback ? 'huaweicloud-maas' : (explicitApiKey ? 'openai-compatible' : 'demo'),
  },
  aiConfigured: Boolean(baseUrl && apiKey),
  maas: {
    apiKey: maasApiKey,
    version: maasVersion,
    visionModel: maasVisionModel,
    textModel: maasTextModel,
    imageEditModel: String(process.env.MAAS_IMAGE_EDIT_MODEL || 'qwen-image-edit-2509').trim(),
    imageEditUrl: String(process.env.MAAS_IMAGE_EDIT_URL || 'https://api.modelarts-maas.com/v1/images/edits').trim(),
  },
  redis: {
    url: redisUrl,
    keyPrefix: redisKeyPrefix,
  },
  weatherApiKey: String(process.env.OPEN_METEO_API_KEY || '').trim(),
  tryon: {
    provider: String(process.env.TRYON_PROVIDER || 'auto').trim().toLowerCase(),
    modelArtsUrl: String(process.env.MODELARTS_TRYON_URL || '').trim(),
    modelArtsToken: String(process.env.MODELARTS_TRYON_TOKEN || '').trim(),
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
