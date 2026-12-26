import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { probeTcpEndpoint, safeNetworkTarget } from '../src/http/networkDiagnostics.js';

test('safeNetworkTarget exposes host and port without credentials or query strings', () => {
  assert.deepEqual(
    safeNetworkTarget('http://user:pass@192.0.2.10:80/cgi-bin/api.cgi?password=secret'),
    {
      protocol: 'http',
      hostname: '192.0.2.10',
      port: 80,
      pathname: '/cgi-bin/api.cgi',
    },
  );
});

test('safeNetworkTarget masks Telegram bot token in path', () => {
  const target = safeNetworkTarget('https://api.telegram.org/bot123456:secret/sendPhoto');
  assert.equal(target.hostname, 'api.telegram.org');
  assert.equal(target.port, 443);
  assert.equal(target.pathname, '/bot[REDACTED]/sendPhoto');
});

test('TCP probes are cooled down per endpoint', async () => {
  const server = net.createServer((socket) => socket.end());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const first = await probeTcpEndpoint(`http://127.0.0.1:${port}/`, { cooldownMs: 60000 });
    const second = await probeTcpEndpoint(`http://127.0.0.1:${port}/`, { cooldownMs: 60000 });
    assert.equal(first.ok, true);
    assert.equal(second.skipped, true);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
