import { weatherForCity } from '../weather.js';
import { evaluateDeterministicConstraints, verifyDeterministicConsistency } from './constraints.js';
import { knowledgeVersion, resolveScenes, retrieveKnowledge } from './knowledge.js';
import { extractModelJson, requestMaas } from './maas.js';
import { colorMessages, colorPromptVersion, observationMessages, observationPromptVersion,
  repairReviewMessages, reviewMessages, reviewPromptVersion, singleReviewMessages } from './prompts.js';

const visualFields = ['category', 'color', 'collar', 'closure', 'pockets', 'length', 'silhouette'];
const detailFields = {
  sku: '款号和商家款色',
  fabric: '成分标签及比例',
  lining: '内衬、填充或夹层说明',
  weight: '克重或薄厚说明',
  sizing: '成衣尺码表和模特试穿信息',
  waterResistance: '防水或防泼水说明',
  care: '洗护说明',
};
const colorPatterns = [
  ['black', /黑|black/i], ['brown', /棕|褐|咖啡|brown/i], ['green', /绿|橄榄|green|olive/i],
  ['blue', /蓝|藏青|blue|navy/i], ['gray', /灰|gr[ae]y/i], ['white', /白|white/i],
  ['beige', /米色|卡其|beige|khaki/i], ['red', /红|red/i], ['pink', /粉|pink/i],
  ['yellow', /黄|yellow/i], ['orange', /橙|橘|orange/i], ['purple', /紫|purple|violet/i],
];
const nearbyColorFamilies = [['black', 'gray'], ['gray', 'white'], ['brown', 'beige'], ['red', 'pink']];
const colorSourceLabels = { swatch: '面料色卡', officialMain: '官方主图', productPhoto: '商品图' };
const productImage = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

function line(value, max = 300) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '';
}

function listOfLines(value) {
  return Array.isArray(value) ? value.map(item => line(item, 180)).filter(Boolean).slice(0, 8) : [];
}

const displayChoices = { neither: '这组款色都不建议', either: '两款都可以', unknown: '按场合选择' };

function displayLine(value, max) {
  return line(value, max).replace(
    /(?:应返回\s*|返回\s*)?[`"“”']*\b(neither|either|unknown)\b[`"“”']*/gi,
    (_, choice) => displayChoices[choice.toLowerCase()],
  );
}

function observedFields(raw) {
  if (!raw?.visual || typeof raw.visual !== 'object' || Array.isArray(raw.visual)) {
    throw new Error('识图结果缺少 visual 对象');
  }
  return {
    visual: Object.fromEntries(visualFields.map(field => [field, line(raw.visual[field], 160) || null])),
    uncertainty: listOfLines(raw.uncertainty),
  };
}

/**
 * Lossless structural adapter from the decoupled flat LLM schema
 * ({ summary, scenes: [{ scene, decisions, explanations, references }], ask })
 * to the canonical { summary, byScene, ask } object validated strictly by readReview.
 * Never fabricates missing summaries, scenes, decisions, explanations, or references.
 */
export function adaptReviewPayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  if (raw.byScene && typeof raw.byScene === 'object' && !Array.isArray(raw.byScene)) return raw;
  if (!Array.isArray(raw.scenes)) return raw;

  const byScene = {};
  for (const item of raw.scenes) {
    const sceneId = typeof item?.scene === 'string' ? item.scene.trim() : '';
    if (!sceneId || Object.hasOwn(byScene, sceneId)) {
      throw new Error('点评缺少总结或场景结果（scenes 项缺少或重复 scene 标识）');
    }
    let options;
    if (Array.isArray(item.decisions) || Array.isArray(item.explanations)) {
      if (!Array.isArray(item.decisions) || !Array.isArray(item.explanations)
          || !item.decisions.length || item.decisions.length !== item.explanations.length) {
        throw new Error(sceneId + ' 点评的 decisions 与 explanations 必须非空且长度一致');
      }
      options = item.decisions.map((decision, idx) => ({
        condition: decision?.condition ?? null,
        recommendedIds: decision?.recommendedIds,
        reason: item.explanations[idx]?.reason,
        pairing: item.explanations[idx]?.pairing,
      }));
    } else {
      options = item.options;
    }
    byScene[sceneId] = { options, references: item.references };
  }
  return { summary: raw.summary, byScene, ask: raw.ask };
}

export function readReview(raw, sceneProfiles, variants, referenceIds) {
  const canonical = adaptReviewPayload(raw);
  const summary = displayLine(canonical?.summary);
  const rawScenes = canonical?.byScene;
  if (!summary || !rawScenes || Object.keys(rawScenes).length !== sceneProfiles.length) {
    throw new Error('点评缺少总结或场景结果');
  }
  const variantLabels = new Map(variants.map(({ id, label }) => [id, label]));
  const reviews = sceneProfiles.map(({ id: scene, label, knowledgeIds }) => {
    const item = rawScenes[scene];
    const references = item?.references;
    if (!Array.isArray(references) || !references.length) {
      throw new Error(label + '点评含无效引用（references 为空）');
    }
    const invalidRefs = references.filter(id => !referenceIds.has(id));
    if (invalidRefs.length) {
      throw new Error(label + '点评含无效引用（不支持：' + invalidRefs.join('、') + '）');
    }
    if (!knowledgeIds.some(id => references.includes('kb:' + id))) {
      throw new Error(label + '点评缺少对应的场景知识引用');
    }
    const options = item.options;
    if (!Array.isArray(options) || !options.length || options.length > 3) {
      throw new Error(label + '点评缺少有效的穿搭方案');
    }
    const emptyConditionCount = options.filter(option => !displayLine(option?.condition, 85)).length;
    const conditions = new Set();
    const displayedOptions = options.map(option => {
      let condition = displayLine(option?.condition, 85);
      const reason = displayLine(option?.reason);
      const pairing = displayLine(option?.pairing);
      const recommendedIds = option?.recommendedIds;
      if (!Array.isArray(recommendedIds) || new Set(recommendedIds).size !== recommendedIds.length ||
          recommendedIds.some(id => !variantLabels.has(id)) || !reason || !pairing) {
        throw new Error(label + '点评的款色、理由或搭配无效');
      }
      if (options.length > 1 && !condition && emptyConditionCount === 1) {
        condition = '当前条件';
      }
      if ((options.length > 1) !== Boolean(condition) || conditions.has(condition)) {
        throw new Error(label + '点评需要为各个方案写明不同的适用条件');
      }
      conditions.add(condition);
      const requiredImages = recommendedIds.length ? recommendedIds : [...variantLabels.keys()];
      const missingImages = requiredImages.filter(id => !references.includes('image:' + id)).map(id => 'image:' + id);
      if (missingImages.length) {
        throw new Error(label + '点评没有引用对应的商品图（缺少 ' + missingImages.join('、') + '）');
      }
      const recommendation = recommendedIds.length
        ? recommendedIds.map(id => variantLabels.get(id)).join('、')
        : variants.length === 2 ? '两款都不建议' : '不建议这件';
      return { condition: condition || null, recommendedIds, recommendation, reason, pairing };
    });
    return { scene, label, options: displayedOptions, references: [...new Set(references)] };
  });
  return { summary, reviews, followUp: listOfLines(canonical.ask).map(value => displayLine(value)) };
}

export function merchantDetails(raw) {
  if (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))) {
    throw new Error('商品详情应为 JSON 对象');
  }
  return Object.fromEntries(Object.keys(detailFields).flatMap(field => {
    const value = line(raw?.[field], 500);
    return value ? [[field, value]] : [];
  }));
}

function merchantColors(raw, ids) {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(id => !ids.includes(id))) {
    throw new Error('款色资料的键应与商品图编号 A、B 对应');
  }
  return Object.fromEntries(Object.entries(raw).flatMap(([id, value]) => {
    const label = line(value, 40);
    return label ? [[id, label]] : [];
  }));
}

function matchingColorImages(raw, colors, ids) {
  if (raw === undefined) return new Map();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(id => !ids.includes(id))) {
    throw new Error('款色图的键应与商品图编号 A、B 对应');
  }
  return new Map(Object.entries(raw).map(([id, sources]) => {
    const priority = ['swatch', 'officialMain'];
    if (!sources || typeof sources !== 'object' || Array.isArray(sources) ||
        Object.keys(sources).some(kind => !priority.includes(kind))) {
      throw new Error(id + ' 款色图只支持面料色卡和官方主图');
    }
    const merchantCode = colors[id]?.normalize('NFKC').match(/^([a-z]*\d[a-z0-9]*)\b/i)?.[1].toUpperCase();
    const candidates = priority.flatMap(kind => {
      if (!Object.hasOwn(sources, kind)) return [];
      const item = sources[kind];
      const code = line(item?.colorCode, 20).normalize('NFKC').toUpperCase();
      if (!/^[A-Z]*\d[A-Z0-9]*$/.test(code) || item?.photo?.id !== id || !productImage.test(item?.photo?.dataUrl)) {
        throw new Error(id + ' ' + colorSourceLabels[kind] + '需要有效图片和商家色号');
      }
      return code === merchantCode ? [{ ...item, kind, colorCode: code }] : [];
    });
    return [id, candidates];
  }));
}

async function assessColor(fallbackTone, candidates, observeTone, emitRaw) {
  for (const { kind, colorCode, sourceUrl, photo: colorPhoto } of candidates) {
    const tone = line((await observeTone(colorPhoto, kind, emitRaw))?.tone, 100);
    if (tone) return { source: kind, tone, colorCode, image: colorPhoto.evidence,
      ...(sourceUrl && { sourceUrl: line(sourceUrl, 500) }) };
  }
  return { source: 'productPhoto', tone: fallbackTone };
}

export function checkColor(visible, merchant) {
  if (!merchant) return 'unconfirmed';
  const families = color => {
    // 灰褐、灰棕 describe a muted brown, not separate gray and brown options.
    const label = (color ?? '').replace(/灰(?=[棕褐])/g, '');
    return colorPatterns.filter(([, pattern]) => pattern.test(label)).map(([family]) => family);
  };
  const observed = families(visible);
  const expected = families(merchant);
  if (!observed.length || !expected.length) return 'unknown';
  if (observed.length === expected.length && observed.every(family => expected.includes(family))) return 'aligned';
  if (observed.length > 1 || expected.length > 1) return 'detail';
  return nearbyColorFamilies.some(pair => pair.includes(observed[0]) && pair.includes(expected[0])) ? 'detail' : 'review';
}

export function maasAdapters(settings) {
  async function complete(model, messages, emitRaw, step, maxTokens) {
    const reply = await requestMaas(settings, { model, messages, maxTokens });
    if (emitRaw) await emitRaw(step, reply.record);
    if (reply.failure) throw Object.assign(new Error(step + '：' + reply.failure), { code: reply.errorCode });
    return reply.content;
  }
  async function ask(model, messages, emitRaw, step, maxTokens) {
    const content = await complete(model, messages, emitRaw, step, maxTokens);
    try {
      return extractModelJson(content);
    } catch (error) {
      error.rawContent = content;
      throw error;
    }
  }
  return {
    reviewSingle(messages, emitRaw) {
      return complete(settings.visionModel, messages, emitRaw, 'single-review', 1400);
    },
    observe(photo, emitRaw, options) {
      return ask(settings.visionModel, observationMessages(photo.dataUrl, options), emitRaw, 'observe-' + photo.id);
    },
    observeTone(photo, kind, emitRaw) {
      return ask(settings.visionModel, colorMessages(photo.dataUrl, { swatch: kind === 'swatch' }),
        emitRaw, 'color-' + kind + '-' + photo.id);
    },
    compose(context, emitRaw) {
      const maxTokens = Math.max(1800, 650 + 575 * context.scenes.length);
      return ask(settings.textModel || settings.visionModel, reviewMessages(context), emitRaw, 'review', maxTokens);
    },
    repairReview(context, invalidReply, errorMessage, emitRaw) {
      const maxTokens = Math.max(1800, 650 + 575 * context.scenes.length);
      return ask(settings.textModel || settings.visionModel,
        repairReviewMessages(context, invalidReply, errorMessage), emitRaw, 'review-repair', maxTokens);
    },
    composeChat(messages) {
      return ask(settings.textModel || settings.visionModel, messages, undefined, 'outfit-chat', 2200);
    },
    analyzeShopping(messages) {
      return ask(settings.visionModel, messages, undefined, 'shopping-insights', 3200);
    },
  };
}

function readSingleAnswer(content) {
  try {
    return extractModelJson(content);
  } catch (error) {
    const text = content.trim();
    if (/^(?:```(?:json)?\s*)?[{\[]/i.test(text)) {
      // Keep readable fields when an otherwise useful JSON reply was cut off.
      const fieldPattern = /"(summary|choice|reason|pairing|photoTone)"\s*:\s*("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*")/g;
      const fields = Object.fromEntries(Array.from(text.matchAll(fieldPattern), ([, key, value]) => [key, JSON.parse(value)]));
      if (!fields.summary && !fields.reason && !fields.pairing) throw error;
      return fields;
    }
    if (!text) throw error;
    return { summary: text.slice(0, 3000) };
  }
}

export async function reviewSingleGarment(input, { reviewSingle, emitRaw }) {
  const [photo] = input.photos;
  const merchantColor = input.details.colors.A;
  const [scene] = resolveScenes(input.scenes);
  const content = await reviewSingle(singleReviewMessages({
    photo,
    product: input.product,
    merchantColor,
    details: merchantDetails(input.details),
    scene: scene.requested && scene.requested !== scene.id ? scene.requested : scene.label,
  }), emitRaw);
  const answer = readSingleAnswer(content);
  const reason = displayLine(answer.reason, 600);
  const pairing = displayLine(answer.pairing, 600);
  const summary = typeof answer.summary === 'string' && answer.summary.trim()
    ? answer.summary.trim().slice(0, 3000) : reason || pairing;
  if (!summary) throw new Error('单品点评未包含可用内容');
  const recommendation = answer.choice === 'wear' ? merchantColor :
    answer.choice === 'skip' ? '不建议这件' : answer.choice === 'depends' ? '按场合选择' : '搭配建议';
  const visibleTone = line(answer.photoTone, 100);
  const colorCheck = checkColor(visibleTone, merchantColor);
  const colorNote = { id: photo.id, label: merchantColor, photoTone: visibleTone, source: 'productPhoto' };
  return {
    product: input.product,
    summary,
    variants: [{ id: photo.id, label: merchantColor }],
    reviews: reason || pairing ? [{
      scene: scene.id, label: scene.label,
      options: [{ condition: null, recommendation, reason, pairing }],
    }] : [],
    imageDetails: colorCheck === 'detail' ? [{ ...colorNote, message: '图片中商品的色调呈「' + visibleTone + '」。' }] : [],
    colorNotices: colorCheck === 'review' ? [{ ...colorNote,
      message: '图片中商品的色调呈「' + visibleTone + '」，选购时请按商家的「' + merchantColor + '」核对。' }] : [],
    followUp: listOfLines(answer.ask),
  };
}

export async function reviewGarments(input, { observe, observeTone, compose, repairReview, forecasts, emitRaw }) {
  const { photos } = input;
  if (!Array.isArray(photos) || photos.length < 1 || photos.length > 2 ||
      photos.some((photo, index) => photo?.id !== 'AB'[index] || !productImage.test(photo.dataUrl))) {
    throw new Error('请提供一张或两张已确认的商品图');
  }
  const compare = photos.length === 2;
  if (compare && input.sameProductConfirmed !== true) throw new Error('请先确认两张图属于同一商品');
  if (compare && photos[0].dataUrl === photos[1].dataUrl) throw new Error('请提供不同款色的图片');
  const product = line(input.product, 120);
  const sceneProfiles = resolveScenes(input.scenes ?? undefined);
  const scenes = sceneProfiles.map(({ id }) => id);
  const details = merchantDetails(input.details);
  const colors = merchantColors(input.details?.colors, photos.map(({ id }) => id));
  const colorImages = matchingColorImages(input.colorImages, colors, photos.map(({ id }) => id));
  if ([...colorImages.values()].some(candidates => candidates.length) && typeof observeTone !== 'function') {
    throw new Error('已提供官方款色图，但缺少色调识别服务');
  }
  const note = line(input.note, 400);
  const weather = await weatherForCity(input.city, forecasts);
  const observations = [];
  for (const photo of photos) {
    const result = observedFields(await observe(photo, emitRaw, { target: product || undefined }));
    const label = colors[photo.id] ?? null;
    const colorAssessment = await assessColor(result.visual.color, colorImages.get(photo.id) ?? [], observeTone, emitRaw);
    observations.push({ id: photo.id, ...result, merchantColor: label, colorAssessment,
      colorCheck: checkColor(colorAssessment.tone, label) });
  }
  const variants = observations.map(({ id, merchantColor }) => ({ id, label: merchantColor || '款色 ' + id }));
  const imageDetails = observations.flatMap(({ id, merchantColor, colorCheck, colorAssessment: { source, tone } }) =>
    colorCheck === 'detail' ? [{
      id, label: merchantColor, photoTone: tone, source,
      message: (source === 'swatch' ? '面料色卡近看呈' : colorSourceLabels[source] + '中的布面呈') + '「' + tone + '」。',
    }] : []);
  const colorNotices = observations.flatMap(({ id, merchantColor, colorCheck, colorAssessment: { source, tone } }) => colorCheck === 'review'
    ? [{ id, label: merchantColor, photoTone: tone, source,
      message: colorSourceLabels[source] + '识别为「' + tone + '」，和商家款色描述有出入。选购时按商家的「' + merchantColor + '」核对。' }]
    : []);
  const evidence = retrieveKnowledge({ observations, sceneProfiles, weather: weather.data, note, compare });
  const referenceIds = [
    ...observations.map(({ id }) => 'image:' + id),
    ...Object.keys(details).map(field => 'merchant:' + field),
    ...Object.keys(colors).map(id => 'merchant:color:' + id),
    ...evidence.map(entry => 'kb:' + entry.id),
    ...(weather.status === 'available' ? ['weather'] : []),
  ];
  const missingDetails = Object.entries(detailFields).filter(([field]) => !details[field])
    .map(([field, label]) => ({ field, label }));
  const deterministicChecks = evaluateDeterministicConstraints({ details, note });
  const context = {
    product,
    scenes,
    sceneProfiles,
    note,
    observations,
    variants,
    merchantDetails: details,
    missingDetails,
    deterministicChecks,
    weather,
    knowledge: evidence,
    referenceIds,
  };
  const allowedReferences = new Set(referenceIds);
  const maxRepairs = 2;
  let validated;
  let repairAttempts = 0;
  let lastReply = '';
  let lastError;

  const validateCandidate = candidate => {
    const parsed = readReview(candidate, sceneProfiles, variants, allowedReferences);
    verifyDeterministicConsistency(parsed, deterministicChecks);
    return parsed;
  };

  try {
    lastReply = await compose(context, emitRaw);
    validated = validateCandidate(lastReply);
  } catch (error) {
    if (error?.code || typeof repairReview !== 'function') throw error;
    lastError = error;
    if (typeof error?.rawContent === 'string') lastReply = error.rawContent;
    while (repairAttempts < maxRepairs) {
      repairAttempts++;
      try {
        lastReply = await repairReview(context, lastReply, lastError.message, emitRaw);
        validated = validateCandidate(lastReply);
        lastError = null;
        break;
      } catch (repairError) {
        if (repairError?.code) throw repairError;
        lastError = repairError;
        if (typeof repairError?.rawContent === 'string') lastReply = repairError.rawContent;
      }
    }
    if (lastError) throw lastError;
  }
  return {
    workflowVersion: 'garment-review-v6',
    knowledgeVersion,
    observationPromptVersion,
    colorPromptVersion,
    reviewPromptVersion,
    repairAttempts,
    ...context,
    ...validated,
    imageDetails,
    colorNotices,
    images: photos.map(({ evidence: provenance }) => provenance),
  };
}
