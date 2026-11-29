import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readImageDimensions } from '../packages/qc-tools/image-dimensions.mjs';
import { computePhotoMotionFitMode } from '../packages/video-template/src/scenes/photo-motion-layout.ts';

test('readImageDimensions reads PNG and JPEG dimensions from project assets', () => {
  const shot002 = readImageDimensions(
    'projects/why_japan_visa_fee_china_india_001/public/assets/images/shot-002_1795927858053_Pasted_2026-11-29_at_1.42.46_PM.png'
  );
  assert.deepEqual(shot002, { width: 1908, height: 979 });

  const shot003 = readImageDimensions(
    'projects/why_japan_visa_fee_china_india_001/public/assets/images/shot-003_1795928007612_3.png'
  );
  assert.deepEqual(shot003, { width: 877, height: 334 });

  const shot002Jpg = readImageDimensions(
    'projects/why_japan_visa_fee_china_india_001/public/assets/images/shot-002_1795927264134_download.jpg'
  );
  assert.deepEqual(shot002Jpg, { width: 320, height: 164 });
});

test('readImageDimensions reads GIF and WebP VP8X and returns null for invalid/missing files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'img-dim-test-'));
  try {
    const gifPath = path.join(tmpDir, 'sample.gif');
    const gifBuf = Buffer.alloc(10);
    gifBuf.write('GIF89a', 0, 'ascii');
    gifBuf.writeUInt16LE(640, 6);
    gifBuf.writeUInt16LE(480, 8);
    fs.writeFileSync(gifPath, gifBuf);
    assert.deepEqual(readImageDimensions(gifPath), { width: 640, height: 480 });

    const webpPath = path.join(tmpDir, 'sample.webp');
    const webpBuf = Buffer.alloc(30);
    webpBuf.write('RIFF', 0, 'ascii');
    webpBuf.writeUInt32LE(22, 4);
    webpBuf.write('WEBP', 8, 'ascii');
    webpBuf.write('VP8X', 12, 'ascii');
    webpBuf.writeUInt32LE(10, 16);
    const wMinus1 = 1280 - 1;
    const hMinus1 = 720 - 1;
    webpBuf[24] = wMinus1 & 0xff;
    webpBuf[25] = (wMinus1 >> 8) & 0xff;
    webpBuf[26] = (wMinus1 >> 16) & 0xff;
    webpBuf[27] = hMinus1 & 0xff;
    webpBuf[28] = (hMinus1 >> 8) & 0xff;
    webpBuf[29] = (hMinus1 >> 16) & 0xff;
    fs.writeFileSync(webpPath, webpBuf);
    assert.deepEqual(readImageDimensions(webpPath), { width: 1280, height: 720 });

    const invalidPath = path.join(tmpDir, 'bad.bin');
    fs.writeFileSync(invalidPath, Buffer.from('not an image'));
    assert.equal(readImageDimensions(invalidPath), null);
    assert.equal(readImageDimensions(path.join(tmpDir, 'missing.png')), null);
    assert.equal(readImageDimensions(''), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('computePhotoMotionFitMode selects cover for near-16:9 and contain for mismatched ratios', () => {
  assert.equal(
    computePhotoMotionFitMode({ naturalWidth: 1920, naturalHeight: 1080, canvasWidth: 1920, canvasHeight: 1080 }),
    'cover'
  );
  assert.equal(
    computePhotoMotionFitMode({ naturalWidth: 1908, naturalHeight: 979, canvasWidth: 1920, canvasHeight: 1080 }),
    'cover'
  );
  assert.equal(
    computePhotoMotionFitMode({ naturalWidth: 1920, naturalHeight: 1200, canvasWidth: 1920, canvasHeight: 1080 }),
    'cover'
  );

  assert.equal(
    computePhotoMotionFitMode({ naturalWidth: 877, naturalHeight: 334, canvasWidth: 1920, canvasHeight: 1080 }),
    'contain'
  );
  assert.equal(
    computePhotoMotionFitMode({ naturalWidth: 1080, naturalHeight: 1920, canvasWidth: 1920, canvasHeight: 1080 }),
    'contain'
  );
  assert.equal(
    computePhotoMotionFitMode({ naturalWidth: 1000, naturalHeight: 1000, canvasWidth: 1920, canvasHeight: 1080 }),
    'contain'
  );
  assert.equal(
    computePhotoMotionFitMode({ naturalWidth: 1200, naturalHeight: 900, canvasWidth: 1920, canvasHeight: 1080 }),
    'contain'
  );

  assert.equal(
    computePhotoMotionFitMode({ naturalWidth: 877, naturalHeight: 334, canvasWidth: 1920, canvasHeight: 1080, fitMode: 'cover' }),
    'cover'
  );
  assert.equal(
    computePhotoMotionFitMode({ naturalWidth: 1920, naturalHeight: 1080, canvasWidth: 1920, canvasHeight: 1080, fitMode: 'contain' }),
    'contain'
  );
  assert.equal(
    computePhotoMotionFitMode({ naturalWidth: null, naturalHeight: null, canvasWidth: 1920, canvasHeight: 1080 }),
    'cover'
  );
});
