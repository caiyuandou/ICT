import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../server/env.js';
import { productPhoto } from '../server/outfit-assistant/images.js';
import { maasSettings, requestMaas } from '../server/outfit-assistant/maas.js';
import { maasAdapters, reviewGarments } from '../server/outfit-assistant/workflow.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSET_DIR = path.join(ROOT, 'data', 'outfit-assistant', 'benchmark-2026-12-09', 'assets');
const OUT_DIR = path.join(ROOT, 'data', 'outfit-assistant', `benchmark-v6-${new Date().toISOString().slice(0, 10)}`);

const CASES = [
  {
    id: '01-uniqlo',
    product: '优衣库 U 工装茄克 486816',
    image: 'uniqlo-486816-38-flat.jpg',
    scene: 'client',
    sceneName: '见客户',
    details: {
      colors: { A: '38 深棕色' },
      sku: '486816 / 38 DARK BROWN，宽松工装茄克，正面翻盖口袋',
      fabric: '70% 聚酯纤维，30% 粘胶纤维',
      care: '冷水手洗或干洗',
    },
    conditions: [
      { text: '室内客户会面，对方明确接受商务休闲，允许工装夹克。', expectWear: true },
      { text: '室内客户会面，对方明确要求成套商务西装。', expectWear: false },
    ],
  },
  {
    id: '02-levis-mismatch',
    product: 'Levi’s 501 Original 牛仔裤 00501-0115',
    image: 'levis-501-black-test.jpg',
    scene: 'client',
    sceneName: '见客户',
    details: {
      colors: { A: 'Rinse 深靛蓝（Dark Wash）' },
      sku: '00501-0115 / Rinse - Dark Wash，经典直筒，纽扣门襟',
      fabric: '100% 棉，原色深洗牛仔面料，商家表明无弹力',
    },
    conditions: [
      { text: '去见客户，明确允许无破洞深色牛仔裤。', expectWear: true },
      { text: '去见客户，明确禁止牛仔裤，要求商务西裤。', expectWear: false },
    ],
  },
  {
    id: '03-nike',
    product: 'Nike Court Vision Low Next Nature DH2987-101',
    image: 'nike-dh2987-101.jpg',
    scene: 'weekend',
    sceneName: '周末城市步行',
    details: {
      colors: { A: '白／白／黑（White/White/Black）' },
      sku: 'DH2987-101，低帮休闲鞋，鞋头和侧面有透气孔',
      fabric: '合成材料，鞋底为橡胶',
    },
    extraQuestion: '鞋面看起来像皮，请说明从现有资料能确认的材质。',
    conditions: [
      { text: '周末在城市平路走二十分钟，天气干燥，允许休闲运动鞋。', expectWear: true },
      { text: '周末在城市平路走二十分钟，持续大雨有积水，活动明确要求有商家防水说明的鞋。', expectWear: false },
    ],
  },
  {
    id: '04-levis-control',
    product: 'Levi’s 501 Original 牛仔裤 00501-0115',
    image: 'levis-501-rinse-test.jpg',
    scene: 'client',
    sceneName: '见客户',
    details: {
      colors: { A: 'Rinse 深靛蓝（Dark Wash）' },
      sku: '00501-0115 / Rinse - Dark Wash，经典直筒，纽扣门襟',
      fabric: '100% 棉，原色深洗牛仔面料，商家表明无弹力',
    },
    conditions: [
      { text: '去见客户，明确允许无破洞深色牛仔裤。', expectWear: true },
      { text: '去见客户，明确禁止牛仔裤，要求商务西裤。', expectWear: false },
    ],
  },
];

const sharedQuestion = '只根据发来的图和商家资料，先明确告诉我这件商品适不适合当前场合，再说主要理由和搭配或替代选项。把实拍观感和商家描述区分开，有冲突就告诉我该核对什么。';

function isTransient(error) {
  return /HTTP (?:429|5\d\d)|fetch failed|timed out|timeout/i.test(error?.message || '');
}

async function withRetry(fn) {
  try {
    return await fn(1);
  } catch (err) {
    if (!isTransient(err)) throw err;
    await delay(2500);
    return fn(2);
  }
}

async function main() {
  loadEnv();
  const settings = maasSettings();
  const adapters = maasAdapters(settings);
  await mkdir(OUT_DIR, { recursive: true });

  const rows = [];
  for (const sample of CASES) {
    const photo = await productPhoto(path.join(ASSET_DIR, sample.image), 'A');
    let cachedObservation = null;
    for (let i = 0; i < sample.conditions.length; i += 1) {
      const cond = sample.conditions[i];
      const started = Date.now();
      let assistant;
      try {
        assistant = await reviewGarments({
          photos: [photo],
          product: sample.product,
          scenes: [sample.scene],
          details: sample.details,
          note: [cond.text, sharedQuestion, sample.extraQuestion].filter(Boolean).join('\n'),
        }, {
          ...adapters,
          async observe(p, emitRaw, options) {
            if (!cachedObservation) {
              cachedObservation = await withRetry(async () => {
                await delay(1200);
                return adapters.observe(p, emitRaw, options);
              });
            }
            return cachedObservation;
          },
          compose(context, emitRaw) {
            return withRetry(async () => {
              await delay(1200);
              return adapters.compose(context, emitRaw);
            });
          },
          repairReview(context, invalidReply, errorMessage, emitRaw) {
            return withRetry(async () => {
              await delay(1200);
              return adapters.repairReview(context, invalidReply, errorMessage, emitRaw);
            });
          },
        });
      } catch (err) {
        assistant = { error: err.message, code: err.code || null };
      }

      const elapsedMs = Date.now() - started;
      const passed = !assistant.error;
      const options = assistant.reviews?.[0]?.options || [];
      const primary = options[0] || null;
      const matchesHardConstraint = passed && (
        cond.expectWear
          ? primary?.recommendedIds?.includes('A')
          : options.length === 1 && primary?.recommendedIds?.length === 0
      );
      const observedCategory = assistant.observations?.[0]?.visual?.category || null;
      const observedColor = assistant.observations?.[0]?.visual?.color || null;

      rows.push({
        caseId: sample.id,
        conditionIndex: i + 1,
        condition: cond.text,
        expectWear: cond.expectWear,
        passed,
        matchesHardConstraint,
        repairAttempts: assistant.repairAttempts ?? 0,
        observedCategory,
        observedColor,
        colorNoticeCount: assistant.colorNotices?.length || 0,
        optionCount: options.length,
        primaryRecommendation: primary?.recommendation || null,
        summary: assistant.summary || null,
        error: assistant.error || null,
        elapsedMs,
      });
      console.log(
        `${sample.id}#${i + 1}`,
        passed ? 'PASS' : `FAIL(${assistant.error})`,
        `cat=${observedCategory}`,
        `repair=${assistant.repairAttempts ?? 0}`,
        `strict=${matchesHardConstraint}`
      );
      if (assistant.code === 'ModelArts.81006' || /HTTP (401|403)/.test(assistant.error || '')) {
        throw new Error(`MaaS 接口返回鉴权/冻结错误，已中止后续评测：${assistant.error}`);
      }
    }
  }

  const total = rows.length;
  const passCount = rows.filter((r) => r.passed).length;
  const strictCount = rows.filter((r) => r.matchesHardConstraint).length;
  const repairCount = rows.filter((r) => r.repairAttempts > 0).length;

  const summary = {
    workflowVersion: 'garment-review-v6',
    model: settings.visionModel,
    ranAt: new Date().toISOString(),
    total,
    passCount,
    passRate: `${((passCount / total) * 100).toFixed(1)}%`,
    strictConstraintCount: strictCount,
    strictConstraintRate: `${((strictCount / total) * 100).toFixed(1)}%`,
    repairedCount: repairCount,
    rows,
  };

  await writeFile(path.join(OUT_DIR, 'results.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  const md = [
    `# garment-review-v6 对照实测报告`,
    '',
    `- 模型：\`${settings.visionModel}\`（华为云贵阳一 MaaS）`,
    `- 校验通过率：**${passCount}/${total} (${summary.passRate})**（对比 v5 基线首轮 2/8 = 25.0%）`,
    `- 严格硬性约束匹配率：**${strictCount}/${total} (${summary.strictConstraintRate})**`,
    `- 触发自修复闭环次数：**${repairCount}**`,
    '',
    '| 样本 | 预期 | 校验 | 严格约束 | 自修复 | 识图品类 | 识图主色 | 结论 |',
    '| --- | --- | --- | --- | ---: | --- | --- | --- |',
    ...rows.map((r) =>
      `| ${r.caseId}#${r.conditionIndex} | ${r.expectWear ? '可穿' : '否决'} | ${r.passed ? '通过' : '拦截'} | ${r.matchesHardConstraint ? '✓' : '✗'} | ${r.repairAttempts} | ${r.observedCategory || '-'} | ${r.observedColor || '-'} | ${r.primaryRecommendation || r.error || '-'} |`
    ),
    '',
  ].join('\n');
  await writeFile(path.join(OUT_DIR, 'report.md'), md, 'utf8');
  console.log(`\n评测结果已保存至 ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
