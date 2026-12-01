import { api } from './api.js';

const LAST_CANDIDATE_KEY = 'daleme:lastCandidate';
const WEATHER_CITY_KEY = 'daleme:weatherCity';

function readPreference(key) {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}

export const state = {
  ready: false,
  loadError: '',
  wardrobe: [],
  candidates: [],
  favorites: [],
  cart: [],
  catalog: [],
  weatherCities: [],
  ai: { configured: false, model: '', visionModel: '' },
  demoMode: true,
  today: {
    occasion: '',
    note: '',
    excludedItemIds: [],
    result: null,
    variant: 0,
    weatherCity: readPreference(WEATHER_CITY_KEY),
  },
  tryon: {
    candidateId: readPreference(LAST_CANDIDATE_KEY),
    result: null,
  },
};

export function rememberWeatherCity(id) {
  state.today.weatherCity = id;
  try {
    if (id) localStorage.setItem(WEATHER_CITY_KEY, id);
    else localStorage.removeItem(WEATHER_CITY_KEY);
  } catch {
    /* The selection still applies to the current session. */
  }
}

export async function refresh() {
  const data = await api.bootstrap();
  state.wardrobe = Array.isArray(data.wardrobe) ? data.wardrobe : [];
  state.candidates = Array.isArray(data.candidates) ? data.candidates : [];
  state.favorites = Array.isArray(data.favorites) ? data.favorites : [];
  state.cart = Array.isArray(data.cart) ? data.cart : [];
  state.catalog = Array.isArray(data.catalog) ? data.catalog : [];
  state.weatherCities = Array.isArray(data.weatherCities) ? data.weatherCities : [];
  state.ai = data.ai || { configured: false, model: '', visionModel: '' };
  state.demoMode = Boolean(data.demoMode);
  state.ready = true;
}

export function rememberCandidate(id) {
  state.tryon.candidateId = id || '';
  try {
    if (id) localStorage.setItem(LAST_CANDIDATE_KEY, id);
    else localStorage.removeItem(LAST_CANDIDATE_KEY);
  } catch {
    /* 忽略存储异常 */
  }
}

export function findWardrobeItem(id) {
  return state.wardrobe.find((item) => item.id === id) || null;
}

export function findCandidate(id) {
  return state.candidates.find((item) => item.id === id) || null;
}
