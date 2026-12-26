import net from 'node:net';
import { logger } from '../logger.js';

let requestSequence = 0;
const tcpProbeLastAt = new Map();
const tcpProbeInFlight = new Map();

function enabled(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());
}

export function networkDiagnosticsEnabled(env = process.env) {
  return enabled(env.NETWORK_DIAGNOSTICS);
}

export function tcpProbeEnabled(env = process.env) {
  return enabled(env.NETWORK_TCP_PROBE);
}

/** Do not log URL credentials, query strings, or Telegram bot tokens. */
export function safeNetworkTarget(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const protocol = url.protocol.replace(':', '');
    const defaultPort = protocol === 'https' ? 443 : protocol === 'http' ? 80 : undefined;
    const port = url.port ? Number(url.port) : defaultPort;
    const pathname = url.pathname.replace(/\/bot[^/]+(?=\/|$)/, '/bot[REDACTED]');
    return {
      protocol,
      hostname: url.hostname,
      port,
      pathname,
    };
  } catch {
    return { target: '[invalid_url]' };
  }
}

function errorDetails(error) {
  const err = error && typeof error === 'object' ? error : {};
  const cause = err.cause && typeof err.cause === 'object' ? err.cause : {};
  return {
    errorName: err.name || undefined,
    errorCode: err.code || undefined,
    errorMessage: String(err.message || error || 'unknown_error').slice(0, 300),
    causeName: cause.name || undefined,
    causeCode: cause.code || undefined,
    causeMessage: cause.message ? String(cause.message).slice(0, 300) : undefined,
  };
}

export async function fetchWithNetworkLogging({ fetchImpl, url, init = {}, operation, gate, silent = false }) {
  // Private preview requests must not log targets or trigger diagnostic probes.
  if (silent) return fetchImpl(url, init);
  const requestId = `${operation || 'request'}-${++requestSequence}`;
  const started = Date.now();
  const target = safeNetworkTarget(url);
  const method = init.method || 'GET';
  if (networkDiagnosticsEnabled()) {
    logger.info('network_request_start', { requestId, operation, method, target, gate });
  }

  try {
    const response = await fetchImpl(url, init);
    const fields = {
      requestId,
      operation,
      method,
      target,
      status: response?.status,
      ok: response?.ok,
      durationMs: Date.now() - started,
      gate,
    };
    if (response?.ok === false) {
      logger.warn('network_request_http_failure', fields);
    } else if (networkDiagnosticsEnabled()) {
      logger.info('network_request_complete', fields);
    }
    return response;
  } catch (error) {
    const fields = {
      requestId,
      operation,
      method,
      target,
      durationMs: Date.now() - started,
      gate,
      ...errorDetails(error),
    };
    logger.warn('network_request_failed', fields);
    if (tcpProbeEnabled()) {
      await probeTcpEndpoint(url, { requestId, operation });
    }
    throw error;
  }
}

export function probeTcpEndpoint(rawUrl, options = {}) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    logger.warn('network_tcp_probe_invalid_target', { requestId: options.requestId, operation: options.operation });
    return Promise.resolve({ ok: false, error: 'invalid_url' });
  }

  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  const key = `${url.hostname}:${port}`;
  const configuredCooldown = Number(options.cooldownMs ?? process.env.NETWORK_TCP_PROBE_COOLDOWN_MS ?? 30000);
  const cooldownMs = Number.isFinite(configuredCooldown) ? Math.max(0, configuredCooldown) : 30000;
  const now = Date.now();
  const lastAt = tcpProbeLastAt.get(key) || 0;
  if (now - lastAt < cooldownMs) {
    logger.debug('network_tcp_probe_skipped', {
      requestId: options.requestId,
      operation: options.operation,
      hostname: url.hostname,
      port,
      reason: 'cooldown',
      retryInMs: cooldownMs - (now - lastAt),
    });
    return Promise.resolve({ ok: false, skipped: true, reason: 'cooldown' });
  }

  const existing = tcpProbeInFlight.get(key);
  if (existing) return existing;

  const probe = new Promise((resolve) => {
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
    const started = Date.now();
    const socket = net.createConnection({ host: url.hostname, port });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      const fields = {
        requestId: options.requestId,
        operation: options.operation,
        hostname: url.hostname,
        port,
        ok: result.ok,
        durationMs: Date.now() - started,
        ...(result.error ? errorDetails(result.error) : {}),
      };
      logger.info('network_tcp_probe', fields);
      resolve(result);
    };
    socket.setTimeout(Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 2000, () => {
      finish({ ok: false, error: Object.assign(new Error('tcp_probe_timeout'), { code: 'ETIMEDOUT' }) });
    });
    socket.once('connect', () => finish({ ok: true }));
    socket.once('error', (error) => finish({ ok: false, error }));
  });
  tcpProbeLastAt.set(key, now);
  tcpProbeInFlight.set(key, probe);
  return probe.finally(() => tcpProbeInFlight.delete(key));
}
