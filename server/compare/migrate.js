import { readFileSync } from 'node:fs';
import { config } from '../config.js';
import { comparisonPool, transaction } from './database.js';

const pool = comparisonPool(config.comparison, true);
try {
  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  await transaction(pool, (client) => client.query(schema));
  console.log('双款色试穿数据库迁移完成');
} finally {
  await pool.end();
}
