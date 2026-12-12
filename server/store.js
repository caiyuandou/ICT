import fs from 'node:fs';
import path from 'node:path';

const EMPTY = {
  version: 1,
  items: [],
  candidates: [],
  favorites: [],
  products: [],
  cart: [],
  profile: null,
  tryonTasks: [],
  decisions: [],
  meta: {},
};

export function createStore(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });

  let data = structuredClone(EMPTY);
  if (fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      data = { ...structuredClone(EMPTY), ...parsed };
    } catch (err) {
      console.error('[store] 数据文件损坏，已使用空数据启动：', err.message);
    }
  }
  for (const key of ['items', 'candidates', 'favorites', 'products', 'cart', 'tryonTasks', 'decisions']) {
    if (!Array.isArray(data[key])) data[key] = [];
  }
  if (!data.profile || typeof data.profile !== 'object') data.profile = null;
  if (!data.meta || typeof data.meta !== 'object') data.meta = {};

  let pending = null;
  let timer = null;

  const flush = () => {
    if (!pending) return;
    const snapshot = pending;
    pending = null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  };

  const save = () => {
    pending = structuredClone(data);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      try {
        flush();
      } catch (err) {
        console.error('[store] 写入失败：', err.message);
      }
    }, 30);
  };

  const saveNow = () => {
    pending = structuredClone(data);
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    flush();
  };

  process.on('exit', () => {
    try {
      flush();
    } catch {
      /* 忽略退出时的写入错误 */
    }
  });

  return { data, save, saveNow };
}