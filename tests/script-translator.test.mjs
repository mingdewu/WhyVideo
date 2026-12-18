import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTranslatorServer } from '../packages/script-translator/server.mjs';

function startHttpServer(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

function closeHttpServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

test('script-translator end-to-end flow with mock OpenRouter', async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'why-translator-test-'));
  const tmpAuth = path.join(tmpRoot, '_auth');
  const tmpProjects = path.join(tmpRoot, 'projects');
  fs.mkdirSync(tmpAuth, { recursive: true });
  fs.mkdirSync(tmpProjects, { recursive: true });

  const prevAuthDir = process.env.WHYVIDEO_AUTH_DIR;
  process.env.WHYVIDEO_AUTH_DIR = tmpAuth;

  // Project A: has Step 5 final-script.json
  const projA = path.join(tmpProjects, 'why_demo_001', 'data');
  fs.mkdirSync(projA, { recursive: true });
  fs.writeFileSync(
    path.join(projA, 'final-script.json'),
    JSON.stringify({
      project_id: 'why_demo_001',
      title: '为什么手机锁进袋子，学习未必就会变好？',
      total_word_count: 120,
      estimated_duration_minutes: 2,
      script_segments: {
        opening: '330万名学生，约4600所学校。',
        chapters: [
          {
            chapter_number: 1,
            chapter_title: '第1章: 减少查看机会',
            narration_text: '锁袋可能减少查看手机的机会。\n\n这样学习时间会更完整。',
          },
        ],
        ending: '锁袋只是给学习腾出条件。',
      },
    })
  );

  // Project B: no final-script.json (should be ignored)
  fs.mkdirSync(path.join(tmpProjects, 'why_incomplete_002', 'data'), { recursive: true });

  // Mock OpenRouter API server
  const mockLlm = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString('utf8');

    if (req.method === 'GET' && req.url === '/api/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          data: [
            { id: 'google/gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
            { id: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4' },
          ],
        })
      );
    }

    if (req.method === 'POST' && req.url === '/api/v1/chat/completions') {
      const payload = JSON.parse(bodyText);
      const sys = payload.messages?.[0]?.content || '';
      const usr = payload.messages?.[1]?.content || '';
      const isJa = sys.includes('日本語') || sys.includes('ネイティブ');

      let reply = '';
      if (usr.includes('Output Format:') && usr.includes('TITLE:')) {
        reply = isJa
          ? 'TITLE: 第1章：スマホを見る機会を減らす\n---\nポーチに入れることで、スマホを見る機会は減るかもしれません。\n\nその結果、学習時間がよりまとまります。'
          : 'TITLE: Chapter 1: Cutting Down Phone Checks\n---\nLocking phones in pouches might reduce how often students check them.\n\nThat can lead to more uninterrupted study time.';
      } else if (usr.includes('为什么手机锁进袋子')) {
        reply = isJa
          ? 'スマホをポーチにロックしても、必ずしも成績が上がるわけではない理由'
          : 'Why Locking Phones in Pouches Does Not Automatically Improve Grades';
      } else {
        reply = isJa
          ? '330万人の生徒と約4,600校を対象にした調査です。'
          : 'This study covered 3.3 million students across roughly 4,600 schools.';
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          choices: [{ message: { content: reply } }],
        })
      );
    }

    res.writeHead(404);
    res.end();
  });

  const mockBase = await startHttpServer(mockLlm);
  const translatorServer = createTranslatorServer({ projectsRoot: tmpProjects });
  const appBase = await startHttpServer(translatorServer);

  t.after(async () => {
    await closeHttpServer(translatorServer);
    await closeHttpServer(mockLlm);
    if (prevAuthDir === undefined) delete process.env.WHYVIDEO_AUTH_DIR;
    else process.env.WHYVIDEO_AUTH_DIR = prevAuthDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  // 1. Only finalized project is listed
  const listRes = await fetch(`${appBase}/api/articles`).then((r) => r.json());
  assert.equal(listRes.articles.length, 1);
  assert.equal(listRes.articles[0].projectId, 'why_demo_001');

  // 2. Save settings & ensure apiKey is not leaked
  const saveCfgRes = await fetch(`${appBase}/api/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: `${mockBase}/api/v1`,
      apiKey: 'sk-test-secret-key',
      model: 'anthropic/claude-sonnet-4',
    }),
  }).then((r) => r.json());

  assert.equal(saveCfgRes.config.apiKeyConfigured, true);
  assert.equal(saveCfgRes.config.hasCustomApiKey, true);
  assert.equal('apiKey' in saveCfgRes.config, false);

  // 3. Fetch models from mock OpenRouter (priority-sorted: anthropic/ before google/)
  const modelsRes = await fetch(`${appBase}/api/models?force=1`).then((r) => r.json());
  assert.equal(modelsRes.source, 'openrouter');
  assert.equal(modelsRes.models.length, 2);
  assert.equal(modelsRes.models[0].id, 'anthropic/claude-sonnet-4');

  // 3.1 Test OpenRouter connection using saved key
  const testConnRes = await fetch(`${appBase}/api/test-openrouter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'anthropic/claude-sonnet-4' }),
  }).then((r) => r.json());
  assert.equal(testConnRes.ok, true);
  assert.ok(typeof testConnRes.latencyMs === 'number');
  assert.ok(testConnRes.reply.length > 0);

  // 3.2 Sync from WhyVideo shared config without leaking apiKey
  const syncRes = await fetch(`${appBase}/api/settings/sync-whyvideo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  }).then((r) => r.json());
  assert.equal('apiKey' in syncRes.config, false);
  assert.equal(typeof syncRes.config.apiKeyConfigured, 'boolean');

  // Restore mock baseUrl + key for subsequent translation tests
  await fetch(`${appBase}/api/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: `${mockBase}/api/v1`,
      apiKey: 'sk-test-secret-key',
      model: 'anthropic/claude-sonnet-4',
    }),
  });

  // 4. Full translation (en)
  const startEn = await fetch(`${appBase}/api/translate/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: 'why_demo_001', lang: 'en' }),
  }).then((r) => r.json());
  assert.equal(startEn.job.status, 'running');

  let enStatus = null;
  for (let i = 0; i < 30; i++) {
    enStatus = await fetch(`${appBase}/api/translate/status?projectId=why_demo_001&lang=en`).then((r) => r.json());
    if (enStatus.job?.status === 'completed') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(enStatus.job.status, 'completed');
  assert.equal(enStatus.translation.sections.length, 3);
  assert.match(enStatus.translation.sections[1].translatedTitle, /Chapter 1/);

  // 5. Full translation (ja)
  await fetch(`${appBase}/api/translate/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: 'why_demo_001', lang: 'ja' }),
  });

  let jaStatus = null;
  for (let i = 0; i < 30; i++) {
    jaStatus = await fetch(`${appBase}/api/translate/status?projectId=why_demo_001&lang=ja`).then((r) => r.json());
    if (jaStatus.job?.status === 'completed') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(jaStatus.job.status, 'completed');
  assert.match(jaStatus.translation.sections[1].translatedTitle, /第1章/);

  // 6. Single-section retranslate & manual PUT persistence
  const secRes = await fetch(`${appBase}/api/translate/section`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      projectId: 'why_demo_001',
      lang: 'en',
      sectionId: 'opening',
      instruction: 'Make it punchy',
    }),
  }).then((r) => r.json());
  assert.ok(secRes.section.translatedText.length > 0);

  const putRes = await fetch(`${appBase}/api/articles/why_demo_001/translations/en`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      translatedTitle: 'Edited EN Title',
      sections: [
        { id: 'opening', translatedTitle: '', translatedText: 'Edited opening line.' },
      ],
    }),
  }).then((r) => r.json());
  assert.equal(putRes.translation.translatedTitle, 'Edited EN Title');
  assert.equal(putRes.translation.sections[0].translatedText, 'Edited opening line.');
  assert.equal(putRes.translation.sections[1].translatedText.length > 0, true);

  // 7. Export formats
  const txtExport = await fetch(`${appBase}/api/articles/why_demo_001/export?lang=en&format=txt`);
  assert.equal(txtExport.status, 200);
  const txtBody = await txtExport.text();
  assert.match(txtBody, /Edited EN Title/);
  assert.match(txtBody, /Edited opening line\./);

  const bilingualExport = await fetch(`${appBase}/api/articles/why_demo_001/export?lang=ja&format=bilingual`);
  assert.equal(bilingualExport.status, 200);
  const biBody = await bilingualExport.text();
  assert.match(biBody, /\*\*P1 · 中文\*\*/);
  assert.match(biBody, /\*\*P1 · 日本語\*\*/);
  assert.match(biBody, /\*\*P2 · 中文\*\*/);
  assert.match(biBody, /\*\*P2 · 日本語\*\*/);
  const idxP1Ja = biBody.indexOf('ポーチに入れることで');
  const idxP2Zh = biBody.indexOf('这样学习时间会更完整');
  const idxP2Ja = biBody.indexOf('その結果、学習時間がよりまとまります');
  assert.ok(idxP1Ja > 0 && idxP2Zh > idxP1Ja && idxP2Ja > idxP2Zh);
});
