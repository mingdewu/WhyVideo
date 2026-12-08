import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { getPaths } from '../packages/qc-tools/ui-server/lib/config.mjs';
import {
  findUnexpandedMaterialUrls,
  enrichMaterialsWithUrls,
  extractManualSourceBlocks,
  isSafePublicHttpUrl,
} from '../packages/qc-tools/ui-server/lib/llm-gateway.mjs';
import { handleWriterRoutes } from '../packages/qc-tools/ui-server/routes/writer-routes.mjs';

const options = { model: 'mock', apiKey: 'test', baseUrl: 'https://llm.example.test/v1' };

test('findUnexpandedMaterialUrls detects bare pasted URLs while ignoring inline markdown citations and expanded blocks', () => {
  const sampleMaterials = [
    '# 手机锁进袋子后，学习真的变好了吗？',
    '- **来源与时间：**[搜狐：学校禁止学生使用手机](https://www.sohu.com/a/1104071489_122969565)，文章转述研究结果。',
    '1. 已有检索结果',
    '来源链接：https://www.163.com/dy/article/LCA2OGC40556PJEZ.html',
    '',
    'https://www.wsj.com/us-news/education/school-cellphone-bans-boost-students-learning-study-suggests-7de6d809',
    '- https://front-row.jp/_ct/135372/',
    '日媒补充：https://example.com/report/phone-pouch,',
  ].join('\n');

  const urls = findUnexpandedMaterialUrls(sampleMaterials);
  assert.deepEqual(
    urls.map((item) => item.url),
    [
      'https://www.wsj.com/us-news/education/school-cellphone-bans-boost-students-learning-study-suggests-7de6d809',
      'https://front-row.jp/_ct/135372/',
      'https://example.com/report/phone-pouch',
    ]
  );
  assert.equal(urls[2].note, '日媒补充');
});

test('isSafePublicHttpUrl blocks localhost and private IPs', () => {
  assert.equal(isSafePublicHttpUrl('https://www.wsj.com/articles/test'), true);
  assert.equal(isSafePublicHttpUrl('http://localhost:3000/secret'), false);
  assert.equal(isSafePublicHttpUrl('http://127.0.0.1:8080/api'), false);
  assert.equal(isSafePublicHttpUrl('http://192.168.1.1/admin'), false);
  assert.equal(isSafePublicHttpUrl('http://169.254.169.254/latest/meta-data'), false);
});

test('enrichMaterialsWithUrls cascades across Tavily extract, Tavily search exact-URL fallback, and direct HTML fetch', async () => {
  const projectId = `why_test_urls_${process.pid}_${Date.now()}`;
  const paths = getPaths(projectId);
  const prevFetch = globalThis.fetch;
  fs.mkdirSync(paths.dataDir, { recursive: true });
  fs.writeFileSync(`${paths.dataDir}/prompt-config.json`, JSON.stringify({ tavilyApiKey: 'tvly-test' }));

  const wsjUrl = 'https://www.wsj.com/us-news/education/school-cellphone-bans-boost-students-learning-study-suggests-7de6d809';
  const frontRowUrl = 'https://front-row.jp/_ct/135372/';
  const directUrl = 'https://school-research.example.org/pouch-trial';

  try {
    globalThis.fetch = async (url, init) => {
      if (url === 'https://api.tavily.com/extract') {
        return Response.json({
          results: [
            {
              url: frontRowUrl,
              title: '米高校でスマホをポーチに封印した結果',
              raw_content: '# 米高校でスマホをポーチに封印した結果\n\n生徒がYondrポーチを導入した学校では授業中の集中度が変化した一方、スマートウォッチなど別の端末を使う生徒も確認されたという詳細なレポートです。',
            },
          ],
          failed_results: [{ url: wsjUrl, error: 'Paywall' }, { url: directUrl, error: 'Not indexed' }],
        });
      }
      if (url === 'https://api.tavily.com/search') {
        const body = JSON.parse(init.body);
        if (String(body.query).includes('wsj.com')) {
          return Response.json({
            results: [
              {
                title: 'School Cellphone Bans Boost Students’ Learning, Study Suggests - WSJ',
                url: wsjUrl,
                content: 'A working paper examining Yondr locking pouches found modest test-score gains in some districts while noting implementation costs and mixed compliance.',
                raw_content: '',
              },
            ],
          });
        }
        return Response.json({ results: [] });
      }
      if (url === directUrl) {
        return new Response(
          `<!doctype html><html><head><title>Campus Pouch Trial Report</title><meta name="description" content=" longitudinal classroom observation of phone pouches"></head><body><nav>Menu</nav><article><p>Across twelve public high schools, locking phone pouches reduced visible classroom texting by 18 percent, but average math scores remained statistically unchanged after one semester.</p></article></body></html>`,
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const rawMaterials = `已有考证段落\n\n${wsjUrl}\n${frontRowUrl}\n${directUrl}`;
    const firstPass = await enrichMaterialsWithUrls(rawMaterials, paths.projectDir);
    assert.equal(firstPass.changed, true);
    assert.equal(firstPass.expandedUrls.length, 3);
    assert.equal(firstPass.failedUrls.length, 0);
    assert.match(firstPass.materials, /School Cellphone Bans Boost Students’ Learning/);
    assert.match(firstPass.materials, /米高校でスマホをポーチに封印した結果/);
    assert.match(firstPass.materials, /Campus Pouch Trial Report/);

    const blocks = extractManualSourceBlocks(firstPass.materials);
    assert.equal(blocks.length, 3);

    // Second pass must be idempotent and perform zero network calls
    globalThis.fetch = async () => {
      throw new Error('Should not fetch already expanded URLs');
    };
    const secondPass = await enrichMaterialsWithUrls(firstPass.materials, paths.projectDir);
    assert.equal(secondPass.changed, false);
    assert.equal(secondPass.expandedUrls.length, 0);
  } finally {
    globalThis.fetch = prevFetch;
    fs.rmSync(paths.projectDir, { recursive: true, force: true });
  }
});

test('build-outline expands newly pasted URLs and supplements incremental evidence cards even when prior cards exist', async () => {
  const projectId = `why_test_outline_urls_${process.pid}_${Date.now()}`;
  const paths = getPaths(projectId);
  const prevFetch = globalThis.fetch;
  fs.mkdirSync(paths.dataDir, { recursive: true });
  fs.writeFileSync(`${paths.dataDir}/prompt-config.json`, JSON.stringify({ tavilyApiKey: 'tvly-test' }));

  const existingCard = {
    evidence_id: 'EV-001',
    claim_type: 'verified_fact',
    evidence_summary: '部分学校使用锁袋后可检测手机活动下降约20%。',
    source_title: '既有报道',
    source_url: 'https://existing.example.com/article-1',
    reliability: 'medium',
  };
  const newPastedUrl = 'https://front-row.jp/_ct/135372/';
  const brief = {
    project_id: projectId,
    title: '为什么手机锁进袋子，学习未必就会变好？',
    core_question: '锁袋为什么减少干扰却未必提高成绩？',
    short_answer: '减少随手看手机只是释放了时间，教学质量与替代设备仍限制成绩提升。',
    target_duration_minutes: 6,
    planned_chapter_count: 2,
  };

  let llmCallIndex = 0;
  try {
    globalThis.fetch = async (url, init) => {
      if (url === 'https://api.tavily.com/extract') {
        return Response.json({
          results: [
            {
              url: newPastedUrl,
              title: '日本媒体关于美国校园锁袋效果的追踪报道',
              raw_content: '# 日本媒体关于美国校园锁袋效果的追踪报道\n\n报道指出，尽管锁袋减少了课堂刷手机，但部分学生改用智能手表或备用机联系，且课堂教学任务本身决定了成绩能否提升。',
            },
          ],
        });
      }
      assert.equal(url, `${options.baseUrl}/chat/completions`);
      llmCallIndex++;
      const reqBody = JSON.parse(init.body);
      if (llmCallIndex === 1) {
        // Supplemental evidence extraction for the newly added URL
        assert.match(reqBody.messages[1].content, /日本媒体关于美国校园锁袋效果的追踪报道/);
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify([
                  {
                    evidence_id: 'EV-TEMP',
                    claim_type: 'verified_fact',
                    evidence_summary: '追踪报道显示部分学生改用智能手表或备用设备绕开锁袋限制。',
                    source_title: '日本媒体关于美国校园锁袋效果的追踪报道',
                    source_url: 'https://front-row.jp/_ct/135372',
                    reliability: 'medium',
                  },
                ]),
              },
              finish_reason: 'stop',
            },
          ],
        });
      }
      // Outline generation call: must include EV-002 from the newly pasted URL
      assert.match(reqBody.messages[1].content, /EV-002/);
      assert.match(reqBody.messages[1].content, /用户专门补充的参考链接/);
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                project_id: projectId,
                title: brief.title,
                opening_hook: {
                  opening_question: '锁住手机就能自动提分吗？',
                  immediate_short_answer: brief.short_answer,
                  supporting_evidence_ids: ['EV-001', 'EV-002'],
                },
                chapters: [
                  {
                    chapter_number: 1,
                    chapter_title: '提高随手取用门槛减少课堂中断',
                    sub_question: '锁袋改变了什么？',
                    direct_reason_to_title: '因为锁袋增加了即时查看通知的阻力，降低了使用频率。',
                    supporting_evidence_ids: ['EV-001'],
                    transition_to_next: '既然手机活动下降了，为什么成绩仍未必显著提升？',
                  },
                  {
                    chapter_number: 2,
                    chapter_title: '替代设备分心与课堂转化限制',
                    sub_question: '为什么锁住一部手机不等于专注学习？',
                    direct_reason_to_title: '因为智能手表和备用机可能替代分心，且时间不会自动转化为有效学习。',
                    supporting_evidence_ids: ['EV-002'],
                    transition_to_next: '回扣全片两层原因。',
                  },
                ],
                single_ending_plan: {
                  revisit_core_question: '锁袋只能提高掏手机门槛，无法替代课堂教学与消除替代分心。',
                  final_takeaway: '工具只能锁住设备，不能锁住注意力本身。',
                },
              }),
            },
            finish_reason: 'stop',
          },
        ],
      });
    };

    const req = Readable.from([
      Buffer.from(
        JSON.stringify({
          ...options,
          brief,
          materials: `既有资料内容\n\n${newPastedUrl}`,
          evidenceCards: [existingCard],
        })
      ),
    ]);
    req.method = 'POST';
    let responseBody;
    const res = {
      writeHead(status) {
        this.status = status;
      },
      end(payload) {
        responseBody = JSON.parse(payload);
      },
    };
    await handleWriterRoutes(req, res, {
      url: new URL('http://localhost/api/writer/ai/build-outline'),
      pathname: '/api/writer/ai/build-outline',
      queryProject: projectId,
      paths,
    });

    assert.equal(res.status, 200);
    assert.equal(responseBody.ok, true);
    assert.equal(responseBody.expandedUrls.length, 1);
    assert.equal(responseBody.evidenceCards.length, 2);
    assert.equal(responseBody.evidenceCards[1].evidence_id, 'EV-002');
    assert.equal(responseBody.evidenceCards[1].claim_type, 'verified_fact');
    assert.deepEqual(responseBody.outline.chapters[1].supporting_evidence_ids, ['EV-002']);
    assert.match(fs.readFileSync(paths.materialsPath, 'utf8'), /🔗 手动补充来源：日本媒体关于美国校园锁袋效果的追踪报道/);
  } finally {
    globalThis.fetch = prevFetch;
    fs.rmSync(paths.projectDir, { recursive: true, force: true });
    globalThis.__lastWriterLlmError = '';
  }
});
