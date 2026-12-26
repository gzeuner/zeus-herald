import { readFile, writeFile } from 'node:fs/promises';
import { loadMotionConfig } from './motion/config.js';
import { MotionEventState } from './motion/state.js';
import { decideFrame } from './motion/decide.js';
import { preparePreview, renderPreview } from './motion/preview.js';
import { loadIngestConfig } from './ingest/config.js';
import { buildReolinkSnapshotUrl } from './ingest/reolink.js';
import { createTimeout, readResponseArrayBufferLimited, releaseResponseBody } from './notifiers/base.js';
import { fetchWithNetworkLogging } from './http/networkDiagnostics.js';

// Camera mode keeps snapshots in memory and never invokes notification or logging paths.
async function cameraFrame(cfg) {
  if (cfg.cameraType !== 'reolink') throw new Error('camera_type_not_supported');
  const c = cfg.reolink;
  const url = buildReolinkSnapshotUrl(c);
  const headers = { Accept: 'image/jpeg' };
  if (c.user && c.password && c.snapshotUrl) {
    headers.Authorization = `Basic ${Buffer.from(`${c.user}:${c.password}`).toString('base64')}`;
  }
  const timeout = createTimeout(cfg.timeoutMs);
  try {
    const response = await fetchWithNetworkLogging({
      fetchImpl: fetch, url, operation: 'motion.preview', silent: true,
      init: { headers, signal: timeout.signal, redirect: 'error' },
    });
    if (!response.ok) {
      await releaseResponseBody(response);
      throw new Error('camera_request_failed');
    }
    return Buffer.from(await readResponseArrayBufferLimited(response, cfg.maxImageBytes));
  } finally {
    timeout.clear();
  }
}

async function main(args) {
  const config = loadMotionConfig();
  // JPEG decoding is required for a visual preview, irrespective of runtime fallback settings.
  config.imageDecodeEnabled = true;
  let first, second, output;
  if (args.length === 1 && args[0] === '--camera') {
    const ingest = loadIngestConfig();
    first = await cameraFrame(ingest);
    await new Promise(resolve => setTimeout(resolve, 750));
    second = await cameraFrame(ingest);
  } else if (args.length === 4 && args[2] === '--output') {
    first = await readFile(args[0]);
    second = await readFile(args[1]);
    output = args[3];
  } else {
    console.error('Usage: node src/motion-preview-cli.js <first.jpg> <second.jpg> --output <new.html> | --camera');
    process.exitCode = 2;
    return;
  }
  const preview = preparePreview(first, second, config);
  const baseline = decideFrame(first, config, null, new MotionEventState(config));
  const result = decideFrame(second, config, baseline.samples, new MotionEventState(config));
  if (output) {
    // Never overwrite an existing file. The report contains private image data.
    await writeFile(output, renderPreview(preview, config), { encoding: 'utf8', flag: 'wx' });
  }
  console.log(JSON.stringify({ width: preview.width, height: preview.height,
    score: result.decision.metrics.score, reason: result.decision.reason,
    previewWritten: Boolean(output) }));
}

main(process.argv.slice(2)).catch(() => {
  // Errors can contain camera URLs, credentials or private paths. Do not print them.
  console.error('Preview failed. Check JPEG inputs, output availability or camera configuration locally.');
  process.exitCode = 1;
});
