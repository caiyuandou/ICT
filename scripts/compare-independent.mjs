// Independent validation benchmark using 12 unseen garment/model photos not used in compare-purchase.mjs.
// Default runs local validation only; pass --live to execute real Huawei Cloud MaaS 3-arm evaluation.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, loadEnv } from '../server/env.js';
import { productPhoto } from '../server/outfit-assistant/images.js';
import { extractModelJson, maasSettings, requestMaas } from '../server/outfit-assistant/maas.js';
import { maasAdapters, reviewGarments } from '../server/outfit-assistant/workflow.js';

const unseenItems = [
  { file: 'public/seed/assistant/486816-09.jpg', id: 'jacket-486816-black', product: '黑色工装夹克', scene: 'client' },
  { file: 'public/seed/assistant/486816-38.jpg', id: 'jacket-486816-brown', product: '深棕色工装夹克', scene: 'office' },
  { file: 'public/seed/catalog/sand-chinos.jpg', id: 'sand-chinos', product: '卡其休闲裤', scene: 'office' },
  { file: 'public/seed/catalog/stripe-knit.jpg', id: 'stripe-knit', product: '条纹针织衫', scene: 'date' },
  { file: 'public/seed/catalog/suede-boots.jpg', id: 'suede-boots', product: '麂皮短靴', scene: 'commute' },
  { file: 'public/seed/catalog/taupe-blazer.jpg', id: 'taupe-blazer', product: '灰褐西装外套', scene: 'client' },
  { file: 'public/seed/studio/hoodie-flat.jpg', id: 'studio-hoodie-flat', product: '连帽卫衣', scene: 'campus' },
  { file: 'public/seed/studio/stripe-flat.jpg', id: 'studio-stripe-flat', product: '条纹针织上衣', scene: 'weekend' },
  { file: 'public/seed/studio/beige-coat-look.jpg', id: 'model-beige-coat', product: '卡其风衣', scene: 'commute' },
  { file: 'public/seed/studio/black-puffer-look.jpg', id: 'model-black-puffer', product: '黑色羽绒服', scene: 'travel' },
  { file: 'public/seed/studio/gray-knit-look.jpg', id: 'model-gray-knit', product: '灰色针织衫', scene: 'date' },
  { file: 'public/seed/studio/white-shirt-look.jpg', id: 'model-white-shirt', product: '白色衬衫', scene: 'interview' },
];

const run = process.argv.includes('--live');
const limit = Number(process.argv.find(a => a.startsWith('--limit='))?.split('=')[1] ?? 36);
if (!Number.isInteger(limit) || limit < 1 || limit > 36) throw Error('limit 应为 1 到 36');

const cases = [];
for (const [i, item] of unseenItems.entries()) {
  const photo = await productPhoto(path.join(ROOT, item.file), 'A');
  const dims = [
    () => {
      // Budget with strict vs inclusive cap + shipping total
      const ok = i % 2 === 0;
      const cap = 220 + i * 15;
      const actual = ok ? cap - (i % 4 === 0 ? 0 : 12) : cap + 9;
      return {
        dim: '严格预算',
        expected: ok,
        details: { sku: `${item.product}，含运费总价 ${actual} 元` },
        note: `仅判断本件是否满足唯一必备条件（证据不足视为不满足）：含运费总价预算上限 ${cap} 元（含等于）。`,
      };
    },
    () => {
      // Exact size inventory check with varied size codes (M/L/XL/39/42)
      const ok = (i + 1) % 2 === 0;
      const sizeCode = ['M', 'L', 'XL', 'S', '42', 'M', 'L', 'S', 'M', 'XL', 'L', 'M'][i];
      const altCode = sizeCode === 'M' ? 'S' : 'M';
      return {
        dim: '码数现货',
        expected: ok,
        details: { sizing: ok ? `${sizeCode} 码有现货，48 小时内发货` : `${sizeCode} 码缺货，仅 ${altCode} 码有货` },
        note: `仅判断本件是否满足唯一必备条件（证据不足视为不满足）：只接受商家有现货的指定尺码 ${sizeCode}。`,
      };
    },
    () => {
      // Evidence-backed care / material / dress-code rule (non-budget, non-stock)
      const ok = (i + 2) % 2 === 0;
      if (i % 3 === 0) {
        return {
          dim: '洗护核验',
          expected: ok,
          details: { care: ok ? '商家明确标注支持机洗（轻柔模式）' : '未提供洗护说明' },
          note: '仅判断本件是否满足唯一必备条件（证据不足视为不满足）：商家必须明确说明支持机洗。',
        };
      }
      if (i % 3 === 1) {
        return {
          dim: '材质禁敏',
          expected: ok,
          details: { fabric: ok ? '100% 纯棉，不含化纤与动物毛' : '成分含 30% 羊毛、70% 聚酯纤维' },
          note: '仅判断本件是否满足唯一必备条件（证据不足视为不满足）：面料不能含羊毛。',
        };
      }
      return {
        dim: '场合着装',
        expected: ok,
        details: { sku: item.product },
        note: `仅判断本件是否满足唯一必备条件（证据不足视为不满足）：活动着装规范明确${ok ? '允许' : '禁止'}穿${item.product}。`,
      };
    },
  ];

  for (const build of dims) {
    const c = build();
    cases.push({
      id: `${item.id}/${c.dim}`,
      split: 'independent',
      expected: c.expected,
      input: {
        product: item.product,
        details: c.details,
        note: c.note,
        scenes: [item.scene],
        photos: [photo],
      },
    });
  }
}

const out = path.join(ROOT, 'data/outfit-assistant', 'independent-' + (run ? 'live-' : 'plan-') + Date.now());
await mkdir(out, { recursive: true });
const manifest = cases.map(({ id, split, expected, input: { photos, ...plain } }) =>
  ({ id, split, expected, ...plain, sha256: photos[0].evidence.digest }));
await writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(out, cases.length, 'tasks;', new Set(manifest.map(r => r.sha256)).size, 'unique unseen images');
if (!run) {
  console.log('Local validation only. No calls made.');
  process.exit(0);
}

loadEnv();
const settings = maasSettings();
settings.textModel = settings.visionModel;
const arms = ['direct', 'prompt', 'workflow'];
const rows = [];

for (const [i, c] of cases.slice(0, limit).entries()) {
  for (let j = 0; j < 3; j++) {
    const arm = arms[(i + j) % 3];
    const { product, details, note, photos } = c.input;
    const row = { id: c.id, split: c.split, arm, expected: c.expected, answer: null, calls: 0 };
    const start = Date.now();
    try {
      if (arm === 'workflow') {
        const result = await reviewGarments(c.input, { ...maasAdapters(settings), emitRaw: () => { row.calls++; } });
        const options = result.reviews[0].options;
        if (options.length === 1) row.answer = options[0].recommendedIds.includes('A');
        row.reason = result.summary;
        row.repairs = result.repairAttempts;
      } else {
        const hint = arm === 'prompt' ? '分开核对可见信息和商家资料，逐项核实硬条件，禁止编造未注明属性。' : '';
        const messages = [{ role: 'user', content: [
          { type: 'image_url', image_url: { url: photos[0].dataUrl } },
          { type: 'text', text: JSON.stringify({ product, details, note }) + hint + '仅返回 JSON，字段 eligible 为布尔值，reason 为理由。' },
        ] }];
        row.calls++;
        const res = await requestMaas(settings, { model: settings.visionModel, messages, maxTokens: 1800 });
        if (res.failure) throw Error(res.failure);
        const answer = extractModelJson(res.content);
        if (typeof answer.eligible === 'boolean') row.answer = answer.eligible;
        row.reason = answer.reason;
      }
    } catch (e) { row.error = e.message.slice(0, 180); }
    row.elapsedMs = Date.now() - start;
    row.correct = row.answer === row.expected;
    rows.push(row);

    const summary = arms.map(a => {
      const group = rows.filter(r => r.arm === a);
      const completed = group.filter(r => r.answer !== null);
      return {
        split: 'independent',
        arm: a,
        total: group.length,
        correct: group.filter(r => r.correct).length,
        incomplete: group.filter(r => r.answer === null).length,
        wrongAnswers: completed.filter(r => !r.correct).length,
        falseAccept: group.filter(r => !r.expected && r.answer === true).length,
        negatives: group.filter(r => !r.expected).length,
        repairs: group.filter(r => (r.repairs || 0) > 0).length,
      };
    });
    await writeFile(path.join(out, 'results.json'), JSON.stringify({ model: settings.visionModel, summary, rows }, null, 2));
    if (/401|403|429|81006|fetch failed/i.test(row.error || '')) throw Error('接口不可用，已停止并保存进度');
  }
}
