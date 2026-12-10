import { readFileSync } from 'node:fs';
import pg from 'pg';

export function comparisonPool(settings, migration = false) {
  const url = new URL(settings.databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.search) {
    throw new Error('TRYON_DATABASE_URL 必须是无查询参数的 PostgreSQL 连接地址');
  }
  if (!settings.databaseCa) throw new Error('试穿数据库需要可信 CA 证书');
  const ssl = { ca: readFileSync(settings.databaseCa), rejectUnauthorized: true, minVersion: 'TLSv1.2' };
  // Huawei RDS documents verify-ca for connections to a private IP without a DNS identity.
  if (settings.databaseVerifyIp) ssl.checkServerIdentity = () => undefined;
  const pool = new pg.Pool({
    connectionString: url.href, ssl,
    options: migration ? undefined : '-c search_path=tryon_compare,pg_catalog',
    connectionTimeoutMillis: 6000, max: 8,
  });
  pool.on('error', () => console.error('[compare] 数据库连接已中断'));
  return pool;
}

export async function transaction(pool, callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
