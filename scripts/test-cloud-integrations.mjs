import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { createCacheLayer, createRedisClient } from '../server/redis.js';

function startMockRedisServer(expectedPassword = 'secret-pass') {
  const store = new Map();
  const server = net.createServer((socket) => {
    let authed = !expectedPassword;
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      while (buf.startsWith('*')) {
        const lines = buf.split('\r\n');
        const count = Number(lines[0].slice(1));
        if (lines.length < 1 + count * 2 + 1) break;
        const args = [];
        for (let i = 0; i < count; i += 1) args.push(lines[2 + i * 2]);
        const consumed = lines.slice(0, 1 + count * 2).join('\r\n').length + 2;
        buf = buf.slice(consumed);
        const cmd = args[0].toUpperCase();
        if (cmd === 'AUTH') {
          if (args.at(-1) === expectedPassword) {
            authed = true;
            socket.write('+OK\r\n');
          } else {
            socket.write('-ERR invalid password\r\n');
          }
        } else if (!authed) {
          socket.write('-NOAUTH Authentication required.\r\n');
        } else if (cmd === 'PING') {
          socket.write('+PONG\r\n');
        } else if (cmd === 'SELECT') {
          socket.write('+OK\r\n');
        } else if (cmd === 'SETEX') {
          store.set(args[1], args[3]);
          socket.write('+OK\r\n');
        } else if (cmd === 'GET') {
          const val = store.get(args[1]);
          if (val === undefined) socket.write('$-1\r\n');
          else socket.write(`$${Buffer.byteLength(val)}\r\n${val}\r\n`);
        } else if (cmd === 'DEL') {
          const deleted = store.delete(args[1]) ? 1 : 0;
          socket.write(`:${deleted}\r\n`);
        } else {
          socket.write('-ERR unknown command\r\n');
        }
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, store });
    });
  });
}

test('华为云 DCS Redis 客户端完成 AUTH/PING/SETEX/GET/DEL 协议闭环', async (t) => {
  const { server, port } = await startMockRedisServer('hw-dcs-pass');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const client = createRedisClient(`redis://:hw-dcs-pass@127.0.0.1:${port}/1`);
  assert.equal(await client.ping(), true);
  assert.equal(await client.setEx('daleme:weather', 60, JSON.stringify({ city: '上海', min: 10 })), true);
  assert.deepEqual(JSON.parse(await client.get('daleme:weather')), { city: '上海', min: 10 });
  assert.equal(await client.del('daleme:weather'), 1);
  assert.equal(await client.get('daleme:weather'), null);

  const cache = createCacheLayer({ redisUrl: `redis://:hw-dcs-pass@127.0.0.1:${port}/0`, keyPrefix: 'test:' });
  assert.equal(cache.configured, true);
  assert.equal(cache.provider, 'huaweicloud-dcs-redis');
  assert.equal(await cache.setJson('forecast', { max: 21 }, 60), true);
  assert.deepEqual(await cache.getJson('forecast'), { max: 21 });
  assert.equal((await cache.ping()).ok, true);
});

test('未配置 REDIS_URL 或连接不可用时平滑降级内存缓存，不阻塞业务', async () => {
  const fallback = createCacheLayer({ redisUrl: '' });
  assert.equal(fallback.configured, false);
  assert.equal(fallback.provider, 'memory-fallback');
  await fallback.setJson('demo-key', { ok: true }, 30);
  assert.deepEqual(await fallback.getJson('demo-key'), { ok: true });
  await fallback.del('demo-key');
  assert.equal(await fallback.getJson('demo-key'), null);
});
