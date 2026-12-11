import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { transaction } from './database.js';
import { inspectImage, limitedBuffer } from './images.js';

export const digest = value => createHash('sha256').update(value).digest('hex');
const live = alias => `${alias}.state = 'ready' AND ${alias}.expires_at > now()`;
const safeRequestId = value => /^[a-z0-9-]{1,100}$/i.test(value || '') ? value : null;

export async function stageAsset(db, objects, { owner, kind, source, bytes, contentType, subjectId, expiresAt }) {
  const id = randomUUID();
  const key = `tryon-compare/${kind}/${id}`;
  await db.query(`INSERT INTO assets (id, owner, kind, source, object_key, content_type, digest, subject_id, expires_at, state)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,now() + interval '24 hours'),'staged')`,
  [id, owner, kind, source, key, contentType, digest(bytes), subjectId, expiresAt]);
  try {
    await objects.put(key, bytes, contentType);
    await db.query("UPDATE assets SET staged_until = now() WHERE id = $1 AND state = 'revoked'", [id]);
    return id;
  } catch (error) {
    await revokeAsset(db, id).catch(() => {});
    throw error;
  }
}

export async function revokeAsset(db, id, uploadFinished = false) {
  await db.query(`UPDATE assets SET state = 'revoked',
    staged_until = CASE WHEN state = 'ready' OR (id = $1 AND $2) THEN now() ELSE staged_until END
    WHERE id = $1 OR subject_id = $1`, [id, uploadFinished]);
}

export async function grantAsset(db, token) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const { rows } = await db.query(`SELECT input.* FROM grants g
    JOIN assets input ON input.id = g.asset_id
    JOIN attempts a ON a.id = g.attempt_id AND a.status = 'running'
    JOIN colors c ON c.id = a.color_id AND c.current_attempt = a.id
    JOIN comparisons s ON s.id = c.comparison_id
    JOIN assets person ON person.id = s.person_id
    JOIN assets garment ON garment.id = c.garment_id
    WHERE g.digest = $1 AND g.expires_at > now() AND ${live('input')} AND ${live('person')} AND ${live('garment')}`,
  [digest(token)]);
  return rows[0];
}

export async function cleanup(db, objects) {
  await db.query(`UPDATE assets SET state = 'revoked' WHERE state <> 'revoked' AND
    (expires_at <= now() OR (state = 'staged' AND staged_until <= now()))`);
  await db.query(`UPDATE attempts SET status = 'unknown', error = '上次提交结果未知，请核对生成服务记录', finished_at = now()
    WHERE status = 'running' AND lease_until < now()`);
  await db.query('DELETE FROM grants WHERE expires_at <= now()');
  const { rows } = await db.query(`SELECT a.id, a.object_key FROM assets a
    LEFT JOIN assets p ON p.id = a.subject_id
    WHERE a.purged_at IS NULL AND a.staged_until <= now() AND (a.state = 'revoked' OR p.state = 'revoked')
    ORDER BY a.expires_at LIMIT 50`);
  for (const row of rows) {
    try {
      await objects.remove(row.object_key);
      await db.query('UPDATE assets SET purged_at = now(), state = $2 WHERE id = $1', [row.id, 'revoked']);
    } catch {
      console.error('[compare] 私有图片清理失败，将重试');
    }
  }
}

async function claim(db) {
  return transaction(db, async client => {
    const { rows } = await client.query(`SELECT a.id, s.owner, p.id AS person, g.id AS garment, p.expires_at
      FROM attempts a JOIN colors c ON c.current_attempt = a.id
      JOIN comparisons s ON s.id = c.comparison_id
      JOIN assets p ON p.id = s.person_id JOIN assets g ON g.id = c.garment_id
      WHERE a.status = 'queued' AND ${live('p')} AND ${live('g')}
      ORDER BY a.created_at LIMIT 1 FOR UPDATE OF a SKIP LOCKED`);
    if (!rows.length) return null;
    const task = rows[0];
    await client.query(`UPDATE attempts SET status = 'running', started_at = now(),
      lease_until = now() + interval '5 minutes' WHERE id = $1`, [task.id]);
    for (const input of ['person', 'garment']) {
      const token = randomBytes(32).toString('base64url');
      await client.query(`INSERT INTO grants (digest, attempt_id, asset_id, expires_at)
        SELECT $1,$2,id,LEAST($4,expires_at,now() + interval '10 minutes') FROM assets WHERE id = $3`,
      [digest(token), task.id, task[input], task.expires_at]);
      task[`${input}Token`] = token;
    }
    return task;
  });
}

async function resultStillAuthorized(db, task, requestId) {
  if (await grantAsset(db, task.personToken)) return true;
  await db.query(`UPDATE attempts SET status = 'cancelled', request_id = $2, finished_at = now()
    WHERE id = $1 AND status = 'running'`, [task.id, safeRequestId(requestId)]);
  return false;
}

async function acceptResult(db, task, resultId, requestId) {
  return transaction(db, async client => {
    // Lock the original and the slot before publishing a result or releasing its staging state.
    const inputs = await client.query(`SELECT id FROM assets a WHERE id IN ($1,$2) AND ${live('a')} ORDER BY kind DESC FOR UPDATE`,
      [task.person, task.garment]);
    if (inputs.rowCount !== 2) return false;
    const slot = await client.query(`SELECT a.id FROM attempts a JOIN colors c ON c.current_attempt = a.id
      WHERE a.id = $1 AND a.status = 'running' FOR UPDATE OF c, a`, [task.id]);
    if (!slot.rowCount) return false;
    const published = await client.query("UPDATE assets SET state = 'ready', staged_until = now() WHERE id = $1 AND state = 'staged'", [resultId]);
    if (published.rowCount !== 1) return false;
    await client.query(`UPDATE attempts SET status = 'succeeded', result_id = $2,
      request_id = $3, finished_at = now() WHERE id = $1`, [task.id, resultId, safeRequestId(requestId)]);
    return true;
  });
}

export function comparisonWorker({ db, objects, generateImages, origin, apiRoot }) {
  let active = false;
  let cleaning = false;
  async function tick() {
    if (active) return;
    active = true;
    let task;
    let resultId;
    let requestId;
    try {
      task = await claim(db);
      if (!task) return;
      const url = token => `${origin}${apiRoot}/provider-images/${token}`;
      const result = await generateImages({ personImageUrl: url(task.personToken),
        garmentImageUrl: url(task.garmentToken), garmentCategory: 'outer' });
      requestId = result.requestId;
      if (!(await resultStillAuthorized(db, task, requestId))) return;
      let bytes;
      if (Buffer.isBuffer(result.imageBuffer) && result.imageBuffer.length) {
        bytes = result.imageBuffer;
      } else {
        const imageUrl = new URL(result.imageUrl);
        if (imageUrl.protocol !== 'https:' || !/(^|\.)(myhuaweicloud|huaweicloud|modelarts-maas|aliyuncs|alicdn)\.com$/.test(imageUrl.hostname)) {
          throw new Error('试穿服务返回了无法验证的图片地址');
        }
        const response = await fetch(imageUrl, { signal: AbortSignal.timeout(30000), redirect: 'error' });
        if (!response.ok || !response.body) throw new Error('试穿结果下载失败');
        bytes = await limitedBuffer(response.body);
      }
      const { contentType } = await inspectImage(bytes);
      if (!(await resultStillAuthorized(db, task, requestId))) return;
      resultId = await stageAsset(db, objects, { owner: task.owner, kind: 'result', source: 'ai', bytes,
        contentType, subjectId: task.person, expiresAt: task.expires_at });
      if (!(await acceptResult(db, task, resultId, requestId))) await revokeAsset(db, resultId, true);
    } catch (error) {
      if (resultId) {
        await db.query("UPDATE assets SET state = 'revoked', staged_until = now() WHERE id = $1 AND state = 'staged'", [resultId]).catch(() => {});
      }
      if (!task) throw error;
      const id = safeRequestId(error.requestId || requestId);
      const code = /^[a-z0-9._-]{1,80}$/i.test(error.providerCode || '') ? error.providerCode : null;
      const uncertain = !code && !requestId && ['TimeoutError', 'AbortError', 'TypeError'].includes(error.name);
      const message = uncertain ? '生成请求结果未知，请核对服务记录' : code ? `试穿生成失败（${code}）` : '结果保存失败，可重试此款色';
      await db.query(`UPDATE attempts SET status = $2, error = $3, request_id = $4,
        finished_at = now() WHERE id = $1 AND status = 'running'`, [task.id, uncertain ? 'unknown' : 'failed', message, id]);
    } finally {
      if (task) await db.query('DELETE FROM grants WHERE attempt_id = $1', [task.id]).catch(() => {});
      active = false;
    }
  }
  const timer = setInterval(() => void tick().catch(() => console.error('[compare] 处理试穿队列失败')), 2000);
  const janitor = setInterval(() => {
    if (cleaning) return;
    cleaning = true;
    void cleanup(db, objects).catch(() => console.error('[compare] 清理任务失败')).finally(() => { cleaning = false; });
  }, 15000);
  timer.unref();
  janitor.unref();
  return () => { clearInterval(timer); clearInterval(janitor); };
}
