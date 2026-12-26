import net from 'node:net';
import { logger } from '../logger.js';

function parseBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const v = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return fallback;
}

function parsePositiveInt(value, fallback) {
  const n = Number.parseInt(value || '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function endpoint(name, raw) {
  let url;
  try {
    url = new URL(raw.includes('://') ? raw : `http://${raw}`);
  } catch {
    return null;
  }
  const protocol = url.protocol === 'https:' ? 'https' : 'http';
  const port = Number(url.port || (protocol === 'https' ? 443 : 80));
  return {
    name: name || `${url.hostname}:${port}`,
    url: `${protocol}://${url.hostname}${url.port ? `:${url.port}` : ''}/`,
    hostname: url.hostname,
    port,
    protocol,
  };
}

function addTarget(targets, name, raw) {
  const target = endpoint(name, raw);
  if (!target) {
    logger.warn('network_monitor_invalid_target', { name, target: String(raw).slice(0, 200) });
    return;
  }
  if (!targets.some((item) => item.name === target.name && item.port === target.port)) targets.push(target);
}

function derivedTargets(env) {
  const targets = [];
  if (env.REOLINK_HOST) addTarget(targets, 'reolink', `${env.REOLINK_HOST}:${env.REOLINK_HTTP_PORT || 80}`);
  if (env.UPCAM_HOST) addTarget(targets, 'upcam', env.UPCAM_HOST);
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID && !['0', 'false', 'off'].includes(String(env.TELEGRAM_ENABLED || '').toLowerCase())) {
    addTarget(targets, 'telegram-api', 'https://api.telegram.org/');
  }
  if (env.NTFY_URL) {
    try {
      const url = new URL(env.NTFY_URL);
      addTarget(targets, 'ntfy', url.origin);
    } catch {
      logger.warn('network_monitor_invalid_target', { name: 'ntfy' });
    }
  }
  return targets;
}

/**
 * Load optional periodic network monitoring. Explicit targets use
 * NETWORK_MONITOR_TARGETS=name=url,name2=host:port.
 */
export function loadNetworkMonitorConfig(env = process.env) {
  const targets = [];
  const explicit = String(env.NETWORK_MONITOR_TARGETS || '').split(',').map((item) => item.trim()).filter(Boolean);
  for (const item of explicit) {
    const separator = item.indexOf('=');
    if (separator > 0) addTarget(targets, item.slice(0, separator).trim(), item.slice(separator + 1).trim());
    else addTarget(targets, '', item);
  }
  if (!explicit.length) targets.push(...derivedTargets(env));
  return {
    enabled: parseBool(env.NETWORK_MONITOR_ENABLED, false),
    intervalMs: parsePositiveInt(env.NETWORK_MONITOR_INTERVAL_MS, 60000),
    timeoutMs: parsePositiveInt(env.NETWORK_MONITOR_TIMEOUT_MS, 3000),
    slowMs: parsePositiveInt(env.NETWORK_MONITOR_SLOW_MS, 1000),
    slowConsecutive: parsePositiveInt(env.NETWORK_MONITOR_SLOW_CONSECUTIVE, 3),
    tcpEnabled: parseBool(env.NETWORK_MONITOR_TCP, false),
    httpEnabled: parseBool(env.NETWORK_MONITOR_HTTP, true),
    targets,
  };
}

function errorFields(error) {
  const err = error && typeof error === 'object' ? error : {};
  const cause = err.cause && typeof err.cause === 'object' ? err.cause : {};
  return {
    errorName: err.name || undefined,
    errorCode: err.code || undefined,
    errorMessage: String(err.message || error || 'unknown_error').slice(0, 300),
    causeCode: cause.code || undefined,
  };
}

function tcpEcho(target, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.createConnection({ host: target.hostname, port: target.port });
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ ...result, tcpMs: Date.now() - started });
    };
    socket.setTimeout(timeoutMs, () => finish({ ok: false, error: Object.assign(new Error('tcp_timeout'), { code: 'ETIMEDOUT' }) }));
    socket.once('connect', () => finish({ ok: true }));
    socket.once('error', (error) => finish({ ok: false, error }));
  });
}

async function httpEcho(target, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  const started = Date.now();
  try {
    const response = await fetch(target.url, {
      method: 'HEAD',
      signal: controller.signal,
      headers: { 'cache-control': 'no-store' },
    });
    if (response.body?.cancel) await response.body.cancel();
    return {
      httpOk: response.status < 500,
      httpStatus: response.status,
      httpMs: Date.now() - started,
    };
  } catch (error) {
    return { httpOk: false, httpMs: Date.now() - started, ...errorFields(error) };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeNetworkTarget(target, config) {
  const tcp = config.tcpEnabled === true
    ? await tcpEcho(target, config.timeoutMs)
    : { ok: true };
  const http = config.httpEnabled && tcp.ok ? await httpEcho(target, config.timeoutMs) : {};
  return {
    name: target.name,
    hostname: target.hostname,
    port: target.port,
    protocol: target.protocol,
    ok: (config.tcpEnabled === true || config.httpEnabled === true) && tcp.ok && (http.httpOk !== false),
    ...(tcp.tcpMs === undefined ? {} : { tcpMs: tcp.tcpMs }),
    ...(!tcp.ok ? errorFields(tcp.error) : {}),
    ...http,
  };
}

export function startNetworkMonitor(options = {}) {
  const env = options.env || process.env;
  const config = options.config || loadNetworkMonitorConfig(env);
  const role = options.role || env.NETWORK_MONITOR_ROLE || 'process';
  let stopped = false;
  let running = false;
  let timer = null;
  const previous = new Map();

  async function run() {
    if (stopped || running || !config.enabled) return;
    if (!config.targets.length) {
      logger.warn('network_monitor_no_targets', { role });
      return;
    }
    running = true;
    try {
      for (const target of config.targets) {
        const result = await probeNetworkTarget(target, config);
        const old = previous.get(target.name) || {};
        const latencyMs = result.httpMs ?? result.tcpMs;
        const slowStreak = latencyMs >= config.slowMs ? (old.slowStreak || 0) + 1 : 0;
        const trend = old.latencyMs == null ? 'baseline' : latencyMs > old.latencyMs ? 'up' : latencyMs < old.latencyMs ? 'down' : 'flat';
        const fields = { role, ...result, latencyMs, previousLatencyMs: old.latencyMs, deltaMs: old.latencyMs == null ? undefined : latencyMs - old.latencyMs, slowStreak, trend };
        if (!result.ok) logger.warn('network_monitor_failure', fields);
        else if (slowStreak >= config.slowConsecutive) logger.warn('network_monitor_slow', fields);
        else logger.info('network_monitor_result', fields);
        previous.set(target.name, { latencyMs, slowStreak });
      }
    } finally {
      running = false;
    }
  }

  if (config.enabled) {
    logger.info('network_monitor_started', { role, intervalMs: config.intervalMs, targets: config.targets.map(({ name, hostname, port, protocol }) => ({ name, hostname, port, protocol })) });
    void run();
    timer = setInterval(() => { void run(); }, config.intervalMs);
    timer.unref?.();
  }

  return {
    config,
    run,
    stop: () => {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      if (config.enabled) logger.info('network_monitor_stopped', { role });
    },
  };
}
