import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import { loadMotionConfig } from '../src/motion/config.js';
import { preparePreview, renderPreview } from '../src/motion/preview.js';
import { fetchWithNetworkLogging } from '../src/http/networkDiagnostics.js';

function frame(value, width = 8, height = 8) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = value;
    data[i + 3] = 255;
  }
  return jpeg.encode({ data, width, height }, 90).data;
}

test('prepares matching frames using motion configuration and renders offline HTML', () => {
  const config = loadMotionConfig({ MOTION_CROP_TOP_PX: '0', MOTION_RESIZE_WIDTH: '8' });
  // The runtime treats zero crop as valid.
  const preview = preparePreview(frame(40), frame(140), config);
  assert.equal(preview.width, 8);
  assert.equal(preview.first.length, preview.width * preview.height);
  assert.notDeepEqual(preview.first, preview.second);
  const html = renderPreview(preview, config);
  assert.match(html, /<canvas/);
  assert.match(html, /type="range"/);
  assert.doesNotMatch(html, /https?:\/\//);
});

test('rejects invalid or differently sized images', () => {
  const config = loadMotionConfig({});
  assert.throws(() => preparePreview(Buffer.from('invalid'), frame(40), config), /matching_jpeg/);
  assert.throws(() => preparePreview(frame(40), frame(40, 16, 8), config), /matching_jpeg/);
});

test('private requests pass through without diagnostic processing', async () => {
  const response = { ok: false, status: 503 };
  const result = await fetchWithNetworkLogging({
    silent: true, url: 'http://example.invalid/private',
    fetchImpl: async (url, init) => {
      assert.equal(url, 'http://example.invalid/private');
      assert.deepEqual(init, { method: 'GET' });
      return response;
    },
    init: { method: 'GET' },
  });
  assert.equal(result, response);
});
