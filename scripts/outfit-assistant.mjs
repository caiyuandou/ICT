import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadColorImages, productPhoto } from '../server/outfit-assistant/images.js';
import { availableScenes, knowledgeMarkdown } from '../server/outfit-assistant/knowledge.js';
import { maasSettings } from '../server/outfit-assistant/maas.js';
import { maasAdapters, reviewGarments } from '../server/outfit-assistant/workflow.js';
import { loadEnv } from '../server/env.js';

const { values, positionals } = parseArgs({
  options: {
    out: { type: 'string', default: 'data/outfit-assistant/reviews' },
    product: { type: 'string' },
    city: { type: 'string' },
    scene: { type: 'string', multiple: true },
    note: { type: 'string' },
    details: { type: 'string' },
    'color-images': { type: 'string' },
    'same-product': { type: 'boolean' },
  },
  allowPositionals: true,
});

function formatReview({ summary, variants, reviews, imageDetails, colorNotices, followUp, knowledge, sceneProfiles }) {
  const paragraphs = [summary, '**对比款色**　' + variants.map(({ label }) => label).join('、')];
  const ruleTitles = new Map(knowledge.map(({ id, title }) => ['kb:' + id, title]));
  const requestedScenes = new Map(sceneProfiles.map(({ id, requested }) => [id, requested]));
  for (const { scene, label, options, references } of reviews) {
    const requested = requestedScenes.get(scene);
    paragraphs.push('## ' + (requested && requested !== scene ? requested : label));
    for (const { condition, recommendation, reason, pairing } of options) {
      paragraphs.push('**' + (condition ? condition + ' · ' : '') + recommendation + '**', reason + ' ' + pairing);
    }
    const rules = references.map(id => ruleTitles.get(id)).filter(Boolean);
    paragraphs.push('参考规则　' + rules.join('、'));
  }
  if (colorNotices.length) {
    paragraphs.push('## 图片色差提示', ...colorNotices.map(({ message }) => '- ' + message));
  }
  if (imageDetails.length) {
    paragraphs.push('<details>\n<summary>图片详情</summary>', imageDetails.map(({ label, message }) =>
      '- **' + label + '**　' + message).join('\n'), '</details>');
  }
  if (followUp.length) {
    paragraphs.push('## 可补充的信息', followUp.map(item => '- ' + item).join('\n'));
  }
  return paragraphs.join('\n\n') + '\n';
}

async function main() {
  const [command, ...files] = positionals;
  if (command === 'export-knowledge' && !files.length) {
    console.log(knowledgeMarkdown());
    return;
  }
  if (command === 'list-scenes' && !files.length) {
    console.log(JSON.stringify(availableScenes.map(({ id, label, aliases, focus }) => ({ id, label, aliases, focus })), null, 2));
    return;
  }
  if (command !== 'review' || files.length < 1 || files.length > 2) {
    throw new Error('用法：node scripts/outfit-assistant.mjs review <图A> [图B --same-product]，或使用 list-scenes、export-knowledge');
  }
  loadEnv();
  const adapters = maasAdapters(maasSettings());
  const photos = await Promise.all(files.map((file, index) => productPhoto(file, 'AB'[index])));
  const details = values.details ? JSON.parse(await readFile(values.details, 'utf8')) : undefined;
  const colorImages = values['color-images'] ? await loadColorImages(values['color-images']) : undefined;
  const output = resolve(values.out);
  await mkdir(output, { recursive: true });
  const run = await mkdtemp(join(output, 'review-'));
  console.log('工作流留档目录 ' + run);
  const write = (name, body) => writeFile(join(run, name + '.json'), JSON.stringify(body, null, 2) + '\n', 'utf8');
  const result = await reviewGarments({
    photos,
    product: values.product,
    city: values.city,
    scenes: values.scene,
    note: values.note,
    details,
    colorImages,
    sameProductConfirmed: values['same-product'],
  }, { ...adapters, emitRaw: (step, response) => write('raw-' + step, response) });
  await write('result', result);
  const review = formatReview(result);
  await writeFile(join(run, 'review.md'), review, 'utf8');
  console.log(review);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
