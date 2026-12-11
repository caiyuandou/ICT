import net from 'node:net';
import tls from 'node:tls';

function encodeCommand(args) {
  const parts = [`*${args.length}\r\n`];
  for (const arg of args) {
    const buf = Buffer.isBuffer(arg) ? arg : Buffer.from(String(arg), 'utf8');
    parts.push(`$${buf.length}\r\n`, buf, '\r\n');
  }
  return Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part, 'utf8'))));
}

function parseReply(buffer, offset = 0) {
  if (offset >= buffer.length) return null;
  const prefix = String.fromCharCode(buffer[offset]);
  const lineEnd = buffer.indexOf('\r\n', offset);
  if (lineEnd === -1) return null;
  const header = buffer.slice(offset + 1, lineEnd).toString('utf8');
  if (prefix === '+') return { value: header, next: lineEnd + 2 };
  if (prefix === '-') return { error: new Error(header), next: lineEnd + 2 };
  if (prefix === ':') return { value: Number(header), next: lineEnd + 2 };
  if (prefix === '$') {
    const len = Number(header);
    if (len === -1) return { value: null, next: lineEnd + 2 };
    const end = lineEnd + 2 + len;
    if (end + 2 > buffer.length) return null;
    return { value: buffer.slice(lineEnd + 2, end).toString('utf8'), next: end + 2 };
  }
  if (prefix === '*') {
    const count = Number(header);
    if (count === -1) return { value: null, next: lineEnd + 2 };
    const items = [];
    let cursor = lineEnd + 2;
    for (let i = 0; i < count; i += 1) {
      const parsed = parseReply(buffer, cursor);
      if (!parsed) return null;
      if (parsed.error) return parsed;
      items.push(parsed.value);
      cursor = parsed.next;
    }
    return { value: items, next: cursor };
  }
  return { error: new Error('不支持的 Redis 响应格式: ' + prefix), next: buffer.length };
}

export function createRedisClient(redisUrl, { timeoutMs = 2500 } = {}) {
  const parsed = new URL(redisUrl);
  if (!['redis:', 'rediss:'].includes(parsed.protocol)) {
    throw new Error('REDIS_URL 必须以 redis:// 或 rediss:// 开头');
  }
  const useTls = parsed.protocol === 'rediss:';
  const host = parsed.hostname;
  const port = Number(parsed.port) || 6379;
  const username = parsed.username ? decodeURIComponent(parsed.username) : '';
  const password = parsed.password ? decodeURIComponent(parsed.password) : '';
  const db = parsed.pathname && parsed.pathname !== '/' ? Number(parsed.pathname.slice(1)) : 0;

  async function exec(commands) {
    return new Promise((resolve, reject) => {
      const socket = useTls
        ? tls.connect({ host, port, servername: host, minVersion: 'TLSv1.2' })
        : net.connect({ host, port });
      let buffer = Buffer.alloc(0);
      const results = [];
      let settled = false;

      const finish = (err, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (err) reject(err);
        else resolve(value);
      };

      const timer = setTimeout(() => finish(new Error('华为云 DCS Redis 响应超时')), timeoutMs);
      socket.on('error', (err) => finish(err));

      const queue = [];
      if (password) {
        queue.push(username ? ['AUTH', username, password] : ['AUTH', password]);
      }
      if (Number.isInteger(db) && db > 0) {
        queue.push(['SELECT', String(db)]);
      }
      const preambleCount = queue.length;
      queue.push(...commands);

      socket.on('connect', () => {
        for (const cmd of queue) socket.write(encodeCommand(cmd));
      });

      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        while (results.length < queue.length) {
          const reply = parseReply(buffer, 0);
          if (!reply) break;
          buffer = buffer.slice(reply.next);
          if (reply.error) {
            finish(reply.error);
            return;
          }
          results.push(reply.value);
        }
        if (results.length === queue.length) {
          finish(null, results.slice(preambleCount));
        }
      });
    });
  }

  return {
    endpoint: `${useTls ? 'rediss' : 'redis'}://${host}:${port}/${Number.isInteger(db) ? db : 0}`,
    async ping() {
      const [reply] = await exec([['PING']]);
      return reply === 'PONG';
    },
    async get(key) {
      const [reply] = await exec([['GET', key]]);
      return reply;
    },
    async setEx(key, ttlSeconds, value) {
      const [reply] = await exec([['SETEX', key, String(Math.max(1, Math.round(ttlSeconds))), value]]);
      return reply === 'OK';
    },
    async del(key) {
      const [reply] = await exec([['DEL', key]]);
      return Number(reply) || 0;
    },
  };
}

export function createCacheLayer({ redisUrl = '', keyPrefix = 'daleme:' } = {}) {
  const memory = new Map();
  let client = null;
  let lastError = null;
  if (redisUrl) {
    try {
      client = createRedisClient(redisUrl);
    } catch (err) {
      lastError = err.message;
    }
  }

  const fullKey = (key) => `${keyPrefix}${key}`;

  function getMemory(key) {
    const entry = memory.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      memory.delete(key);
      return null;
    }
    return entry.value;
  }

  function setMemory(key, value, ttlSeconds) {
    memory.set(key, { value, expiresAt: Date.now() + Math.max(1, ttlSeconds) * 1000 });
    if (memory.size > 300) {
      const now = Date.now();
      for (const [k, v] of memory) {
        if (v.expiresAt <= now) memory.delete(k);
      }
    }
  }

  return {
    configured: Boolean(client),
    provider: client ? 'huaweicloud-dcs-redis' : 'memory-fallback',
    status() {
      return {
        configured: Boolean(client),
        provider: client ? 'huaweicloud-dcs-redis' : 'memory-fallback',
        endpoint: client?.endpoint || null,
        keyPrefix,
        lastError,
      };
    },
    async ping() {
      if (!client) return { ok: true, provider: 'memory-fallback' };
      try {
        const ok = await client.ping();
        lastError = null;
        return { ok, provider: 'huaweicloud-dcs-redis' };
      } catch (err) {
        lastError = err.message;
        return { ok: false, provider: 'huaweicloud-dcs-redis', error: err.message };
      }
    },
    async getJson(key) {
      const scoped = fullKey(key);
      if (client) {
        try {
          const raw = await client.get(scoped);
          lastError = null;
          if (raw !== null) return JSON.parse(raw);
          return null;
        } catch (err) {
          lastError = err.message;
        }
      }
      return getMemory(scoped);
    },
    async setJson(key, value, ttlSeconds = 300) {
      const scoped = fullKey(key);
      setMemory(scoped, value, ttlSeconds);
      if (client) {
        try {
          await client.setEx(scoped, ttlSeconds, JSON.stringify(value));
          lastError = null;
          return true;
        } catch (err) {
          lastError = err.message;
        }
      }
      return false;
    },
    async del(key) {
      const scoped = fullKey(key);
      memory.delete(scoped);
      if (client) {
        try {
          await client.del(scoped);
          lastError = null;
        } catch (err) {
          lastError = err.message;
        }
      }
    },
  };
}
