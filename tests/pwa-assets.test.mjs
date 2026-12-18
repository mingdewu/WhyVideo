import test from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { servePwaPublicAsset } from '../packages/qc-tools/ui-server/lib/static-assets.mjs';

function makeStreamRes() {
  const chunks = [];
  const res = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.from(chunk));
      cb();
    },
  });
  res.statusCode = 0;
  res.headers = {};
  res.writeHead = (status, headers = {}) => {
    res.statusCode = status;
    res.headers = headers;
  };
  res.getBuffer = () => Buffer.concat(chunks);
  return res;
}

function waitFinish(res) {
  return new Promise((resolve) => {
    if (res.writableFinished) return resolve();
    res.once('finish', resolve);
  });
}

test('servePwaPublicAsset serves manifest, service worker, and Apple touch icon', async () => {
  const manifestRes = makeStreamRes();
  assert.equal(servePwaPublicAsset({ method: 'GET' }, manifestRes, '/manifest.webmanifest'), true);
  await waitFinish(manifestRes);
  assert.equal(manifestRes.statusCode, 200);
  assert.match(manifestRes.headers['Content-Type'], /application\/manifest\+json/);
  const manifest = JSON.parse(manifestRes.getBuffer().toString('utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.short_name, 'WhyVideo');
  assert.ok(manifest.icons.length >= 2);

  const swRes = makeStreamRes();
  assert.equal(servePwaPublicAsset({ method: 'GET' }, swRes, '/sw.js'), true);
  await waitFinish(swRes);
  assert.equal(swRes.statusCode, 200);
  assert.equal(swRes.headers['Service-Worker-Allowed'], '/');

  const iconRes = makeStreamRes();
  assert.equal(servePwaPublicAsset({ method: 'GET' }, iconRes, '/apple-touch-icon.png'), true);
  await waitFinish(iconRes);
  assert.equal(iconRes.statusCode, 200);
  assert.equal(iconRes.headers['Content-Type'], 'image/png');
  // PNG magic header
  assert.deepEqual([...iconRes.getBuffer().subarray(0, 4)], [137, 80, 78, 71]);
});

test('servePwaPublicAsset ignores non-PWA routes and POST requests', () => {
  assert.equal(servePwaPublicAsset({ method: 'GET' }, makeStreamRes(), '/api/projects'), false);
  assert.equal(servePwaPublicAsset({ method: 'POST' }, makeStreamRes(), '/manifest.webmanifest'), false);
});
