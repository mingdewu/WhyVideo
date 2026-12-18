import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import {
  isLoopbackAddress,
  startPexelsPickSession,
  getPexelsPickStatus,
  handlePexelsExtensionBridge,
} from '../packages/qc-tools/ui-server/lib/pexels-pick-relay.mjs';

function makeRes() {
  const res = new EventEmitter();
  res.statusCode = 200;
  res.body = '';
  res.writeHead = (status) => { res.statusCode = status; };
  res.end = (chunk = '') => {
    res.body += chunk;
    res.emit('finish');
  };
  return res;
}

function makeReq(method, pathname, body, remoteAddress = '127.0.0.1') {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.method = method;
  req.url = pathname;
  req.socket = { remoteAddress };
  return req;
}

test('isLoopbackAddress allows only loopback addresses', () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackAddress('192.168.1.25'), false);
  assert.equal(isLoopbackAddress(''), false);
});

test('pexels pick relay handles start -> active -> submit -> status consume', async () => {
  const started = startPexelsPickSession({ projectId: 'proj_x', rowIdx: 3 });
  assert.equal(started.ok, true);
  assert.equal(started.rowIdx, 3);
  assert.ok(started.token);

  const activeRes = makeRes();
  const handledActive = await handlePexelsExtensionBridge(
    makeReq('GET', '/api/pexels-pick/active'),
    activeRes,
    new URL('http://127.0.0.1:4200/api/pexels-pick/active'),
    '/api/pexels-pick/active'
  );
  assert.equal(handledActive, true);
  assert.equal(activeRes.statusCode, 200);
  const activePayload = JSON.parse(activeRes.body);
  assert.equal(activePayload.active, true);
  assert.equal(activePayload.token, started.token);
  assert.equal(activePayload.rowIdx, 3);

  const submitRes = makeRes();
  const handledSubmit = await handlePexelsExtensionBridge(
    makeReq('POST', '/api/pexels-pick/submit', {
      token: started.token,
      url: 'https://videos.pexels.com/video-files/12345/12345-hd_1920_1080_30fps.mp4',
      pageUrl: 'https://www.pexels.com/video/12345/',
      durationSec: 14.5,
      currentTimeSec: 2.0,
    }),
    submitRes,
    new URL('http://127.0.0.1:4200/api/pexels-pick/submit'),
    '/api/pexels-pick/submit'
  );
  assert.equal(handledSubmit, true);
  assert.equal(submitRes.statusCode, 200);

  const st1 = getPexelsPickStatus(started.token, true);
  assert.equal(st1.extensionConnected, true);
  assert.equal(st1.picked.url, 'https://videos.pexels.com/video-files/12345/12345-hd_1920_1080_30fps.mp4');
  assert.equal(st1.picked.durationSec, 14.5);

  const st2 = getPexelsPickStatus(started.token, true);
  assert.equal(st2.picked, null);
});

test('pexels pick relay rejects non-loopback requests and invalid tokens', async () => {
  const started = startPexelsPickSession({ projectId: 'proj_x', rowIdx: 0 });

  const remoteRes = makeRes();
  await handlePexelsExtensionBridge(
    makeReq('GET', '/api/pexels-pick/active', undefined, '10.0.0.5'),
    remoteRes,
    new URL('http://127.0.0.1:4200/api/pexels-pick/active'),
    '/api/pexels-pick/active'
  );
  assert.equal(remoteRes.statusCode, 403);

  const badTokRes = makeRes();
  await handlePexelsExtensionBridge(
    makeReq('POST', '/api/pexels-pick/submit', {
      token: 'wrong_' + started.token,
      url: 'https://videos.pexels.com/video-files/1/1.mp4',
    }),
    badTokRes,
    new URL('http://127.0.0.1:4200/api/pexels-pick/submit'),
    '/api/pexels-pick/submit'
  );
  assert.equal(badTokRes.statusCode, 404);
});

test('two studio projects can receive their own video selections', async () => {
  const first = startPexelsPickSession({projectId:'a', rowIdx:2});
  const second = startPexelsPickSession({projectId:'b', rowIdx:2});
  const path = '/api/pexels-pick/submit';
  const url = 'https://example.com/watch/123';
  await handlePexelsExtensionBridge(makeReq('POST', path, {token:first.token, url}),
    makeRes(), new URL(path, 'http://localhost:4200'), path);
  assert.equal(getPexelsPickStatus(first.token).picked.url, url);
  assert.equal(getPexelsPickStatus(second.token).picked, null);
});

test('remote iOS Safari extension can check and submit with valid session token', async () => {
  const started = startPexelsPickSession({ projectId: 'proj_mobile', rowIdx: 5 });

  const activeRes = makeRes();
  await handlePexelsExtensionBridge(
    makeReq('GET', `/api/pexels-pick/active?token=${started.token}`, undefined, '203.0.113.42'),
    activeRes,
    new URL(`https://whyvideo.deonnywu.com/api/pexels-pick/active?token=${started.token}`),
    '/api/pexels-pick/active'
  );
  assert.equal(activeRes.statusCode, 200);
  const activeData = JSON.parse(activeRes.body);
  assert.equal(activeData.active, true);
  assert.equal(activeData.token, started.token);
  assert.equal(activeData.rowIdx, 5);

  const optionsRes = makeRes();
  await handlePexelsExtensionBridge(
    makeReq('OPTIONS', '/api/pexels-pick/submit', undefined, '203.0.113.42'),
    optionsRes,
    new URL('https://whyvideo.deonnywu.com/api/pexels-pick/submit'),
    '/api/pexels-pick/submit'
  );
  assert.equal(optionsRes.statusCode, 204);

  const submitRes = makeRes();
  await handlePexelsExtensionBridge(
    makeReq('POST', '/api/pexels-pick/submit', {
      token: started.token,
      url: 'https://www.youtube.com/watch?v=abc123',
      pageUrl: 'https://www.youtube.com/watch?v=abc123',
      currentTimeSec: 42.5,
    }, '203.0.113.42'),
    submitRes,
    new URL('https://whyvideo.deonnywu.com/api/pexels-pick/submit'),
    '/api/pexels-pick/submit'
  );
  assert.equal(submitRes.statusCode, 200);
  const status = getPexelsPickStatus(started.token, true);
  assert.equal(status.extensionConnected, true);
  assert.equal(status.picked.url, 'https://www.youtube.com/watch?v=abc123');
  assert.equal(status.picked.currentTimeSec, 42.5);
});
