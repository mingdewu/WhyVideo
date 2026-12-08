import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { renderMainHtml } from '../packages/qc-tools/ui-server/lib/static-assets.mjs';

const publicDir = path.resolve('packages/qc-tools/ui-server/public');

function makeElement(id) {
  const classes = new Set();
  return {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    disabled: false,
    style: {},
    children: [],
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
      contains: (c) => classes.has(c),
    },
    addEventListener() {},
    appendChild(child) { this.children.push(child); },
    querySelector: () => null,
    focus() {},
  };
}

function loadStudioScripts() {
  const assembled = renderMainHtml('why_test_autopilot');
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  const context = vm.createContext({
    console,
    URL,
    URLSearchParams,
    Set,
    Map,
    Promise,
    Date,
    document: {
      getElementById: getEl,
      createElement: () => makeElement('created'),
      addEventListener() {},
      querySelectorAll: () => [],
      body: getEl('body'),
    },
    localStorage: { getItem: () => null, setItem() {} },
    location: { search: '', href: 'http://localhost/' },
    addEventListener() {},
    setInterval: () => 1,
    clearInterval() {},
    setTimeout: () => 1,
    clearTimeout() {},
    STUDIO_DEFAULT_PROJECT_ID: 'why_test_autopilot',
    fetch() { throw new Error('Unexpected network call before test'); },
  });
  context.window = context;

  const scripts = [...assembled.matchAll(/<script src="\/studio\/([^"<>]+)"><\/script>/g)].map((m) => m[1]);
  for (const script of scripts) {
    if (script.endsWith('prompt-modals.js')) vm.runInContext('loadProjects = () => new Promise(() => {});', context);
    vm.runInContext(fs.readFileSync(path.join(publicDir, script), 'utf8'), context, { filename: script });
  }
  return { context, assembled, getEl };
}

test('writer-autopilot registers all inline handlers and DOM hooks without colliding with global scope', () => {
  const { context, assembled } = loadStudioScripts();
  assert.ok(assembled.includes('id="writerAutopilotModal"'));
  assert.ok(assembled.includes('id="wAutopilotBanner"'));
  assert.ok(assembled.includes('id="btnStartWriterAutopilot"'));
  assert.ok(assembled.includes('id="btnAiWriteAllChapters"'));

  for (const fnName of [
    'startWriterAutopilot',
    'resumeWriterAutopilotFromPause',
    'requestPauseWriterAutopilot',
    'stopWriterAutopilot',
    'startBatchWriteRemainingChapters',
    'resetWriterAutopilot',
    'openWriterStepReviewModal',
    'handleAutopilotModalBackdrop',
    'detectWriterResumeStage',
  ]) {
    assert.equal(vm.runInContext(`typeof ${fnName}`, context), 'function', `Missing function: ${fnName}`);
  }
});

test('detectWriterResumeStage accurately detects incomplete stages from step 1 through step 5', () => {
  const { context } = loadStudioScripts();

  // Step 1: blank draft
  vm.runInContext(`writerData = { brief: { _blank_draft: true, core_question: '', short_answer: '' }, evidenceCards: [], outline: null, chapters: [] };`, context);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(detectWriterResumeStage())', context)), { stage: 'step1', chapterIndex: 0 });

  // Step 2: brief ready, no evidence cards
  vm.runInContext(`writerData.brief = { core_question: '为什么？', short_answer: '因为A和B。' };`, context);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(detectWriterResumeStage())', context)), { stage: 'step2', chapterIndex: 0 });

  // Step 3: evidence cards ready, no outline
  vm.runInContext(`writerData.evidenceCards = [{ evidence_id: 'EV-001', claim_type: 'verified_fact' }];`, context);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(detectWriterResumeStage())', context)), { stage: 'step3', chapterIndex: 0 });

  // Step 4: outline with 3 chapters, chapter 1 drafted -> resumes at chapterIndex 1 (chapter 2)
  vm.runInContext(`
    writerData.outline = { chapters: [{ chapter_number: 1 }, { chapter_number: 2 }, { chapter_number: 3 }] };
    writerData.chapters = [{ chapter_number: 1, full_chapter_narration: '第一章正文内容' }];
  `, context);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(detectWriterResumeStage())', context)), { stage: 'step4', chapterIndex: 1 });

  // Step 5: all chapters drafted -> resumes at step5
  vm.runInContext(`
    writerData.chapters = [
      { chapter_number: 1, full_chapter_narration: '第一章正文内容' },
      { chapter_number: 2, full_chapter_narration: '第二章正文内容' },
      { chapter_number: 3, full_chapter_narration: '第三章正文内容' },
    ];
  `, context);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(detectWriterResumeStage())', context)), { stage: 'step5', chapterIndex: 0 });
});

test('openWriterStepReviewModal escapes HTML in AI-generated preview text and resetWriterAutopilot invalidates runId', () => {
  const { context, getEl } = loadStudioScripts();

  vm.runInContext(`
    writerAutopilotState.active = true;
    writerAutopilotState.projectId = activeProjectId;
    const prevRunId = writerAutopilotState.runId;
    openWriterStepReviewModal('step1', {
      brief: {
        core_question: '<img src=x onerror=alert(1)>核心问题',
        short_answer: '<script>evil()</script>简短答案',
        target_duration_minutes: 10,
        planned_chapter_count: 3,
      },
    });
  `, context);

  const previewHtml = getEl('wAutopilotModalPreview').innerHTML;
  assert.ok(!previewHtml.includes('<img src=x'), 'XSS payload must be escaped');
  assert.ok(!previewHtml.includes('<script>'), 'Script tag must be escaped');
  assert.ok(previewHtml.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.equal(getEl('writerAutopilotModal').classList.contains('hidden'), false);

  vm.runInContext(`resetWriterAutopilot('switch_project');`, context);
  assert.equal(vm.runInContext('writerAutopilotState.active', context), false);
  assert.ok(vm.runInContext('writerAutopilotState.runId > prevRunId', context));
  assert.equal(getEl('writerAutopilotModal').classList.contains('hidden'), true);
  assert.equal(getEl('wAutopilotBanner').classList.contains('hidden'), true);
});
