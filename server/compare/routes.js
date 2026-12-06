import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { comparisonPool, transaction } from './database.js';
import { decodeImage, privateUpload, privateObs, providerImage } from './images.js';
import { cleanup, comparisonWorker, digest, grantAsset, revokeAsset, stageAsset } from './worker.js';

const root = '/api/tryon-comparisons';
const cookieName = 'daleme_tryon_session';
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const live = alias => `${alias}.state = 'ready' AND ${alias}.expires_at > now()`;
const imagePath = id => `${root}/assets/${id}`;

function textField(value, maximum) {
  return typeof value === 'string' ? value.normalize('NFKC').trim().slice(0, maximum) : '';
}

export function registerComparisons({ addRoute, HttpError, settings, references, generateImages, providerConfigured }) {
  const configured = providerConfigured && Boolean(settings.databaseUrl && settings.obsEndpoint &&
    settings.obsBucket && settings.obsAccessKey && settings.obsSecretKey && settings.providerOrigin);
  if (!configured) {
    addRoute('GET', root, () => ({ enabled: false }));
    return;
  }

  const endpoint = new URL(settings.providerOrigin);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.pathname !== '/' ||
      endpoint.search || endpoint.hash) throw new Error('TRYON_PROVIDER_ORIGIN 必须为 HTTPS 根地址');
  return registerComparisonRoutes({ addRoute, HttpError, references, generateImages, endpoint,
    db: comparisonPool(settings), objects: privateObs(settings) });
}

export function registerComparisonRoutes({ addRoute, HttpError, references, generateImages, endpoint, db, objects }) {
  const stopWorker = comparisonWorker({ db, objects, generateImages, origin: endpoint.origin, apiRoot: root });

  function id(value) {
    if (!uuid.test(value || '')) throw new HttpError(404, '未找到记录');
    return value;
  }

  function owner(req, res, initialize = false) {
    if (req.headers['sec-fetch-site'] === 'cross-site' ||
        (req.headers.origin && req.headers.origin !== endpoint.origin &&
          req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`)) {
      throw new HttpError(403, '请在当前试穿页面操作');
    }
    const value = req.headers.cookie?.split(';').map(part => part.trim())
      .find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    const hasSession = /^[A-Za-z0-9_-]{43}$/.test(value || '');
    if (!hasSession && !initialize) throw new HttpError(404, '未找到记录');
    const token = hasSession ? value : randomBytes(32).toString('base64url');
    if (initialize || req.method === 'POST') {
      const loopback = /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(req.headers.host || '');
      res.setHeader('Set-Cookie', `${cookieName}=${token}; Path=${root}; HttpOnly; SameSite=Strict; Max-Age=86400${loopback ? '' : '; Secure'}`);
    }
    return digest(token);
  }

  async function asset(conn, ownerId, assetId, kind, lock = false) {
    const { rows } = await conn.query(`SELECT a.* FROM assets a LEFT JOIN assets p ON p.id = a.subject_id
      WHERE a.id = $1 AND a.owner = $2 AND ${live('a')} AND ($3::text IS NULL OR a.kind = $3)
        AND (a.subject_id IS NULL OR (${live('p')}))${lock ? ' FOR UPDATE OF a' : ''}`,
    [id(assetId), ownerId, kind || null]);
    return rows[0];
  }

  async function session(conn, ownerId, sessionId, lock = false) {
    const { rows } = await conn.query(`SELECT s.*, p.source, p.expires_at, ${live('p')} AS person_live
      FROM comparisons s JOIN assets p ON p.id = s.person_id WHERE s.id = $1 AND s.owner = $2
      ${lock ? 'FOR UPDATE OF s, p' : ''}`, [id(sessionId), ownerId]);
    if (!rows.length) throw new HttpError(404, '未找到这次对比');
    if (!rows[0].person_live) throw new HttpError(410, '人物照片已删除或到期，请重新提供');
    return rows[0];
  }

  async function describe(ownerId, sessionId) {
    const comparison = await session(db, ownerId, sessionId);
    const { rows } = await db.query(`SELECT c.id, c.label, c.garment_id, a.id AS attempt_id, a.status, a.error,
      a.request_id, a.result_id, a.started_at, a.finished_at, ${live('g')} AS garment_live, ${live('r')} AS result_live
      FROM colors c JOIN attempts a ON a.id = c.current_attempt JOIN assets g ON g.id = c.garment_id
      LEFT JOIN assets r ON r.id = a.result_id WHERE c.comparison_id = $1 ORDER BY c.position`, [comparison.id]);
    return { id: comparison.id, productName: comparison.product_name, personId: comparison.person_id,
      personUrl: imagePath(comparison.person_id), personSource: comparison.source, expiresAt: comparison.expires_at,
      colors: rows.map(row => ({ id: row.id, label: row.label, garmentId: row.garment_id,
        garmentUrl: row.garment_live ? imagePath(row.garment_id) : null, attemptId: row.attempt_id,
        status: row.garment_live ? row.status : 'expired', error: row.error, requestId: row.request_id,
        startedAt: row.started_at, finishedAt: row.finished_at,
        resultUrl: row.garment_live && row.result_live ? imagePath(row.result_id) : null })) };
  }

  async function colorSlots(conn, comparison, colors) {
    const found = await conn.query(`SELECT c.position, c.normalized_label, a.digest FROM colors c
      JOIN assets a ON a.id = c.garment_id WHERE c.comparison_id = $1 ORDER BY c.position`, [comparison.id]);
    if (!Array.isArray(colors) || !colors.length || found.rowCount + colors.length > 2) {
      throw new HttpError(400, '同一商品最多确认两个款色');
    }
    const assigned = found.rows;
    for (const input of colors) {
      const label = textField(input?.label, 36);
      const garment = await asset(conn, comparison.owner, input?.garmentId, 'garment', true);
      if (!label || !garment) throw new HttpError(400, '请确认款色，并提供该色有效的单件外套图');
      const normalized = label.toLowerCase();
      if (assigned.some(entry => entry.normalized_label === normalized || entry.digest === garment.digest)) {
        throw new HttpError(400, '两个款色的名称和单品图必须不同');
      }
      const colorId = randomUUID();
      const attemptId = randomUUID();
      await conn.query(`INSERT INTO colors (id,comparison_id,position,label,normalized_label,garment_id,current_attempt)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`, [colorId, comparison.id, assigned.length + 1, label, normalized, garment.id, attemptId]);
      await conn.query("INSERT INTO attempts (id,color_id,status) VALUES ($1,$2,'queued')", [attemptId, colorId]);
      assigned.push({ normalized_label: normalized, digest: garment.digest });
    }
  }

  function sendImage(res, bytes, type) {
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.end(bytes);
  }

  addRoute('GET', root, async ({ req, res }) => {
    const ownerId = owner(req, res, true);
    const { rows } = await db.query(`SELECT s.id, s.product_name AS "productName", s.created_at AS "createdAt"
      FROM comparisons s JOIN assets p ON p.id = s.person_id
      WHERE s.owner = $1 AND ${live('p')} ORDER BY s.created_at DESC LIMIT 20`, [ownerId]);
    return { enabled: true, comparisons: rows };
  });

  addRoute('POST', `${root}/assets`, async ({ req, res, body }) => {
    const ownerId = owner(req, res);
    const { kind, source } = body;
    if (!['person', 'garment'].includes(kind)) throw new HttpError(400, '图片用途无效');
    if (kind === 'person' && !['reference', 'photo'].includes(source)) throw new HttpError(400, '请选择人物来源');
    if (kind === 'person' && source === 'photo' && body.consent !== true) {
      throw new HttpError(400, '请确认照片用途和保存期限后再上传');
    }
    const reference = kind === 'person' && source === 'reference' ? references.get(body.referenceId) : null;
    if (kind === 'person' && source === 'reference' && !reference) throw new HttpError(400, '请选择已有参考模特');
    let bytes;
    try {
      bytes = await privateUpload(reference ? await readFile(reference) : decodeImage(body.dataUrl));
    } catch {
      throw new HttpError(400, '请提供宽和高均为 256–2048 像素、大小不超过 8 MB 的 JPG、PNG 或 WebP 照片');
    }
    const assetId = await stageAsset(db, objects, { owner: ownerId, kind, source: kind === 'garment' ? 'upload' : source,
      bytes, contentType: 'image/jpeg' });
    await db.query("UPDATE assets SET state = 'ready', staged_until = now() WHERE id = $1 AND state = 'staged'", [assetId]);
    return { id: assetId, url: imagePath(assetId) };
  });

  addRoute('GET', `${root}/assets/:id`, async ({ req, res, params }) => {
    const ownerId = owner(req, res);
    const image = await asset(db, ownerId, params.id);
    if (!image) throw new HttpError(404, '未找到图片');
    const bytes = await objects.get(image.object_key);
    if (!(await asset(db, ownerId, params.id))) throw new HttpError(404, '未找到图片');
    sendImage(res, bytes, image.content_type);
  });

  addRoute('GET', `${root}/provider-images/:token`, async ({ res, params }) => {
    const image = await grantAsset(db, params.token);
    if (!image) throw new HttpError(404, '图片授权无效或已撤销');
    const bytes = await objects.get(image.object_key);
    const normalized = await providerImage(bytes);
    if (!(await grantAsset(db, params.token))) throw new HttpError(404, '图片授权无效或已撤销');
    sendImage(res, normalized || bytes, normalized ? 'image/jpeg' : image.content_type);
  });

  addRoute('DELETE', `${root}/assets/:id`, async ({ req, res, params }) => {
    const ownerId = owner(req, res);
    await transaction(db, async conn => {
      const { rows } = await conn.query('SELECT id FROM assets WHERE id = $1 AND owner = $2 FOR UPDATE', [id(params.id), ownerId]);
      if (!rows.length) throw new HttpError(404, '未找到图片');
      await revokeAsset(conn, rows[0].id);
      await conn.query(`UPDATE attempts a SET status = 'cancelled', finished_at = now()
        FROM colors c JOIN comparisons s ON s.id = c.comparison_id
        WHERE a.color_id = c.id AND a.status IN ('queued','running') AND (s.person_id = $1 OR c.garment_id = $1)`, [rows[0].id]);
      await conn.query(`DELETE FROM grants g USING attempts a, colors c, comparisons s
        WHERE g.attempt_id = a.id AND a.color_id = c.id AND c.comparison_id = s.id
          AND (s.person_id = $1 OR c.garment_id = $1)`, [rows[0].id]);
    });
    void cleanup(db, objects).catch(() => console.error('[compare] 私有图片清理将重试'));
    return { deleted: true };
  });

  addRoute('POST', root, async ({ req, res, body }) => {
    const ownerId = owner(req, res);
    const productName = textField(body.productName, 100);
    if (!productName || body.confirmed !== true) throw new HttpError(400, '请先确认商品、款色和对应单品图');
    const sessionId = randomUUID();
    await transaction(db, async conn => {
      const person = await asset(conn, ownerId, body.personId, 'person', true);
      if (!person) throw new HttpError(400, '请重新提供人物照片');
      await conn.query('INSERT INTO comparisons (id,owner,product_name,person_id) VALUES ($1,$2,$3,$4)',
        [sessionId, ownerId, productName, person.id]);
      await colorSlots(conn, { id: sessionId, owner: ownerId }, body.colors);
    });
    return { comparison: await describe(ownerId, sessionId) };
  });

  addRoute('GET', `${root}/:id`, async ({ req, res, params }) => ({ comparison: await describe(owner(req, res), params.id) }));

  addRoute('POST', `${root}/:id/colors`, async ({ req, res, body, params }) => {
    const ownerId = owner(req, res);
    if (body.confirmed !== true) throw new HttpError(400, '请先确认款色与单品图的对应关系');
    await transaction(db, async conn => colorSlots(conn, await session(conn, ownerId, params.id, true), [body]));
    return { comparison: await describe(ownerId, params.id) };
  });

  addRoute('POST', `${root}/:id/colors/:color/retry`, async ({ req, res, params }) => {
    const ownerId = owner(req, res);
    await transaction(db, async conn => {
      const comparison = await session(conn, ownerId, params.id, true);
      const { rows } = await conn.query(`SELECT c.id, c.garment_id, a.status FROM colors c
        JOIN attempts a ON a.id = c.current_attempt WHERE c.id = $1 AND c.comparison_id = $2`,
      [id(params.color), comparison.id]);
      if (!rows.length) throw new HttpError(404, '未找到这个款色');
      const color = rows[0];
      if (!(await asset(conn, ownerId, color.garment_id, 'garment', true))) {
        throw new HttpError(410, '单品图已到期或删除，请重新提供');
      }
      if (['queued', 'running'].includes(color.status)) return;
      if (color.status !== 'failed') throw new HttpError(409, '此款色当前不能重试');
      const attemptId = randomUUID();
      await conn.query("INSERT INTO attempts (id,color_id,status) VALUES ($1,$2,'queued')", [attemptId, color.id]);
      await conn.query('UPDATE colors SET current_attempt = $2 WHERE id = $1', [color.id, attemptId]);
    });
    return { comparison: await describe(ownerId, params.id) };
  });

  return stopWorker;
}
