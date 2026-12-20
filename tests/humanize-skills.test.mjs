import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { ROOT_DIR } from '../packages/qc-tools/project-paths.mjs';
import { getPaths } from '../packages/qc-tools/ui-server/lib/config.mjs';
import {
  HUMANIZE_SKILL_PRESETS,
  loadHumanizeSkillGuide,
  getHumanizeOptionsPayload,
} from '../packages/qc-tools/ui-server/lib/humanize-skills.mjs';
import { handleWriterRoutes } from '../packages/qc-tools/ui-server/routes/writer-routes.mjs';

const EXTERNAL_SKILL_DIRS = [
  'humanizer-zh',
  'shuorenhua',
  'qu-ai-wei',
  'remove-ai-flavor',
  'humanizer',
  'stop-slop',
];

function createMockRes() {
  let payload;
  const res = {
    status: 0,
    writeHead(status) {
      this.status = status;
    },
    end(body) {
      payload = body ? JSON.parse(body) : null;
    },
    get json() {
      return payload;
    },
  };
  return res;
}

function makePostReq(bodyObj) {
  const req = Readable.from([Buffer.from(JSON.stringify(bodyObj))]);
  req.method = 'POST';
  return req;
}

test('all 6 GitHub de-AI skills exist locally with LICENSE and load non-empty rules', () => {
  for (const dir of EXTERNAL_SKILL_DIRS) {
    const skillPath = path.join(ROOT_DIR, '.agents/skills', dir, 'SKILL.md');
    const licensePath = path.join(ROOT_DIR, '.agents/skills', dir, 'LICENSE');
    assert.ok(fs.existsSync(skillPath), `Missing SKILL.md for ${dir}`);
    assert.ok(fs.statSync(skillPath).size > 200, `SKILL.md too small for ${dir}`);
    assert.ok(fs.existsSync(licensePath), `Missing LICENSE for ${dir}`);
  }
  const catalogPath = path.join(ROOT_DIR, '.agents/skills/qu-ai-wei/references/pattern-catalog.md');
  assert.ok(fs.existsSync(catalogPath), 'Missing qu-ai-wei pattern-catalog.md');

  for (const preset of HUMANIZE_SKILL_PRESETS) {
    const guide = loadHumanizeSkillGuide(preset.id);
    assert.equal(guide.loaded, true, `Skill failed to load: ${preset.id}`);
    if (preset.id !== 'classic_whyvideo') {
      assert.ok(guide.rulesText.length > 500, `Loaded rules too short for ${preset.id}`);
    }
  }
});

test('getHumanizeOptionsPayload and GET /api/writer/humanize-skills expose 8 skills, 7 styles, 3 intensities', async () => {
  const payload = getHumanizeOptionsPayload();
  assert.equal(payload.skills.length, 8);
  assert.equal(payload.styles.length, 7);
  assert.equal(payload.intensities.length, 3);
  for (const skill of payload.skills) {
    assert.equal(skill.loaded, true, `Skill not marked loaded: ${skill.id}`);
  }

  const projectId = `why_test_skills_${process.pid}_${Date.now()}`;
  const paths = getPaths(projectId);
  const req = { method: 'GET' };
  const res = createMockRes();
  await handleWriterRoutes(req, res, {
    url: new URL('http://localhost/api/writer/humanize-skills'),
    pathname: '/api/writer/humanize-skills',
    queryProject: projectId,
    paths,
  });

  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.deepEqual(
    res.json.skills.map((s) => s.id),
    [
      'humanizer_zh',
      'shuorenhua',
      'qu_ai_wei',
      'remove_ai_flavor',
      'blader_humanizer',
      'stop_slop',
      'hybrid_video',
      'classic_whyvideo',
    ]
  );
});

test('humanize-script injects selected GitHub skill rules and custom instruction into LLM prompt', async () => {
  const projectId = `why_test_hum_inject_${process.pid}_${Date.now()}`;
  const paths = getPaths(projectId);
  const prevFetch = globalThis.fetch;
  const captured = [];
  fs.mkdirSync(paths.dataDir, { recursive: true });

  try {
    globalThis.fetch = async (_url, opts) => {
      captured.push(JSON.parse(opts.body));
      return Response.json({
        choices: [
          {
            message: {
              content:
                '这项调整只改了标题，正文和附件都没有动。\n<<<AUDIT>>>{"removed_ai_phrases":["综上所述"],"edited_patterns":["意义拔高"],"split_long_sentences_count":1,"humorous_analogies_count":0,"audit_report":"已按轻度模式去除套话"}',
            },
            finish_reason: 'stop',
          },
        ],
      });
    };

    const res = createMockRes();
    await handleWriterRoutes(
      makePostReq({
        content: '综上所述，这项调整标志着全新时代的到来，它只改了标题，正文和附件都没动。',
        skillId: 'humanizer_zh',
        intensity: 'light',
        style: 'preserve_original',
        customInstruction: '禁止出现“你猜怎么着”',
        model: 'mock',
        apiKey: 'test',
        baseUrl: 'https://llm.example.test/v1',
      }),
      res,
      {
        url: new URL('http://localhost/api/writer/ai/humanize-script'),
        pathname: '/api/writer/ai/humanize-script',
        queryProject: projectId,
        paths,
      }
    );

    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(captured.length, 1);
    const sysPrompt = captured[0].messages[0].content;
    assert.match(sysPrompt, /Humanizer-zh/);
    assert.match(sysPrompt, /保留信息和确定程度/);
    assert.match(sysPrompt, /禁止出现“你猜怎么着”/);
    assert.equal(res.json.result.meta.skill_id, 'humanizer_zh');
    assert.equal(res.json.result.stats.passes, 1);
    assert.deepEqual(res.json.result.stats.removed_ai_phrases, ['综上所述']);
  } finally {
    globalThis.fetch = prevFetch;
    fs.rmSync(paths.projectDir, { recursive: true, force: true });
  }
});

test('humanize-script supports shuorenhua and stop_slop rule injection', async () => {
  const projectId = `why_test_hum_more_${process.pid}_${Date.now()}`;
  const paths = getPaths(projectId);
  const prevFetch = globalThis.fetch;
  const capturedSys = [];
  fs.mkdirSync(paths.dataDir, { recursive: true });

  try {
    globalThis.fetch = async (_url, opts) => {
      capturedSys.push(JSON.parse(opts.body).messages[0].content);
      return Response.json({
        choices: [
          {
            message: {
              content:
                '这项功能支持导出表格文件，方便后续整理。\n<<<AUDIT>>>{"removed_ai_phrases":[],"edited_patterns":[],"split_long_sentences_count":0,"humorous_analogies_count":0,"audit_report":"ok"}',
            },
            finish_reason: 'stop',
          },
        ],
      });
    };

    for (const skillId of ['shuorenhua', 'stop_slop']) {
      const res = createMockRes();
      await handleWriterRoutes(
        makePostReq({
          content: '这项功能支持导出表格文件，彰显了对效率的不懈追求。',
          skillId,
          model: 'mock',
          apiKey: 'test',
          baseUrl: 'https://llm.example.test/v1',
        }),
        res,
        {
          url: new URL('http://localhost/api/writer/ai/humanize-script'),
          pathname: '/api/writer/ai/humanize-script',
          queryProject: projectId,
          paths,
        }
      );
      assert.equal(res.status, 200);
      assert.equal(res.json.result.meta.skill_id, skillId);
    }

    assert.match(capturedSys[0], /先保住原意和口气|说人话/);
    assert.match(capturedSys[1], /Stop-Slop|Core Rules/);
  } finally {
    globalThis.fetch = prevFetch;
    fs.rmSync(paths.projectDir, { recursive: true, force: true });
  }
});

test('humanize-script runs two-pass audit for qu_ai_wei and strips leaked wrapper tags and meta notes', async () => {
  const projectId = `why_test_hum_2pass_${process.pid}_${Date.now()}`;
  const paths = getPaths(projectId);
  const prevFetch = globalThis.fetch;
  let callCount = 0;
  fs.mkdirSync(paths.dataDir, { recursive: true });

  try {
    globalThis.fetch = async () => {
      callCount += 1;
      if (callCount === 1) {
        return Response.json({
          choices: [
            {
              message: {
                content:
                  '【门检】判断：AI 高频写作症状 | 证据：模板句\n终稿\n这套系统本质上是为了省时间。正式制作前，还需要补充原始证据。\n【打磨报告】\n· 结构：微调\n<<<AUDIT>>>{"removed_ai_phrases":["值得注意的是"],"edited_patterns":["假对比"],"split_long_sentences_count":1,"humorous_analogies_count":0,"audit_report":"一轮完成"}',
              },
              finish_reason: 'stop',
            },
          ],
        });
      }
      return Response.json({
        choices: [
          {
            message: {
              content:
                '这套系统就是为了省时间，没有多余的步骤。\n<<<AUDIT>>>{"removed_ai_phrases":["本质上"],"edited_patterns":["本质拔高"],"split_long_sentences_count":0,"humorous_analogies_count":0,"audit_report":"二轮精修完成"}',
            },
            finish_reason: 'stop',
          },
        ],
      });
    };

    const res = createMockRes();
    await handleWriterRoutes(
      makePostReq({
        content: '值得注意的是，这套系统不是工具，而是省时间的利器。',
        skillId: 'qu_ai_wei',
        twoPass: true,
        model: 'mock',
        apiKey: 'test',
        baseUrl: 'https://llm.example.test/v1',
      }),
      res,
      {
        url: new URL('http://localhost/api/writer/ai/humanize-script'),
        pathname: '/api/writer/ai/humanize-script',
        queryProject: projectId,
        paths,
      }
    );

    assert.equal(callCount, 2);
    assert.equal(res.status, 200);
    assert.equal(res.json.result.meta.skill_id, 'qu_ai_wei');
    assert.equal(res.json.result.stats.passes, 2);
    assert.equal(res.json.result.humanized_text, '这套系统就是为了省时间，没有多余的步骤。');
    assert.doesNotMatch(res.json.result.humanized_text, /门检|打磨报告|正式制作前/);
    assert.ok(res.json.result.stats.removed_ai_phrases.includes('值得注意的是'));
    assert.ok(res.json.result.stats.removed_ai_phrases.includes('本质上'));
  } finally {
    globalThis.fetch = prevFetch;
    fs.rmSync(paths.projectDir, { recursive: true, force: true });
  }
});

test('humanize-script stays backward compatible and does not fabricate removed_ai_phrases', async () => {
  const projectId = `why_test_hum_compat_${process.pid}_${Date.now()}`;
  const paths = getPaths(projectId);
  const prevFetch = globalThis.fetch;
  fs.mkdirSync(paths.dataDir, { recursive: true });

  try {
    globalThis.fetch = async () =>
      Response.json({
        choices: [
          {
            message: {
              content:
                '这项政策实施三年后，市区通勤时间明显缩短了。\n<<<AUDIT>>>{"removed_ai_phrases":[],"edited_patterns":[],"split_long_sentences_count":0,"humorous_analogies_count":0,"audit_report":"原文已足够自然"}',
            },
            finish_reason: 'stop',
          },
        ],
      });

    const res = createMockRes();
    await handleWriterRoutes(
      makePostReq({
        content: '这项政策实施三年后，市区通勤时间明显缩短了。',
        style: 'humorous',
        model: 'mock',
        apiKey: 'test',
        baseUrl: 'https://llm.example.test/v1',
      }),
      res,
      {
        url: new URL('http://localhost/api/writer/ai/humanize-script'),
        pathname: '/api/writer/ai/humanize-script',
        queryProject: projectId,
        paths,
      }
    );

    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.deepEqual(res.json.result.stats.removed_ai_phrases, []);
    assert.equal(res.json.result.stats.split_long_sentences_count, 0);
    assert.equal(res.json.result.stats.humorous_analogies_count, 0);
  } finally {
    globalThis.fetch = prevFetch;
    fs.rmSync(paths.projectDir, { recursive: true, force: true });
  }
});
