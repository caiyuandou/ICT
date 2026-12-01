import { weatherFitScore } from './weather.js';

const CATEGORY_LABEL = { top: '上装', bottom: '下装', outer: '外套', shoes: '鞋子' };
const VALID_CATEGORIES = new Set(Object.keys(CATEGORY_LABEL));

const COLOR_WORDS = [
  '黑', '白', '灰', '米', '卡其', '棕', '咖啡', '藏青', '牛仔', '蓝', '红', '绿', '黄', '粉', '紫', '橙', '银', '金',
];
const ITEM_WORDS = [
  '衬衫', '针织', '毛衣', '长裤', '短裤', '牛仔', '半裙', '裙', '外套', '夹克', '西装', '大衣', '风衣',
  '卫衣', '短袖', 'T恤', '鞋', '靴', '运动鞋', '板鞋', '高跟',
];

const OCCASION_RULES = {
  上课: {
    prefer: ['牛仔', '衬衫', '白', '蓝', '灰', '运动鞋', '板鞋', '卫衣', 'T恤', '针织'],
    avoid: ['高跟', '亮片', '礼服'],
    tone: '看着清爽，走一整天也自在',
  },
  通勤: {
    prefer: ['衬衫', '西装', '外套', '黑', '灰', '藏青', '长裤', '大衣', '皮鞋'],
    avoid: ['短裤', '运动裤'],
    tone: '利落得体，不显得用力过猛',
  },
  聚会: {
    prefer: ['外套', '红', '粉', '紫', '裙', '银', '金', '亮'],
    avoid: [],
    tone: '有重点也有精神，拍照站得住',
  },
  约会: {
    prefer: ['白', '米', '粉', '蓝', '裙', '针织', '外套'],
    avoid: [],
    tone: '松弛又有心思，靠近了也好看',
  },
  运动: {
    prefer: ['运动', '卫衣', '短裤', 'T恤', '运动鞋'],
    avoid: ['西装', '皮鞋', '大衣', '高跟'],
    tone: '轻便利落，动起来不碍事',
  },
};

const COMMON_COLORS = new Set(['黑', '白', '灰', '米', '卡其', '棕', '藏青', '蓝', '牛仔', '红', '绿', '黄', '粉', '紫']);

export function categoryLabel(category) {
  return CATEGORY_LABEL[category] || '单品';
}

export function isCategory(value) {
  return VALID_CATEGORIES.has(value);
}

export function extractKeywords(text) {
  const raw = String(text || '');
  if (!raw.trim()) return [];
  const hits = [];
  for (const word of [...COLOR_WORDS, ...ITEM_WORDS]) {
    if (raw.includes(word)) hits.push(word);
  }
  return [...new Set(hits)].sort((a, b) => b.length - a.length);
}

function fnv1a(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function outfitId(itemIds) {
  const key = [...itemIds].sort().join('|');
  return `O-${fnv1a(key).toString(36).toUpperCase().padStart(6, '0').slice(0, 6)}`;
}

function colorKey(color) {
  return String(color || '').replace(/色$/, '').trim();
}

function textOf(piece) {
  return `${piece.name} ${(piece.colors || []).join(' ')}`;
}

function scoreCombo(pieces, { occasion, keywords, candidateId, variant = 0 }) {
  let score = 0;
  const text = pieces.map(textOf).join(' ');
  for (const keyword of keywords) {
    if (text.includes(keyword)) score += 6;
  }
  const rule = OCCASION_RULES[occasion];
  if (rule) {
    for (const piece of pieces) {
      const pieceText = textOf(piece);
      if (rule.prefer.some((word) => pieceText.includes(word))) score += 2;
      if (rule.avoid.some((word) => pieceText.includes(word))) score -= 4;
    }
  }
  if (candidateId && pieces.some((piece) => piece.id === candidateId)) score += 2;
  const colors = new Set(pieces.flatMap((piece) => (piece.colors || []).map(colorKey)).filter(Boolean));
  if (colors.size > 0 && colors.size <= 2) score += 1.2;
  if (colors.size > 3) score -= 1;
  const neutralCount = [...colors].filter((color) => COMMON_COLORS.has(color)).length;
  if (neutralCount === colors.size && colors.size > 0) score += 0.8;
  const hasOuter = pieces.some((piece) => piece.category === 'outer');
  if (occasion === '通勤' && hasOuter) score += 1.2;
  if (occasion === '运动' && !pieces.some((piece) => piece.category === 'shoes')) score -= 1.5;
  score += (fnv1a(pieces.map((piece) => piece.id).sort().join('|') + `#${variant}`) % 100) / 400;
  return score;
}

export function buildReason(pieces, { occasion, note, keywords, candidate }) {
  const pick = (category) => pieces.find((piece) => piece.category === category);
  const top = pick('top');
  const bottom = pick('bottom');
  const outer = pick('outer');
  const shoes = pick('shoes');
  const candidatePiece = candidate ? pieces.find((piece) => piece.id === candidate.id) : null;

  const parts = [];
  if (candidatePiece && candidatePiece.category === 'outer') {
    parts.push(`外层用${candidatePiece.name}压住整身`);
    if (top && bottom) parts.push(`${top.name}和${bottom.name}做底色`);
    else if (bottom) parts.push(`${bottom.name}打底`);
  } else if (top && bottom) {
    parts.push(`${top.name}配${bottom.name}`);
  } else if (outer && bottom) {
    parts.push(`${outer.name}罩着${bottom.name}`);
  } else {
    parts.push(pieces.map((piece) => piece.name).join('、'));
  }
  if (outer && (!candidatePiece || candidatePiece.category !== 'outer')) {
    parts.push(`外面再套一件${outer.name}`);
  }
  if (shoes) parts.push(`${shoes.name}收尾`);
  if (candidatePiece && candidatePiece.category !== 'outer') {
    parts.push(`想买的${candidatePiece.name}正好接得上`);
  }
  const rule = OCCASION_RULES[occasion];
  if (rule) parts.push(rule.tone);
  const haystack = pieces.map(textOf).join(' ');
  const hit = keywords.find((keyword) => haystack.includes(keyword));
  if (hit) {
    const snippet = String(note || '').trim().slice(0, 18);
    if (snippet) parts.push(`也算按你说的「${snippet}」来`);
  }
  return `${parts.join('，')}。`.slice(0, 160);
}

function missingSlots(pools, candidate) {
  const candidates = candidate ? [candidate] : [];
  const has = (category) =>
    pools[category].length > 0 || candidates.some((item) => item.category === category);
  const missing = [];
  if (!has('top')) missing.push('top');
  if (!has('bottom')) missing.push('bottom');
  if (!has('shoes')) missing.push('shoes');
  return missing.map((category) => ({ category, label: categoryLabel(category) }));
}

export function generateOutfits({
  wardrobe = [],
  candidate = null,
  excludedItemIds = [],
  occasion = '',
  note = '',
  max = 3,
  variant = 0,
  weather = null,
}) {
  const excluded = new Set(excludedItemIds);
  const pools = { top: [], bottom: [], outer: [], shoes: [] };
  const seen = new Set();

  for (const item of wardrobe) {
    if (!item || !pools[item.category] || seen.has(item.id) || excluded.has(item.id)) continue;
    seen.add(item.id);
    pools[item.category].push(item);
  }
  for (const category of Object.keys(pools)) {
    if (pools[category].length > 12) pools[category] = pools[category].slice(0, 12);
  }
  if (candidate && pools[candidate.category]) {
    pools[candidate.category] = [candidate];
  }

  const missing = missingSlots(pools, candidate);
  const keywords = extractKeywords(note);
  const comboKeys = new Set();
  const combos = [];

  const pushCombo = (pieces) => {
    const valid = pieces.filter(Boolean);
    if (candidate && !valid.some((piece) => piece.id === candidate.id)) return;
    if (valid.length < 2) return;
    const categories = valid.map((piece) => piece.category);
    if (new Set(categories).size !== categories.length) return;
    if (!categories.includes('bottom')) return;
    if (!categories.includes('top') && !categories.includes('outer')) return;
    const key = valid.map((piece) => piece.id).sort().join('|');
    if (comboKeys.has(key)) return;
    comboKeys.add(key);
    combos.push(valid);
  };

  if (!candidate && !pools.top.length && !pools.outer.length) {
    return { outfits: [], missing, comboCount: 0 };
  }

  const shoeOptions = pools.shoes.length ? pools.shoes : [null];
  const outerOptions = pools.outer.length
    ? candidate && candidate.category === 'outer'
      ? pools.outer
      : [null, ...pools.outer]
    : [null];

  if (pools.top.length && pools.bottom.length) {
    for (const top of pools.top) {
      for (const bottom of pools.bottom) {
        for (const outer of outerOptions) {
          for (const shoes of shoeOptions) {
            pushCombo([top, bottom, outer, shoes]);
          }
        }
      }
    }
  } else if (pools.bottom.length && pools.outer.length) {
    for (const outer of pools.outer) {
      for (const bottom of pools.bottom) {
        for (const shoes of shoeOptions) {
          pushCombo([outer, bottom, shoes]);
        }
      }
    }
  }

  const scored = combos
    .map((pieces) => ({
      pieces,
      score: scoreCombo(pieces, { occasion, keywords, candidateId: candidate?.id, variant })
        + weatherFitScore(pieces, weather),
      key: pieces.map((piece) => piece.id).sort().join('|'),
    }))
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));

  const chosen = [];
  const ordered = !weather && variant > 0 && scored.length > max ? rotate(scored, variant) : scored;
  for (const entry of ordered) {
    if (chosen.length >= max) break;
    const ids = new Set(entry.pieces.map((piece) => piece.id));
    const tooSimilar = chosen.some((picked) => {
      const other = new Set(picked.pieces.map((piece) => piece.id));
      let shared = 0;
      for (const id of ids) if (other.has(id)) shared += 1;
      const union = ids.size + other.size - shared;
      return union > 0 && shared / union > 0.66;
    });
    if (!tooSimilar) chosen.push(entry);
  }
  for (const entry of ordered) {
    if (chosen.length >= max) break;
    if (!chosen.includes(entry)) chosen.push(entry);
  }

  const outfits = chosen.map((entry) => {
    const itemIds = entry.pieces.map((piece) => piece.id);
    return {
      id: outfitId(itemIds),
      itemIds,
      reason: buildReason(entry.pieces, { occasion, note, keywords, candidate }),
      source: 'rule',
    };
  });

  return { outfits, missing, comboCount: combos.length };
}

export function validateModelOutfits(
  rawOutfits,
  { wardrobe, candidate = null, excludedItemIds = [], occasion = '', note = '', max = 3 }
) {
  const map = new Map(wardrobe.map((item) => [item.id, item]));
  if (candidate) map.set(candidate.id, candidate);
  const excluded = new Set(excludedItemIds);
  const keywords = extractKeywords(note);
  const list = [];
  const seen = new Set();

  for (const raw of Array.isArray(rawOutfits) ? rawOutfits : []) {
    if (!raw || !Array.isArray(raw.itemIds)) continue;
    const ids = [...new Set(raw.itemIds.map((value) => String(value)))];
    if (ids.length < 2 || ids.length > 4) continue;
    if (ids.some((id) => !map.has(id) || excluded.has(id))) continue;
    if (candidate && !ids.includes(candidate.id)) continue;
    const pieces = ids.map((id) => map.get(id));
    if (!pieces.every(Boolean)) continue;
    const categories = pieces.map((piece) => piece.category);
    if (!VALID_CATEGORIES.has(categories[0]) && !categories.every((c) => VALID_CATEGORIES.has(c))) continue;
    if (new Set(categories).size !== categories.length) continue;
    if (!categories.includes('bottom')) continue;
    if (!categories.includes('top') && !categories.includes('outer')) continue;
    const key = [...ids].sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    const rawReason = typeof raw.reason === 'string' ? raw.reason.replace(/\s+/g, ' ').trim() : '';
    list.push({
      id: outfitId(ids),
      itemIds: ids,
      reason: rawReason.slice(0, 100) || buildReason(pieces, { occasion, note, keywords, candidate }),
      source: 'ai',
    });
    if (list.length >= max) break;
  }
  return list;
}

function rotate(list, shift) {
  if (!list.length) return list;
  const offset = ((shift % list.length) + list.length) % list.length;
  return list.slice(offset).concat(list.slice(0, offset));
}

export function mergeOutfits(primary, secondary, max = 3) {
  const combined = [...primary];
  const keys = new Set(primary.map((outfit) => [...outfit.itemIds].sort().join('|')));
  for (const outfit of secondary) {
    if (combined.length >= max) break;
    const key = [...outfit.itemIds].sort().join('|');
    if (keys.has(key)) continue;
    keys.add(key);
    combined.push(outfit);
  }
  return combined.slice(0, max);
}
