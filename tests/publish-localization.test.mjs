import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSrt, renderSrt } from '../packages/qc-tools/ui-server/lib/publish-localization.mjs';
import {
  extractChineseSourceNarration,
  translateSrtFromChinese,
} from '../packages/qc-tools/ui-server/lib/english-dub-service.mjs';

test('subtitle parsing preserves timestamps and translated text', () => {
  const input = '1\n00:00:00,100 --> 00:00:02,500\n你好\n\n2\n00:00:02,500 --> 00:00:04,000\n世界';
  const {cues, warnings} = parseSrt(input);
  assert.deepEqual(warnings, []);
  cues[0].text = 'Hello';
  assert.match(renderSrt(cues), /1\n00:00:00,100 --> 00:00:02,500\nHello/);
  assert.equal(parseSrt(renderSrt(cues)).cues.length, 2);
});
test('subtitle checks reject invalid timing and report overlap', () => {
  assert.throws(() => parseSrt('1\n00:00:02,000 --> 00:00:01,000\nHello'), /晚于/);
  assert.throws(() => parseSrt('1\n00:00:00.000 --> 00:00:01.000\nHello'), /格式/);
  const {warnings} = parseSrt('1\n00:00:00,000 --> 00:00:02,000\nA\n\n2\n00:00:01,000 --> 00:00:03,000\nB');
  assert.ok(warnings.some(w => w.includes('重叠')));
});

test('translateSrtFromChinese translates Chinese SRT cues preserving exact timestamps without TTS/Whisper', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'srt-translate-'));
  const previousFetch = globalThis.fetch;
  try {
    const publicDir = path.join(dir, 'public');
    const dataDir = path.join(dir, 'data');
    const outputDir = path.join(dir, 'output');
    fs.mkdirSync(path.join(publicDir, 'captions'), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    const zhSrt = [
      '1',
      '00:00:00,000 --> 00:00:03,200',
      '为什么中国赴日单次旅游签涨到715元',
      '',
      '2',
      '00:00:03,200 --> 00:00:06,500',
      '而印度人赴日旅游签只要40元',
    ].join('\n');
    fs.writeFileSync(path.join(publicDir, 'captions', 'captions.srt'), zhSrt, 'utf8');
    const promptConfigPath = path.join(dataDir, 'prompt-config.json');
    fs.writeFileSync(promptConfigPath, JSON.stringify({ apiKey: 'test-key', baseUrl: 'https://example.test/v1', textModel: 'test-model' }));

    globalThis.fetch = async () => new Response(
      JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              '1': 'Why did single-entry Japan tourist visas for Chinese citizens rise to 715 RMB?',
              '2': 'While Indian citizens only pay 40 RMB?',
            }),
          },
        }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

    const res = await translateSrtFromChinese(
      'test_proj',
      { publicDir, dataDir, outputDir, promptConfigPath },
      'en'
    );
    assert.equal(res.lang, 'en');
    assert.equal(res.fileName, 'test_proj_en.srt');
    assert.equal(res.cueCount, 2);
    const { cues } = parseSrt(res.srtText);
    assert.equal(cues.length, 2);
    assert.equal(cues[0].time, '00:00:00,000 --> 00:00:03,200');
    assert.equal(cues[1].time, '00:00:03,200 --> 00:00:06,500');
    assert.match(cues[0].text, /715 RMB/);
    assert.match(cues[1].text, /40 RMB/);
    assert.equal(fs.readFileSync(path.join(outputDir, 'test_proj_en.srt'), 'utf8'), res.srtText);
  } finally {
    globalThis.fetch = previousFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('translateSrtFromChinese retries transient empty responses and splits persistently failing batches', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'srt-retry-split-'));
  const previousFetch = globalThis.fetch;
  try {
    const publicDir = path.join(dir, 'public');
    const dataDir = path.join(dir, 'data');
    const outputDir = path.join(dir, 'output');
    fs.mkdirSync(path.join(publicDir, 'captions'), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const lines = [];
    for (let i = 1; i <= 10; i++) {
      const startSec = String(i - 1).padStart(2, '0');
      const endSec = String(i).padStart(2, '0');
      lines.push(String(i), `00:00:${startSec},000 --> 00:00:${endSec},000`, `中文第${i}句`, '');
    }
    fs.writeFileSync(path.join(publicDir, 'captions', 'captions.srt'), lines.join('\n'), 'utf8');
    const promptConfigPath = path.join(dataDir, 'prompt-config.json');
    fs.writeFileSync(promptConfigPath, JSON.stringify({
      apiKey: 'test-key',
      baseUrl: 'https://example.test/v1',
      selected_text_model: 'test-model',
    }));

    let smallCallCount = 0;
    globalThis.fetch = async (_url, init) => {
      const reqBody = JSON.parse(init.body);
      const userJson = JSON.parse(reqBody.messages[1].content);
      const keys = Object.keys(userJson);
      if (keys.length > 5) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      smallCallCount += 1;
      if (smallCallCount === 1) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const translated = {};
      for (const k of keys) {
        translated[k] = `日本語第${k}文`;
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(translated) } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const res = await translateSrtFromChinese(
      'test_retry',
      { publicDir, dataDir, outputDir, promptConfigPath },
      'ja',
      { batchSize: 10, concurrency: 1, maxRetries: 2, retryDelayMs: 0 }
    );
    assert.equal(res.lang, 'ja');
    assert.equal(res.fileName, 'test_retry_ja.srt');
    assert.equal(res.cueCount, 10);
    const { cues } = parseSrt(res.srtText);
    assert.equal(cues.length, 10);
    for (let i = 1; i <= 10; i++) {
      const startSec = String(i - 1).padStart(2, '0');
      const endSec = String(i).padStart(2, '0');
      assert.equal(cues[i - 1].time, `00:00:${startSec},000 --> 00:00:${endSec},000`);
      assert.equal(cues[i - 1].text, `日本語第${i}文`);
    }
    assert.equal(fs.readFileSync(path.join(outputDir, 'test_retry_ja.srt'), 'utf8'), res.srtText);
  } finally {
    globalThis.fetch = previousFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('extractChineseSourceNarration extracts clean narration from script_segments and legacy formats without leaking raw JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extract-narration-'));
  try {
    const finalScriptPath = path.join(dir, 'final-script.json');
    const manifestPath = path.join(dir, 'scene-manifest.json');

    // 1. script_segments format with narration_text
    fs.writeFileSync(finalScriptPath, JSON.stringify({
      project_id: 'test_proj',
      title: '测试标题',
      script_segments: {
        opening: '开篇导引内容。',
        chapters: [
          { chapter_number: 1, chapter_title: '第一章', narration_text: '第一章旁白内容。' },
          { chapter_number: 2, chapter_title: '第二章', narration_text: '第二章旁白内容。' },
        ],
        ending: '结尾总结内容。',
      },
    }), 'utf8');
    const extractedSegments = extractChineseSourceNarration({ finalScriptPath, manifestPath });
    assert.equal(extractedSegments, '开篇导引内容。\n\n第一章旁白内容。\n\n第二章旁白内容。\n\n结尾总结内容。');
    assert.ok(!extractedSegments.includes('"narration_text"'));
    assert.ok(!extractedSegments.includes('"script_segments"'));

    // 2. Legacy flat format with chapters[].narration
    fs.writeFileSync(finalScriptPath, JSON.stringify({
      opening: '旧版开篇。',
      chapters: [{ narration: '旧版第一章。' }],
      ending: '旧版结尾。',
    }), 'utf8');
    const extractedLegacy = extractChineseSourceNarration({ finalScriptPath, manifestPath });
    assert.equal(extractedLegacy, '旧版开篇。\n\n旧版第一章。\n\n旧版结尾。');

    // 3. Unrecognized JSON structure must NOT return raw JSON; falls back to scene-manifest.json
    fs.writeFileSync(finalScriptPath, JSON.stringify({ project_id: 'test_proj', meta_only: true }), 'utf8');
    fs.writeFileSync(manifestPath, JSON.stringify({
      scenes: [
        { narration_text: '分镜一旁白。' },
        { narration_text: '分镜二旁白。' },
      ],
    }), 'utf8');
    const extractedFallback = extractChineseSourceNarration({ finalScriptPath, manifestPath });
    assert.equal(extractedFallback, '分镜一旁白。\n分镜二旁白。');

    // 4. Unrecognized JSON without manifest returns empty string
    fs.rmSync(manifestPath);
    assert.equal(extractChineseSourceNarration({ finalScriptPath, manifestPath }), '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
