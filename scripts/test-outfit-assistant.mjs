import assert from 'node:assert/strict';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { createOutfitReviewServer } from '../server/outfit-assistant/http.js';
import { planOutfitDay, readDayPlanInput } from '../server/outfit-assistant/day-plan.js';
import { loadColorImages } from '../server/outfit-assistant/images.js';
import { availableScenes, knowledgeEntries, knowledgeMarkdown, resolveScenes } from '../server/outfit-assistant/knowledge.js';
import { maasSettings } from '../server/outfit-assistant/maas.js';
import { colorMessages, observationMessages, repairReviewMessages, reviewMessages } from '../server/outfit-assistant/prompts.js';
import { readShoppingInput, shoppingInsights, taobaoSearch } from '../server/outfit-assistant/shopping.js';
import { maasAdapters, reviewGarments } from '../server/outfit-assistant/workflow.js';

const photos = [
  { id: 'A', dataUrl: 'data:image/jpeg;base64,AAAA', evidence: { id: 'A', digest: 'sample-a' } },
  { id: 'B', dataUrl: 'data:image/jpeg;base64,AAAB', evidence: { id: 'B', digest: 'sample-b' } },
];
const groundTruth = { colors: { A: '09 黑色', B: '38 深棕色' } };

function composeReview(context, references) {
  return {
    summary: '测试词，不是模型真值',
    byScene: Object.fromEntries(context.sceneProfiles.map(({ id: scene, knowledgeIds }) => [scene, {
      options: [{
        condition: null,
        recommendedIds: [scene === 'work' || context.observations.length === 1 ? 'A' : 'B'],
        reason: '用于验证货色绑定及知识检索。',
        pairing: '试验搭配',
      }],
      references: references ?? [
        scene === 'work' || context.observations.length === 1 ? 'image:A' : 'image:B',
        'kb:' + knowledgeIds[0],
      ],
    }])),
    ask: ['需核对成衣尺码表'],
  };
}

const tones = { A: '黑色', B: '深橄榄绿' };
const observe = async photo => ({ visual: { color: tones[photo.id], category: '外套', silhouette: '直筒工装' } });

test('当前贵阳一默认模型和接口不再使用下线型号', () => {
  const cfg = maasSettings({ MAAS_API_KEY: 'unit-test-placeholder' });
  assert.equal(cfg.visionModel, 'deepseek-v4.1-flash-1017');
  assert.equal(cfg.endpoint, 'https://api.modelarts-maas.com/v2/chat/completions');
  assert.throws(() => maasSettings({}), /MAAS_API_KEY/);
});

test('两张图独立识别，发现与商家款色的冲突，并检索雨天和两种场合知识', async () => {
  const inputs = [];
  const result = await reviewGarments({
    photos, city: 'shanghai', sameProductConfirmed: true, details: groundTruth,
  }, {
    observe: async photo => { inputs.push(photo.id); return observe(photo); },
    forecasts: async () => ({ shanghai: { min: 8, max: 13, apparent: 9, code: 61, wind: 17, precipitation: 75 } }),
    compose: async context => composeReview(context),
  });
  assert.deepEqual(inputs, ['A', 'B']);
  assert.deepEqual(result.observations.map(({ merchantColor, colorCheck }) => [merchantColor, colorCheck]),
    [['09 黑色', 'aligned'], ['38 深棕色', 'review']]);
  assert.equal(result.observations[1].visual.color, '深橄榄绿');
  assert.deepEqual(result.reviews.map(({ scene, options }) => [scene, options[0].recommendation]),
    [['work', '09 黑色'], ['date', '38 深棕色']]);
  assert.deepEqual(result.colorNotices.map(({ id, label, photoTone }) => [id, label, photoTone]),
    [['B', '38 深棕色', '深橄榄绿']]);
  assert.doesNotMatch(JSON.stringify(result.reviews), /橄榄绿/);
  const [system, user] = reviewMessages(result);
  assert.doesNotMatch(system.content, /\b(?:unknown|neither)\b/);
  assert.ok(!Object.hasOwn(JSON.parse(user.content).observations[1].visual, 'color'));
  assert.equal(result.weather.status, 'available');
  for (const expected of ['kb:work-dress-code', 'kb:date-planning', 'kb:layering', 'kb:rain', 'merchant:color:B', 'weather']) {
    assert.ok(result.referenceIds.includes(expected));
  }
  assert.ok(result.missingDetails.some(({ field }) => field === 'fabric'));
  assert.ok(!JSON.stringify(result).includes('data:image'));
});

test('单张图遇到天气失败仍能点评，未加载的天气引用会被拦住', async () => {
  const input = { photos: photos.slice(0, 1), scenes: ['work'], city: 'shanghai' };
  const provider = {
    observe,
    forecasts: async () => { throw new Error('weather unavailable'); },
    compose: async context => composeReview(context),
  };
  const result = await reviewGarments(input, provider);
  assert.equal(result.weather.status, 'unavailable');
  assert.ok(!result.referenceIds.includes('weather'));
  assert.deepEqual(result.variants, [{ id: 'A', label: '款色 A' }]);
  assert.deepEqual(result.colorNotices, []);
  await assert.rejects(reviewGarments(input, {
    ...provider, compose: async context => composeReview(context, ['image:A', 'weather']),
  }), /无效引用/);
});

test('两图未经同款确认、色号标签错位和重复照片均会在识图前拒绝', async () => {
  const adapters = {
    observe: async () => assert.fail('输入校验应先执行'),
    compose: async () => assert.fail('输入校验应先执行'),
  };
  await assert.rejects(reviewGarments({ photos }, adapters), /同一商品/);
  await assert.rejects(reviewGarments({
    photos: [photos[0]], details: { colors: { B: '38 深棕' } },
  }, adapters), /款色资料/);
  await assert.rejects(reviewGarments({
    photos: [photos[0], { ...photos[0], id: 'B' }], sameProductConfirmed: true,
  }, adapters), /不同款色/);
});

test('导入文档和运行时共享同一个知识库', () => {
  const ids = knowledgeEntries.map(entry => entry.id);
  assert.equal(new Set(ids).size, ids.length);
  const markdown = knowledgeMarkdown();
  for (const { id, source } of knowledgeEntries) {
    assert.ok(markdown.includes('编号 ' + id));
    assert.ok(markdown.includes(source));
  }
  for (const { id, label, aliases, knowledgeIds } of availableScenes) {
    assert.ok(markdown.includes(label));
    assert.ok(knowledgeIds.every(entryId => ids.includes(entryId)));
    for (const name of [id, label, ...aliases]) {
      assert.equal(resolveScenes([name])[0].id, id);
    }
  }
});

test('全部预设场景可以进入点评，返回相应的场景知识', async () => {
  const scenes = availableScenes.map(({ id }) => id);
  const result = await reviewGarments({ photos: [photos[0]], scenes }, {
    observe, compose: async context => composeReview(context),
  });
  assert.deepEqual(result.reviews.map(({ scene }) => scene), scenes);
  assert.equal(result.knowledgeVersion, '2.0');
  for (const { knowledgeIds } of result.sceneProfiles) {
    assert.ok(knowledgeIds.every(id => result.referenceIds.includes('kb:' + id)));
  }
});

test('草坪婚礼保留原词，复合行程可结合多场景，陌生场景使用通用规则', async () => {
  const mixed = '拍完毕业照去参加家宴';
  const newScene = '社区志愿服务要搬物料';
  const result = await reviewGarments({ photos: [photos[0]], scenes: ['草坪婚礼', mixed, newScene] }, {
    observe,
    compose: async context => {
      assert.equal(context.sceneProfiles[0].requested, '草坪婚礼');
      const [system, user] = reviewMessages(context);
      assert.match(system.content, /"wedding":.*"custom-1":.*"custom-2":/);
      assert.equal(JSON.parse(user.content).sceneProfiles[1].label, mixed);
      return composeReview(context);
    },
  });
  assert.deepEqual(result.reviews.map(({ scene, label }) => [scene, label]),
    [['wedding', '婚礼宾客'], ['custom-1', mixed], ['custom-2', newScene]]);
  assert.deepEqual(result.sceneProfiles[1].knowledgeIds,
    ['scene-context', 'family-table', 'seated-fit', 'graduation-camera', 'camera-necks-and-patterns']);
  assert.deepEqual(result.sceneProfiles[2].knowledgeIds, ['scene-context']);
  const [flight] = resolveScenes(['落地后直接见客户']);
  assert.ok(flight.knowledgeIds.includes('client-formality'));
  assert.ok(flight.knowledgeIds.includes('business-trip-capsule'));
  assert.ok(result.referenceIds.includes('kb:wedding-terrain'));
  assert.ok(!result.referenceIds.includes('kb:office-commute'));
  assert.throws(() => resolveScenes(['HIKING', '徒步']), /重复的场景/);
});

test('大风温差和商品版型关键词会带入对应的规则', async () => {
  const result = await reviewGarments({ photos: [photos[0]], scenes: ['business-trip'], city: 'shanghai',
    note: '在旧衣上量肩宽、胸围、内长和尺寸，核对尺码表。' }, {
    observe,
    forecasts: async () => ({ shanghai: { max: 28, min: 16, apparent: 18, wind: 32, code: 1, precipitation: 5 } }),
    compose: async context => composeReview(context),
  });
  for (const id of ['business-trip-capsule', 'wind-exposure', 'heat-exposure', 'temperature-swing', 'measure-garment']) {
    assert.ok(result.referenceIds.includes('kb:' + id), id);
  }
  assert.ok(!result.referenceIds.includes('kb:rain'));
  assert.ok(!result.referenceIds.includes('kb:date-planning'));
});

test('明确着装限制时可以拒绝两款，两色图片与对应场景知识均需引用', async () => {
  const input = { photos, scenes: ['见客户'], sameProductConfirmed: true, note: '明确要求商务正装。' };
  function compose(context, references) {
    const raw = composeReview(context, references);
    raw.byScene.client.options[0].recommendedIds = [];
    return raw;
  }
  const result = await reviewGarments(input, {
    observe, compose: async context => compose(context, ['image:A', 'image:B', 'kb:client-formality']),
  });
  assert.equal(result.reviews[0].options[0].recommendation, '两款都不建议');
  await assert.rejects(reviewGarments(input, {
    observe, compose: async context => compose(context, ['image:A', 'kb:client-formality']),
  }), /引用对应的商品图/);
  await assert.rejects(reviewGarments(input, {
    observe, compose: async context => compose(context, ['image:A', 'image:B', 'kb:hard-constraints']),
  }), /缺少对应的场景知识引用/);
});

test('缺条件时输出实际分支，款色文字取自商家，内部值从展示文案移除', async () => {
  const input = { photos, scenes: ['见客户'], sameProductConfirmed: true, details: groundTruth };
  function compose(context, conditions = ['允许商务休闲', '要求商务正装']) {
    const raw = composeReview(context, ['image:A', 'image:B', 'kb:client-formality']);
    raw.byScene.client.options = [{
      condition: conditions[0], recommendedIds: ['B'], reason: '允许工装时用暖中性色内搭。', pairing: '搭米白针织。',
    }, {
      condition: conditions[1], recommendedIds: [], reason: '有大贴袋，应返回 `neither`。', pairing: '换规整西装外套。',
    }];
    return raw;
  }
  const result = await reviewGarments(input, { observe, compose: async context => compose(context) });
  const options = result.reviews[0].options;
  assert.deepEqual(options.map(({ condition, recommendation }) => [condition, recommendation]),
    [['允许商务休闲', '38 深棕色'], ['要求商务正装', '两款都不建议']]);
  assert.doesNotMatch(options[1].reason, /返回|neither/);
  await assert.rejects(reviewGarments(input, {
    observe, compose: async context => compose(context, ['允许商务休闲', '允许商务休闲']),
  }), /不同的适用条件/);
  await assert.rejects(reviewGarments(input, {
    observe, compose: async context => {
      const raw = compose(context);
      raw.byScene.client.options[0].recommendedIds = ['unknown'];
      return raw;
    },
  }), /点评的款色/);
});

test('款色取对应色卡优先，无匹配色卡时取官方主图，平铺观察继续用于版型', async () => {
  const source = (id, colorCode) => ({ colorCode, photo: photos.find(photo => photo.id === id) });
  const calls = [];
  const result = await reviewGarments({
    photos, details: groundTruth, sameProductConfirmed: true,
    colorImages: {
      A: { swatch: source('A', '38'), officialMain: source('A', '09') },
      B: { officialMain: source('B', '38'), swatch: source('B', '38') },
    },
  }, {
    observe,
    observeTone: async ({ id }, kind) => {
      calls.push([id, kind]);
      return { tone: id === 'A' ? '深蓝色' : '深灰褐色' };
    },
    compose: async context => composeReview(context),
  });
  assert.deepEqual(calls, [['A', 'officialMain'], ['B', 'swatch']]);
  assert.deepEqual(result.variants.map(({ label }) => label), ['09 黑色', '38 深棕色']);
  assert.deepEqual(result.observations.map(({ colorAssessment, colorCheck }) => [colorAssessment.source, colorAssessment.tone, colorCheck]),
    [['officialMain', '深蓝色', 'review'], ['swatch', '深灰褐色', 'aligned']]);
  assert.equal(result.observations[1].visual.silhouette, '直筒工装');
  assert.equal(result.observations[1].visual.color, '深橄榄绿');
  assert.deepEqual(result.colorNotices.map(({ label, source }) => [label, source]), [['09 黑色', 'officialMain']]);
  assert.match(result.colorNotices[0].message, /官方主图识别为「深蓝色」/);
  const [messages] = colorMessages(photos[0].dataUrl, { swatch: true });
  assert.match(messages.content[1].text, /只看布面/);
});

test('色卡色调为空时用同色号主图', async () => {
  const entry = { colorCode: '09', photo: photos[0] };
  const calls = [];
  const result = await reviewGarments({
    photos: [photos[0]], details: { colors: { A: '09 黑色' } },
    colorImages: { A: { swatch: entry, officialMain: entry } },
  }, {
    observe,
    observeTone: async (_, kind) => {
      calls.push(kind);
      return { tone: kind === 'swatch' ? null : '黑色' };
    },
    compose: async context => composeReview(context),
  });
  assert.deepEqual(calls, ['swatch', 'officialMain']);
  assert.equal(result.observations[0].colorAssessment.source, 'officialMain');
  assert.deepEqual(result.colorNotices, []);
});

test('黑色与深灰及含混的色调放进图片详情，只有明确跨色系单独提示', async () => {
  for (const [brownTone, status] of [['深灰褐色', 'aligned'], ['深橄榄绿或棕绿色', 'detail'], ['深橄榄绿', 'review']]) {
    const result = await reviewGarments({
      photos, sameProductConfirmed: true, details: groundTruth,
      colorImages: {
        A: { swatch: { colorCode: '09', photo: photos[0] } },
        B: { swatch: { colorCode: '38', photo: photos[1] } },
      },
    }, {
      observe,
      observeTone: async ({ id }) => ({ tone: id === 'A' ? '深灰色' : brownTone }),
      compose: async context => composeReview(context),
    });
    assert.deepEqual(result.variants.map(({ label }) => label), ['09 黑色', '38 深棕色']);
    assert.deepEqual(result.observations.map(({ colorCheck }) => colorCheck), ['detail', status]);
    assert.deepEqual(result.imageDetails.map(({ label }) => label),
      status === 'detail' ? ['09 黑色', '38 深棕色'] : ['09 黑色']);
    assert.equal(result.imageDetails[0].message, '面料色卡近看呈「深灰色」。');
    assert.deepEqual(result.colorNotices.map(({ label }) => label), status === 'review' ? ['38 深棕色'] : []);
  }
});

test('清单按相对路径读取 100 像素色卡，保留原图指纹和实际送图尺寸', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'outfit-color-'));
  const asset = join(dir, 'swatch.png');
  const manifest = join(dir, 'sources.json');
  t.after(async () => {
    await Promise.allSettled([unlink(asset), unlink(manifest)]);
    await rmdir(dir);
  });
  await sharp({ create: { width: 100, height: 100, channels: 3, background: '#4d453b' } }).png().toFile(asset);
  await writeFile(manifest, JSON.stringify({ A: { swatch: { colorCode: '09', path: 'swatch.png' } } }));
  const { A: { swatch } } = await loadColorImages(manifest);
  const { width, height, original, digest } = swatch.photo.evidence;
  assert.deepEqual([width, height, original.width, original.height], [300, 300, 100, 100]);
  assert.notEqual(digest, original.digest);
});

test('双端共用的点评接口校验确认和重复图片，并返回商家款色及图片详情', async t => {
  const server = createOutfitReviewServer({
    observe: async photo => ({ visual: { color: photo.id === 'A' ? '深灰色' : '深橄榄绿/棕绿色' } }),
    compose: async context => composeReview(context),
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/outfit-reviews';
  const catalog = await (await fetch(url + '/scenes')).json();
  assert.equal(catalog.scenes.length, availableScenes.length);
  const image = async background => 'data:image/jpeg;base64,' +
    (await sharp({ create: { width: 300, height: 300, channels: 3, background } }).jpeg().toBuffer()).toString('base64');
  const photos = [
    { merchantColor: '09 黑色', dataUrl: await image('#303030') },
    { merchantColor: '38 深棕色', dataUrl: await image('#493830') },
  ];
  const payload = { product: '优衣库 486816', photos, scene: 'client', confirmed: true };
  const submit = body => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await submit({ ...payload, confirmed: false })).status, 400);
  const duplicate = await submit({ ...payload, photos: [photos[0], { ...photos[1], dataUrl: photos[0].dataUrl }] });
  assert.equal(duplicate.status, 400);
  const response = await submit(payload);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.variants.map(({ label }) => label), ['09 黑色', '38 深棕色']);
  assert.deepEqual(result.imageDetails.map(({ id }) => id), ['A', 'B']);
  assert.deepEqual(result.colorNotices, []);
  assert.equal(result.reviews[0].scene, 'client');
  assert.doesNotMatch(JSON.stringify(result), /data:image/);
});

test('单图点评直连视觉模型一次，保留商家款色并展示可读的回答', async t => {
  const settings = maasSettings({
    MAAS_API_KEY: 'unit-test-placeholder',
    MAAS_TEXT_MODEL: 'test-text-only-model',
  });
  const requests = [];
  const answers = [
    JSON.stringify({
      summary: '不适合要求防水鞋的行程。',
      choice: 'skip', reason: '商家未标防水。', pairing: '换有明确防水说明的鞋。',
      photoTone: '深橄榄绿', ask: ['核对款号。'], references: ['invalid-ref'],
    }),
    '可穿去干燥的短途步行。搭配直筒裤。',
    '{"summary":"这件可以穿。","choice":"wear","reason":"场合允许。","pairing":"',
  ];
  const fetchLocal = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== settings.endpoint) return fetchLocal(url, options);
    requests.push(JSON.parse(options.body));
    if (requests.length > answers.length) {
      return Response.json({ error: { code: 'ModelArts.81006', message: 'The resource is frozen.' } }, { status: 403 });
    }
    return Response.json({ choices: [{ message: { content: answers[requests.length - 1] } }] });
  });
  const server = createOutfitReviewServer(maasAdapters(settings));
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/outfit-reviews';
  const image = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#493830' } }).jpeg().toBuffer();
  const dataUrl = 'data:image/jpeg;base64,' + image.toString('base64');
  const payload = { product: 'Levi’s 501 牛仔裤', photos: [{ merchantColor: '38 深棕色', dataUrl }],
    scene: '持续大雨步行，要求商家明确标防水', confirmed: true,
    details: { sku: '00501', fabric: '100% 棉', colors: { A: '会覆盖吗' } } };
  async function submit(body, status = 200) {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) });
    assert.equal(response.status, status);
    return response.json();
  }
  const result = await submit(payload);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, 'deepseek-v4.1-flash-1017');
  const [imagePart, textPart] = requests[0].messages[1].content;
  assert.equal(imagePart.image_url.url, dataUrl);
  assert.deepEqual(JSON.parse(textPart.text), {
    product: payload.product, merchantColor: '38 深棕色', scene: payload.scene,
    merchantDetails: { sku: '00501', fabric: '100% 棉' },
  });
  assert.deepEqual(result.variants, [{ id: 'A', label: '38 深棕色' }]);
  assert.equal(result.reviews[0].options[0].recommendation, '不建议这件');
  assert.equal(result.colorNotices[0].photoTone, '深橄榄绿');
  assert.doesNotMatch(JSON.stringify(result), /invalid-ref|data:image/);
  const plain = await submit({ ...payload, scene: 'work' });
  assert.equal(requests.length, 2);
  assert.equal(JSON.parse(requests[1].messages[1].content[1].text).scene, '上班通勤');
  assert.equal(plain.summary, answers[1]);
  assert.deepEqual(plain.reviews, []);
  const partial = await submit(payload);
  assert.equal(requests.length, 3);
  assert.equal(partial.summary, '这件可以穿。');
  assert.equal(partial.reviews[0].options[0].recommendation, '38 深棕色');
  const frozen = await submit(payload, 503);
  assert.equal(requests.length, 4);
  assert.equal(frozen.error, '云端点评服务暂不可用，请在服务恢复后重试。');
});

test('聊天三轮配齐整套、只换雨鞋、保留用户外套赴下班约会', async t => {
  let turn = 0, seenImages = 0;
  const areasByTurn = [
    ['top','bottom','shoes','bag','accessories'], ['shoes'], ['top','bottom','shoes','bag','accessories'],
  ];
  const slotIds = ['outerwear','top','bottom','shoes','bag','accessories'];
  areasByTurn.push(...slotIds.map(slot => [slot]));
  const server = createOutfitReviewServer({
    observe: async () => { seenImages++; return { visual: { category: '夹克', color: '橄榄绿', silhouette: '直筒宽松' } }; },
    composeChat: async messages => {
      const { writable, card } = JSON.parse(messages[1].content);
      assert.deepEqual(Object.keys(writable), areasByTurn[turn]);
      assert.equal(card.find(item => item.slot === 'outerwear').item, '优衣库 486816 · 38 深棕色');
      assert.doesNotMatch(messages[1].content, /橄榄绿|data:image/);
      turn++;
      return { reply: '搭配建议', changes: Object.fromEntries(slotIds.map(slot =>
        [slot, { item: '第' + turn + '轮 ' + slot, tip: '搭配说明' }])) };
    },
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/outfit-chat';
  const image = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#493830' } }).jpeg().toBuffer();
  async function chat(body) {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, 200);
    return response.json();
  }
  const first = await chat({ message: '上班商务休闲，配一套', photo: { slot: 'outerwear', title: '优衣库 486816',
    merchantColor: '38 深棕色', dataUrl: 'data:image/jpeg;base64,' + image.toString('base64') } });
  assert.equal(first.card.length, 6);
  const second = await chat({ message: '只换雨天的鞋、其他别动', card: first.card });
  assert.deepEqual(second.changed, ['shoes']);
  assert.deepEqual(second.card.filter(item => item.slot !== 'shoes'), first.card.filter(item => item.slot !== 'shoes'));
  const third = await chat({ message: '保留外套改成下班约会的搭配', card: second.card });
  assert.deepEqual(third.card[0], first.card[0]);
  for (const slot of slotIds) {
    const edited = await chat({ message: '换一件合适的', target: slot, card: third.card });
    assert.deepEqual(edited.changed, [slot]);
    assert.deepEqual(edited.card.filter(item => item.slot !== slot), third.card.filter(item => item.slot !== slot));
  }
  assert.equal(seenImages, 1);
});

test('一天搭配在没有 MaaS 的情况下锁住外套，只在下午更换雨天鞋', async t => {
  const server = createOutfitReviewServer({});
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/outfit-chat/day-plan';
  const choices = await (await fetch(url + '/scenes')).json();
  assert.ok(choices.scenes.some(({ id }) => id === 'rain'));
  const anchor = '优衣库 U 工装茄克 486816 · 38 深棕色';
  const scenes = ['client-casual', 'rain', 'date'];
  const card = [
    ['outerwear', anchor], ['top', '浅色针织衫'], ['bottom', '深灰直筒西裤'],
    ['shoes', '普通黑色德比鞋'], ['bag', '深棕色斜挎包'], ['accessories', '深色皮带和简约手表'],
  ].map(([slot, item]) => ({ slot, item, tip: '沿用当前搭配。' }));
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ anchor, scenes, card }) });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.totalChanges, 1);
  assert.deepEqual(result.stages.map(stage => stage.changes.map(({ slot }) => slot)), [[], ['shoes'], []]);
  assert.ok(result.stages.every(stage => stage.card[0].item === anchor && stage.card[0].fixed));
  assert.match(result.stages[1].carry, /折叠伞/);
  assert.deepEqual(result.stages[2].card, result.stages[1].card);
  assert.ok(result.stages.every(stage => !stage.conflicts.length));

  const fromScratch = planOutfitDay(readDayPlanInput({ anchor, scenes }));
  assert.equal(fromScratch.totalChanges, 0);
  assert.match(fromScratch.stages[0].card.find(({ slot }) => slot === 'shoes').item, /防泼水/);
  const formal = planOutfitDay(readDayPlanInput({ anchor, scenes: ['client-formal', 'rain', 'date'], card }));
  assert.match(formal.stages[0].conflicts.join(''), /锁定外套/);
  assert.equal(formal.stages[0].card[0].item, anchor);

  const lockedShoes = card.map(piece => piece.slot === 'shoes' ? { ...piece, fixed: true } : piece);
  const heavyRain = planOutfitDay(readDayPlanInput({ anchor, card: lockedShoes, scenes: ['client-casual', 'heavy-rain', 'date'] }));
  assert.match(heavyRain.stages[1].conflicts.join(''), /保留的鞋/);
  assert.equal(heavyRain.stages[1].card.find(({ slot }) => slot === 'shoes').item, '普通黑色德比鞋');
});

test('淘宝分享可落到官方搜索，评价数仅统计可追溯的去重样本', async t => {
  const server = createOutfitReviewServer({
    analyzeShopping: async messages => {
      const content = messages[1].content;
      assert.ok(content.some(part => part.type === 'image_url'));
      const data = JSON.parse(content[0].text);
      assert.deepEqual(data.pastedReviews.map(({ id }) => id), ['T1', 'T2']);
      return { samples: [
        { evidence: 'T1', quote: '袖子偏长', topics: [{ name: 'sizing', sentiment: 'negative' }] },
        { evidence: 'T2', quote: '面料略薄', topics: [{ name: 'fabric', sentiment: 'negative' }] },
        { evidence: 'S1', quote: '袖子偏长' },
        { evidence: 'T2', quote: '假的评价' },
      ], materialSummary: '以成分标签为准。' };
    },
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/shopping-insights';
  const image = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#f7f7f7' } }).jpeg().toBuffer();
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    share: '【淘宝】https://item.taobao.com/item.htm?id=486816 「深棕工装外套」',
    reviews: '袖子偏长，我平时穿 M。\n面料略薄，春天穿可以。',
    material: '聚酯纤维 70%，粘纤 30%', currentPrice: '199',
    reviewScreenshot: 'data:image/jpeg;base64,' + image.toString('base64'),
  }) });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.candidates.status, 'search-only');
  assert.deepEqual(result.candidates.products, []);
  assert.equal(new URL(result.searchUrl).searchParams.get('q'), '深棕工装外套');
  assert.equal(result.originalUrl, 'https://item.taobao.com/item.htm?id=486816');
  assert.equal(result.currentPrice, '199.00');
  assert.equal(result.analysis.sampleCount, 2);
  assert.deepEqual(result.analysis.samples.map(({ quote }) => quote), ['袖子偏长', '面料略薄']);
  assert.doesNotMatch(JSON.stringify(result), /data:image/);
});

test('联盟适配器按官方格式签名，只返回有有效淘宝链接的候选', async () => {
  assert.equal(taobaoSearch({}), null);
  const fixtures = {
    tbk_dg_material_optional_upgrade_response: { result_list: { map_data: [
      { item_id: 'original', publish_info: { click_url: '//item.taobao.com/item.htm?id=123' }, item_basic_info: { title: '原商品' } },
      { item_id: 'candidate', publish_info: { click_url: '//s.click.taobao.com/example' }, item_basic_info: { title: '示例候选', shop_title: '示例店铺' },
        price_promotion_info: { final_promotion_price: '169.9' } },
      { item_id: 'fake', publish_info: { click_url: 'https://taobao.com.example.com/invalid' }, item_basic_info: { title: '无效链接' } },
    ] } },
  };
  const search = taobaoSearch({
    TAOBAO_TBK_APP_KEY: 'test-app', TAOBAO_TBK_APP_SECRET: 'test-secret', TAOBAO_TBK_ADZONE_ID: '12345',
  }, async (url, options) => {
    assert.equal(url, 'https://eco.taobao.com/router/rest');
    assert.equal(options.body.get('q'), '工装外套');
    assert.equal(options.body.get('method'), 'taobao.tbk.dg.material.optional.upgrade');
    assert.match(options.body.get('timestamp'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.match(options.body.get('sign'), /^[A-F0-9]{32}$/);
    assert.ok(!options.body.toString().includes('test-secret'));
    return { ok: true, json: async () => fixtures };
  });
  assert.deepEqual(await search('工装外套', '123'), [{
    id: 'candidate', title: '示例候选', shop: '示例店铺', estimatedPrice: '169.90', url: 'https://s.click.taobao.com/example',
  }]);
  const input = await readShoppingInput({ share: 'https://s.tb.cn/example', query: '工装外套', currentPrice: '199' });
  const result = await shoppingInsights(input, { searchProducts: search });
  assert.equal(result.originalUrl, 'https://s.tb.cn/example');
  assert.equal(result.candidates.products.find(product => product.id === 'candidate').priceDifference, '-29.10');
});

test('穿搭聊天可选当天预报，改日程或天气不可用仍给搭配', async t => {
  let forecastCalls = 0;
  const contexts = [];
  const server = createOutfitReviewServer({
    observe: async () => assert.fail('本次未上传照片'),
    forecasts: async () => {
      if (++forecastCalls > 1) throw new Error('weather provider unavailable');
      return { shanghai: { date: '2026-12-08', min: 7, max: 11, apparent: 8, wind: 18, code: 61,
        condition: '雨', precipitation: 75 } };
    },
    composeChat: async messages => {
      const context = JSON.parse(messages[1].content);
      contexts.push(context);
      return { reply: '按你的场合搭配。', changes: Object.fromEntries(
        Object.keys(context.writable).map(slot => [slot, { item: '基础搭配', tip: '穿法建议' }])) };
    },
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/outfit-chat';
  const { cities } = await (await fetch(url + '/weather-cities')).json();
  assert.deepEqual(cities.find(city => city.id === 'shanghai'), { id: 'shanghai', name: '上海' });
  const submit = body => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await submit({ message: '今天上班怎么穿', weatherCity: 'unknown' })).status, 400);
  const today = await (await submit({ message: '今天上班怎么穿', weatherCity: 'shanghai' })).json();
  assert.match(today.weatherNote, /上海 2026-12-08 · 7–11°C.*75%/);
  assert.ok(contexts[0].knowledge.some(entry => entry.id === 'rain'));
  assert.equal(contexts[0].weather.status, 'available');
  const future = await (await submit({ message: '只换鞋，其他别动', history: ['明天上班怎么穿'],
    weatherCity: 'shanghai', card: today.card })).json();
  assert.match(future.weatherNote, /指定了日期/);
  assert.deepEqual(contexts[1].weather, { status: 'other-day' });
  assert.equal(forecastCalls, 1);
  const unavailable = await (await submit({ message: '今天约会怎么穿', weatherCity: 'shanghai' })).json();
  assert.match(unavailable.weatherNote, /上海预报暂不可用/);
  assert.equal(unavailable.card.length, 6);
  assert.equal(contexts[2].weather.status, 'unavailable');
});

test('识图阶段传递目标商品名定位全身图单品，但不泄露商家色号', async () => {
  const observeOptions = [];
  const result = await reviewGarments({
    photos: [photos[0]],
    product: 'Levi’s 501 Original 牛仔裤 00501-0115',
    scenes: ['client'],
    details: { colors: { A: 'Rinse 深靛蓝' } },
  }, {
    observe: async (photo, _emitRaw, options) => {
      observeOptions.push(options);
      return { visual: { category: '下装', color: '深蓝色', silhouette: '直筒' } };
    },
    compose: async context => composeReview(context),
  });
  assert.equal(result.workflowVersion, 'garment-review-v6');
  assert.equal(result.repairAttempts, 0);
  assert.deepEqual(observeOptions, [{ target: 'Levi’s 501 Original 牛仔裤 00501-0115' }]);
  const [msg] = observationMessages(photos[0].dataUrl, observeOptions[0]);
  assert.match(msg.content[1].text, /Levi’s 501 Original 牛仔裤/);
  assert.match(msg.content[1].text, /模特全身照/);
  assert.doesNotMatch(msg.content[1].text, /深靛蓝/);
});

test('主方案空条件配补充分支时平滑补为当前条件，双空条件仍严格拒绝', async () => {
  const input = { photos: [photos[0]], product: '优衣库 486816', scenes: ['client'], details: { colors: { A: '38 深棕色' } } };
  const result = await reviewGarments(input, {
    observe,
    compose: async context => {
      const raw = composeReview(context, ['image:A', 'kb:client-formality']);
      raw.byScene.client.options = [
        { condition: null, recommendedIds: ['A'], reason: '对方明确接受商务休闲。', pairing: '搭素色衬衫和直筒西裤。' },
        { condition: '需要上台或视频出镜', recommendedIds: ['A'], reason: '镜头下需提亮内搭。', pairing: '换浅灰或浅蓝衬衫。' },
      ];
      return raw;
    },
  });
  assert.deepEqual(result.reviews[0].options.map(o => o.condition), ['当前条件', '需要上台或视频出镜']);
  await assert.rejects(reviewGarments(input, {
    observe,
    compose: async context => {
      const raw = composeReview(context, ['image:A', 'kb:client-formality']);
      raw.byScene.client.options = [
        { condition: null, recommendedIds: ['A'], reason: '理由1', pairing: '搭配1' },
        { condition: null, recommendedIds: [], reason: '理由2', pairing: '搭配2' },
      ];
      return raw;
    },
  }), /不同的适用条件/);
});

test('点评遗漏商品图引用时触发一次精准自修复闭环，修复失败仍拦截', async () => {
  const input = { photos: [photos[0]], product: '优衣库 486816', scenes: ['client'], details: { colors: { A: '38 深棕色' } } };
  const repairErrors = [];
  const repaired = await reviewGarments(input, {
    observe,
    compose: async context => composeReview(context, ['kb:client-formality']),
    repairReview: async (context, invalidReply, errorMessage) => {
      repairErrors.push(errorMessage);
      const msgs = repairReviewMessages(context, invalidReply, errorMessage);
      assert.equal(msgs.length, 4);
      assert.match(msgs[3].content, /缺少 image:A/);
      return composeReview(context, ['image:A', 'kb:client-formality']);
    },
  });
  assert.equal(repaired.repairAttempts, 1);
  assert.match(repairErrors[0], /缺少 image:A/);
  assert.ok(repaired.reviews[0].references.includes('image:A'));

  await assert.rejects(reviewGarments(input, {
    observe,
    compose: async context => composeReview(context, ['kb:client-formality']),
    repairReview: async context => composeReview(context, ['kb:client-formality']),
  }), /引用对应的商品图/);
});
