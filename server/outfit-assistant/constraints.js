/**
 * Deterministic verification for computable purchase constraints (budget & size/spec inventory).
 * Runs in code before and after LLM review so arithmetic and stock status never rely on LLM guesswork.
 */

function parseNumber(raw) {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseBudgetConstraint(note) {
  if (!note) return null;
  const patterns = [
    { re: /预算上限\s*(\d+(?:\.\d+)?)\s*元(?:\s*[（(]?(不含等于|严格小于|不能超过|含等于)[）)]?)?/, inclusiveDefault: true },
    { re: /(?:预算|价格|到手价|总价)[^，。；\n]{0,8}?(?:不超过|不高于|最多|以内|上限为?)\s*(\d+(?:\.\d+)?)\s*元/, inclusiveDefault: true },
    { re: /(?:预算|价格|到手价|总价)[^，。；\n]{0,8}?(?:低于|小于|严格低于|严格小于)\s*(\d+(?:\.\d+)?)\s*元/, inclusiveDefault: false },
    { re: /(\d+(?:\.\d+)?)\s*元(?:以内|以下|及以下)/, inclusiveDefault: true },
    { re: /预算\s*[:：约为]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)\s*元/, inclusiveDefault: true },
  ];
  for (const { re, inclusiveDefault } of patterns) {
    const m = note.match(re);
    if (!m) continue;
    const limit = parseNumber(m[1]);
    if (limit === null) continue;
    let inclusive = inclusiveDefault;
    if (m[2] && /不含|严格/.test(m[2])) inclusive = false;
    else if (m[2] && /含等于/.test(m[2])) inclusive = true;
    else if (/不含等于|严格低于|严格小于/.test(note)) inclusive = false;
    return { limit, inclusive, includesShipping: /含运费|总价|到手价|实付/.test(note) };
  }
  return null;
}

// Higher tier number = higher priority (final payable total beats sale price, which beats list/tag price).
const PRICE_TIERS = [
  { tier: 3, label: '含运费/最终实付价', re: /(?:含运费总价|含税含运费(?:总价)?|含税到手价|实付总价|实付价|实付|到手价|最终价|总价|合计|应付)\s*[:：约为]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)\s*元?/g },
  { tier: 2, label: '折后/售价', re: /(?:券后价|活动价|折后价|促销价|现价|售价)\s*[:：约为]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)\s*元?/g },
  { tier: 1, label: '标价/价格', re: /(?:标价|原价|吊牌价|定价|价格)\s*[:：约为]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)\s*元?|[¥￥]\s*(\d+(?:\.\d+)?)/g },
];

function parseMerchantPrice(details, { includesShipping = false } = {}) {
  const fields = ['sku', 'sizing', 'fabric', 'care', 'weight', 'lining', 'waterResistance'];
  const candidates = [];
  let shippingFee = 0;

  for (const field of fields) {
    const text = details?.[field];
    if (typeof text !== 'string' || !text.trim()) continue;
    const shipMatch = text.match(/(?:另付|另加|加收|需付)?(?:运费|邮费)\s*[:：约为]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)\s*元?/);
    if (shipMatch) {
      const fee = parseNumber(shipMatch[1]);
      if (fee !== null) shippingFee = Math.max(shippingFee, fee);
    }
    for (const { tier, label, re } of PRICE_TIERS) {
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) {
        const price = parseNumber(m[1] ?? m[2]);
        if (price !== null) {
          candidates.push({
            price,
            tier,
            label,
            matchedText: m[0],
            includesShippingAlready: /含运费|总价|合计|实付|到手/.test(m[0]),
            evidence: 'merchant:' + field,
            sourceText: text,
          });
        }
      }
    }
  }

  if (!candidates.length) return null;
  // Pick the highest-priority tier (final payable > sale > list price); tie-break by later mention.
  candidates.sort((a, b) => b.tier - a.tier);
  const best = candidates[0];
  let effectivePrice = best.price;
  let noteSuffix = '';
  if (includesShipping && shippingFee > 0 && !best.includesShippingAlready) {
    effectivePrice = Number((best.price + shippingFee).toFixed(2));
    noteSuffix = `（${best.price} 元 + 运费 ${shippingFee} 元 = ${effectivePrice} 元）`;
  }
  return {
    price: effectivePrice,
    evidence: best.evidence,
    sourceText: best.sourceText,
    detailNote: `${best.matchedText}${noteSuffix}`,
  };
}

function parseStockConstraint(note) {
  if (!note) return null;
  const requiresStock = /现货|有货|库存/.test(note);
  if (!requiresStock) return null;
  const specPatterns = [
    /指定(?:规格|尺码|码数|型号)\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9._-]{0,12})/,
    /(?:只接受|需要|必须有|要买|仅限)[^，。；\n]{0,12}?(?:尺码|规格|码数)?\s*([A-Z]{1,3}\d{0,2}|\d{2,3}\s*码?)/,
    /([A-Z]\d{1,2}|XXXL|XXL|XL|XS|S|M|L|\d{2})\s*码?\s*(?:必须)?有现货/,
  ];
  for (const re of specPatterns) {
    const m = note.match(re);
    if (!m) continue;
    const spec = m[1].replace(/\s*码$/, '').trim().toUpperCase();
    if (spec) return { spec };
  }
  return null;
}

const NEGATIVE_STOCK_TERM = '(?:暂无现货|无现货|没有现货|没现货|暂无库存|无库存|没有库存|没库存|售罄|已售罄|售完|已售完|卖完|卖完了|缺货|暂缺|无货|没有货|没货|断码|已空|下架|需预售|仅预售|预售|不可拍)';

function evaluateSpecClause(clause, spec, escaped) {
  const norm = clause.toUpperCase();
  const hasSpec = new RegExp(`(?<![A-Z0-9])${escaped}(?![A-Z0-9])`).test(norm);
  if (!hasSpec) return null;

  const negAfter = new RegExp(`(?<![A-Z0-9])${escaped}(?![A-Z0-9])[^，。；\\n]{0,10}${NEGATIVE_STOCK_TERM}`);
  const negBefore = new RegExp(`(?:暂无|没有|无|缺|暂缺|售罄|断码)[^，。；\\n]{0,8}(?<![A-Z0-9])${escaped}(?![A-Z0-9])`);
  if (negAfter.test(norm) || negBefore.test(norm)) {
    return 'violated';
  }

  // Positive stock terms must NOT be preceded by any negation marker (e.g. 暂无/无/没有/没/非/不/未/缺).
  const posAfter = new RegExp(`(?<![A-Z0-9])${escaped}(?![A-Z0-9])\\s*码?\\s*(?:有现货|(?<![暂无没有非不未缺])现货|(?<![没无不未暂])有货|库存充足)`);
  const posBefore = new RegExp(`(?:(?<![没])有现货|(?<![暂无没有非不未缺])现货|(?<![没无不未暂])有货)[:：\\s]*[^，。；\\n]*(?<![A-Z0-9])${escaped}(?![A-Z0-9])`);
  if (posAfter.test(norm) || posBefore.test(norm)) {
    return 'satisfied';
  }
  return null;
}

function evaluateSpecStock(spec, details) {
  const sizing = typeof details?.sizing === 'string' ? details.sizing.trim() : '';
  const sku = typeof details?.sku === 'string' ? details.sku.trim() : '';
  const text = sizing || sku;
  const evidence = sizing ? 'merchant:sizing' : sku ? 'merchant:sku' : null;
  if (!text) {
    return {
      field: 'stock',
      requiredSpec: spec,
      status: 'insufficient',
      evidence: null,
      detail: `商家资料未提供规格 ${spec} 的库存或现货信息，按证据不足判定不满足。`,
    };
  }

  const escaped = spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const clauses = text.split(/[，,；;。\n]+/).map(s => s.trim()).filter(Boolean);

  // Evaluate clauses mentioning the requested spec first (negative overrides positive within conflicting clauses).
  let matchedPositive = false;
  for (const clause of clauses) {
    const verdict = evaluateSpecClause(clause, spec, escaped);
    if (verdict === 'violated') {
      return {
        field: 'stock',
        requiredSpec: spec,
        status: 'violated',
        evidence,
        detail: `程序核验库存：商家资料显示指定规格 ${spec} 无现货/缺货（原文：${text}），不满足现货要求。`,
      };
    }
    if (verdict === 'satisfied') matchedPositive = true;
  }
  if (matchedPositive) {
    return {
      field: 'stock',
      requiredSpec: spec,
      status: 'satisfied',
      evidence,
      detail: `程序核验库存：商家资料明确标注指定规格 ${spec} 有现货（原文：${text}），满足现货要求。`,
    };
  }

  const norm = text.toUpperCase();
  const hasSpec = new RegExp(`(?<![A-Z0-9])${escaped}(?![A-Z0-9])`).test(norm);
  const onlyOtherRe = /仅\s*([A-Z0-9]+(?:\s*[、/,/和]\s*[A-Z0-9]+)*)\s*码?\s*(?:有货|有现货|现货)/;
  const onlyMatch = norm.match(onlyOtherRe);
  if (onlyMatch && !hasSpec) {
    return {
      field: 'stock',
      requiredSpec: spec,
      status: 'violated',
      evidence,
      detail: `程序核验库存：商家资料显示仅有 ${onlyMatch[1]} 有货，不包含指定规格 ${spec}，不满足现货要求。`,
    };
  }
  if (/全部售罄|均无货|暂无现货|无现货|没有现货|全码缺货|全部缺货|全码断货/.test(text)) {
    return {
      field: 'stock',
      requiredSpec: spec,
      status: 'violated',
      evidence,
      detail: `程序核验库存：商家资料显示暂无现货（原文：${text}），不满足规格 ${spec} 现货要求。`,
    };
  }
  return {
    field: 'stock',
    requiredSpec: spec,
    status: 'insufficient',
    evidence,
    detail: `程序核验库存：商家资料未明确说明规格 ${spec} 是否有现货（原文：${text}），按证据不足判定不满足。`,
  };
}

export function evaluateDeterministicConstraints({ details = {}, note = '' } = {}) {
  const checks = [];
  const budget = parseBudgetConstraint(note);
  if (budget) {
    const found = parseMerchantPrice(details, { includesShipping: budget.includesShipping });
    if (!found) {
      checks.push({
        field: 'budget',
        limit: budget.limit,
        inclusive: budget.inclusive,
        actualPrice: null,
        status: 'insufficient',
        evidence: null,
        detail: `程序核验预算：用户预算上限 ${budget.limit} 元（${budget.inclusive ? '含等于' : '不含等于'}），但商家资料未提供明确价格，证据不足视为不满足。`,
      });
    } else {
      const ok = budget.inclusive ? found.price <= budget.limit : found.price < budget.limit;
      const op = ok ? (budget.inclusive ? '≤' : '<') : (budget.inclusive ? '>' : '≥');
      checks.push({
        field: 'budget',
        limit: budget.limit,
        inclusive: budget.inclusive,
        actualPrice: found.price,
        status: ok ? 'satisfied' : 'violated',
        evidence: found.evidence,
        detail: `程序核验预算：依据 ${found.detailNote}，实际价格 ${found.price} 元 ${op} 预算上限 ${budget.limit} 元（${budget.inclusive ? '含等于' : '不含等于'}），${ok ? '满足预算条件' : '超出预算上限，必须否决'}。`,
      });
    }
  }

  const stock = parseStockConstraint(note);
  if (stock) {
    checks.push(evaluateSpecStock(stock.spec, details));
  }

  return checks;
}

/**
 * Ensures the model's recommendedIds never contradict a code-proven violated/insufficient hard constraint.
 * Only enforces blocking checks (violated / insufficient) — never overrides non-computable scene/style conflicts.
 */
export function verifyDeterministicConsistency(validated, checks) {
  if (!Array.isArray(checks) || !checks.length) return;
  const blocking = checks.filter(c => c.status === 'violated' || c.status === 'insufficient');
  if (!blocking.length) return;
  const details = blocking.map(c => c.detail).join('；');
  for (const review of validated.reviews || []) {
    const recommendsAny = (review.options || []).some(opt => (opt.recommendedIds || []).length > 0);
    if (recommendsAny) {
      throw new Error(`程序硬约束校验冲突：${details}，recommendedIds 必须为空数组 []`);
    }
  }
}
