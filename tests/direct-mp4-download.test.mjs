import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { isDirectMediaUrl, downloadUrlAsset } from '../packages/qc-tools/ui-server/lib/download-service.mjs';

test('isDirectMediaUrl distinguishes direct MP4/Pexels CDN URLs from page URLs', () => {
  assert.equal(isDirectMediaUrl('https://videos.pexels.com/video-files/12345/12345-hd_1920_1080_30fps.mp4'), true);
  assert.equal(isDirectMediaUrl('https://images.pexels.com/photos/999/pexels-photo-999.jpeg'), true);
  assert.equal(isDirectMediaUrl('https://cdn.example.com/clips/sample.mp4?token=abc'), true);
  assert.equal(isDirectMediaUrl('https://example.com/video/Shot-001'), false);
  assert.equal(isDirectMediaUrl('https://www.bilibili.com/video/BV1xx411c7mD'), false);
  assert.equal(isDirectMediaUrl('https://www.pexels.com/video/tokyo-station-12345/'), false);
});

test('downloadUrlAsset clips direct HTTP MP4 without meowload CLI', { timeout: 30000 }, async () => {
  const ffmpegCheck = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' });
  if (ffmpegCheck.status !== 0) {
    return;
  }

  const root = process.cwd();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'whyvideo-direct-mp4-'));
  const projId = '__test_direct_mp4__';
  const projDir = path.join(root, 'projects', projId);
  const sampleMp4 = path.join(tmpRoot, 'source.mp4');

  const gen = spawnSync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=5', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', sampleMp4],
    { encoding: 'utf8' }
  );
  assert.equal(gen.status, 0, gen.stderr);

  const server = http.createServer((req, res) => {
    if (req.url === '/clip.mp4') {
      const stat = fs.statSync(sampleMp4);
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': stat.size,
      });
      fs.createReadStream(sampleMp4).pipe(res);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const origCliEnv = process.env.WHYVIDEO_MEOWLOAD_CLI;
  process.env.WHYVIDEO_MEOWLOAD_CLI = path.join(tmpRoot, 'nonexistent-meowload');

  try {
    fs.mkdirSync(path.join(projDir, 'data'), { recursive: true });
    fs.mkdirSync(path.join(projDir, 'public', 'captions'), { recursive: true });
    fs.writeFileSync(
      path.join(projDir, 'data', 'project-config.json'),
      JSON.stringify({ video_spec: { fps: 30, width: 1920, height: 1080 } }, null, 2)
    );
    fs.writeFileSync(
      path.join(projDir, 'data', 'asset-index.json'),
      JSON.stringify({ project_id: projId, assets: [] }, null, 2)
    );
    fs.writeFileSync(
      path.join(projDir, 'data', 'scene-manifest.json'),
      JSON.stringify({
        project_id: projId,
        project_title: '直连MP4测试',
        total_scenes: 1,
        total_duration_ms: 2000,
        captions_file: 'captions/captions.srt',
        scenes: [
          {
            scene_id: 'Shot-001',
            scene_index: 1,
            start_ms: 0,
            end_ms: 2000,
            duration_ms: 2000,
            visual_type: 'broll_video',
            scene_type: 'broll_video',
            source_mode: 'manual_upload',
            narration_text: '测试片段',
            status: 'NEEDS_HUMAN_ASSET',
            final_asset_id: null,
          },
        ],
      }, null, 2)
    );
    fs.writeFileSync(path.join(projDir, 'public', 'captions', 'captions.srt'), '');

    const result = await downloadUrlAsset(
      {
        projectId: projId,
        sceneId: 'Shot-001',
        url: `http://127.0.0.1:${port}/clip.mp4`,
        clipStartSec: 1.0,
        clipEndSec: 3.0,
        jobId: 'direct_test_job',
      },
      projId
    );

    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.ok, true);
    assert.ok(result.body.uploadedAsset.duration_seconds >= 1.5 && result.body.uploadedAsset.duration_seconds <= 2.5);
  } finally {
    if (origCliEnv === undefined) {
      delete process.env.WHYVIDEO_MEOWLOAD_CLI;
    } else {
      process.env.WHYVIDEO_MEOWLOAD_CLI = origCliEnv;
    }
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(projDir, { recursive: true, force: true });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
