import {
  createTimeout,
  loadImageFile,
  releaseResponseBody,
  safeErrorMessage,
  sendResult,
  truncateCaption,
} from './base.js';
import { createRequestGate } from '../http/requestGate.js';
import { fetchWithNetworkLogging } from '../http/networkDiagnostics.js';

const TELEGRAM_API = 'https://api.telegram.org';

/**
 * @param {object} options
 * @param {string} options.botToken
 * @param {string} options.chatId
 * @param {number} [options.timeoutMs]
 * @param {import('./base.js').ImageCompressionOptions} [options.imageCompression]
 * @param {typeof fetch} [options.fetchImpl]
 */
export function createTelegramNotifier(options) {
  const {
    botToken,
    chatId,
    timeoutMs = 30000,
    imageCompression = {},
    fetchImpl = globalThis.fetch,
  } = options;

  if (!botToken || !chatId) {
    throw new Error('telegram_missing_credentials');
  }

  const name = 'telegram';
  const requestGate = createRequestGate({ maxConcurrent: 1 });

  /**
   * @param {import('./base.js').NotifyPayload} payload
   * @returns {Promise<import('./base.js').SendResult>}
   */
  async function send(payload) {
    return requestGate.run(async () => {
      const started = Date.now();
    const timeout = createTimeout(timeoutMs);
    /** @type {Response | null} */
    let response = null;
    try {
      const { buffer, filename, contentType } = await loadImageFile(payload.imagePath, imageCompression);
      const form = new FormData();
      form.append('chat_id', chatId);
      const caption = truncateCaption(payload.caption);
      if (caption) form.append('caption', caption);
      const blob = new Blob([buffer], { type: contentType });
      form.append('photo', blob, filename);

      const url = `${TELEGRAM_API}/bot${botToken}/sendPhoto`;
      response = await fetchWithNetworkLogging({
        fetchImpl,
        url,
        operation: 'telegram.sendPhoto',
        gate: requestGate.metrics(),
        init: {
        method: 'POST',
        body: form,
        signal: timeout.signal,
        },
      });
      const res = response;

      const durationMs = Date.now() - started;
      /** @type {any} */
      let body = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }

      if (!res.ok || !body?.ok) {
        const apiDesc =
          body?.description ||
          body?.error_code ||
          `http_${res.status}`;
        return sendResult(name, {
          ok: false,
          error: String(apiDesc).slice(0, 500),
          durationMs,
        });
      }

      const remoteId =
        body.result?.message_id != null
          ? String(body.result.message_id)
          : undefined;

      return sendResult(name, { ok: true, remoteId, durationMs });
    } catch (err) {
      return sendResult(name, {
        ok: false,
        error: safeErrorMessage(err),
        durationMs: Date.now() - started,
      });
    } finally {
      await releaseResponseBody(response);
      timeout.clear();
    }
    });
  }

  /**
   * @returns {Promise<import('./base.js').HealthResult>}
   */
  async function health() {
    return requestGate.run(async () => {
      const timeout = createTimeout(timeoutMs);
    /** @type {Response | null} */
    let response = null;
    try {
      const url = `${TELEGRAM_API}/bot${botToken}/getMe`;
      response = await fetchWithNetworkLogging({
        fetchImpl,
        url,
        operation: 'telegram.getMe',
        gate: requestGate.metrics(),
        init: { method: 'GET', signal: timeout.signal },
      });
      const res = response;
      /** @type {any} */
      let body = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      if (res.ok && body?.ok) {
        const username = body.result?.username;
        return { ok: true, detail: username ? `bot:@${username}` : 'bot_ok' };
      }
      return {
        ok: false,
        detail: String(body?.description || `http_${res.status}`).slice(0, 200),
      };
    } catch (err) {
      return { ok: false, detail: safeErrorMessage(err) };
    } finally {
      await releaseResponseBody(response);
      timeout.clear();
    }
    });
  }

  return { name, send, health };
}

