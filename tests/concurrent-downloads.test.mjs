import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createDownloadScheduler, withProjectCommitLock } from '../packages/qc-tools/ui-server/lib/download-service.mjs';

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test('createDownloadScheduler caps concurrency and notifies queue positions', async () => {
  const scheduler = createDownloadScheduler(2);
  let active = 0;
  let maxActive = 0;
  const queueEvents = new Map();

  const runTask = async (id, delayMs) => {
    const release = await scheduler.acquire((ahead) => {
      const list = queueEvents.get(id) || [];
      list.push(ahead);
      queueEvents.set(id, list);
    });
    active++;
    maxActive = Math.max(maxActive, active);
    try {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return id;
    } finally {
      active--;
      release();
    }
  };

  const results = await Promise.all([
    runTask(1, 80),
    runTask(2, 80),
    runTask(3, 30),
    runTask(4, 30),
  ]);

  assert.deepEqual(results, [1, 2, 3, 4]);
  assert.equal(maxActive, 2);
  assert.equal(queueEvents.has(1), false);
  assert.equal(queueEvents.has(2), false);
  assert.equal(queueEvents.get(3)?.[0], 1);
  assert.deepEqual(queueEvents.get(4), [2, 1]);
});

test('withProjectCommitLock serializes same project, runs different projects concurrently, and recovers after errors', async () => {
  const orderA = [];
  let inFlightA = 0;
  let maxA = 0;

  const p1 = withProjectCommitLock('proj_a', async () => {
    inFlightA++;
    maxA = Math.max(maxA, inFlightA);
    orderA.push('start-1');
    await new Promise((r) => setTimeout(r, 50));
    orderA.push('end-1');
    inFlightA--;
    return 'ok-1';
  });

  const pErr = withProjectCommitLock('proj_a', async () => {
    inFlightA++;
    maxA = Math.max(maxA, inFlightA);
    orderA.push('err-2');
    inFlightA--;
    throw new Error('boom');
  });

  const p3 = withProjectCommitLock('proj_a', async () => {
    inFlightA++;
    maxA = Math.max(maxA, inFlightA);
    orderA.push('start-3');
    await new Promise((r) => setTimeout(r, 10));
    orderA.push('end-3');
    inFlightA--;
    return 'ok-3';
  });

  let bRanWhileAActive = false;
  const pB = withProjectCommitLock('proj_b', async () => {
    await new Promise((r) => setTimeout(r, 15));
    bRanWhileAActive = orderA.includes('start-1') && !orderA.includes('end-1');
    return 'ok-b';
  });

  assert.equal(await p1, 'ok-1');
  await assert.rejects(pErr, /boom/);
  assert.equal(await p3, 'ok-3');
  assert.equal(await pB, 'ok-b');
  assert.equal(maxA, 1);
  assert.deepEqual(orderA, ['start-1', 'end-1', 'err-2', 'start-3', 'end-3']);
  assert.equal(bRanWhileAActive, true);
});

test('concurrent POST /api/download-url-asset requests succeed without 409 or manifest overwrites', { timeout: 60000 }, async () => {
  const root = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whyvideo-concurrent-dl-'));
  for (const item of ['packages', 'package.json', 'remotion.config.ts', 'tsconfig.json']) {
    fs.cpSync(path.join(root, item), path.join(dir, item), { recursive: true });
  }
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');

  const scenes = [1, 2, 3].map((i) => ({
    scene_id: `Shot-00${i}`,
    scene_index: i,
    chapter_ref: '第一章',
    start_ms: (i - 1) * 3000,
    end_ms: i * 3000,
    duration_ms: 3000,
    visual_type: 'photo_motion',
    scene_type: 'photo_motion',
    source_mode: 'manual_upload',
    narration_text: `第 ${i} 段旁白`,
    status: 'NEEDS_HUMAN_ASSET',
    final_asset_id: null,
  }));

  fs.mkdirSync(path.join(dir, 'projects', 'project_a', 'data'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'projects', 'project_a', 'public', 'captions'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'projects', 'project_a', 'data', 'project-config.json'),
    JSON.stringify({ video_spec: { fps: 30, width: 1920, height: 1080 } }, null, 2)
  );
  fs.writeFileSync(
    path.join(dir, 'projects', 'project_a', 'data', 'asset-index.json'),
    JSON.stringify({ project_id: 'project_a', assets: [] }, null, 2)
  );
  fs.writeFileSync(
    path.join(dir, 'projects', 'project_a', 'data', 'scene-manifest.json'),
    JSON.stringify({
      project_id: 'project_a',
      project_title: '并发测试工程',
      total_scenes: 3,
      total_duration_ms: 9000,
      captions_file: 'captions/captions.srt',
      scenes,
    }, null, 2)
  );
  fs.writeFileSync(path.join(dir, 'projects', 'project_a', 'public', 'captions', 'captions.srt'), '');

  const mockCliPath = path.join(dir, 'mock-meowload.mjs');
  fs.writeFileSync(
    mockCliPath,
    `#!${process.execPath}
import fs from 'node:fs';
import path from 'node:path';
const idx = process.argv.indexOf('--output-dir');
const outDir = idx >= 0 ? process.argv[idx + 1] : process.cwd();
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
setTimeout(() => {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'sample.png'), png);
  process.exit(0);
}, 300);
`,
    { mode: 0o755 }
  );

  const authDir = path.join(dir, 'auth');
  const { openAccountStore } = await import(pathToFileURL(path.join(dir, 'packages/qc-tools/ui-server/lib/account-store.mjs')));
  const store = openAccountStore(authDir);
  const owner = await store.createUser('owner', 'example-password-123');
  const other = await store.createUser('other', 'example-password-456');
  store.assignProject('project_a', owner.id);
  const ownerCookie = 'whyvideo_session=' + store.createSession(owner.id);
  const otherCookie = 'whyvideo_session=' + store.createSession(other.id);

  let releaseImage;
  let signalImageStarted;
  const imageStarted = new Promise((resolve) => { signalImageStarted = resolve; });
  const gateway = http.createServer((req, res) => {
    signalImageStarted();
    releaseImage = () => {
      releaseImage = null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }] }));
    };
  });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  fs.writeFileSync(path.join(authDir, 'shared-services.json'), JSON.stringify({
    apiKey: 'test-key', imageModel: 'test-image', baseUrl: `http://127.0.0.1:${gateway.address().port}`,
  }));

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let serverLog = '';
  const child = spawn(process.execPath, ['packages/qc-tools/ui-server.mjs'], {
    cwd: dir,
    env: {
      ...process.env,
      PATH: `${path.dirname(process.execPath)}:${process.env.PATH || ''}`,
      WHYVIDEO_AUTH_DIR: authDir,
      WHYVIDEO_MEOWLOAD_CLI: mockCliPath,
      WHYVIDEO_MAX_CONCURRENT_DOWNLOADS: '3',
      PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => { serverLog += d.toString(); });
  child.stderr.on('data', (d) => { serverLog += d.toString(); });

  const ownerToken = 'owner_tab_token_aaaaaaaaaaaaaaaaaaaa';
  const staleToken = 'stale_tab_token_bbbbbbbbbbbbbbbbbbbb';

  const postDownload = (cookie, tabToken, sceneId, revision = '') =>
    fetch(`${base}/api/download-url-asset?project=project_a`, {
      method: 'POST',
      headers: {
        cookie,
        origin: base,
        'Content-Type': 'application/json',
        'X-Edit-Token': tabToken,
        ...(revision ? { 'X-Project-Revision': revision } : {}),
      },
      body: JSON.stringify({
        projectId: 'project_a',
        sceneId,
        url: `https://example.com/video/${sceneId}`,
        jobId: `job_${sceneId}`,
      }),
    });

  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try {
        await fetch(base);
        ready = true;
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    assert.equal(ready, true, serverLog);

    const acqRes = await fetch(`${base}/api/edit/acquire?project=project_a`, {
      method: 'POST',
      headers: { cookie: ownerCookie, origin: base, 'X-Edit-Token': ownerToken },
    });
    assert.equal(acqRes.status, 200);
    const { revision } = await acqRes.json();

    assert.equal((await postDownload(otherCookie, ownerToken, 'Shot-001', revision)).status, 403);
    assert.equal((await postDownload(ownerCookie, staleToken, 'Shot-001', revision)).status, 409);

    const responses = await Promise.all([
      postDownload(ownerCookie, ownerToken, 'Shot-001', revision),
      postDownload(ownerCookie, ownerToken, 'Shot-002', revision),
      postDownload(ownerCookie, ownerToken, 'Shot-003', revision),
    ]);

    const payloads = await Promise.all(responses.map(async (r) => ({
      status: r.status,
      seq: Number(r.headers.get('X-Project-Revision-Seq') || 0),
      body: await r.json(),
    })));

    for (const p of payloads) {
      assert.equal(p.status, 200, JSON.stringify(p));
      assert.equal(p.body.ok, true, JSON.stringify(p));
      assert.ok(p.seq > 0);
    }

    const returnedIds = payloads.map((p) => p.body.uploadedAsset.asset_id);
    assert.equal(new Set(returnedIds).size, 3);

    const diskManifest = JSON.parse(fs.readFileSync(path.join(dir, 'projects/project_a/data/scene-manifest.json'), 'utf8'));
    const diskAssets = JSON.parse(fs.readFileSync(path.join(dir, 'projects/project_a/data/asset-index.json'), 'utf8'));
    assert.equal(diskAssets.assets.length, 3);
    for (const scene of diskManifest.scenes) {
      assert.equal(scene.status, 'READY_APPROVED');
      assert.ok(returnedIds.includes(scene.final_asset_id));
    }
    assert.equal(new Set(diskManifest.scenes.map((s) => s.final_asset_id)).size, 3);

    const imageRequest = fetch(`${base}/api/generate-ppt?project=project_a`, {
      method: 'POST',
      headers: { cookie: ownerCookie, origin: base, 'Content-Type': 'application/json', 'X-Edit-Token': ownerToken },
      body: JSON.stringify({ projectId: 'project_a', sceneId: 'Shot-001', visualTarget: 'image', manifest: diskManifest }),
    });
    await imageStarted;
    const duringImage = await Promise.all([
      postDownload(ownerCookie, ownerToken, 'Shot-001'),
      postDownload(ownerCookie, ownerToken, 'Shot-002'),
    ]);
    const downloads = await Promise.all(duringImage.map((r) => r.json()));
    assert.ok(downloads.every((body) => body.ok), JSON.stringify(downloads));
    releaseImage();
    const imageResult = await (await imageRequest).json();
    assert.equal(imageResult.ok, true, JSON.stringify(imageResult));
    assert.equal(imageResult.bound, false);
    const finalManifest = JSON.parse(fs.readFileSync(path.join(dir, 'projects/project_a/data/scene-manifest.json'), 'utf8'));
    assert.equal(finalManifest.scenes[0].final_asset_id, downloads[0].uploadedAsset.asset_id);
    assert.equal(finalManifest.scenes[1].final_asset_id, downloads[1].uploadedAsset.asset_id);
    const finalAssets = JSON.parse(fs.readFileSync(path.join(dir, 'projects/project_a/data/asset-index.json'), 'utf8'));
    assert.ok(finalAssets.assets.some((asset) => asset.asset_id === imageResult.assetId));

    const cardStarted = new Promise((resolve) => { signalImageStarted = resolve; });
    const cardRequest = fetch(`${base}/api/generate-ppt?project=project_a`, {
      method: 'POST',
      headers: { cookie: ownerCookie, origin: base, 'Content-Type': 'application/json', 'X-Edit-Token': ownerToken },
      body: JSON.stringify({ projectId: 'project_a', sceneId: 'Shot-001', visualTarget: 'card', manifest: finalManifest }),
    });
    await cardStarted;
    const cardDownloadResponse = await postDownload(ownerCookie, ownerToken, 'Shot-001');
    const cardDownload = await cardDownloadResponse.json();
    assert.equal(cardDownloadResponse.status, 200, JSON.stringify(cardDownload));
    releaseImage();
    const cardResult = await (await cardRequest).json();
    assert.equal(cardResult.ok, true, JSON.stringify(cardResult));
    const cardManifest = JSON.parse(fs.readFileSync(path.join(dir, 'projects/project_a/data/scene-manifest.json'), 'utf8'));
    assert.equal(cardManifest.scenes[0].final_asset_id, cardDownload.uploadedAsset.asset_id);
    assert.match(cardResult.message, /保留当前绑定/);
    const cardAssets = JSON.parse(fs.readFileSync(path.join(dir, 'projects/project_a/data/asset-index.json'), 'utf8'));
    assert.ok(cardAssets.assets.some((asset) => asset.path?.includes('_card_')));
  } finally {
    if (releaseImage) releaseImage();
    gateway.close();
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
