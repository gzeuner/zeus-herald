import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeNetworkTarget } from '../src/http/networkDiagnostics.js';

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
