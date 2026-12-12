async function request(path, options = {}) {
  const init = { method: options.method || 'GET', headers: {} };
  if (options.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error('连不上服务器，请确认服务已启动');
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: '服务器返回了无法解析的内容' };
    }
  }
  if (!res.ok) {
    throw new Error(data?.error || `请求失败（${res.status}）`);
  }
  return data;
}

export const api = {
  bootstrap: () => request('/api/bootstrap'),
  weather: () => request('/api/weather'),
  cinema: () => request('/api/cinema'),
  createCinemaRender: (payload) => request('/api/cinema/renders', { method: 'POST', body: payload }),
  getCinemaRender: (id) => request('/api/cinema/renders/' + encodeURIComponent(id)),
  uploadImage: (dataUrl) => request('/api/uploads', { method: 'POST', body: { dataUrl } }),
  uploadFromUrl: (url) => request('/api/uploads/from-url', { method: 'POST', body: { url } }),
  recognize: (imageUrl, palette) =>
    request('/api/recognize', { method: 'POST', body: { imageUrl, palette } }),
  matchProduct: (payload) => request('/api/products/match', { method: 'POST', body: payload }),
  saveItem: (payload) => request('/api/wardrobe', { method: 'POST', body: payload }),
  deleteItem: (id) => request(`/api/wardrobe/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  todayOutfits: (payload) => request('/api/outfits/today', { method: 'POST', body: payload }),
  createTryon: (payload) => request('/api/tryon', { method: 'POST', body: payload }),
  getTryon: (id) => request(`/api/tryon/${encodeURIComponent(id)}`),
  tryonFeedback: (id, payload) =>
    request(`/api/tryon/${encodeURIComponent(id)}/feedback`, { method: 'POST', body: payload }),
  purchase: (id) => request(`/api/tryon/${encodeURIComponent(id)}/purchase`, { method: 'POST' }),
  deleteCandidate: (id) => request(`/api/candidates/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  addFavorite: (payload) => request('/api/favorites', { method: 'POST', body: payload }),
  deleteFavorite: (id) =>
    request(`/api/favorites/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  recommendProducts: (payload) =>
    request('/api/products/recommend', { method: 'POST', body: payload }),
  getCart: () => request('/api/cart'),
  addCart: (payload) => request('/api/cart', { method: 'POST', body: payload }),
  updateCart: (id, payload) =>
    request(`/api/cart/${encodeURIComponent(id)}`, { method: 'PATCH', body: payload }),
  removeCart: (id) => request(`/api/cart/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  checkout: () => request('/api/cart/checkout', { method: 'POST' }),
  getProfile: () => request('/api/profile'),
  matchProfile: (body) => request('/api/profile/match', { method: 'POST', body }),
  saveProfile: (payload) => request('/api/profile', { method: 'POST', body: payload }),
  createVirtualTryon: (payload) =>
    request('/api/virtual-tryon', { method: 'POST', body: payload }),
  getVirtualTryon: (id) => request(`/api/virtual-tryon/${encodeURIComponent(id)}`),
  listComparisons: () => request('/api/tryon-comparisons'),
  getComparison: (id) => request(`/api/tryon-comparisons/${encodeURIComponent(id)}`),
  createComparison: (body) => request('/api/tryon-comparisons', { method: 'POST', body }),
  addComparisonColor: (id, body) => request(`/api/tryon-comparisons/${encodeURIComponent(id)}/colors`, { method: 'POST', body }),
  retryComparisonColor: (id, color) => request(`/api/tryon-comparisons/${encodeURIComponent(id)}/colors/${encodeURIComponent(color)}/retry`, { method: 'POST' }),
  uploadComparisonImage: (body) => request('/api/tryon-comparisons/assets', { method: 'POST', body }),
  deleteComparisonImage: (id) => request(`/api/tryon-comparisons/assets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  assistantStatus: () => request('/api/outfit-assistant/status'),
  outfitReview: (body) => request('/api/outfit-reviews', { method: 'POST', body }),
  outfitChat: (body) => request('/api/outfit-chat', { method: 'POST', body }),
  outfitDayPlan: (body) => request('/api/outfit-chat/day-plan', { method: 'POST', body }),
  shoppingInsights: (body) => request('/api/shopping-insights', { method: 'POST', body }),
  tryonCritic: (body) => request('/api/tryon-critic', { method: 'POST', body }),
  wardrobeActivation: (body) => request('/api/wardrobe/activation', { method: 'POST', body }),
  parseSizeChart: (body) => request('/api/size-chart/parse', { method: 'POST', body }),
  analyzeGarment: (body) => request('/api/garment/analyze', { method: 'POST', body }),
  getDecisionLedger: () => request('/api/decisions/ledger'),
  recordDecision: (body) => request('/api/decisions', { method: 'POST', body }),
  purgePersonPhotos: (body) => request('/api/privacy/purge-person', { method: 'POST', body }),
  evalSummary: () => request('/api/eval/summary'),
};
