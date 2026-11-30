import { api } from './api.js';

const LAST_CANDIDATE_KEY = 'daleme:lastCandidate';

export const state = {
  ready: false,
  loadError: '',
  wardrobe: [],
  candidates: [],
  favorites: [],
  cart: [],
  ai: { configured: false, model: '', visionModel: '' },
  demoMode: true,
  today: {
    occasion: '',
    note: '',
    excludedItemIds: [],
    result: null,
    variant: 0,
  },
  tryon: {
    candidateId: localStorage.getItem(LAST_CANDIDATE_KEY) || '',
    result: null,
  },
};

export async function refresh() {
  const data = await api.bootstrap();
  state.wardrobe = Array.isArray(data.wardrobe) ? data.wardrobe : [];
  state.candidates = Array.isArray(data.candidates) ? data.candidates : [];
  state.favorites = Array.isArray(data.favorites) ? data.favorites : [];
  state.cart = Array.isArray(data.cart) ? data.cart : [];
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