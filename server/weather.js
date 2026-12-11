import { catalogItemForImage } from './catalog.js';
import { config } from './config.js';
import { createCacheLayer } from './redis.js';

const weatherCache = createCacheLayer({
  redisUrl: config.redis?.url,
  keyPrefix: config.redis?.keyPrefix,
});

// The provider receives the same public city coordinates for every forecast request.
const cityCenters = [
  ['beijing', '北京', 39.90, 116.41], ['shanghai', '上海', 31.23, 121.47],
  ['guangzhou', '广州', 23.13, 113.26], ['shenzhen', '深圳', 22.54, 114.06],
  ['hangzhou', '杭州', 30.27, 120.16], ['nanjing', '南京', 32.06, 118.80],
  ['chengdu', '成都', 30.57, 104.07], ['chongqing', '重庆', 29.56, 106.55],
  ['wuhan', '武汉', 30.59, 114.31], ['xian', '西安', 34.34, 108.94],
  ['changsha', '长沙', 28.23, 112.94], ['xiamen', '厦门', 24.48, 118.09],
  ['kunming', '昆明', 25.04, 102.71], ['harbin', '哈尔滨', 45.80, 126.53],
  ['hongkong', '香港', 22.32, 114.17], ['tianjin', '天津', 39.08, 117.20],
];

export const weatherCities = cityCenters.map(([id, name]) => ({ id, name }));
const timezone = 'Asia/Shanghai';
const forecastDay = new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
let cachedForecast = null;

function describeCode(code) {
  if (code === 0) return '晴';
  if ([1, 2].includes(code)) return '多云';
  if (code === 3) return '阴';
  if ([45, 48].includes(code)) return '雾';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return '雪';
  if (code >= 95) return '雷阵雨';
  if (code >= 51) return '雨';
  return '天气概况';
}

function outfitAdvice({ min, max, apparent, precipitation, code, wind }) {
  const cold = Math.min(apparent, min + 3);
  const wet = precipitation >= 50 || code >= 51;
  let advice = '长袖上装配长裤，带一件薄外套方便增减。';
  if (cold <= 5) advice = '用保暖内搭叠穿厚外套，搭长裤和包脚鞋。';
  else if (cold <= 13) advice = '穿长袖或针织衫，叠一件外套，早晚出门更合适。';
  else if (max >= 27 && cold >= 19) advice = '选棉、亚麻等轻薄透气的衣服，搭薄裤或短裤。';
  else if (max - min >= 8) advice = '早晚偏凉，穿能脱换的薄外套和轻便内搭。';
  if (wet) advice += '有降水机会，带伞或防水外套，选包脚鞋。';
  else if (wind >= 28) advice += '风比较大，外层适合选防风面料。';
  return advice;
}

function normalizeForecast(data) {
  const current = data?.current || {};
  const daily = data?.daily || {};
  const weather = {
    at: current.time,
    date: daily.time?.[0],
    temperature: current.temperature_2m,
    apparent: current.apparent_temperature,
    code: current.weather_code,
    wind: current.wind_speed_10m,
    min: daily.temperature_2m_min?.[0],
    max: daily.temperature_2m_max?.[0],
    precipitation: daily.precipitation_probability_max?.[0] ?? null,
  };
  const readings = [weather.temperature, weather.apparent, weather.code, weather.wind, weather.min, weather.max];
  if (!weather.date || !readings.every(Number.isFinite)) return null;
  return { ...weather, condition: describeCode(weather.code), advice: outfitAdvice(weather) };
}

async function loadForecasts() {
  const url = new URL(config.weatherApiKey
    ? 'https://customer-api.open-meteo.com/v1/forecast'
    : 'https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: cityCenters.map((city) => city[2]).join(','),
    longitude: cityCenters.map((city) => city[3]).join(','),
    timezone,
    forecast_days: 1,
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m',
    daily: 'temperature_2m_min,temperature_2m_max,precipitation_probability_max',
  });
  if (config.weatherApiKey) url.searchParams.set('apikey', config.weatherApiKey);
  const response = await fetch(url, { signal: AbortSignal.timeout(6500) });
  if (!response.ok) throw new Error('天气服务暂时不可用');
  const data = await response.json();
  if (!Array.isArray(data) || data.length !== cityCenters.length) throw new Error('天气数据不完整');
  const forecasts = Object.fromEntries(weatherCities.flatMap(({ id }, index) => {
    const weather = normalizeForecast(data[index]);
    return weather ? [[id, weather]] : [];
  }));
  if (!Object.keys(forecasts).length) throw new Error('天气数据不完整');
  return forecasts;
}

export function getForecasts() {
  const now = Date.now();
  const day = forecastDay.format(now);
  if (cachedForecast?.day === day && cachedForecast.expiresAt > now) return cachedForecast.promise;
  const cacheKey = `weather:forecasts:${day}`;
  const entry = { day, expiresAt: now + 15 * 60_000, promise: null };
  entry.promise = (async () => {
    const shared = await weatherCache.getJson(cacheKey);
    if (shared && typeof shared === 'object' && Object.keys(shared).length) return shared;
    const fresh = await loadForecasts();
    await weatherCache.setJson(cacheKey, fresh, 15 * 60);
    return fresh;
  })().catch((err) => {
    entry.expiresAt = Date.now() + 30_000;
    throw err;
  });
  cachedForecast = entry;
  return entry.promise;
}

export async function weatherForCity(cityId, forecasts = getForecasts) {
  if (!cityId) return { status: 'skipped' };
  const city = weatherCities.find(entry => entry.id === cityId);
  if (!city) throw new Error('请选择支持的城市 ID');
  try {
    const data = (await forecasts())[city.id];
    if (data) return { status: 'available', city, data };
  } catch { /* A weather outage must not block an outfit recommendation. */ }
  return { status: 'unavailable', city };
}

function warmthOf(item) {
  const preset = catalogItemForImage(item.imageUrl);
  if (preset) return preset.warmth;
  if (/羽绒|加绒|羊毛|厚大衣/.test(item.name)) return 4;
  if (/针织|毛衣|卫衣|靴/.test(item.name)) return 3;
  if (/短袖|短裤|凉鞋|亚麻/.test(item.name)) return 0;
  return ['outer', 'bottom'].includes(item.category) ? 2 : 1;
}

export function weatherFitScore(items, weather) {
  if (!weather) return 0;
  const cold = Math.min(weather.apparent, weather.min + 3);
  const heat = weather.max >= 27 && cold >= 19;
  const wet = weather.precipitation >= 50 || weather.code >= 51;
  const outer = items.find((item) => item.category === 'outer');
  let score = outer && cold <= 13 ? 3 : 0;
  for (const item of items) {
    const warmth = warmthOf(item);
    if (cold <= 13) score += warmth * (cold <= 5 ? 1.5 : 0.85);
    if (heat) score -= warmth * 2 + (item.category === 'outer' ? 3 : 0);
    if (wet && (catalogItemForImage(item.imageUrl)?.weatherproof || /防水|雨靴|冲锋衣/.test(item.name))) score += 4;
    if (wet && /凉鞋|麂皮/.test(item.name)) score -= 4;
  }
  if (outer && cold > 13 && weather.max - weather.min >= 8 && warmthOf(outer) <= 2) score += 2;
  return score;
}
