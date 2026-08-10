import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadNetworkMonitorConfig, probeNetworkTarget } from '../src/http/networkMonitor.js';

test('network monitor is disabled by default and parses explicit targets', () => {
  const disabled = loadNetworkMonitorConfig({});
  assert.equal(disabled.enabled, false);

  const cfg = loadNetworkMonitorConfig({
    NETWORK_MONITOR_ENABLED: '1',
    NETWORK_MONITOR_TARGETS: 'camera=http://127.0.0.1:80,telegram=https://api.telegram.org/',
    NETWORK_MONITOR_HTTP: '0',
  });
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.targets.length, 2);
  assert.deepEqual(cfg.targets[0], {
    name: 'camera',
    url: 'http://127.0.0.1/',
    hostname: '127.0.0.1',
    port: 80,
    protocol: 'http',
  });
});

test('network monitor measures TCP and HTTP response timing', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(204);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const result = await probeNetworkTarget({
      name: 'local',
      url: `http://127.0.0.1:${port}/`,
      hostname: '127.0.0.1',
      port,
      protocol: 'http',
    }, {
      timeoutMs: 1000,
      httpEnabled: true,
    });
    assert.equal(result.ok, true);
    assert.equal(result.httpStatus, 204);
    assert.equal(typeof result.tcpMs, 'number');
    assert.equal(typeof result.httpMs, 'number');
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
