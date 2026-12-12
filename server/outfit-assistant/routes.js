import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { weatherCities } from '../weather.js';
import { ChatInputError, outfitChat, readChatInput } from './chat.js';
import { dayScenes, planOutfitDay, readDayPlanInput } from './day-plan.js';
import { reviewPhoto } from './images.js';
import { availableScenes, knowledgeEntries, knowledgeVersion } from './knowledge.js';
import { maasSettings } from './maas.js';
import { readShoppingInput, shoppingInsights, taobaoSearch } from './shopping.js';
import { maasAdapters, merchantDetails, reviewGarments, reviewSingleGarment } from './workflow.js';

const clean = (value) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');

function inferDemoCategory(target = '') {
  if (/裤|牛仔|裙|下装|short|jean|trouser/i.test(target)) return '下装';
  if (/鞋|靴|sneaker|boot|shoe|loafer/i.test(target)) return '鞋';
  if (/外套|夹克|茄克|风衣|大衣|羽绒|西装|coat|jacket|blazer/i.test(target)) return '外套';
  return '上衣';
}

function inferDemoTone(merchantColor = '', id = 'A') {
  if (/深棕|棕|褐|咖啡|brown/i.test(merchantColor)) return '深橄榄绿';
  if (/黑|black/i.test(merchantColor)) return '黑色';
  if (/靛蓝|深蓝|蓝|navy|blue/i.test(merchantColor)) return '深蓝色';
  if (/白|white/i.test(merchantColor)) return '米白色';
  if (/灰|gr[ae]y/i.test(merchantColor)) return '深灰色';
  return id === 'B' ? '深棕偏绿' : '深灰';
}

function demoAdapters(colorHints = {}) {
  return {
    async observe(photo, _emitRaw, options = {}) {
      const target = options?.target || '';
      const category = inferDemoCategory(target);
      const merchantColor = colorHints[photo.id] || '';
      return {
        visual: {
          category,
          color: inferDemoTone(merchantColor, photo.id),
          collar: category === '外套' ? '翻领' : null,
          closure: category === '外套' ? '覆盖式前门襟' : null,
          pockets: category === '外套' ? '正面可见翻盖口袋' : null,
          length: category === '外套' ? '常规至中长款' : null,
          silhouette: '直筒偏宽松',
        },
        uncertainty: ['演示模式：当前未配置 MAAS_API_KEY，基于本地知识库规则模拟视觉观察，接入华为云 MaaS 后切换真实模型识图。'],
      };
    },
    async compose(context) {
      const hasHardBan = /成套商务西装|必须.*西装|禁止牛仔裤|明确要求.*防水/.test(context.note || '');
      const ids = context.variants.map(({ id }) => id);
      const byScene = Object.fromEntries(context.sceneProfiles.map(({ id: scene, label, knowledgeIds }) => {
        const kbRef = 'kb:' + (knowledgeIds[0] || context.knowledge[0]?.id || 'scene-context');
        const extraKb = context.knowledge.slice(0, 3).map((entry) => 'kb:' + entry.id);
        const imageRefs = ids.map((id) => 'image:' + id);
        const merchantRefs = Object.keys(context.merchantDetails).slice(0, 2).map((field) => 'merchant:' + field);
        const references = [...new Set([kbRef, ...extraKb, ...imageRefs, ...merchantRefs])].filter((ref) =>
          context.referenceIds.includes(ref)
        );
        if (hasHardBan) {
          return [scene, {
            options: [{
              condition: null,
              recommendedIds: [],
              reason: `当前场合备注包含硬性着装或功能约束（${label}），而现有商家资料缺少对应证明或款型正式度不符，按知识库规则直接否决，避免妥协推荐。`,
              pairing: '建议替换为符合硬性条件的规整西装外套、垂感西裤或带有明确商家防水等级说明的鞋履。',
            }],
            references,
          }];
        }
        if (ids.length === 2) {
          return [scene, {
            options: [
              {
                condition: '偏正式或需要稳重克制',
                recommendedIds: ['A'],
                reason: `结合「${label}」知识库条目与版型轮廓，首选 ${context.variants[0].label}，对比度低更易融入正式环境。`,
                pairing: '内搭浅色素色衬衫或细针织，配深色直筒西裤与干净皮面乐福鞋，收敛休闲感。',
              },
              {
                condition: '偏轻松休闲或暖调氛围',
                recommendedIds: ['B'],
                reason: `${context.variants[1].label} 视觉层次更柔和，适合「${label}」中偏轻松的氛围；已按商家色号绑定展示，色差提示单独核对。`,
                pairing: '配米白或浅灰内搭、深色直筒长裤与低调皮鞋或干净板鞋。',
              },
            ],
            references,
          }];
        }
        return [scene, {
          options: [{
            condition: null,
            recommendedIds: ['A'],
            reason: `结合「${label}」场景规则与已提供资料，${context.variants[0].label} 可满足该场合日常穿搭；缺失的面料、克重或尺码信息已列在待核对清单。`,
            pairing: '用干净素色内搭平衡单品轮廓，下装选垂感直筒长裤，鞋包保持同正式度。',
          }],
          references,
        }];
      }));
      return {
        summary: hasHardBan
          ? '检测到场景硬性约束与当前商品资料冲突，已按服装知识库直接拦截并给出合规替代方向（演示模式）。'
          : `已检索 ${context.knowledge.length} 条服装知识库规则完成「${context.product || '当前商品'}」买前点评（演示模式，配置 MAAS_API_KEY 后自动启用华为云 MaaS 实时推理）。`,
        byScene,
        ask: context.missingDetails.slice(0, 3).map(({ label }) => `建议在商品详情页补充核对：${label}`),
      };
    },
    async composeChat(messages) {
      const payload = JSON.parse(messages[1].content);
      const isRain = /雨|积水|湿/.test(payload.message || '') || (payload.weather?.data?.precipitation ?? 0) >= 50;
      const isDate = /约会|晚餐|下班/.test(payload.message || '');
      const defaults = {
        outerwear: { item: '深色利落直筒外套', tip: '保持肩线干净，方便室内外穿脱。' },
        top: { item: isDate ? '米白细针织打底衫' : '浅灰纯棉素色衬衫', tip: isDate ? '柔和提亮面部气色，弱化通勤严肃感。' : '利落干净，与外套领口不堆叠。' },
        bottom: { item: isDate ? '深棕垂感直筒长裤' : '深灰垂感直筒西裤', tip: '拉长腿部线条，久坐不易显皱。' },
        shoes: { item: isRain ? '防泼水深色皮面切尔西短靴' : isDate ? '深棕简约乐福鞋' : '黑色低跟皮面乐福鞋', tip: isRain ? '鞋面易擦干且鞋底防滑，兼顾雨天与体面。' : '干净利落，适合步行与室内切换。' },
        bag: { item: isDate ? '小号深棕结构感斜挎包' : '黑色通勤托特包', tip: '闭合拉链保护随身物品，轮廓贴合场合正式度。' },
        accessories: { item: '极简金属腕表与同色系皮带', tip: '保持低反光，细节统一即可。' },
      };
      const changes = Object.fromEntries(
        Object.keys(payload.writable).map((slot) => [slot, defaults[slot] || { item: '基础质感单品', tip: '按整体色系协调搭配。' }])
      );
      const changedLabels = Object.values(payload.writable).join('、');
      return {
        reply: `已按你的需求更新「${changedLabels}」，其余部位保持不变（演示模式，已命中 ${payload.knowledge.length} 条服装知识库规则）。`,
        changes,
      };
    },
  };
}

async function resolveSeedOrDataUrl(photoInput, id, publicDir) {
  const raw = String(photoInput?.dataUrl || '').trim();
  if (raw.startsWith('data:image/')) {
    return reviewPhoto(raw, id);
  }
  const seedUrl = String(photoInput?.imageUrl || '').trim();
  if (seedUrl.startsWith('/seed/')) {
    const seedRoot = path.resolve(publicDir, 'seed');
    const resolved = path.resolve(publicDir, '.' + seedUrl);
    if (!resolved.startsWith(seedRoot + path.sep)) throw new Error('示例图片路径无效。');
    const bytes = await readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return reviewPhoto(`data:${mime};base64,${bytes.toString('base64')}`, id);
  }
  throw new Error('请上传有效的商品图片或选择示例图片。');
}

export function registerOutfitAssistant({ addRoute, HttpError, publicDir }) {
  function currentRuntime(colorHints = {}) {
    try {
      const settings = maasSettings();
      return {
        configured: true,
        provider: 'huaweicloud-maas',
        model: settings.visionModel,
        textModel: settings.textModel || settings.visionModel,
        endpoint: settings.endpoint,
        adapters: { ...maasAdapters(settings), searchProducts: taobaoSearch() },
      };
    } catch {
      return {
        configured: false,
        provider: 'local-knowledge-demo',
        model: 'local-knowledge-v2',
        textModel: 'local-knowledge-v2',
        endpoint: null,
        adapters: { ...demoAdapters(colorHints), searchProducts: taobaoSearch() },
      };
    }
  }

  addRoute('GET', '/api/outfit-assistant/status', () => {
    const runtime = currentRuntime();
    return {
      configured: runtime.configured,
      demo: !runtime.configured,
      provider: runtime.provider,
      model: runtime.model,
      textModel: runtime.textModel,
      workflowVersion: 'garment-review-v6',
      knowledgeVersion,
      knowledgeCount: knowledgeEntries.length,
      scenes: availableScenes.map(({ id, label, aliases }) => ({ id, label, aliases })),
      dayScenes,
      weatherCities,
    };
  });

  addRoute('GET', '/api/outfit-reviews/scenes', () => ({
    scenes: availableScenes.map(({ id, label }) => ({ id, label })),
  }));

  addRoute('GET', '/api/outfit-chat/weather-cities', () => ({
    cities: weatherCities,
  }));

  addRoute('GET', '/api/outfit-chat/day-plan/scenes', () => ({
    scenes: dayScenes,
  }));

  addRoute('POST', '/api/outfit-reviews', async ({ body }) => {
    const product = clean(body?.product);
    if (!product || product.length > 120) throw new HttpError(400, '请填写商品名称。');
    const images = body?.photos;
    if (!Array.isArray(images) || images.length < 1 || images.length > 2) {
      throw new HttpError(400, '请选择一张或两张商品图。');
    }
    const labels = images.map((image) => clean(image?.merchantColor));
    if (labels.some((label) => !label || label.length > 40) ||
        new Set(labels.map((label) => label.toLowerCase())).size !== labels.length) {
      throw new HttpError(400, '请填写不同的商家款色名称或色号。');
    }
    if (body.confirmed !== true) throw new HttpError(400, '请核对图片和商家款色，再确认提交。');
    const rawScenes = Array.isArray(body.scenes) && body.scenes.length
      ? body.scenes.map(clean).filter(Boolean).slice(0, 4)
      : [clean(body.scene)].filter(Boolean);
    if (!rawScenes.length || rawScenes.some((s) => s.length > 120)) {
      throw new HttpError(400, '请选择场景或输入场景说明。');
    }
    let photos;
    try {
      photos = await Promise.all(images.map((image, index) => resolveSeedOrDataUrl(image, 'AB'[index], publicDir)));
    } catch (error) {
      throw new HttpError(400, error.message || '请使用宽高均为 256–2048 像素、单张不超过 6 MB 的商品图。');
    }
    if (photos.length === 2 && photos[0].evidence.digest === photos[1].evidence.digest) {
      throw new HttpError(400, '两款色请使用不同的商品图。');
    }
    const colors = Object.fromEntries(photos.map(({ id }, index) => [id, labels[index]]));
    const input = {
      product,
      photos,
      scenes: rawScenes,
      note: clean(body.note),
      city: clean(body.city) || undefined,
      sameProductConfirmed: true,
      details: { ...merchantDetails(body.details), colors },
    };
    const runtime = currentRuntime(colors);
    const useFullWorkflow = photos.length === 2 || body.useKnowledge === true || !runtime.configured || Boolean(input.note || input.city || rawScenes.length > 1);
    try {
      const review = useFullWorkflow
        ? await reviewGarments(input, runtime.adapters)
        : await reviewSingleGarment(input, runtime.adapters);
      return {
        demo: !runtime.configured,
        provider: runtime.provider,
        model: runtime.model,
        workflowVersion: review.workflowVersion || 'single-review',
        repairAttempts: review.repairAttempts ?? 0,
        product: review.product,
        summary: review.summary,
        variants: review.variants,
        reviews: review.reviews,
        imageDetails: review.imageDetails,
        colorNotices: review.colorNotices,
        followUp: review.followUp,
        missingDetails: review.missingDetails || [],
        weather: review.weather || null,
        knowledge: Array.isArray(review.knowledge)
          ? review.knowledge.map(({ id, title, source }) => ({ id, title, source }))
          : [],
      };
    } catch (error) {
      if (runtime.configured && (error.code === 'ModelArts.81006' || /HTTP (401|403|429)/.test(error.message || ''))) {
        const fallback = await reviewGarments(input, demoAdapters(colors));
        return {
          demo: true,
          provider: 'local-knowledge-fallback',
          model: 'local-knowledge-v2',
          fallbackReason: `华为云 MaaS 当前不可用（${error.code || '配额/鉴权受限'}），已自动降级为本地 60 条知识库规则引擎`,
          workflowVersion: fallback.workflowVersion,
          repairAttempts: 0,
          product: fallback.product,
          summary: fallback.summary,
          variants: fallback.variants,
          reviews: fallback.reviews,
          imageDetails: fallback.imageDetails,
          colorNotices: fallback.colorNotices,
          followUp: fallback.followUp,
          missingDetails: fallback.missingDetails || [],
          weather: fallback.weather || null,
          knowledge: Array.isArray(fallback.knowledge)
            ? fallback.knowledge.map(({ id, title, source }) => ({ id, title, source }))
            : [],
        };
      }
      throw new HttpError(502, '点评服务暂时未能完成：' + (error.message || '请稍后重试。'));
    }
  });

  addRoute('POST', '/api/outfit-chat', async ({ body }) => {
    let input;
    try {
      input = await readChatInput(body);
    } catch (error) {
      throw new HttpError(400, error.message);
    }
    const runtime = currentRuntime(input.attachment ? { A: input.attachment.merchantColor || '' } : {});
    try {
      const result = await outfitChat(input, runtime.adapters);
      return {
        ...result,
        demo: !runtime.configured,
        provider: runtime.provider,
        model: runtime.model,
      };
    } catch (error) {
      if (error instanceof ChatInputError) throw new HttpError(400, error.message);
      if (runtime.configured && (error.code === 'ModelArts.81006' || /HTTP (401|403|429)/.test(error.message || ''))) {
        const fallback = await outfitChat(input, demoAdapters(input.attachment ? { A: input.attachment.merchantColor || '' } : {}));
        return {
          ...fallback,
          demo: true,
          provider: 'local-knowledge-fallback',
          model: 'local-knowledge-v2',
        };
      }
      throw new HttpError(502, '搭配服务暂时未能完成：' + (error.message || '请重试这条消息。'));
    }
  });

  addRoute('POST', '/api/outfit-chat/day-plan', ({ body }) => {
    let input;
    try {
      input = readDayPlanInput(body);
    } catch (error) {
      throw new HttpError(400, error.message);
    }
    return planOutfitDay(input);
  });

  addRoute('POST', '/api/shopping-insights', async ({ body }) => {
    let input;
    try {
      input = await readShoppingInput(body);
    } catch (error) {
      throw new HttpError(400, error.message);
    }
    const runtime = currentRuntime();
    return shoppingInsights(input, runtime.adapters);
  });

  addRoute('POST', '/api/tryon-critic', async ({ body }) => {
    const items = Array.isArray(body?.items) ? body.items.slice(0, 2) : [];
    if (!items.length || items.some((it) => !it?.resultImageUrl)) {
      throw new HttpError(400, '请先生成至少一张试穿效果图，再进行 AI 上身诊断。');
    }
    const scene = clean(body?.scene) || '日常通勤与约会';
    const personSummary = clean(body?.personSummary) || '标准体型参考人物';
    const note = clean(body?.note);
    const uploadsRoot = path.resolve(publicDir, '..', 'uploads');
    const seedRoot = path.resolve(publicDir, 'seed');

    async function loadLocalDataUrl(urlPath) {
      const raw = String(urlPath || '').trim();
      let resolved;
      if (raw.startsWith('/uploads/')) {
        resolved = path.resolve(uploadsRoot, '.' + raw.slice('/uploads'.length));
        if (!resolved.startsWith(uploadsRoot + path.sep)) throw new Error('无效的试穿结果路径');
      } else if (raw.startsWith('/seed/')) {
        resolved = path.resolve(seedRoot, '.' + raw.slice('/seed'.length));
        if (!resolved.startsWith(seedRoot + path.sep)) throw new Error('无效的示例图路径');
      } else {
        throw new Error('仅支持站内生成的试穿结果图');
      }
      const bytes = await readFile(resolved);
      const ext = path.extname(resolved).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      return `data:${mime};base64,${bytes.toString('base64')}`;
    }

    let preparedImages;
    try {
      preparedImages = await Promise.all(
        items.map(async (item, index) => ({
          id: index === 0 ? 'A' : 'B',
          label: clean(item.label) || (index === 0 ? '款色 A' : '款色 B'),
          garmentName: clean(item.garmentName) || clean(item.label) || '目标单品',
          category: clean(item.category) || 'top',
          dataUrl: await loadLocalDataUrl(item.resultImageUrl),
        }))
      );
    } catch (error) {
      throw new HttpError(400, error.message || '无法读取试穿结果图');
    }

    const isCompare = preparedImages.length === 2;
    const runtime = currentRuntime();

    function buildLocalCritic(fallbackReason = null) {
      const first = preparedImages[0];
      const second = preparedImages[1];
      const isFormal = /正式|商务|西装|见客户/.test(scene + note);
      return {
        demo: true,
        provider: fallbackReason ? 'local-knowledge-fallback' : 'local-knowledge-demo',
        model: 'local-knowledge-v2',
        fallbackReason,
        mode: isCompare ? 'dual-compare' : 'single-tryon',
        verdict: isFormal ? '建议微调搭配' : '推荐购入',
        winner: isCompare ? first.id : null,
        winnerLabel: isCompare ? first.label : null,
        winnerReason: isCompare
          ? `对比两张上身效果图，${first.label} 与人物身形轮廓及「${scene}」正式度衔接更稳重；${second.label} 层次更柔和，适合偏轻松休闲场合。`
          : null,
        scores: {
          fit: 88,
          colorHarmony: 86,
          sceneFit: isFormal ? 78 : 90,
        },
        summary: isCompare
          ? `已对「${first.label}」与「${second.label}」两张真人上身图完成综合诊断：整体肩线与衣长比例自然，优先推荐 ${first.label} 用于「${scene}」。`
          : `「${first.garmentName}」穿在${personSummary}身上整体肩线与衣长比例协调，未压低身高，适配「${scene}」。`,
        highlights: [
          '肩线与袖长落点自然，整体轮廓利落不臃肿',
          '与当前人物下装及肤色对比度适中，视觉重心平衡',
        ],
        risks: [
          isFormal ? '若需出席严格商务正装场合，建议外层改为结构感更强的西装款' : '实际面料垂感与透气度仍需结合商家详情页成分标签确认',
        ],
        stylingTip: '建议保持内搭干净低饱和，下装选垂感直筒线条，用同色系鞋包收口即可提升精致度。',
      };
    }

    if (!runtime.configured) {
      return buildLocalCritic(null);
    }

    const systemPrompt = [
      '你是搭了么「AI 上身视觉复审专家」。你会看到 1 张或 2 张已经由虚拟试穿模型生成的真人上身效果图。',
      '请严格基于画面中衣服穿在人身上的真实视觉呈现，结合目标场景与人物信息，从版型合身度、色彩协调度、场景适配度三个维度给出专业、克制、诚实的买前复审意见。',
      '不要编造画面看不出的面料成分或防水性能；所有文字用自然中文。',
      '必须返回严格 JSON（禁止 Markdown）：',
      JSON.stringify({
        verdict: '推荐购入 / 建议微调搭配 / 慎买或换款 三选一',
        winner: isCompare ? 'A 或 B（单图填 null）' : null,
        winnerReason: isCompare ? '一句话说明为什么该款色上身效果胜出' : null,
        scores: { fit: 85, colorHarmony: 85, sceneFit: 85 },
        summary: '一句 50 字以内的核心上身诊断结论',
        highlights: ['上身视觉亮点 1', '上身视觉亮点 2'],
        risks: ['需要注意的版型/配色/场合风险 1'],
        stylingTip: '一句具体可落地的配搭或尺码微调建议',
      }),
    ].join('\n');

    const userContent = [
      ...preparedImages.flatMap((img) => [
        { type: 'text', text: `上身效果图 ${img.id}（${img.label} · ${img.garmentName}，部位：${img.category}）` },
        { type: 'image_url', image_url: { url: img.dataUrl } },
      ]),
      {
        type: 'text',
        text: JSON.stringify({
          mode: isCompare ? '双色上身决胜评选' : '单件上身诊断',
          personSummary,
          scene,
          note: note || undefined,
        }),
      },
    ];

    try {
      const raw = await runtime.adapters.analyzeShopping([
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ]);
      const clampScore = (v, fallback = 82) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(40, Math.min(99, Math.round(n))) : fallback;
      };
      const winnerId = isCompare && ['A', 'B'].includes(String(raw?.winner || '').toUpperCase())
        ? String(raw.winner).toUpperCase()
        : null;
      const winnerObj = preparedImages.find((img) => img.id === winnerId) || null;
      return {
        demo: false,
        provider: runtime.provider,
        model: runtime.model,
        fallbackReason: null,
        mode: isCompare ? 'dual-compare' : 'single-tryon',
        verdict: clean(raw?.verdict) || '推荐购入',
        winner: winnerId,
        winnerLabel: winnerObj?.label || null,
        winnerReason: clean(raw?.winnerReason) || null,
        scores: {
          fit: clampScore(raw?.scores?.fit, 86),
          colorHarmony: clampScore(raw?.scores?.colorHarmony, 85),
          sceneFit: clampScore(raw?.scores?.sceneFit, 84),
        },
        summary: clean(raw?.summary) || '已完成上身视觉复审。',
        highlights: Array.isArray(raw?.highlights) ? raw.highlights.map(clean).filter(Boolean).slice(0, 4) : [],
        risks: Array.isArray(raw?.risks) ? raw.risks.map(clean).filter(Boolean).slice(0, 3) : [],
        stylingTip: clean(raw?.stylingTip) || '',
      };
    } catch (error) {
      if (error.code === 'ModelArts.81006' || /HTTP (401|403|429)/.test(error.message || '')) {
        return buildLocalCritic(`华为云 MaaS 当前不可用（${error.code || '配额/鉴权受限'}），已自动切换本地规则复审引擎`);
      }
      return buildLocalCritic('云端视觉复审超时或格式异常，已自动切换本地规则复审引擎');
    }
  });

  addRoute('POST', '/api/size-chart/parse', async ({ body }) => {
    const dataUrl = String(body?.dataUrl || '').trim();
    if (!dataUrl.startsWith('data:image/')) {
      throw new HttpError(400, '请上传有效的淘宝尺码表截图（JPG/PNG/WebP）。');
    }
    const runtime = currentRuntime();
    if (!runtime.configured) {
      throw new HttpError(503, '未配置华为云 MaaS，暂无法自动识别尺码表截图，可先使用一键示例尺码表或手动填写。');
    }
    const systemPrompt = [
      '你是电商服装尺码表 OCR 解析助手。请从用户上传的商品尺码表截图中提取各尺码的厘米数值。',
      '只返回严格 JSON（禁止 Markdown），格式如下：',
      JSON.stringify({
        garmentType: 'top 或 bottom',
        sizes: [
          { size: 'S', lengthCm: 66, chestCm: 112, shoulderCm: 48, sleeveCm: 58 },
          { size: 'M', lengthCm: 68, chestCm: 118, shoulderCm: 50, sleeveCm: 60 },
        ],
      }),
      '规则：所有尺寸统一换算为数字（单位厘米），无法识别的字段填 null；最多返回 6 个常见尺码（XS/S/M/L/XL/XXL）。',
    ].join('\n');
    try {
      const raw = await runtime.adapters.analyzeShopping([
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: dataUrl } },
            { type: 'text', text: '请提取这张尺码表截图中的各尺码衣长、胸围、肩宽、袖长（单位 cm）。' },
          ],
        },
      ]);
      const toNum = (v) => {
        const n = Number(v);
        return Number.isFinite(n) && n >= 20 && n <= 200 ? Math.round(n * 10) / 10 : null;
      };
      const sizes = (Array.isArray(raw?.sizes) ? raw.sizes : [])
        .map((row) => ({
          size: clean(row?.size).toUpperCase().slice(0, 8),
          lengthCm: toNum(row?.lengthCm),
          chestCm: toNum(row?.chestCm),
          shoulderCm: toNum(row?.shoulderCm),
          sleeveCm: toNum(row?.sleeveCm),
        }))
        .filter((row) => row.size && (row.lengthCm || row.chestCm || row.shoulderCm))
        .slice(0, 6);
      if (!sizes.length) throw new Error('未能从截图中识别出有效尺码数字，请裁近尺码表后重试。');
      return {
        provider: runtime.provider,
        model: runtime.model,
        garmentType: raw?.garmentType === 'bottom' ? 'bottom' : 'top',
        sizes,
      };
    } catch (error) {
      throw new HttpError(502, '尺码表识别失败：' + (error.message || '请检查图片清晰度或手动填写尺码数据。'));
    }
  });

  addRoute('POST', '/api/garment/analyze', async ({ body }) => {
    const rawDataUrl = String(body?.dataUrl || '').trim();
    const rawImageUrl = String(body?.imageUrl || '').trim();
    const fileHint = clean(body?.fileHint).slice(0, 40);

    let dataUrl = rawDataUrl;
    if (!dataUrl && rawImageUrl) {
      const uploadsRoot = path.resolve(publicDir, '..', 'uploads');
      const seedRoot = path.resolve(publicDir, 'seed');
      let resolved = null;
      if (rawImageUrl.startsWith('/uploads/')) {
        resolved = path.resolve(uploadsRoot, '.' + rawImageUrl.slice('/uploads'.length));
        if (!resolved.startsWith(uploadsRoot + path.sep)) resolved = null;
      } else if (rawImageUrl.startsWith('/seed/')) {
        resolved = path.resolve(seedRoot, '.' + rawImageUrl.slice('/seed'.length));
        if (!resolved.startsWith(seedRoot + path.sep)) resolved = null;
      }
      if (!resolved) throw new HttpError(400, '请提供有效的站内商品图片。');
      const bytes = await readFile(resolved);
      const ext = path.extname(resolved).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      dataUrl = `data:${mime};base64,${bytes.toString('base64')}`;
    }
    if (!dataUrl.startsWith('data:image/')) {
      throw new HttpError(400, '缺少有效的商品图片数据。');
    }

    const inferFallback = (reason = null) => {
      const hint = fileHint || '';
      const isBottom = /裤|裙|牛仔裤|西裤|短裤/.test(hint);
      const isDress = /连衣裙|大衣|长款风衣|长裙/.test(hint);
      const isOuter = /外套|夹克|茄克|风衣|冲锋衣|西装|羽绒/.test(hint);
      const category = isDress ? 'dress' : isBottom ? 'bottom' : 'top';
      const wardrobeCategory = isOuter ? 'outer' : isBottom ? 'bottom' : 'top';
      return {
        demo: true,
        provider: reason ? 'local-heuristic-fallback' : 'local-heuristic',
        category,
        wardrobeCategory,
        photoType: 'auto',
        name: hint && /[\u4e00-\u9fa5]/.test(hint) ? hint : category === 'bottom' ? '候选下装单品' : isOuter ? '候选外套单品' : '候选上装单品',
        color: '中性色',
        style: '日常通勤',
        material: '常规面料',
        season: '春秋冬',
        fit: '标准合身',
        fallbackReason: reason,
      };
    };

    const runtime = currentRuntime();
    if (!runtime.configured) return inferFallback(null);

    const systemPrompt = [
      '你是电商服装商品图视觉建档助手。请仔细观察这张淘宝/电商服装图片，自动提取关键属性。',
      '必须只返回严格 JSON（禁止 Markdown），字段如下：',
      JSON.stringify({
        category: 'top（上装/短外套） 或 bottom（裤子/半裙） 或 dress（连衣裙/长款过膝大衣）',
        wardrobeCategory: 'top 或 outer 或 bottom',
        photoType: 'flat-lay（平铺/挂拍/白底无真人） 或 model（真人模特穿着展示）',
        name: '8~14字精炼中文商品名（含颜色与款型，如：深棕翻领工装短夹克）',
        color: '主色中文名（如：深棕色、米白色、藏青色、炭黑色）',
        style: '风格标签（如：工装休闲、利落通勤、法式温柔）',
        material: '目测面料质感（如：斜纹棉质、针织毛线、西装垂感）',
        season: '春秋 / 冬季 / 夏季 / 四季',
        fit: '修身 / 合身 / 宽松廓形',
      }),
      '规则：不要编造品牌名或价格；严格按画面中的真实主色与款式填写。',
    ].join('\n');

    try {
      const raw = await runtime.adapters.analyzeShopping([
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: dataUrl } },
            { type: 'text', text: '请识别这件衣服的品类、图片类型、颜色、款型名称与风格。' },
          ],
        },
      ]);
      const cat = ['top', 'bottom', 'dress'].includes(raw?.category) ? raw.category : 'top';
      const wCat = ['top', 'outer', 'bottom'].includes(raw?.wardrobeCategory)
        ? raw.wardrobeCategory
        : cat === 'bottom' ? 'bottom' : 'top';
      const pType = ['flat-lay', 'model'].includes(raw?.photoType) ? raw.photoType : 'auto';
      return {
        demo: false,
        provider: runtime.provider,
        model: runtime.model,
        category: cat,
        wardrobeCategory: wCat,
        photoType: pType,
        name: clean(raw?.name).slice(0, 24) || '候选服装单品',
        color: clean(raw?.color).slice(0, 12) || '中性色',
        style: clean(raw?.style).slice(0, 16) || '日常百搭',
        material: clean(raw?.material).slice(0, 16) || '常规面料',
        season: clean(raw?.season).slice(0, 8) || '春秋冬',
        fit: clean(raw?.fit).slice(0, 12) || '合身',
        fallbackReason: null,
      };
    } catch (error) {
      return inferFallback(error.message || '云端视觉识别暂不可用');
    }
  });
}
