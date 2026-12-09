import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadEnv } from '../server/env.js';
import { productPhoto } from '../server/outfit-assistant/images.js';
import { extractModelJson, maasSettings, requestMaas } from '../server/outfit-assistant/maas.js';
import {
  baselineInstruction, baselineMessages, baselinePromptVersion,
  comparisonInstruction, comparisonMessages,
} from '../server/outfit-assistant/prompts.js';

const { values, positionals } = parseArgs({
  options: {
    out: { type: 'string', default: 'data/outfit-assistant/maas-baseline' },
  },
  allowPositionals: true,
});

async function main() {
  if (positionals.length !== 2) {
    throw new Error('用法：node scripts/maas-garment-baseline.mjs <09 黑色 JPG> <38 深棕 JPG> [--out 目录]');
  }
  loadEnv();
  const config = maasSettings();
  if (config.apiVersion !== 'v2') throw new Error('双图基线需要使用 MaaS V2');
  const photos = await Promise.all(positionals.map((path, index) => productPhoto(path, 'AB'[index])));
  if (photos[0].evidence.digest === photos[1].evidence.digest) throw new Error('两张商品图相同');
  const output = resolve(values.out);
  await mkdir(output, { recursive: true });
  const run = await mkdtemp(join(output, '486816-'));
  const write = (file, body) => writeFile(join(run, file), JSON.stringify(body, null, 2) + '\n', 'utf8');
  await write('manifest.json', {
    kind: 'live-base-model-baseline',
    caseId: 'UNIQLO-486816',
    blindInputs: photos.map(photo => photo.evidence),
    labelsForHumanAssessmentOnly: { A: '09 黑色', B: '38 深棕色' },
    promptVersion: baselinePromptVersion,
    singleImagePrompt: baselineInstruction,
    comparisonPrompt: comparisonInstruction,
    comparisonOrder: ['A', 'B'],
    knowledgeUsed: false,
  });
  console.log('基线留档目录 ' + run);
  const evaluate = async (id, messages) => {
    const reply = await requestMaas(config, { model: config.visionModel, messages });
    await write('raw-' + id + '.json', reply.record);
    if (reply.failure) throw new Error('样本 ' + id + '：' + reply.failure);
    const parsed = extractModelJson(reply.content);
    await write('parsed-' + id + '.json', parsed);
    console.log('收到 ' + id + ' 的真实 MaaS 响应');
    return parsed;
  };
  for (const photo of photos) await evaluate(photo.id, baselineMessages(photo.dataUrl));
  await evaluate('comparison', comparisonMessages(photos));
  await write('status.json', { completed: true, endedAt: new Date().toISOString() });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
