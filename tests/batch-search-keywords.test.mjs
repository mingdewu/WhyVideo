import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { voiceJobs } from '../packages/qc-tools/ui-server/lib/config.mjs';
import {
  clearProjectEditState,
  handleEditRoutes,
  projectRevision,
  protectProjectWrite,
} from '../packages/qc-tools/ui-server/lib/edit-service.mjs';

const source = fs.readFileSync(new URL('../packages/qc-tools/ui-server/public/js/producer-keywords.js', import.meta.url), 'utf8');

function setup({ count = 8, failAt = -1, stopAt = -1 } = {}) {
  const scenes = Array.from({ length: count }, (_, i) => ({ scene_id: 'Shot-' + i, narration_text: '旁白' + i }));
  const saved = new Map();
  const modal = [];
  let busy = false;
  let rejected = 0;
  let context;
  context = vm.createContext({
    manifestData: { scenes }, activeProjectId: 'fixture', visualConfig: {},
    encodeURIComponent, console,
    document: { getElementById: () => null },
    showToast() {}, showCompletionModal: data => modal.push(data),
    fetch: async (_url, options) => {
      if (busy) {
        rejected++;
        return { json: async () => ({ ok: false, error: '工程内容已经更新或操作仍在执行' }) };
      }
      busy = true;
      const { sceneId } = JSON.parse(options.body);
      const idx = Number(sceneId.split('-')[1]);
      // Keep the simulated project lock held across an async turn.
      await new Promise(resolve => setImmediate(resolve));
      if (idx === stopAt) await context.batchExtractAllSearchKeywords();
      busy = false;
      if (idx === failAt) return { json: async () => ({ ok: false, error: '模型输出被截断' }) };
      const keyword = '画面搜索词' + idx;
      saved.set(sceneId, keyword);
      return { json: async () => ({ ok: true, keyword }) };
    },
  });
  vm.runInContext(source, context);
  return { context, scenes, saved, modal, rejected: () => rejected };
}

test('batch persists all 135 scenes with the exclusive project write lock', async () => {
  const state = setup({ count: 135 });
  await state.context.batchExtractAllSearchKeywords();
  assert.equal(state.rejected(), 0);
  assert.equal(state.saved.size, 135);
  for (const scene of state.scenes) assert.equal(scene.selected_search_keyword, state.saved.get(scene.scene_id));
  assert.match(state.modal[0].message, /135\/135/);
});

test('batch continues after a failure and reports its actual cause', async () => {
  const state = setup({ failAt: 2 });
  await state.context.batchExtractAllSearchKeywords();
  assert.equal(state.saved.size, 7);
  assert.match(state.modal[0].detail, /Shot-2：模型输出被截断/);
  assert.match(state.modal[0].title, /部分镜头失败/);
});

test('stop finishes the current scene without dispatching the remaining scenes', async () => {
  const state = setup({ stopAt: 1 });
  await state.context.batchExtractAllSearchKeywords();
  assert.equal(state.saved.size, 2);
  assert.equal(state.modal.length, 0);
  assert.equal(vm.runInContext('_batchKeywordRunning', state.context), false);
});

test('extract-search-keywords is allowed while audio generation is running, while other writes remain blocked', async () => {
  const projectId = '__test_voice_keyword_concurrency__';
  const token = 'test_edit_token_1234567890';
  const accountStore = {
    canReadProject: () => true,
    canWriteProject: () => true,
    getProjectOwner: () => 'u1',
    setProjectDelegate: () => {},
  };
  const makeRes = () => {
    const res = new EventEmitter();
    res.statusCode = 200;
    res.body = '';
    res.writeHead = (status) => { res.statusCode = status; };
    res.end = (chunk = '') => {
      res.body += chunk;
      res.emit('finish');
    };
    return res;
  };
  const makeReq = (pathname, body) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    req.method = 'POST';
    req.headers = {
      'x-edit-token': token,
      'x-project-revision': projectRevision(projectId),
    };
    req.user = { id: 'u1', username: 'owner', role: 'user' };
    req.accountStore = accountStore;
    req.url = `${pathname}?project=${projectId}`;
    return req;
  };

  try {
    const acqRes = makeRes();
    await handleEditRoutes(
      makeReq('/api/edit/acquire'),
      acqRes,
      new URL(`http://127.0.0.1/api/edit/acquire?project=${projectId}`),
    );
    assert.equal(acqRes.statusCode, 200);

    voiceJobs.set(projectId, { status: 'generating' });

    const kwReq = makeReq('/api/extract-search-keywords', { projectId, sceneId: 'Shot-1' });
    const kwRes = makeRes();
    const kwBlocked = await protectProjectWrite(
      kwReq,
      kwRes,
      new URL(`http://127.0.0.1/api/extract-search-keywords?project=${projectId}`),
      projectId,
    );
    assert.equal(kwBlocked, false);
    kwReq.finishProjectWrite();

    const trReq = makeReq('/api/publish/translate-script', { projectId, targetLang: 'en' });
    const trRes = makeRes();
    const trBlocked = await protectProjectWrite(
      trReq,
      trRes,
      new URL(`http://127.0.0.1/api/publish/translate-script?project=${projectId}`),
      projectId,
    );
    assert.equal(trBlocked, false);
    trReq.finishProjectWrite();

    const splitReq = makeReq('/api/split-shot', { projectId });
    const splitRes = makeRes();
    const splitBlocked = await protectProjectWrite(
      splitReq,
      splitRes,
      new URL(`http://127.0.0.1/api/split-shot?project=${projectId}`),
      projectId,
    );
    assert.equal(splitBlocked, true);
    assert.equal(splitRes.statusCode, 409);
  } finally {
    voiceJobs.delete(projectId);
    clearProjectEditState(projectId, accountStore);
  }
});

test('batchExtractAllSearchKeywords resumes from missing scenes and passes recentKeywords', async () => {
  const scenes = [
    { scene_id: 'Shot-0', narration_text: '旁白0', selected_search_keyword: 'already set 0', selected_search_keyword_lang: 'en', search_keywords_by_lang: { en: 'already set 0' } },
    { scene_id: 'Shot-1', narration_text: '旁白1', selected_search_keyword: 'already set 1', selected_search_keyword_lang: 'en', search_keywords_by_lang: { en: 'already set 1' } },
    { scene_id: 'Shot-2', narration_text: '旁白2' },
    { scene_id: 'Shot-3', narration_text: '旁白3' },
  ];
  const calls = [];
  const modal = [];
  const context = vm.createContext({
    manifestData: { scenes },
    activeProjectId: 'fixture',
    visualConfig: {},
    encodeURIComponent,
    console,
    document: { getElementById: () => null },
    showToast() {},
    showCompletionModal: (data) => modal.push(data),
    fetch: async (_url, options) => {
      const body = JSON.parse(options.body);
      calls.push(body);
      return { json: async () => ({ ok: true, keyword: 'new kw ' + body.sceneId, lang: 'en' }) };
    },
  });
  vm.runInContext(source, context);
  await context.batchExtractAllSearchKeywords('en');
  assert.deepEqual(calls.map((c) => c.sceneId), ['Shot-2', 'Shot-3']);
  assert.deepEqual(calls[0].recentKeywords, ['already set 1', 'already set 0']);
  assert.deepEqual(calls[1].recentKeywords, ['new kw Shot-2', 'already set 1', 'already set 0']);
  assert.match(modal[0].message, /2\/2/);
});

test('extract-search-keywords succeeds with stale x-project-revision and concurrent download', async () => {
  const projectId = '__test_kw_stale_rev_download__';
  const token = 'test_edit_token_1234567890';
  const accountStore = {
    canReadProject: () => true,
    canWriteProject: () => true,
    getProjectOwner: () => 'u1',
    setProjectDelegate: () => {},
  };
  const makeRes = () => {
    const res = new EventEmitter();
    res.statusCode = 200;
    res.body = '';
    res.writeHead = (status) => { res.statusCode = status; };
    res.end = (chunk = '') => {
      res.body += chunk;
      res.emit('finish');
    };
    return res;
  };
  const makeReq = (pathname, body, rev = 'stale_revision_value') => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    req.method = 'POST';
    req.headers = {
      'x-edit-token': token,
      'x-project-revision': rev,
    };
    req.user = { id: 'u1', username: 'owner', role: 'user' };
    req.accountStore = accountStore;
    req.url = `${pathname}?project=${projectId}`;
    return req;
  };

  try {
    const acqRes = makeRes();
    await handleEditRoutes(
      makeReq('/api/edit/acquire', undefined, projectRevision(projectId)),
      acqRes,
      new URL(`http://127.0.0.1/api/edit/acquire?project=${projectId}`),
    );
    assert.equal(acqRes.statusCode, 200);

    const dlReq = makeReq('/api/download-url-asset', { projectId, url: 'https://example.com/v.mp4' });
    const dlRes = makeRes();
    const dlBlocked = await protectProjectWrite(
      dlReq,
      dlRes,
      new URL(`http://127.0.0.1/api/download-url-asset?project=${projectId}`),
      projectId,
    );
    assert.equal(dlBlocked, false);

    const kwReq = makeReq('/api/extract-search-keywords', { projectId, sceneId: 'Shot-68' }, 'completely_stale_revision');
    const kwRes = makeRes();
    const kwBlocked = await protectProjectWrite(
      kwReq,
      kwRes,
      new URL(`http://127.0.0.1/api/extract-search-keywords?project=${projectId}`),
      projectId,
    );
    assert.equal(kwBlocked, false);

    kwReq.finishProjectWrite();
    dlReq.finishProjectWrite();
  } finally {
    clearProjectEditState(projectId, accountStore);
  }
});
