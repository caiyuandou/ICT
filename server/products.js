const CATEGORY_LABEL = { top: '上装', bottom: '下装', outer: '外套', shoes: '鞋子' };

const NEUTRAL = new Set(['黑', '白', '灰', '米', '卡其', '棕', '藏青']);

const COMPLEMENT = {
  top: ['bottom', 'outer', 'shoes'],
  bottom: ['top', 'outer', 'shoes'],
  outer: ['top', 'bottom', 'shoes'],
  shoes: ['top', 'bottom', 'outer'],
};

function colorKey(color) {
  return String(color || '').replace(/色$/, '').trim();
}

function fnv1a(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function scoreProduct(anchor, product, variant = 0) {
  let score = 0;
  const anchorColors = new Set((anchor?.colors || []).map(colorKey));
  const productColors = (product.colors || []).map(colorKey);

  if (anchor?.category) {
    if (anchor.category === product.category) {
      score += 0.6;
    } else if ((COMPLEMENT[anchor.category] || []).includes(product.category)) {
      score += 2.4;
    }
  } else {
    score += 1;
  }

  if (productColors.some((color) => anchorColors.has(color))) score += 3;
  else if (productColors.some((color) => NEUTRAL.has(color))) score += 1.2;

  if (productColors.length && productColors.every((color) => NEUTRAL.has(color))) score += 0.6;
  if (product.category === 'shoes') score -= 0.3;

  const seed = `${anchor?.id || anchor?.category || 'any'}|${product.id}|${variant}`;
  score += (fnv1a(seed) % 100) / 500;
  return score;
}

export function buildReason(anchor, product) {
  const label = CATEGORY_LABEL[product.category] || '单品';
  if (!anchor?.category) return `${label}，百搭好入手。`;
  const anchorName = anchor.name || CATEGORY_LABEL[anchor.category] || '这件';
  if (anchor.category === product.category) {
    return `和「${anchorName}」同类，可以替换着穿。`;
  }
  const anchorColors = new Set((anchor.colors || []).map(colorKey));
  if ((product.colors || []).some((color) => anchorColors.has(colorKey(color)))) {
    return `和「${anchorName}」同色系，搭起来更整。`;
  }
  return `${label}正好补上「${anchorName}」缺的那一块，配色也不打架。`;
}

export function recommendProducts({
  products = [],
  anchor = null,
  excludeIds = [],
  limit = 6,
  variant = 0,
}) {
  const excluded = new Set(excludeIds);
  const scored = products
    .filter(
      (product) =>
        product && product.id && !excluded.has(product.id) && (!anchor?.id || product.id !== anchor.id)
    )
    .map((product) => ({ product, score: scoreProduct(anchor, product, variant) }))
    .sort(
      (a, b) => b.score - a.score || String(a.product.id).localeCompare(String(b.product.id))
    );

  return scored.slice(0, Math.max(1, Math.min(20, limit))).map(({ product }) => ({
    ...product,
    reason: buildReason(anchor, product),
  }));
}
export function matchProduct({ products = [], category = '', colors = [], name = '' }) {
  const targetColors = new Set((colors || []).map(colorKey));
  const nameText = String(name || '').trim();
  let best = null;
  let bestScore = 0;

  for (const product of products) {
    if (!product || !product.id) continue;
    let score = 0;
    if (category) {
      if (product.category === category) score += 3;
      else score -= 1.5;
    }
    const shared = (product.colors || []).filter((color) => targetColors.has(colorKey(color))).length;
    score += shared * 2;
    if (nameText) {
      const productName = String(product.name || '');
      if (productName && (productName.includes(nameText) || nameText.includes(productName))) {
        score += 2;
      } else {
        const tokens = nameText.split(/[\s/·]+/).filter((token) => token.length >= 2);
        const hits = tokens.filter((token) => productName.includes(token)).length;
        score += Math.min(2, hits);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = product;
    }
  }

  if (!best || bestScore < 3) return null;
  return { ...best, matchScore: bestScore };
}