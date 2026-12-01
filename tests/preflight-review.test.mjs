import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runRenderPreflight } from '../packages/qc-tools/preflight-review.mjs';
import { spokenIndex } from '../packages/qc-tools/narration-timing.mjs';

function makeTempProject(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-test-'));
  const projectDir = path.join(root, 'proj');
  const dataDir = path.join(projectDir, 'data');
  const publicDir = path.join(projectDir, 'public');
  const outputDir = path.join(projectDir, 'output');
  const audioDir = path.join(publicDir, 'audio');
  const bgmDir = path.join(audioDir, 'bgm');
  const sharedBgmDir = path.join(root, 'shared-bgm');
  const imagesDir = path.join(publicDir, 'assets', 'images');
  const videosDir = path.join(publicDir, 'assets', 'videos');
  const captionsDir = path.join(publicDir, 'captions');
  for (const dir of [dataDir, audioDir, bgmDir, sharedBgmDir, imagesDir, videosDir, captionsDir, outputDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const paths = {
    projectId: 'test_proj',
    projectDir,
    dataDir,
    publicDir,
    outputDir,
    manifestPath: path.join(dataDir, 'scene-manifest.json'),
    assetIndexPath: path.join(dataDir, 'asset-index.json'),
    captionsPath: path.join(captionsDir, 'captions.srt'),
    bgmDir,
    audioDir,
  };
  try {
    return fn({ root, paths, sharedBgmDir });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function writeAlignedTiming(dataDir, text, audioDurationMs) {
  const { chars } = spokenIndex(text);
  const perChar = audioDurationMs / Math.max(1, chars.length);
  const times = chars.map((_, idx) => [
    Math.round(idx * perChar),
    Math.round((idx + 1) * perChar),
  ]);
  fs.writeFileSync(
    path.join(dataDir, 'narration-timing.json'),
    JSON.stringify({
      version: 1,
      method: 'whisper',
      audio_duration_ms: audioDurationMs,
      text,
      spoken_count: chars.length,
      times,
      pauses: [],
    }),
    'utf8'
  );
}

function createHealthyFixture(paths) {
  fs.writeFileSync(path.join(paths.publicDir, 'audio/narration.wav'), Buffer.from('RIFFdemo0000'));
  fs.writeFileSync(path.join(paths.publicDir, 'assets/images/img1.png'), Buffer.from('PNG1'));
  fs.writeFileSync(path.join(paths.publicDir, 'assets/videos/vid1.mp4'), Buffer.from('MP41'));

  const s1Text = '第一句旁白测试文本。';
  const s2Text = '第二句旁白继续讲解。';

  const manifest = {
    project_id: 'test_proj',
    title: '测试工程',
    audio_file: 'audio/narration.wav',
    captions_file: 'captions/captions.srt',
    total_scenes: 2,
    total_duration_ms: 10000,
    total_duration_sec: 10,
    scenes: [
      {
        scene_id: 'Shot-001',
        start_ms: 0,
        end_ms: 5000,
        duration_ms: 5000,
        visual_type: 'photo_motion',
        status: 'READY_APPROVED',
        timing_source: 'aligned',
        narration_text: s1Text,
        final_asset_id: 'asset_img_1',
      },
      {
        scene_id: 'Shot-002',
        start_ms: 5000,
        end_ms: 10000,
        duration_ms: 5000,
        visual_type: 'broll_video',
        status: 'READY_APPROVED',
        timing_source: 'aligned',
        narration_text: s2Text,
        final_asset_id: 'asset_vid_1',
      },
    ],
  };

  const assetIndex = {
    assets: [
      {
        asset_id: 'asset_img_1',
        type: 'image',
        path: 'assets/images/img1.png',
        license_status: 'approved',
      },
      {
        asset_id: 'asset_vid_1',
        type: 'video',
        path: 'assets/videos/vid1.mp4',
        duration_seconds: 8.0,
        license_status: 'approved',
      },
    ],
  };

  fs.writeFileSync(paths.manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(paths.assetIndexPath, JSON.stringify(assetIndex, null, 2), 'utf8');
  writeAlignedTiming(paths.dataDir, s1Text + s2Text, 10000);
  return { manifest, assetIndex };
}

test('healthy project passes preflight cleanly without modifying files', () => {
  makeTempProject(({ paths, sharedBgmDir }) => {
    createHealthyFixture(paths);
    const beforeBytes = fs.readFileSync(paths.manifestPath);

    const report = runRenderPreflight('test_proj', {
      burnCaptions: true,
      pathsOverride: paths,
      sharedBgmDir,
    });

    assert.equal(report.canRender, true);
    assert.equal(report.blockers.length, 0);
    assert.equal(report.warnings.length, 0);
    assert.ok(report.passed.length >= 5);
    assert.equal(report.summary.totalScenes, 2);
    assert.equal(report.summary.boundMediaScenes, 2);
    assert.equal(report.summary.timingAligned, true);

    const afterBytes = fs.readFileSync(paths.manifestPath);
    assert.deepEqual(afterBytes, beforeBytes);
  });
});

test('missing narration audio, missing disk asset, disallowed license, invalid trim, and active jobs produce blockers', () => {
  makeTempProject(({ paths, sharedBgmDir }) => {
    const { manifest, assetIndex } = createHealthyFixture(paths);
    fs.unlinkSync(path.join(paths.publicDir, 'audio/narration.wav'));
    fs.unlinkSync(path.join(paths.publicDir, 'assets/images/img1.png'));
    assetIndex.assets[1].license_status = 'pending_verification';
    manifest.scenes[1].media_modifiers = { trim_start_sec: 7, trim_end_sec: 4 };
    fs.writeFileSync(paths.assetIndexPath, JSON.stringify(assetIndex, null, 2), 'utf8');
    fs.writeFileSync(paths.manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

    const report = runRenderPreflight('test_proj', {
      burnCaptions: true,
      pathsOverride: paths,
      sharedBgmDir,
      activeVoiceJob: { useAsNarration: true, status: 'generating' },
    });

    assert.equal(report.canRender, false);
    const codes = new Set(report.blockers.map((b) => b.code));
    assert.ok(codes.has('CONFLICT_VOICE_JOB'));
    assert.ok(codes.has('MISSING_NARRATION_AUDIO'));
    assert.ok(codes.has('MISSING_ASSET_FILE'));
    assert.ok(codes.has('DISALLOWED_LICENSE'));
    assert.ok(codes.has('INVALID_TRIM_RANGE'));
  });
});

test('missing scene asset produces warning while procedural scenes do not', () => {
  makeTempProject(({ paths, sharedBgmDir }) => {
    const { manifest } = createHealthyFixture(paths);
    manifest.scenes[0].final_asset_id = null;
    manifest.scenes[0].status = 'NEEDS_HUMAN_ASSET';
    manifest.scenes[0].review_reason = '需要补充实拍画面';
    manifest.scenes[1].final_asset_id = null;
    manifest.scenes[1].visual_type = 'data_card';
    fs.writeFileSync(paths.manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

    const report = runRenderPreflight('test_proj', {
      burnCaptions: false,
      pathsOverride: paths,
      sharedBgmDir,
    });

    assert.equal(report.canRender, true);
    assert.equal(report.blockers.length, 0);
    const missingWarn = report.warnings.find((w) => w.code === 'MISSING_SCENE_ASSET');
    assert.ok(missingWarn);
    assert.equal(missingWarn.sceneId, 'Shot-001');
    assert.equal(missingWarn.sceneIndex, 0);
    assert.equal(report.warnings.filter((w) => w.code === 'MISSING_SCENE_ASSET').length, 1);
    assert.equal(report.summary.proceduralScenes, 1);
    assert.equal(report.summary.missingAssetScenes, 1);
  });
});

test('shared_asset_with_prev inherits asset cleanly and aggregates combined visual pacing duration', () => {
  makeTempProject(({ paths, sharedBgmDir }) => {
    const { manifest } = createHealthyFixture(paths);
    const s3Text = '第三句继续共用第一镜画面。';
    manifest.scenes = [
      {
        scene_id: 'Shot-001',
        start_ms: 0,
        end_ms: 6000,
        duration_ms: 6000,
        visual_type: 'photo_motion',
        status: 'READY_APPROVED',
        timing_source: 'aligned',
        narration_text: manifest.scenes[0].narration_text,
        final_asset_id: 'asset_img_1',
      },
      {
        scene_id: 'Shot-002',
        start_ms: 6000,
        end_ms: 12000,
        duration_ms: 6000,
        visual_type: 'photo_motion',
        status: 'READY_APPROVED',
        timing_source: 'aligned',
        shared_asset_with_prev: true,
        narration_text: s3Text,
      },
    ];
    manifest.total_duration_ms = 12000;
    manifest.total_duration_sec = 12;
    fs.writeFileSync(paths.manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    writeAlignedTiming(paths.dataDir, manifest.scenes[0].narration_text + s3Text, 12000);

    const report = runRenderPreflight('test_proj', {
      burnCaptions: true,
      pathsOverride: paths,
      sharedBgmDir,
    });

    assert.equal(report.canRender, true);
    const codes = new Set(report.warnings.map((w) => w.code));
    assert.equal(codes.has('MISSING_SCENE_ASSET'), false);
    assert.equal(codes.has('ASSET_REUSE_COOLDOWN'), false);
    assert.ok(codes.has('VISUAL_PACING_TOO_LONG'));
    assert.equal(report.summary.boundMediaScenes, 2);
  });
});

test('stale timing, duration mismatch, BGM missing track, and burnCaptions toggle affect warnings', () => {
  makeTempProject(({ paths, sharedBgmDir }) => {
    const { manifest } = createHealthyFixture(paths);
    manifest.scenes[0].narration_text = '这是一句完全修改过且长度很长的字幕文本用于触发单行超过二十二个字的检查规则并且导致时间轴失配。';
    manifest.total_duration_ms = 14000;
    manifest.total_duration_sec = 14;
    manifest.scenes[1].end_ms = 14000;
    manifest.scenes[1].duration_ms = 9000;
    fs.writeFileSync(paths.manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

    // Configure enabled BGM whose file does not exist
    fs.writeFileSync(
      path.join(paths.dataDir, 'bgm-config.json'),
      JSON.stringify({
        enabled: true,
        selected_track_id: 'missing_track',
        tracks: [
          {
            track_id: 'missing_track',
            title: 'Missing BGM',
            src: 'audio/bgm/does_not_exist.mp3',
          },
        ],
      }),
      'utf8'
    );

    const withBurn = runRenderPreflight('test_proj', {
      burnCaptions: true,
      pathsOverride: paths,
      sharedBgmDir,
    });
    const burnCodes = new Set(withBurn.warnings.map((w) => w.code));
    assert.ok(burnCodes.has('TIMING_STALE'));
    assert.ok(burnCodes.has('DURATION_AUDIO_MISMATCH'));
    assert.ok(burnCodes.has('VIDEO_ASSET_SHORTER_THAN_SCENE'));
    assert.ok(burnCodes.has('CAPTIONS_OVERFLOW'));
    assert.ok(burnCodes.has('BGM_TRACK_MISSING'));

    const withoutBurn = runRenderPreflight('test_proj', {
      burnCaptions: false,
      pathsOverride: paths,
      sharedBgmDir,
    });
    const noBurnCodes = new Set(withoutBurn.warnings.map((w) => w.code));
    assert.equal(noBurnCodes.has('CAPTIONS_OVERFLOW'), false);
  });
});
