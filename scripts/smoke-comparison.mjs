import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const inputs = process.env.COMPARE_EVAL_INPUT;
const output = process.env.COMPARE_EVAL_OUTPUT;
const expectedFailure = process.env.COMPARE_EXPECT_FAILURE === '1';
const root = '/api/tryon-comparisons';
if (!inputs || !output) throw new Error('Set COMPARE_EVAL_INPUT and COMPARE_EVAL_OUTPUT for the four-image fixtures');
await mkdir(output, { recursive: true });

function session() {
  let cookie;
  return async (path, { body, method = body ? 'POST' : 'GET', expected = 200, binary = false } = {}) => {
    const response = await fetch(base + path, { method, headers: { ...(cookie ? { cookie } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000) });
    const received = response.headers.get('set-cookie');
    if (received) cookie = received.split(';', 1)[0];
    if (response.status !== expected) {
      const error = await response.json().catch(() => ({}));
      throw new Error(`${method} ${path.replace(/provider-images\/[^/]+/, 'provider-images/<token>')}: ${response.status} ${error.error || ''}`);
    }
    if (!binary) return response.json();
    assert.match(response.headers.get('cache-control'), /no-store/);
    return Buffer.from(await response.arrayBuffer());
  };
}

const client = session();
const stranger = session();
assert.equal((await client(root)).enabled, true);
await stranger(root);
const encodeImage = async file => `data:image/png;base64,${(await readFile(join(inputs, file))).toString('base64')}`;
const post = (route, body) => client(root + route, { body });
const get = id => client(`${root}/${id}`).then(response => response.comparison);
const photo = await encodeImage('aera-native-clean.png');
await client(`${root}/assets`, { body: { kind: 'person', source: 'photo', dataUrl: photo }, expected: 400 });
assert.equal((await client('/api/profile')).models.some(x => /aera/i.test(x.imageUrl)), false);

const created = [];
const evidence = [];
async function addImage(body) {
  const asset = await post('/assets', body);
  created.push(asset.id);
  return asset;
}

async function waitFor(id, callback) {
  const deadline = Date.now() + 360000;
  while (Date.now() < deadline) {
    const value = await get(id);
    if (callback(value.colors)) return value;
    await delay(1800);
  }
  throw new Error('双款色任务等待超时');
}

const isSettled = color => !['queued', 'running'].includes(color.status);
async function retryTransient(comparison) {
  for (let pass = 0; pass < 2; pass++) {
    const retryable = comparison.colors.filter(color => color.status === 'failed' &&
      /DownstreamUnavailable|ServiceUnavailable|InternalError|Throttling/.test(color.error || ''));
    if (!retryable.length) break;
    await delay(3500 * (pass + 1));
    for (const color of retryable) await post(`/${comparison.id}/colors/${color.id}/retry`, {});
    comparison = await waitFor(comparison.id, slots => slots.every(isSettled));
  }
  return comparison;
}
async function verifyResults(model, comparison) {
  for (const [index, color] of comparison.colors.entries()) {
    assert.equal(color.status, 'succeeded', color.error || color.label);
    assert.ok(color.requestId, '生成服务必须返回请求号');
    assert.ok(color.resultUrl, '试穿结果必须来自私有素材路由');
    assert.notEqual(color.resultUrl, color.garmentUrl);
    const image = await client(color.resultUrl, { binary: true });
    assert.ok(image.length > 1024);
    await stranger(color.resultUrl, { expected: 404 });
    const file = `${model}-${index === 0 ? 'ink' : 'khaki'}.image`;
    await writeFile(join(output, file), image);
    evidence.push({ model, label: color.label, file, comparisonId: comparison.id, personId: comparison.personId,
      garmentId: color.garmentId, taskId: color.attemptId, requestId: color.requestId,
      seconds: (Date.parse(color.finishedAt) - Date.parse(color.startedAt)) / 1000 });
  }
}

try {
  const reference = await addImage({ kind: 'person', source: 'reference', referenceId: 'female-standard' });
  const ink = await addImage({ kind: 'garment', dataUrl: await encodeImage('coat-ink.png') });
  const khaki = await addImage({ kind: 'garment', dataUrl: await encodeImage('coat-khaki.png') });
  const colors = [{ label: '墨蓝', garmentId: ink.id }, { label: '卡其', garmentId: khaki.id }];
  const start = (personId, colors) => post('', { productName: '评测风衣', confirmed: true, personId, colors });
  await client(root, { body: { productName: '错误图片', confirmed: true, personId: reference.id,
    colors: [{ label: '墨蓝', garmentId: ink.id }, { label: '卡其', garmentId: ink.id }] }, expected: 400 });
  const initial = (await start(reference.id, colors.slice(0, 1))).comparison;
  const first = await retryTransient(await waitFor(initial.id, slots => slots.every(isSettled)));
  assert.equal(first.colors[0].status, 'succeeded', first.colors[0].error);
  await post(`/${initial.id}/colors`, { confirmed: true, ...colors[1] });
  await stranger(`${root}/${initial.id}`, { expected: 404 });
  await stranger(reference.url, { expected: 404 });
  let referenceRun = await waitFor(initial.id, slots => slots.length === 2 && slots.every(isSettled));
  const firstAttempt = referenceRun.colors[0].attemptId;
  assert.equal(referenceRun.colors[0].status, 'succeeded', referenceRun.colors[0].error);
  if (expectedFailure) {
    const failed = referenceRun.colors[1];
    assert.equal(failed.status, 'failed');
    const route = `/${initial.id}/colors/${failed.id}/retry`;
    const replies = await Promise.all([post(route, {}), post(route, {})]);
    const attempts = replies.map(reply => reply.comparison.colors[1].attemptId);
    assert.equal(attempts[0], attempts[1], '同色并发重试返回同一任务');
    assert.notEqual(attempts[0], failed.attemptId);
    assert.equal(replies[0].comparison.colors[0].attemptId, firstAttempt);
    console.log('失败色独立重试、同色并发去重，通过');
    referenceRun = await retryTransient(await waitFor(initial.id, slots => slots.every(isSettled)));
  }
  assert.equal(referenceRun.personId, reference.id);
  assert.deepEqual(referenceRun.colors.map(x => x.garmentId), [ink.id, khaki.id]);
  await verifyResults('reference', referenceRun);
  const restartMarker = process.env.COMPARE_RESTART_MARKER;
  if (restartMarker) {
    await writeFile(restartMarker, 'restart\n', { flag: 'wx' });
    const deadline = Date.now() + 30000;
    while (!(await access(`${restartMarker}.done`).then(() => true, () => false))) {
      if (Date.now() >= deadline) throw new Error('未能完成应用重启验收');
      await delay(400);
    }
    const afterRestart = await get(initial.id);
    assert.deepEqual(afterRestart.colors.map(color => color.attemptId), referenceRun.colors.map(color => color.attemptId));
    assert.deepEqual(afterRestart.colors.map(color => color.resultUrl), referenceRun.colors.map(color => color.resultUrl));
    await client(afterRestart.colors[0].resultUrl, { binary: true });
    console.log('进程重启后恢复 RDS 对比和 OBS 结果，通过');
  }

  const aera = await addImage({ kind: 'person', source: 'photo', consent: true, dataUrl: photo });
  const second = (await start(aera.id, colors)).comparison;
  const aeraRun = await retryTransient(await waitFor(second.id, slots => slots.every(isSettled)));
  assert.equal(aeraRun.personId, aera.id);
  assert.deepEqual(aeraRun.colors.map(x => x.garmentId), [ink.id, khaki.id]);
  assert.equal((await get(initial.id)).colors[0].attemptId, firstAttempt);
  await verifyResults('aera', aeraRun);
  await client(aera.url, { method: 'DELETE' });
  await client(aera.url, { expected: 404 });
  await client(aeraRun.colors[0].resultUrl, { expected: 404 });
  await client(`${root}/${second.id}`, { expected: 410 });
  await client(`${root}/${second.id}/colors/${aeraRun.colors[0].id}/retry`, { method: 'POST', body: {}, expected: 410 });
  console.log('真实四图、跨会话隔离、删除与失效重试，通过');
} finally {
  await writeFile(join(output, 'attempts.json'), JSON.stringify(evidence, null, 2) + '\n');
  await Promise.allSettled(created.map(id => client(`${root}/assets/${id}`, { method: 'DELETE' })));
}
