import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  handlePublishRoutes,
  loadPublishCopy,
  loadPublishHistory,
  savePublishCopy,
  upsertPublishHistory,
} from '../packages/qc-tools/ui-server/routes/publish-routes.mjs';

function makeTempProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whyvideo-publish-persist-'));
  const dataDir = path.join(root, 'data');
  const publicDir = path.join(root, 'public');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(publicDir, { recursive: true });
  return {
    root,
    paths: {
      projectDir: root,
      dataDir,
      publicDir,
      promptConfigPath: path.join(dataDir, 'prompt-config.json'),
      finalScriptPath: path.join(dataDir, 'final-script.json'),
    },
  };
}

function invokeRoute(method, pathname, { query = '', body = undefined, paths, projectId = 'demo_proj' }) {
  return new Promise((resolve, reject) => {
    let statusCode = 0;
    let rawBody = '';
    const req = {
      method,
      headers: {},
      bodyJson: body,
    };
    const res = {
      writeHead(code) {
        statusCode = code;
      },
      end(chunk) {
        rawBody = chunk ? String(chunk) : '';
        let json = null;
        try { json = rawBody ? JSON.parse(rawBody) : null; } catch {}
        resolve({ statusCode, json, rawBody });
      },
    };
    const url = new URL(`http://localhost${pathname}${query}`);
    handlePublishRoutes(req, res, { url, pathname, paths, queryProject: projectId })
      .then((handled) => {
        if (!handled) resolve({ statusCode: 404, json: null, rawBody: '' });
      })
      .catch(reject);
  });
}

test('loadPublishCopy loads publish-copy.json and falls back to legacy publish-localizations.json', () => {
  const { root, paths } = makeTempProject();
  try {
    savePublishCopy(paths.dataDir, {
      zh: { title: '中文标题', description: '中文简介', tags: '标签1,标签2' },
      en: {},
      ja: {},
    });
    fs.writeFileSync(
      path.join(paths.dataDir, 'publish-localizations.json'),
      JSON.stringify({
        languages: {
          en: { title: 'Legacy EN Title', description: 'Legacy EN Desc' },
          ja: { title: '旧日本語タイトル', description: '旧日本語概要' },
        },
      }),
      'utf8'
    );

    const copy = loadPublishCopy(paths.dataDir);
    assert.equal(copy.zh.title, '中文标题');
    assert.equal(copy.en.title, 'Legacy EN Title');
    assert.equal(copy.en.description, 'Legacy EN Desc');
    assert.equal(copy.ja.title, '旧日本語タイトル');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('POST /api/publish/cover persists uploaded cover per language and cleans old extensions', async () => {
  const { root, paths } = makeTempProject();
  try {
    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
    const jpgBase64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');

    const postPng = await invokeRoute('POST', '/api/publish/cover', {
      body: { lang: 'en', dataUrl: `data:image/png;base64,${pngBase64}` },
      paths,
    });
    assert.equal(postPng.statusCode, 200);
    assert.equal(postPng.json.fileName, 'publish-cover.en.png');
    assert.ok(fs.existsSync(path.join(paths.publicDir, 'publish-cover.en.png')));

    const postJpg = await invokeRoute('POST', '/api/publish/cover', {
      body: { lang: 'en', dataUrl: `data:image/jpeg;base64,${jpgBase64}` },
      paths,
    });
    assert.equal(postJpg.statusCode, 200);
    assert.equal(postJpg.json.fileName, 'publish-cover.en.jpg');
    assert.ok(fs.existsSync(path.join(paths.publicDir, 'publish-cover.en.jpg')));
    assert.equal(fs.existsSync(path.join(paths.publicDir, 'publish-cover.en.png')), false);

    const getRes = await invokeRoute('GET', '/api/publish/cover', {
      query: '?lang=en',
      paths,
    });
    assert.equal(getRes.statusCode, 200);
    assert.equal(getRes.json.fileName, 'publish-cover.en.jpg');
    assert.equal(getRes.json.isFallback, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('publish history persists across reloads and updates existing videoId status in place', async () => {
  const { root, paths } = makeTempProject();
  try {
    const first = await invokeRoute('POST', '/api/publish/history', {
      body: {
        videoId: 'yt_abc_123',
        privacyStatus: 'unlisted',
        langs: ['zh', 'en', 'ja'],
        title: '测试视频',
        titles: { zh: '测试视频', en: 'Test Video', ja: 'テスト動画' },
        coverDone: false,
        localizationsDone: false,
        captionsDone: false,
      },
      paths,
    });
    assert.equal(first.statusCode, 200);
    assert.equal(first.json.records.length, 1);
    const initialPublishedAt = first.json.records[0].publishedAt;

    const updated = upsertPublishHistory(paths.dataDir, {
      videoId: 'yt_abc_123',
      coverDone: true,
      localizationsDone: true,
      captionsDone: true,
      captionLanguages: ['zh-Hans', 'en', 'ja'],
    });
    assert.equal(updated.length, 1);
    assert.equal(updated[0].publishedAt, initialPublishedAt);
    assert.equal(updated[0].coverDone, true);
    assert.equal(updated[0].localizationsDone, true);
    assert.equal(updated[0].captionsDone, true);
    assert.deepEqual(updated[0].langs, ['zh', 'en', 'ja']);

    const getRes = await invokeRoute('GET', '/api/publish/history', { paths });
    assert.equal(getRes.statusCode, 200);
    assert.equal(getRes.json.records.length, 1);
    assert.equal(getRes.json.records[0].videoId, 'yt_abc_123');
    assert.equal(loadPublishHistory(paths.dataDir).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
