import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import sharp from 'sharp';
import { registerComparisonRoutes } from '../server/compare/routes.js';
import { cleanup, digest } from '../server/compare/worker.js';

const root = '/api/tryon-comparisons';
const result = { imageUrl: 'https://fixture.aliyuncs.com/result.jpg', requestId: 'privacy-test-result' };

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function waitFor(check) {
  const deadline = Date.now() + 7000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(25);
  }
  assert.fail('Timed out waiting for comparison worker');
}

test('image grants expire and Aidge results are discarded when input is deleted', { timeout: 25000 }, async t => {
  const postgres = new PGlite();
  const schema = await readFile(new URL('../server/compare/schema.sql', import.meta.url), 'utf8');
  await postgres.exec(`BEGIN; ${schema} COMMIT; SET search_path TO tryon_compare, pg_catalog;`);
  const query = async (sql, values) => {
    const { rows, affectedRows } = await postgres.query(sql, values);
    return { rows, rowCount: affectedRows || rows.length };
  };
  const db = { query, connect: async () => ({ query, release() {} }) };
  const stored = new Map();
  const writes = [];
  const objects = {
    async put(key, bytes) { writes.push(key); stored.set(key, bytes); },
    async get(key) { assert.ok(stored.has(key)); return stored.get(key); },
    async remove(key) { stored.delete(key); },
  };
  const jobs = [];
  const routes = new Map();
  const stopWorker = registerComparisonRoutes({
    addRoute(method, path, handler) { routes.set(`${method} ${path}`, handler); },
    HttpError, references: new Map(), endpoint: new URL('https://tryon.example.invalid'), db, objects,
    generateImages(inputs) { return new Promise((resolve, reject) => jobs.push({ inputs, resolve, reject })); },
  });
  t.after(async () => { stopWorker(); await postgres.close(); });

  let cookie;
  let cookieHeader;
  async function call(method, path, { body, params, anonymous = false } = {}) {
    const response = { status: 200, headers: {}, bytes: null };
    const res = {
      setHeader(name, value) {
        cookieHeader = value;
        cookie = value.split(';', 1)[0];
      },
      writeHead(status, headers) { Object.assign(response, { status, headers }); },
      end(bytes) { response.bytes = bytes; },
    };
    const req = { method, headers: { host: 'tryon.example.invalid', cookie: anonymous ? undefined : cookie } };
    const data = await routes.get(`${method} ${root}${path}`)({ req, res, body, params });
    return data ?? response;
  }
  const image = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#1b3557' } }).jpeg().toBuffer();
  const dataUrl = `data:image/jpeg;base64,${image.toString('base64')}`;
  const upload = kind => call('POST', '/assets', { body: { kind, source: 'photo', consent: true, dataUrl } });
  const getAsset = id => call('GET', '/assets/:id', { params: { id } });
  const grant = input => new URL(input).pathname.split('/').at(-1);
  const readGrant = token => call('GET', '/provider-images/:token', { params: { token }, anonymous: true });
  const getAttempt = async id => (await query('SELECT * FROM attempts WHERE id = $1', [id])).rows[0];

  await call('GET', '');
  assert.match(cookieHeader, /^daleme_tryon_session=[A-Za-z0-9_-]{43};/);
  assert.match(cookieHeader, /Path=\/api\/tryon-comparisons; HttpOnly; SameSite=Strict; Max-Age=86400; Secure$/);
  const { id: garmentId } = await upload('garment');
  const start = async personId => (await call('POST', '', { body: {
    productName: '试穿授权回归', personId, confirmed: true, colors: [{ label: '墨蓝', garmentId }],
  } })).comparison;
  const { id: firstPerson } = await upload('person');
  const first = await start(firstPerson);
  const firstJob = await waitFor(() => jobs[0]);
  const personToken = grant(firstJob.inputs.personImageUrl);
  const garmentToken = grant(firstJob.inputs.garmentImageUrl);
  const during = await readGrant(personToken);
  assert.match(during.headers['Cache-Control'], /no-store/);
  assert.ok(during.bytes.length);

  const { rows: [window] } = await query(`SELECT expires_at > now() AND expires_at <= now() + interval '10 minutes' AS valid
    FROM grants WHERE digest = $1`, [digest(personToken)]);
  assert.equal(window.valid, true);
  await query("UPDATE grants SET expires_at = now() - interval '1 second' WHERE digest = $1", [digest(personToken)]);
  await assert.rejects(readGrant(personToken), { status: 404 });
  assert.equal((await readGrant(garmentToken)).status, 200);

  await call('DELETE', '/assets/:id', { params: { id: firstPerson } });
  await assert.rejects(readGrant(garmentToken), { status: 404 });
  await assert.rejects(getAsset(firstPerson), { status: 404 });
  await assert.rejects(call('GET', '/:id', { params: { id: first.id } }), { status: 410 });
  await assert.rejects(call('POST', '/:id/colors/:color/retry', { params: { id: first.id, color: first.colors[0].id } }), { status: 410 });
  await cleanup(db, objects);
  assert.equal(stored.has(`tryon-compare/person/${firstPerson}`), false);

  const secondPerson = (await upload('person')).id;
  const second = await start(secondPerson);
  const download = t.mock.method(globalThis, 'fetch', async () => new Response(image));
  firstJob.resolve(result);
  const secondJob = await waitFor(() => jobs[1]);
  assert.equal(download.mock.callCount(), 0, 'discard an already-revoked result before fetching it');
  assert.equal(writes.filter(key => key.startsWith('tryon-compare/result/')).length, 0);
  const cancelled = await getAttempt(first.colors[0].attemptId);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.result_id, null);

  let finishDownload;
  const pendingDownload = new Promise(resolve => { finishDownload = resolve; });
  download.mock.mockImplementation(() => pendingDownload);
  secondJob.resolve(result);
  await waitFor(() => download.mock.callCount() === 1);
  await call('DELETE', '/assets/:id', { params: { id: secondPerson } });

  const thirdPerson = (await upload('person')).id;
  const brownImage = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#524036' } }).jpeg().toBuffer();
  const brown = await call('POST', '/assets', { body: { kind: 'garment', dataUrl: `data:image/jpeg;base64,${brownImage.toString('base64')}` } });
  const third = (await call('POST', '', { body: {
    productName: '试穿授权回归', personId: thirdPerson, confirmed: true,
    colors: [{ label: '墨蓝', garmentId }, { label: '深棕', garmentId: brown.id }]
  } })).comparison;
  finishDownload(new Response(image));
  const thirdJob = await waitFor(() => jobs[2]);
  assert.equal((await getAttempt(second.colors[0].attemptId)).status, 'cancelled');
  assert.equal(writes.filter(key => key.startsWith('tryon-compare/result/')).length, 0);

  download.mock.mockImplementation(async () => new Response(image));
  thirdJob.resolve(result);
  const succeeded = await waitFor(async () => {
    const attempt = await getAttempt(third.colors[0].attemptId);
    return attempt.status === 'succeeded' ? attempt : undefined;
  });
  assert.deepEqual((await getAsset(succeeded.result_id)).bytes, image);
  assert.equal(download.mock.callCount(), 2);
  const fourthJob = await waitFor(() => jobs[3]);
  fourthJob.reject(Object.assign(new Error('fixture rejection'), { providerCode: 'InvalidGarment' }));
  await waitFor(async () => (await getAttempt(third.colors[1].attemptId)).status === 'failed');
  const savedCookie = cookie;
  cookie = undefined;
  assert.deepEqual((await call('GET', '')).comparisons, []);
  await assert.rejects(call('GET', '/:id', { params: { id: third.id } }), { status: 404 });
  cookie = savedCookie;
  assert.equal((await call('GET', '')).comparisons[0].id, third.id);
  const restored = (await call('GET', '/:id', { params: { id: third.id } })).comparison;
  assert.deepEqual(restored.colors.map(color => [color.label, color.status, color.garmentUrl, color.resultUrl]), [
    ['墨蓝', 'succeeded', `${root}/assets/${garmentId}`, `${root}/assets/${succeeded.result_id}`],
    ['深棕', 'failed', `${root}/assets/${brown.id}`, null],
  ]);
  assert.equal(jobs.length, 4, 'restoring a session did not start another Aidge generation');
  const retried = (await call('POST', '/:id/colors/:color/retry', {
    params: { id: restored.id, color: restored.colors[1].id },
  })).comparison;
  assert.equal(retried.colors[0].attemptId, restored.colors[0].attemptId);
  assert.notEqual(retried.colors[1].attemptId, restored.colors[1].attemptId);
  const retryJob = await waitFor(() => jobs[4]);
  download.mock.mockImplementation(async () => new Response(brownImage));
  retryJob.resolve(result);
  const recoveredColor = await waitFor(async () => {
    const attempt = await getAttempt(retried.colors[1].attemptId);
    return attempt.status === 'succeeded' ? attempt : undefined;
  });
  assert.deepEqual((await getAsset(succeeded.result_id)).bytes, image);
  assert.deepEqual((await getAsset(recoveredColor.result_id)).bytes, brownImage);
  assert.equal(jobs.length, 5, 'retrying a failed color did not regenerate the successful one');
  await assert.rejects(readGrant(grant(thirdJob.inputs.personImageUrl)), { status: 404 });

  const { rows: [retention] } = await query(`SELECT r.expires_at = p.expires_at
    AND p.expires_at - p.created_at = interval '24 hours' AS valid
    FROM assets r JOIN assets p ON p.id = r.subject_id WHERE r.id = $1`, [succeeded.result_id]);
  assert.equal(retention.valid, true);
  await query("UPDATE assets SET expires_at = now() - interval '1 second' WHERE id = $1", [thirdPerson]);
  await assert.rejects(getAsset(succeeded.result_id), { status: 404 });
  await cleanup(db, objects);
  assert.equal(stored.has(`tryon-compare/result/${succeeded.result_id}`), false);
});
