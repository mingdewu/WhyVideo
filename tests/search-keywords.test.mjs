import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSearchKeyword, callSearchKeywordExtractor } from '../packages/qc-tools/ui-server/lib/media-gateway.mjs';

test('search keywords read values from complete JSON and plain Chinese responses', () => {
  for (const raw of ['{"keyword":"游戏战斗实机"}', '```json\n{"keyword":"游戏战斗实机"}\n```',
    '推荐：{"keyword":"游戏战斗实机"}', '["游戏战斗实机"]', '{"keywords":["游戏战斗实机"]}', '游戏战斗实机']) {
    assert.equal(parseSearchKeyword(raw), '游戏战斗实机');
  }
});

test('malformed responses never turn JSON keys or placeholders into search terms', () => {
  for (const raw of ['{"keyword":', 'keyword', 'keyword":', '{"keyword":"游戏战斗',
    '{"keyword":\n"游戏战斗"', '{"keyword":null}', '{"keyword":"keyword"}',
    '{"keyword":"唯一最佳中文搜索词"}', '[{"keyword":"游戏战斗"}]', '']) {
    assert.throws(() => parseSearchKeyword(raw), /有效中文搜索词/);
  }
});

test('truncated model output fails instead of returning a keyword', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({
    choices: [{ finish_reason: 'length', message: { content: '{"keyword":' } }],
  }) });
  try {
    await assert.rejects(callSearchKeywordExtractor({ apiKey: 'test' }, '游戏中的战斗'), /截断/);
  } finally { globalThis.fetch = originalFetch; }
});

test('english and japanese search keywords are parsed and validated per language', () => {
  assert.equal(parseSearchKeyword('{"keyword":"crowded Tokyo train station"}', 'en'), 'crowded Tokyo train station');
  assert.equal(parseSearchKeyword('```json\n{"keyword":"満員電車 通勤ラッシュ"}\n```', 'ja'), '満員電車 通勤ラッシュ');
  assert.equal(parseSearchKeyword('{"keyword":"JR 新宿駅 混雑"}', 'ja'), 'JR 新宿駅 混雑');

  assert.throws(() => parseSearchKeyword('{"keyword":"东京车站"}', 'en'), /有效英文搜索词/);
  assert.throws(() => parseSearchKeyword('{"keyword":"keyword"}', 'en'), /有效英文搜索词/);
  assert.throws(() => parseSearchKeyword('{"keyword":"crowded station"}', 'ja'), /有效日语搜索词/);
});

test('callSearchKeywordExtractor passes requested language and returns normalized lang', async () => {
  const originalFetch = globalThis.fetch;
  let capturedBody = null;
  globalThis.fetch = async (_url, options) => {
    capturedBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        choices: [{ finish_reason: 'stop', message: { content: '{"keyword":"crowded Tokyo station"}' } }],
      }),
    };
  };
  try {
    const res = await callSearchKeywordExtractor({ apiKey: 'test' }, '东京早高峰地铁站非常拥挤', { lang: 'en' });
    assert.equal(res.keyword, 'crowded Tokyo station');
    assert.equal(res.lang, 'en');
    assert.match(capturedBody.messages[0].content, /English/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('callSearchKeywordExtractor sends scene narration and deduplication hints only, and retries 429', async () => {
  const originalFetch = globalThis.fetch;
  let attempts = 0;
  let capturedBody = null;
  globalThis.fetch = async (_url, options) => {
    attempts++;
    capturedBody = JSON.parse(options.body);
    if (attempts === 1) {
      return {
        ok: false,
        status: 429,
        headers: { get: () => '0.01' },
        text: async () => 'rate limited',
      };
    }
    return {
      ok: true,
      json: async () => ({
        choices: [{ finish_reason: 'stop', message: { content: '{"keyword":"reading online news article"}' } }],
      }),
    };
  };
  try {
    const res = await callSearchKeywordExtractor(
      { apiKey: 'test' },
      '腾讯文章转述一项美国研究称，锁袋政策实施前三年',
      {
        lang: 'en',
        excludeKeyword: 'research report document',
        recentKeywords: ['student locking phone in pouch', 'students using phones in classroom'],
      }
    );
    assert.equal(attempts, 2);
    assert.equal(res.keyword, 'reading online news article');
    const [systemMessage, userMessage] = capturedBody.messages;
    assert.match(systemMessage.content, /只根据【本镜头旁白】/);
    assert.match(systemMessage.content, /在同样贴合本句的选项中去重/);
    assert.equal(userMessage.content, [
      '【本镜头旁白】：腾讯文章转述一项美国研究称，锁袋政策实施前三年',
      '【避开已用词】：请不要重复“research report document”，换一个同样贴合本句旁白的具体画面搜索词。',
      '【近期已用搜索词】：student locking phone in pouch | students using phones in classroom',
    ].join('\n'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
