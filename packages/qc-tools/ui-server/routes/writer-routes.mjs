import fs from 'fs';
import path from 'path';
import { rootDir, getPaths, readBody } from '../lib/config.mjs';
import { scanLocalExportScripts, parseScriptToScenes, createProjectFromScript } from '../lib/script-parser.mjs';
import {
  extractJsonFromText,
  researchFactMaterials,
  callOpenRouterText,
  enrichMaterialsWithUrls,
  extractManualSourceBlocks,
  normalizeComparableUrl,
} from '../lib/llm-gateway.mjs';
import {
  getWriterProjectData,
  getWriterEvidenceIds,
  extractWriterEvidence,
  supplementEvidenceForManualUrls,
  markWriterEvidencePending,
  verifyWriterEvidenceCard,
  getWriterChapterNarration,
  stripEditorialMetaCommentary,
  deduplicateAndCleanScriptSegments,
  saveWriterProjectData,
  syncWriterToProducer,
} from '../lib/writer-service.mjs';
import {
  getWriterPromptsState,
  saveProjectWriterPromptPreset,
  resetProjectWriterPromptPreset,
  renderWriterPrompt,
  computeScriptLengthBudget,
  getCompactModePromptBlock,
} from '../../writer-prompts.mjs';
import {
  listScriptSnapshots,
  restoreScriptSnapshot,
  planEditorialRevision,
  executeEditorialRevision,
  applyEditorialRevision,
} from '../lib/writer-revision.mjs';
import {
  DEFAULT_HUMANIZE_SKILL_ID,
  DEFAULT_HUMANIZE_STYLE_ID,
  DEFAULT_HUMANIZE_INTENSITY_ID,
  loadHumanizeSkillGuide,
  resolveHumanizeStyle,
  resolveHumanizeIntensity,
  getHumanizeOptionsPayload,
  buildTwoPassAuditPrompts,
} from '../lib/humanize-skills.mjs';

/**
 * 针对总—分—总结构，基于大纲与各章核心内容独立合成完整的开篇（opening）与统筹终局（ending）。
 */
async function synthesizeOpeningAndEnding({ title, brief, outline, chapters, modelOptions, budget }) {
  const effectiveBudget = budget || computeScriptLengthBudget({
    durationMinutes: brief?.target_duration_minutes,
    chapterCount: Array.isArray(chapters) && chapters.length ? chapters.length : brief?.planned_chapter_count,
  });
  const outlineByNumber = new Map(
    (Array.isArray(outline?.chapters) ? outline.chapters : []).map((ch, idx) => [
      Number(ch?.chapter_number || idx + 1),
      ch,
    ])
  );
  const chaptersSummary = (Array.isArray(chapters) ? chapters : []).map((ch, idx) => {
    const num = Number(ch?.chapter_number || idx + 1);
    const outCh = outlineByNumber.get(num);
    const narration = String(ch?.narration_text || ch?.full_chapter_narration || '').trim();
    return {
      chapter_number: num,
      chapter_title: ch?.chapter_title || outCh?.chapter_title || `第${num}章`,
      direct_reason_to_title: outCh?.direct_reason_to_title || ch?.direct_reason_to_title || '',
      head: narration.slice(0, 220),
      tail: narration.length > 220 ? narration.slice(-220) : '',
    };
  });

  const sys = `你是操刀过百万播放深度解说视频的总编审，专精【总—分—总】剥洋葱强起伏结构的纯口播开篇与终局收尾写作。
请严格依据提供的全片总论点与各分章摘要，撰写可直接用于真人配音（TTS）的完整开篇（opening）与完整收尾（ending）：
1. opening（${effectiveBudget.openingWordRange} 中文字）：前 20~30 秒直接甩出具体看得见的反差细节、双标现象或刺眼账单立稳靶子，随即用利落人话亮出全片“分层剥洋葱总路线图”（点明核心几层原因脉络，并点出压轴层的重点），严禁写成连挂“可能/也许/未必”的枯燥论文摘要。
2. ending（${effectiveBudget.endingWordRange} 中文字）：扣回开篇立下的具体靶子与总标题“为什么”，把前面各章剥开的内在机制与外部现实账本拧成一股绳，点破表象与本质的反差，最后用 1~2 句锋利、克制、有记忆点的人话金句干净收束（严禁一句空洞敷衍，也严禁机械重报长串统计数字或灌鸡汤口号）。
3. 严禁泄露制作/审稿元话语（如“现有卡库”“现有证据卡”“正式制作前”“待补证”“待核验原文”“等这些资料补上”），严禁新增任何正文未出现的新事实或数据。
4. 严禁出现章节标题、括号、Markdown 符号（# / **）或分隔线。必须且仅输出合法 JSON：{"opening": "...", "ending": "..."}
${getCompactModePromptBlock(effectiveBudget, 'opening_ending')}`;

  const user = JSON.stringify(
    {
      title,
      short_answer: brief?.short_answer || outline?.opening_hook?.immediate_short_answer || '',
      opening_hook: outline?.opening_hook || {},
      single_ending_plan: outline?.single_ending_plan || {},
      chapters_summary: chaptersSummary,
    },
    null,
    2
  );

  const aiText = await callOpenRouterText(sys, user, {
    model: modelOptions?.model,
    apiKey: modelOptions?.apiKey,
    baseUrl: modelOptions?.baseUrl,
    maxTokens: 2500,
  });
  const parsed = extractJsonFromText(aiText);
  return {
    opening: String(parsed?.opening || '').trim(),
    ending: String(parsed?.ending || '').trim(),
  };
}

export async function handleWriterRoutes(req, res, { url, pathname, queryProject, paths }) {
  // 0.1 扫描本地 exports/ 文案库
  if (req.method === 'GET' && pathname === '/api/scan-local-scripts') {
    const scripts = scanLocalExportScripts();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, scripts }));
  }

  // 0.2 获取 exports/ 具体文案全文
  if (req.method === 'GET' && pathname === '/api/get-export-script') {
    const filename = path.basename(url.searchParams.get('filename') || '');
    const fullPath = path.join(rootDir, 'exports', filename);
    if (!fs.existsSync(fullPath)) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: '文件不存在' }));
    }
    const raw = fs.readFileSync(fullPath, 'utf8');
    const ext = path.extname(filename).toLowerCase();
    let title = path.basename(filename, ext);
    let suggestedProjectId = '';

    if (ext === '.json') {
      try {
        const parsed = JSON.parse(raw);
        if (parsed.title) title = parsed.title;
        if (parsed.project_id) suggestedProjectId = parsed.project_id;
      } catch (e) {}
    } else {
      const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
      if (lines.length > 0) {
        const cleanFirst = lines[0].replace(/^#+\s*/, '').replace(/^《(.*)》$/, '$1').trim();
        if (cleanFirst && cleanFirst.length < 50) title = cleanFirst;
      }
      const idMatch = raw.match(/(?:项目ID|project_id|Project ID)[:：]\s*([a-zA-Z0-9_-]+)/i);
      if (idMatch) suggestedProjectId = idMatch[1];
    }

    if (!suggestedProjectId) {
      const safeBase = path.basename(filename, ext).replace(/[^\w]/g, '_').toLowerCase().slice(0, 24);
      suggestedProjectId = `why_${safeBase || 'project'}_001`.replace(/_+/g, '_');
    }

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, filename, title, suggestedProjectId, content: raw }));
  }

  // 0.3 实时切片预览
  if (req.method === 'POST' && pathname === '/api/preview-script-segmentation') {
    const body = await readBody(req);
    const previewResult = parseScriptToScenes(body.content || '', {
      projectId: body.projectId || 'why_preview',
      title: body.title || '',
      targetSeconds: Number(body.targetSeconds) || 5.5,
    });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, ...previewResult }));
  }

  // 0.4 确认导入并创建工程
  if (req.method === 'POST' && pathname === '/api/import-script-project') {
    const body = await readBody(req);
    const resData = createProjectFromScript({
      projectId: body.projectId,
      title: body.title,
      content: body.content,
      targetSeconds: Number(body.targetSeconds) || 5.5,
      reserveProject: req.user ? id => req.accountStore.assignProject(id, req.user.id) : undefined,
    });
    res.writeHead(resData.ok ? 200 : 400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(resData));
  }

  // 0.5 获取文案创作台 (Writer) 数据
  if (req.method === 'GET' && pathname === '/api/writer/data') {
    const data = getWriterProjectData(queryProject);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, ...data }));
  }

  // 0.6 保存文案创作台 (Writer) 单个阶段数据
  if (req.method === 'POST' && pathname === '/api/writer/save') {
    const body = await readBody(req);
    const part = body.part;
    const payload = body.data;
    const resData = saveWriterProjectData(queryProject, part, payload);
    res.writeHead(resData.ok ? 200 : 400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(resData));
  }

  // 0.65 新建空白文案工程（不影响原工程数据）
  if (req.method === 'POST' && pathname === '/api/writer/create-blank-project') {
    const body = await readBody(req);
    const rawTitle = typeof body.title === 'string' ? body.title.trim() : '';
    const topic = body.airtableTopic;
    if (topic !== undefined && (!req.user || !/^rec[A-Za-z0-9]{14}$/.test(topic?.recordId ?? '') || !rawTitle)) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: '导入需要 Airtable 记录 ID 和视频标题' }));
    }
    let cleanId = (body.projectId || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (topic) {
      cleanId = `why_airtable_${topic.recordId.toLowerCase()}`;
    } else if (!cleanId) {
      cleanId = `why_new_${Date.now().toString(36)}`;
    }
    const newPaths = getPaths(cleanId);
    if (fs.existsSync(newPaths.projectDir)) {
      if (topic) {
        const ownsProject = req.accountStore.getProjectOwner(cleanId) === req.user.id;
        const sourcePath = path.join(newPaths.dataDir, 'airtable-record-id.txt');
        const sameRecord = ownsProject && fs.existsSync(sourcePath)
          && fs.readFileSync(sourcePath, 'utf8') === topic.recordId;
        res.writeHead(sameRecord ? 200 : 409, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(sameRecord
          ? { ok: true, projectId: cleanId, alreadyImported: true }
          : { ok: false, error: '工程 ID 已被占用' }));
      }
      cleanId = `${cleanId}_${Date.now().toString(36).slice(-4)}`;
    }
    const finalPaths = getPaths(cleanId);
    try {
      fs.mkdirSync(finalPaths.projectDir);
    } catch (err) {
      if (err.code === 'EEXIST') {
        res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: false, error: '工程 ID 已存在，请重试' }));
      }
      throw err;
    }
    if (req.user && !topic) {
      try {
        req.accountStore.assignProject(cleanId, req.user.id);
      } catch (err) {
        fs.rmdirSync(finalPaths.projectDir);
        throw err;
      }
    }
    try {
      fs.mkdirSync(finalPaths.dataDir, { recursive: true });
      fs.mkdirSync(finalPaths.audioDir, { recursive: true });
      fs.mkdirSync(path.dirname(finalPaths.captionsPath), { recursive: true });
      fs.mkdirSync(finalPaths.outputDir, { recursive: true });
      fs.writeFileSync(finalPaths.assetIndexPath, JSON.stringify({ project_id: cleanId, assets: [] }, null, 2), 'utf8');
      fs.writeFileSync(
        finalPaths.briefPath,
        JSON.stringify(
          {
            project_id: cleanId,
            title: rawTitle,
            core_question: topic ? rawTitle : '',
            short_answer: typeof topic?.thesis === 'string' ? topic.thesis.trim() : '',
            target_duration_minutes: 5,
            planned_chapter_count: 3,
            scope: { time_range: '' },
            taboos_and_exclusions: ['零编造', '严禁模仿特定博主口吻', '确保客观中立事实论证'],
            _blank_draft: true,
          },
          null,
          2
        ),
        'utf8'
      );
      if (topic) {
        const materials = [
          ['切入角度', topic.angle],
          ['证据资料卡', topic.evidence],
          ['大纲方向', topic.outline],
          ['Reddit 原帖', topic.redditUrl],
          ['热度与选题理由', topic.context],
          ['审核备注', topic.notes],
        ].filter(([, value]) => typeof value === 'string' && value.trim())
          .map(([heading, value]) => `## ${heading}\n\n${value.trim()}`)
          .join('\n\n');
        saveWriterProjectData(cleanId, 'materials', materials);
        fs.writeFileSync(path.join(finalPaths.dataDir, 'airtable-record-id.txt'), topic.recordId, 'utf8');
        req.accountStore.assignProject(cleanId, req.user.id);
      }
    } catch (error) {
      if (topic) fs.rmSync(finalPaths.projectDir, { recursive: true, force: true });
      throw error;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, projectId: cleanId, title: rawTitle || cleanId }));
  }

  // 0.66 清零重写当前工程文案（删除文案草稿文件，保留制作台分镜与媒体素材）
  if (req.method === 'POST' && pathname === '/api/writer/reset-project') {
    const curPaths = getPaths(queryProject);
    if (!fs.existsSync(curPaths.dataDir)) {
      fs.mkdirSync(curPaths.dataDir, { recursive: true });
    }
    const filesToRemove = [
      curPaths.evidencePath,
      curPaths.outlinePath,
      curPaths.finalScriptPath,
      curPaths.materialsPath,
    ];
    for (const fp of filesToRemove) {
      if (fs.existsSync(fp)) {
        try { fs.unlinkSync(fp); } catch (e) {}
      }
    }
    if (fs.existsSync(curPaths.dataDir)) {
      for (const f of fs.readdirSync(curPaths.dataDir)) {
        if (/^chapter_\d+\.json$/i.test(f)) {
          try { fs.unlinkSync(path.join(curPaths.dataDir, f)); } catch (e) {}
        }
      }
    }
    fs.writeFileSync(
      curPaths.briefPath,
      JSON.stringify(
        {
          project_id: queryProject,
          title: '',
          core_question: '',
          short_answer: '',
          target_duration_minutes: 5,
          planned_chapter_count: 3,
          scope: { time_range: '' },
          taboos_and_exclusions: ['零编造', '严禁模仿特定博主口吻', '确保客观中立事实论证'],
          _blank_draft: true,
        },
        null,
        2
      ),
      'utf8'
    );
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, projectId: queryProject, message: '当前工程文案已清零，可从第 1 步重新立项' }));
  }

  // 0.7 文案终稿一键同步至视觉分镜台 (Producer) 并生成镜头清单（保留已绑定素材）
  if (req.method === 'POST' && pathname === '/api/writer/sync-to-producer') {
    const body = await readBody(req);
    const resData = syncWriterToProducer(queryProject, {
      finalScript: body.finalScript,
      content: body.content,
      title: body.title,
      preserveAssets: body.preserveAssets !== false,
    });
    res.writeHead(resData.ok ? 200 : 400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(resData));
  }

  // 0.72 获取文案创作台提示词模板与风格预设（按当前工程独立生效）
  if (req.method === 'GET' && pathname === '/api/writer/prompts') {
    const state = getWriterPromptsState(paths.projectDir, queryProject);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(state));
  }

  // 0.73 保存文案创作台自定义提示词模板（仅对当前工程生效）
  if (req.method === 'POST' && pathname === '/api/writer/prompts/save') {
    const body = await readBody(req);
    const saved = saveProjectWriterPromptPreset(paths.projectDir, queryProject, body);
    res.writeHead(saved.ok ? 200 : 400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(saved));
  }

  // 0.74 重置文案创作台提示词模板（支持单阶段或全部恢复出厂默认）
  if (req.method === 'POST' && pathname === '/api/writer/prompts/reset') {
    const body = await readBody(req);
    const resetRes = resetProjectWriterPromptPreset(paths.projectDir, queryProject, body.template_id || null);
    res.writeHead(resetRes.ok ? 200 : 400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(resetRes));
  }

  // 0.745 自动读取资料框内手动粘贴的外部链接正文
  if (req.method === 'POST' && pathname === '/api/writer/ai/extract-material-urls') {
    const body = await readBody(req);
    const rawMaterials = typeof body.materials === 'string' ? body.materials : getWriterProjectData(queryProject).materials;
    const enrichment = await enrichMaterialsWithUrls(rawMaterials, paths.projectDir);
    if (enrichment.changed) {
      saveWriterProjectData(queryProject, 'materials', enrichment.materials);
    } else if (typeof body.materials === 'string' && body.materials.trim()) {
      saveWriterProjectData(queryProject, 'materials', body.materials);
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({
      ok: true,
      materials: enrichment.materials,
      changed: enrichment.changed,
      expandedUrls: enrichment.expandedUrls,
      failedUrls: enrichment.failedUrls,
    }));
  }

  // 0.75 AI 联网深度事实调查与资料补充
  if (req.method === 'POST' && pathname === '/api/writer/ai/research-materials') {
    const body = await readBody(req);
    const { title, model, apiKey, baseUrl } = body;
    if (!title) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: '请先提供视频题目' }));
    }
    const existingMaterials = typeof body.materials === 'string'
      ? body.materials.trim()
      : getWriterProjectData(queryProject).materials.trim();
    const materials = await researchFactMaterials(title, {
      model,
      apiKey,
      baseUrl,
      projectDir: paths.projectDir,
      existingMaterials,
    });
    saveWriterProjectData(queryProject, 'materials', materials);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, materials }));
  }

  // 0.8 AI 生成立项 Brief (半自动智能考证：缺资料则自动调查补充，有手贴链接自动抓取正文)
  if (req.method === 'POST' && pathname === '/api/writer/ai/generate-brief') {
    const body = await readBody(req);
    const { title, durationMinutes = 5, plannedChapterCount, model, apiKey, baseUrl } = body;
    let materials = body.materials?.trim() || getWriterProjectData(queryProject).materials.trim();
    if (!title) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: '请先输入明确的视频题目' }));
    }
    let researchedMaterials = null;
    let expandedUrls = [];
    let failedUrls = [];
    if (!materials) {
      materials = await researchFactMaterials(title, { model, apiKey, baseUrl, projectDir: paths.projectDir });
      researchedMaterials = materials;
      saveWriterProjectData(queryProject, 'materials', materials);
    } else {
      const urlEnrichment = await enrichMaterialsWithUrls(materials, paths.projectDir);
      expandedUrls = urlEnrichment.expandedUrls;
      failedUrls = urlEnrichment.failedUrls;
      if (urlEnrichment.changed) {
        materials = urlEnrichment.materials;
        researchedMaterials = materials;
        saveWriterProjectData(queryProject, 'materials', materials);
      }
    }
    const budget = computeScriptLengthBudget({
      durationMinutes,
      chapterCount: plannedChapterCount,
    });
    const sys = renderWriterPrompt(paths.projectDir, 'W2_brief', {
      title,
      duration_minutes: budget.durationMinutes,
      planned_chapter_count: budget.chapterCount,
      estimated_word_count: budget.totalTargetWords,
      materials,
    });
    const compactBlock = getCompactModePromptBlock(budget, 'brief');
    const user = `【视频题目】：${title}\n【预期时长】：${budget.durationMinutes} 分钟（目标总字数约 ${budget.totalTargetWords} 字，规划 ${budget.chapterCount} 章，单章约 ${budget.chapterWordRange} 字）${compactBlock ? `\n\n${compactBlock}` : ''}\n\n【参考考证资料】：\n${materials}`;
    const aiText = await callOpenRouterText(sys, user, { model, apiKey, baseUrl, maxTokens: 2500 });
    const parsed = extractJsonFromText(aiText);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      parsed.project_id = queryProject;
      if (!parsed.title) parsed.title = title;
      parsed.target_duration_minutes = budget.durationMinutes;
      parsed.planned_chapter_count = budget.chapterCount;
      parsed.estimated_word_count = budget.totalTargetWords;
      saveWriterProjectData(queryProject, 'brief', parsed);
      if (!researchedMaterials) saveWriterProjectData(queryProject, 'materials', materials);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, brief: parsed, researchedMaterials, expandedUrls, failedUrls, rawAi: aiText }));
    }
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: false, error: globalThis.__lastWriterLlmError || '大模型未返回符合规范的 Brief JSON', rawAi: aiText }));
  }

  // 0.9 AI 从原始资料或现有文案提取原子化证据卡 (半自动智能考证：缺资料自动联网考证补充，有手贴链接自动读取)
  if (req.method === 'POST' && pathname === '/api/writer/ai/extract-evidence') {
    const body = await readBody(req);
    const { model, apiKey, baseUrl } = body;
    const stored = getWriterProjectData(queryProject);
    const title = body.title?.trim() || body.brief?.title?.trim() || stored.brief?.title;
    if (!title) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: '请先提供视频题目' }));
    }
    const brief = { ...stored.brief, ...body.brief, project_id: queryProject, title };
    const materials = body.materials?.trim() || stored.materials.trim();
    const { evidenceCards, researchedMaterials, expandedUrls, failedUrls, aiText, pendingEvidenceCount, error } = await extractWriterEvidence(
      queryProject, stored, brief, materials, { model, apiKey, baseUrl }
    );
    if (Array.isArray(evidenceCards) && evidenceCards.length > 0) {
      saveWriterProjectData(queryProject, 'evidenceCards', evidenceCards);
      if (body.brief) saveWriterProjectData(queryProject, 'brief', brief);
      if (researchedMaterials || body.materials?.trim()) {
        saveWriterProjectData(queryProject, 'materials', researchedMaterials || materials);
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, evidenceCards, researchedMaterials, expandedUrls, failedUrls, pendingEvidenceCount }));
    }
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: false, error: error || '模型未返回有效证据卡，请补充资料后重试', rawAi: aiText }));
  }

  // 自动为待核查事实补找来源，并核对搜索结果中的原文摘录
  if (req.method === 'POST' && pathname === '/api/writer/ai/verify-pending-evidence') {
    const body = await readBody(req);
    const stored = getWriterProjectData(queryProject);
    const cards = Array.isArray(stored.evidenceCards) ? [...stored.evidenceCards] : [];
    const pendingIndices = cards.map((card, index) => ({ card, index }))
      .filter(({ card }) => card?.claim_type === 'unverified_fact' && (body.retry || !card.verification_checked_at))
      .slice(0, 2);
    const settled = await Promise.allSettled(pendingIndices.map(({ card }) =>
      verifyWriterEvidenceCard(card, paths.projectDir, {
        model: body.model, apiKey: body.apiKey, baseUrl: body.baseUrl,
      })
    ));
    const errors = [];
    let verifiedCount = 0;
    settled.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        cards[pendingIndices[i].index] = result.value;
        if (result.value.claim_type === 'verified_fact') verifiedCount++;
      } else {
        errors.push(`${pendingIndices[i].card.evidence_id || pendingIndices[i].index + 1}: ${result.reason?.message || '核验失败'}`);
      }
    });
    if (settled.some((result) => result.status === 'fulfilled')) {
      saveWriterProjectData(queryProject, 'evidenceCards', cards);
    }
    const remainingCount = cards.filter((card) => card?.claim_type === 'unverified_fact' && !card.verification_checked_at).length;
    res.writeHead(errors.length && !verifiedCount && remainingCount ? 502 : 200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({
      ok: errors.length === 0,
      evidenceCards: cards,
      checkedCount: settled.filter((result) => result.status === 'fulfilled').length,
      verifiedCount,
      remainingCount,
      pendingCount: cards.filter((card) => card?.claim_type === 'unverified_fact').length,
      errors,
    }));
  }

  // 0.10 AI 基于证据卡构建 5~7 章大纲 (半自动智能协同：自动读取新补充链接、补齐增量证据卡并构建大纲)
  if (req.method === 'POST' && pathname === '/api/writer/ai/build-outline') {
    const body = await readBody(req);
    const { model, apiKey, baseUrl } = body;
    const stored = getWriterProjectData(queryProject);
    const brief = { ...stored.brief, ...body.brief, project_id: queryProject };
    let materials = body.materials?.trim() || stored.materials.trim();
    let researchedMaterials = null;
    let expandedUrls = [];
    let failedUrls = [];

    if (materials) {
      const urlEnrichment = await enrichMaterialsWithUrls(materials, paths.projectDir);
      expandedUrls = urlEnrichment.expandedUrls;
      failedUrls = urlEnrichment.failedUrls;
      if (urlEnrichment.changed) {
        materials = urlEnrichment.materials;
        researchedMaterials = materials;
        saveWriterProjectData(queryProject, 'materials', materials);
      }
    }

    let evidenceCards = Array.isArray(body.evidenceCards) && body.evidenceCards.length
      ? body.evidenceCards.map((card) => markWriterEvidencePending(card))
      : stored.evidenceCards;

    // 若前端传入证据卡为空，自动从持久化数据中寻找或自动考证提取；若已有证据卡但资料框有新加的手动链接，自动增量补提证据卡
    let autoGeneratedEvidence = null;
    if (evidenceCards.length === 0) {
      const extracted = await extractWriterEvidence(queryProject, stored, brief, materials, { model, apiKey, baseUrl });
      if (!Array.isArray(extracted.evidenceCards) || extracted.evidenceCards.length === 0) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: false, error: extracted.error || '未能提取证据卡，请在第 2 步补充资料后重试' }));
      }
      if (extracted.researchedMaterials) researchedMaterials = extracted.researchedMaterials;
      evidenceCards = extracted.evidenceCards;
      saveWriterProjectData(queryProject, 'evidenceCards', evidenceCards);
      autoGeneratedEvidence = evidenceCards;
    } else if (materials) {
      const supplemented = await supplementEvidenceForManualUrls(
        queryProject,
        brief,
        materials,
        evidenceCards,
        { model, apiKey, baseUrl }
      );
      if (supplemented.addedCards.length) {
        evidenceCards = supplemented.evidenceCards;
        autoGeneratedEvidence = supplemented.addedCards;
      }
    }

    const approvedEvidenceCards = evidenceCards.filter((card) => card?.claim_type !== 'unverified_fact');
    if (approvedEvidenceCards.length === 0) {
      res.writeHead(422, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: '没有自动核验或人工复核通过的证据卡；请先处理待人工复核候选，再生成大纲' }));
    }

    const manualUrlKeys = new Set(extractManualSourceBlocks(materials).map((b) => b.normKey));
    const manualCardIds = approvedEvidenceCards
      .filter((card) => manualUrlKeys.has(normalizeComparableUrl(card?.source_url)))
      .map((card) => card.evidence_id);
    const manualOutlineHint = manualCardIds.length
      ? `\n5. 证据卡 ${manualCardIds.join('、')} 来自用户专门补充的参考链接，请在相关章节论证中优先吸纳并绑定这些证据卡。`
      : '';

    const budget = computeScriptLengthBudget({
      durationMinutes: brief?.target_duration_minutes,
      chapterCount: brief?.planned_chapter_count,
    });
    const briefJson = JSON.stringify(brief, null, 2);
    const evidenceCardsJson = JSON.stringify(approvedEvidenceCards, null, 2);
    const sys = renderWriterPrompt(paths.projectDir, 'W4_outline', {
      brief_json: briefJson,
      evidence_cards_json: evidenceCardsJson,
      duration_minutes: budget.durationMinutes,
      estimated_word_count: budget.totalTargetWords,
      planned_chapter_count: budget.chapterCount,
      chapter_word_range: budget.chapterWordRange,
    });
    const compactBlock = getCompactModePromptBlock(budget, 'outline');
    const user = `【立项 Brief】\n${briefJson}\n\n【可用证据卡列表】\n${evidenceCardsJson}${compactBlock ? `\n\n${compactBlock}` : ''}\n\n核心要求：\n1. 每一章必须正面回答总标题“为什么”的一条具体原因（在 direct_reason_to_title 中用“因为……”写明），并且章节排列必须走出【立基座/先给公道 ➔ 大拐弯揭核心冲突与利益真账本 ➔ 参照物对比与硬性代价闭环】的三幕抛物线起伏，严禁排成顺序随便对调都没区别的平行常识清单，严禁把最后一章单独水成免责声明章；\n2. 全片章节需同时覆盖【内在驱动原因】与【外部成立条件/真实边界】，且同一组核心统计数据或案例必须指定给唯一主场章节，杜绝跨章复读计划；\n3. 严格按目标时长 ${budget.durationMinutes} 分钟（全片约 ${budget.totalTargetWords} 字）规划，chapters 数组必须严格包含 ${budget.chapterCount} 个章节（每章预算约 ${budget.chapterWordRange} 字）；\n4. 每章的 supporting_evidence_ids 必须引用上面实际存在且支持本章论点的证据卡。unverified_fact 只能作为待调查线索，不得写成已核实的章节结论。${manualOutlineHint}`;
    const aiText = await callOpenRouterText(sys, user, { model, apiKey, baseUrl, maxTokens: 4000 });
    let outline = extractJsonFromText(aiText);
    if (outline && !outline.chapters && outline.outline && Array.isArray(outline.outline.chapters)) {
      outline = outline.outline;
    }
    if (outline && !outline.chapters && Array.isArray(outline.chapter_list)) {
      outline.chapters = outline.chapter_list;
    }
    if (Array.isArray(outline?.chapters) && outline.chapters.length) {
      const evidenceIds = new Set(approvedEvidenceCards.map((card) => card?.evidence_id));
      const chapters = outline.chapters.map((chapter, index) => ({
        ...chapter,
        chapter_number: Number(chapter?.chapter_number || index + 1),
        direct_reason_to_title: String(
          chapter?.direct_reason_to_title ||
          chapter?.direct_answer_to_title ||
          chapter?.mechanism_or_background_summary ||
          ''
        ).trim(),
        supporting_evidence_ids: getWriterEvidenceIds(chapter),
      }));
      const numbers = new Set(chapters.map((chapter) => chapter.chapter_number));
      const badChapters = chapters.filter((chapter) =>
        !chapter.supporting_evidence_ids.length || chapter.supporting_evidence_ids.some((id) => !evidenceIds.has(id))
      );
      const openingHasMissingEvidence = getWriterEvidenceIds(outline.opening_hook).some((id) => !evidenceIds.has(id));
      const endingHasMissingEvidence = getWriterEvidenceIds(outline.single_ending_plan).some((id) => !evidenceIds.has(id));
      if (badChapters.length || openingHasMissingEvidence || endingHasMissingEvidence || numbers.size !== chapters.length ||
          chapters.some(({ chapter_number }) => !Number.isInteger(chapter_number) || chapter_number < 1)) {
        const locations = [
          ...badChapters.map((chapter) => `第 ${chapter.chapter_number} 章`),
          ...(openingHasMissingEvidence ? ['开篇'] : []),
          ...(endingHasMissingEvidence ? ['结尾'] : []),
        ];
        const error = locations.length
          ? `大纲的证据卡绑定缺失或无效（${locations.join('、')}），请重新生成大纲`
          : '大纲的章节编号无效，请重新生成大纲';
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: false, error, rawAi: aiText }));
      }
      outline.chapters = chapters;
      outline.project_id = queryProject;
      outline.approval_status = 'pending_user_review';
      saveWriterProjectData(queryProject, 'outline', outline);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, outline, autoGeneratedEvidence, evidenceCards, researchedMaterials, expandedUrls, failedUrls }));
    }
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: false, error: globalThis.__lastWriterLlmError || '大模型未返回符合规范的 Outline JSON', rawAi: aiText }));
  }

  // 0.11 AI 单章受控撰写 (四段式结构)
  if (req.method === 'POST' && pathname === '/api/writer/ai/write-chapter') {
    const body = await readBody(req);
    const { chapterNumber, model, apiKey, baseUrl } = body;
    const stored = getWriterProjectData(queryProject);
    const brief = { ...(stored.brief || {}), ...(body.brief || {}) };
    const outline = body.outline ?? stored.outline;
    const targetChapter = Array.isArray(outline?.chapters) && outline.chapters.find(
      (chapter, index) => Number(chapter?.chapter_number || index + 1) === Number(chapterNumber)
    );
    if (!targetChapter) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: `在大纲中未找到第 ${chapterNumber} 章` }));
    }

    const evidenceCards = Array.isArray(body.evidenceCards) && body.evidenceCards.length
      ? body.evidenceCards
      : stored.evidenceCards;
    const supportingIds = getWriterEvidenceIds(targetChapter);
    const cardsById = new Map(evidenceCards.map((card) => [card?.evidence_id, card]));
    const missingEvidenceIds = supportingIds.filter((id) => !cardsById.has(id));
    if (missingEvidenceIds.length) {
      res.writeHead(422, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({
        ok: false, error: `第 ${chapterNumber} 章缺少证据卡 ${missingEvidenceIds.join('、')}，请补齐证据卡或重新生成大纲`,
      }));
    }
    // 兼容从旧定稿回填、尚无证据绑定的大纲，提供现有卡供模型选择。
    const chapterCards = supportingIds.length ? supportingIds.map((id) => cardsById.get(id)) : evidenceCards;
    const targetChapterJson = JSON.stringify({ ...targetChapter, supporting_evidence_ids: supportingIds }, null, 2);
    const evidenceCardsJson = JSON.stringify(chapterCards, null, 2);

    // 构造全片因果主线与前后章衔接上下文，彻底解决单章写作“盲人摸象”跑题问题
    const chNum = Number(chapterNumber);
    const videoTitle = String(outline?.title || brief?.title || queryProject).trim();
    const coreQuestion = String(brief?.core_question || outline?.opening_hook?.opening_question || videoTitle).trim();
    const shortAnswer = String(outline?.opening_hook?.immediate_short_answer || brief?.short_answer || '').trim();
    const directReason = String(
      targetChapter.direct_reason_to_title ||
      targetChapter.direct_answer_to_title ||
      targetChapter.mechanism_or_background_summary ||
      targetChapter.sub_question ||
      ''
    ).trim();

    const outlineOverview = (outline?.chapters || [])
      .map((ch, idx) => {
        const num = Number(ch?.chapter_number || idx + 1);
        const marker = num === chNum ? '👉【当前撰写章】' : '  ';
        const reasonText = ch?.direct_reason_to_title || ch?.mechanism_or_background_summary || '';
        return `${marker}第${num}章《${ch?.chapter_title || ''}》｜子问题：${ch?.sub_question || ''}｜直接原因：${reasonText}`;
      })
      .join('\n');

    let prevChapterContext = '';
    if (chNum <= 1) {
      prevChapterContext = `本章为全片第1章，紧接开篇导引（开篇设问：${outline?.opening_hook?.opening_question || coreQuestion}；开篇总因果结论：${shortAnswer}）。请自然承接开篇总论点切入第1层原因，不要重复开篇已经讲完的现象铺垫。`;
    } else {
      const prevOutlineCh = (outline?.chapters || []).find((c, idx) => Number(c?.chapter_number || idx + 1) === chNum - 1);
      const prevDraftCh = (stored?.chapters || []).find((c) => Number(c?.chapter_number) === chNum - 1);
      const prevTransitionText = String(
        prevDraftCh?.sections?.['4_mini_summary_and_transition'] ||
        prevOutlineCh?.transition_to_next ||
        ''
      ).trim();
      prevChapterContext = `上一章（第${chNum - 1}章《${prevOutlineCh?.chapter_title || ''}》）已论述原因：${prevOutlineCh?.direct_reason_to_title || prevOutlineCh?.mechanism_or_background_summary || prevOutlineCh?.sub_question || ''}。${prevTransitionText ? `上一章末尾过渡句：“${prevTransitionText.slice(-160)}”` : ''}`;
    }

    const nextOutlineCh = (outline?.chapters || []).find((c, idx) => Number(c?.chapter_number || idx + 1) === chNum + 1);
    const nextChapterContext = nextOutlineCh
      ? `下一章（第${chNum + 1}章《${nextOutlineCh.chapter_title || ''}》）将探讨子问题：「${nextOutlineCh.sub_question || ''}」（直接原因：${nextOutlineCh.direct_reason_to_title || nextOutlineCh.mechanism_or_background_summary || ''}）。请在本章第4段小结完本章原因后，用一句因果递进设问自然引出下一章，严禁提前抢写下一章的具体案例。`
      : `本章已是全片最后一个正文章节。请在第4段钉死本章这一层原因与边界，并顺滑交接给全片终局结尾（${outline?.single_ending_plan?.revisit_core_question || outline?.single_ending_plan?.final_takeaway || '汇总回扣全片核心原因'}），严禁在本章内单独写长篇大结局。`;

    const chapterCount = Array.isArray(outline?.chapters) && outline.chapters.length
      ? outline.chapters.length
      : brief?.planned_chapter_count;
    const budget = computeScriptLengthBudget({
      durationMinutes: brief?.target_duration_minutes,
      chapterCount,
    });

    const sys = renderWriterPrompt(paths.projectDir, 'W5_chapter', {
      title: videoTitle,
      core_question: coreQuestion,
      short_answer: shortAnswer,
      outline_overview: outlineOverview,
      chapter_number: chapterNumber,
      chapter_title: targetChapter.chapter_title || '',
      sub_question: targetChapter.sub_question || '',
      direct_reason_to_title: directReason,
      prev_chapter_context: prevChapterContext,
      next_chapter_context: nextChapterContext,
      supporting_evidence_ids_json: JSON.stringify(supportingIds),
      target_chapter_json: targetChapterJson,
      evidence_cards_json: evidenceCardsJson,
      duration_minutes: budget.durationMinutes,
      estimated_word_count: budget.totalTargetWords,
      chapter_count: budget.chapterCount,
      chapter_target_words: budget.chapterTargetWords,
      chapter_min_words: budget.chapterMinWords,
      chapter_max_words: budget.chapterMaxWords,
      chapter_word_range: budget.chapterWordRange,
    });
    const user = [
      `【全片总标题】${videoTitle}`,
      `【全片核心问题】${coreQuestion}`,
      shortAnswer ? `【全片总因果路线图】${shortAnswer}` : '',
      `【全片大纲因果脉络】\n${outlineOverview}`,
      `【上一章衔接上下文】\n${prevChapterContext}`,
      `【本章大纲规划（当前只写第 ${chapterNumber} 章）】\n${targetChapterJson}`,
      `【本章必须讲透并钉死的直接原因】\n${directReason}`,
      `【下一章引出方向】\n${nextChapterContext}`,
      `【本章可用证据卡】\n${evidenceCardsJson}`,
      `【篇幅硬预算（必须严格遵守）】\n全片目标时长 ${budget.durationMinutes} 分钟（总字数约 ${budget.totalTargetWords} 字，共 ${budget.chapterCount} 章）。本章正文请严格控制在 ${budget.chapterWordRange} 中文字（目标约 ${budget.chapterTargetWords} 字），宁精勿水，严禁超出 ${budget.chapterMaxWords} 字。`,
      getCompactModePromptBlock(budget, 'chapter'),
      '写作铁律：1. 高密度硬货推进，人人皆知的常识最多一句话带过，每150~200字推进具体事件、账单数字或参照对比，不跨章重报前章已讲过的长串统计数据；2. 彻底格杀“可能/也许/未必/有待检验/不能代表所有”的免责声明刷屏，语气干脆笃定，必要边界限定全章最多1句大白话点到为止；3. 第4段用短促锋利的判断把结论钉回主线并顺势钩住下一章（严禁写“这就是第X层原因”的死板报数腔）；4. 仅在 used_evidence_ids 中列出实际引用的卡片编号，unverified_fact 不得写成已核实事实。',
    ].filter(Boolean).join('\n\n');
    const aiText = await callOpenRouterText(sys, user, { model, apiKey, baseUrl, maxTokens: 4000 });
    const chData = extractJsonFromText(aiText);
    const narration = getWriterChapterNarration(chData);
    if (chData?.sections && narration) {
      const allowedIds = new Set(chapterCards.map((card) => card?.evidence_id));
      chData.chapter_number = Number(chapterNumber);
      chData.direct_reason_to_title = chData.direct_reason_to_title || directReason;
      chData.full_chapter_narration = narration;
      chData.used_evidence_ids = Array.isArray(chData.used_evidence_ids)
        ? [...new Set(chData.used_evidence_ids.filter((id) => typeof id === 'string' && allowedIds.has(id)))]
        : [];
      chData.word_count = narration.length;
      saveWriterProjectData(queryProject, 'chapter', chData);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, chapter: chData }));
    }
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: false, error: globalThis.__lastWriterLlmError || '大模型未返回符合规范的章节 JSON', rawAi: aiText }));
  }

  // 0.12 AI 全文统稿去伪结尾与定稿
  if (req.method === 'POST' && pathname === '/api/writer/ai/finalize-script') {
    const body = await readBody(req);
    const { model, apiKey, baseUrl } = body;
    const stored = getWriterProjectData(queryProject);
    // 若大纲是由 finalScript 反推出来的虚拟大纲，始终以磁盘最新 stored.outline 和 stored.chapters 为准，避免前端旧缓存包含已被剥离的开篇/结尾章
    const outline = (body.outline && !body.outline._hydrated_from_script) ? body.outline : (stored.outline ?? body.outline);
    if (!Array.isArray(outline?.chapters) || outline.chapters.length === 0) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: '请先完成大纲，再进行全文统稿' }));
    }

    const chapterNumbers = outline.chapters.map((chapter, index) => Number(chapter?.chapter_number || index + 1));
    if (new Set(chapterNumbers).size !== chapterNumbers.length ||
        chapterNumbers.some((number) => !Number.isInteger(number) || number < 1)) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: '请先修正大纲里的章节编号，再进行全文统稿' }));
    }
    const incomingChapters = Array.isArray(body.chapters) ? body.chapters : [];
    const preferStoredChapters = Boolean(outline._hydrated_from_script && stored.chapters?.length);
    const mergedSourceChapters = preferStoredChapters
      ? [...incomingChapters, ...stored.chapters]
      : [...stored.chapters, ...incomingChapters];
    const draftsByNumber = new Map(mergedSourceChapters.map((chapter) => [
      Number(chapter?.chapter_number), chapter,
    ]));
    const chapters = chapterNumbers.map((number) => {
      const draft = draftsByNumber.get(number);
      return { ...draft, chapter_number: number, full_chapter_narration: getWriterChapterNarration(draft) };
    });
    const missingChapters = chapters.filter((chapter) => !chapter.full_chapter_narration);
    if (missingChapters.length) {
      const labels = missingChapters.map((chapter) => `第 ${chapter.chapter_number} 章`);
      res.writeHead(422, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: `请先完成 ${labels.join('、')}，再进行全文统稿` }));
    }

    const evidenceCards = Array.isArray(body.evidenceCards) && body.evidenceCards.length
      ? body.evidenceCards
      : stored.evidenceCards;
    const evidenceIds = new Set(evidenceCards.map((card) => card?.evidence_id));
    const outlineEvidenceIds = new Set([outline.opening_hook, ...outline.chapters, outline.single_ending_plan].flatMap(getWriterEvidenceIds));
    const missingEvidenceIds = [...outlineEvidenceIds].filter((id) => !evidenceIds.has(id));
    if (missingEvidenceIds.length) {
      res.writeHead(422, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({
        ok: false, error: `统稿缺少大纲引用的证据卡 ${missingEvidenceIds.join('、')}，请补齐证据卡后重试`,
      }));
    }

    const brief = { ...(stored.brief || {}), ...(body.brief || {}) };
    const budget = computeScriptLengthBudget({
      durationMinutes: brief?.target_duration_minutes,
      chapterCount: chapterNumbers.length,
    });

    const savedOpening = String(stored.finalScript?.script_segments?.opening || '').trim();
    const savedEnding = String(stored.finalScript?.script_segments?.ending || '').trim();
    const hasSavedOpening = savedOpening.length >= budget.openingRepairThreshold;
    const hasSavedEnding = savedEnding.length >= budget.endingRepairThreshold;
    const openingRef = [
      outline.opening_hook?.opening_question,
      outline.opening_hook?.immediate_short_answer || brief?.short_answer,
    ].filter(Boolean).join('\n');
    const endingRef = [
      outline.single_ending_plan?.revisit_core_question,
      outline.single_ending_plan?.final_takeaway,
    ].filter(Boolean).join('\n');

    const briefJson = JSON.stringify(brief, null, 2);
    const outlineJson = JSON.stringify(outline, null, 2);
    const chaptersJson = JSON.stringify(chapters, null, 2);
    const evidenceCardsJson = JSON.stringify(evidenceCards, null, 2);
    const sys = renderWriterPrompt(paths.projectDir, 'W6_finalize', {
      brief_json: briefJson,
      outline_json: outlineJson,
      chapters_json: chaptersJson,
      evidence_cards_json: evidenceCardsJson,
      duration_minutes: budget.durationMinutes,
      estimated_word_count: budget.totalTargetWords,
      total_word_range: budget.totalWordRange,
      opening_word_range: budget.openingWordRange,
      ending_word_range: budget.endingWordRange,
    });
    const user = [
      `【立项 Brief（全片核心设问与总因果结论）】\n${briefJson}`,
      `【大纲结构】\n${outlineJson}`,
      hasSavedOpening
        ? `【现有开篇导引（对应 script_segments.opening，须确保符合总—分—总开篇要求并点出全片原因路线图）】\n${savedOpening}`
        : (openingRef ? `【开篇提纲参考（仅作要点参考，请据此写作 ${budget.openingWordRange} 字完整纯口播开篇 opening）】\n${openingRef}` : ''),
      `【全部正文章节稿（对应 script_segments.chapters）】\n${chaptersJson}`,
      hasSavedEnding
        ? `【现有终局结尾（对应 script_segments.ending，须统筹回扣全片所有分章核心原因）】\n${savedEnding}`
        : (endingRef ? `【结尾提纲参考（仅作要点参考，请据此扩写为 ${budget.endingWordRange} 字统筹全片的完整终局收尾 ending）】\n${endingRef}` : ''),
      `【完整证据卡与出处】\n${evidenceCardsJson}`,
      '请严格执行【总—分—总强起伏脱脂定稿 + 去免责刷屏与跨章去重】：',
      `1. 【总起开篇（${budget.openingWordRange} 字）】：opening 前20~30秒甩出具象反差细节或双标账单立稳靶子，随即亮出“分层剥洋葱总路线图”并点出压轴重点；若开篇与第1章开头有重复铺垫或重复报数，保留 opening，果断砍掉第1章开头的重复内容！`,
      '2. 【分述脱脂与拐点张力】：强化从“立基座”到“拐弯揭冲突/真账本”再到“参照对比”的起伏；同一组统计数据全片只在主场章详讲1次，其余跨章重复报数一律删净；大幅削减连续的“可能/也许/未必/有待检验”免责补丁（同一处边界最多留1句干脆大白话）；删去机械报数腔与中间伪结尾。',
      `3. 【总收结尾（${budget.endingWordRange} 字，严禁一句敷衍，也严禁机械背诵数字清单）】：ending 必须扣回开篇靶子，将前面拆解的内在机制与外部现实账本拧成一股绳，点破表象与本质的反差，最后用1~2句锋利克制的人话金句收束，严禁空洞鸡汤，严禁新增无证据支持的事实。`,
      `4. 【全片总字数预算】：全片（opening + chapters + ending）总字数应严格控制在 ${budget.totalWordRange} 中文字（目标约 ${budget.totalTargetWords} 字 / ${budget.durationMinutes} 分钟），超出预算时果断砍掉常识废话与免责补丁，宁精勿水。`,
      getCompactModePromptBlock(budget, 'finalize'),
    ].filter(Boolean).join('\n\n');
    const aiText = await callOpenRouterText(sys, user, { model, apiKey, baseUrl, maxTokens: 16384 });
    let finalScript = extractJsonFromText(aiText);
    const modelChapters = finalScript?.script_segments?.chapters;
    const modelByNumber = new Map((Array.isArray(modelChapters) ? modelChapters : []).map((chapter) => [
      Number(chapter?.chapter_number), chapter,
    ]));
    const useDraftMerge = modelChapters?.length !== chapterNumbers.length ||
      !chapterNumbers.every((number) => {
        const text = modelByNumber.get(number)?.narration_text;
        return typeof text === 'string' && text.trim();
      });
    if (useDraftMerge) {
      // 模型未返回完整统稿时保留所有已写章节，并让前端标明仍需统稿复核。
      const mergedChapters = chapters.map((chapter, index) => ({
        chapter_number: chapter.chapter_number,
        chapter_title: chapter.chapter_title || outline.chapters[index].chapter_title || `第${chapter.chapter_number}章`,
        narration_text: chapter.full_chapter_narration,
      }));
      const rawTotal = mergedChapters.map((chapter) => chapter.narration_text).join('\n\n');
      const wordCount = rawTotal.replace(/\s+/g, '').length;
      finalScript = {
        title: outline.title || queryProject,
        total_word_count: wordCount,
        estimated_duration_minutes: Number((wordCount / 240).toFixed(1)),
        revision_count: 1,
        _merged_from_drafts: true,
        script_segments: {
          opening: hasSavedOpening ? savedOpening : '',
          chapters: mergedChapters,
          ending: hasSavedEnding ? savedEnding : '',
        },
      };
    } else {
      finalScript.script_segments.chapters = chapterNumbers.map((number) => ({
        ...modelByNumber.get(number), chapter_number: number,
      }));
    }

    const curOpening = String(finalScript?.script_segments?.opening || '').trim();
    const curEnding = String(finalScript?.script_segments?.ending || '').trim();
    const needsOpening = useDraftMerge || curOpening.length < budget.openingRepairThreshold;
    const needsEnding = useDraftMerge || curEnding.length < budget.endingRepairThreshold;
    if (needsOpening || needsEnding) {
      const synth = await synthesizeOpeningAndEnding({
        title: outline.title || brief?.title || queryProject,
        brief,
        outline,
        chapters: finalScript.script_segments.chapters,
        modelOptions: { model, apiKey, baseUrl },
        budget,
      });
      if (needsOpening) {
        finalScript.script_segments.opening = synth.opening.length >= budget.openingRepairThreshold
          ? synth.opening
          : (curOpening || savedOpening || outline.opening_hook?.immediate_short_answer || brief?.short_answer || '');
      }
      if (needsEnding) {
        finalScript.script_segments.ending = synth.ending.length >= budget.endingRepairThreshold
          ? synth.ending
          : (curEnding || savedEnding || [outline.single_ending_plan?.revisit_core_question, outline.single_ending_plan?.final_takeaway].filter(Boolean).join('\n\n') || '');
      }
    }
    // 无论模型返回还是兜底合并，统一走确定性跨章去重与去伪结尾清洗器，确保100%消除重复段落和车轱辘话
    finalScript = deduplicateAndCleanScriptSegments(finalScript);
    finalScript.project_id = queryProject;
    // 统稿结果先返回供审阅；只有用户确认后才通过保存接口写入。
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, finalScript, usedFallback: useDraftMerge }));
  }

  // 0.12.9 获取本地已安装的去 AI 味 Skill 与预设选项
  if (req.method === 'GET' && pathname === '/api/writer/humanize-skills') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, ...getHumanizeOptionsPayload() }));
  }

  // 0.13 AI 全篇文案修复器 (De-AI Humanizer · GitHub Skill 驱动 + 分章/分块 + 可选二轮自检)
  if (req.method === 'POST' && pathname === '/api/writer/ai/humanize-script') {
    const body = await readBody(req);
    const {
      content,
      skillId = DEFAULT_HUMANIZE_SKILL_ID,
      style = DEFAULT_HUMANIZE_STYLE_ID,
      intensity = DEFAULT_HUMANIZE_INTENSITY_ID,
      twoPass = false,
      customInstruction = '',
      model,
      apiKey,
      baseUrl,
    } = body;

    if (!content || !content.trim()) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: '请提供待修复的文案内容' }));
    }

    let projectApiKey = (apiKey || '').trim();
    let projectBaseUrl = (baseUrl || '').trim();
    let projectModel = (model || '').trim();

    if ((!projectApiKey || !projectBaseUrl) && fs.existsSync(paths.promptConfigPath)) {
      try {
        const cfg = JSON.parse(fs.readFileSync(paths.promptConfigPath, 'utf8'));
        if (!projectApiKey && cfg.apiKey) projectApiKey = cfg.apiKey;
        if (!projectBaseUrl && cfg.baseUrl) projectBaseUrl = cfg.baseUrl;
        if (!projectModel && (cfg.writerModel || cfg.textModel || cfg.model)) projectModel = cfg.writerModel || cfg.textModel || cfg.model;
      } catch (e) {}
    }

    const skillGuide = loadHumanizeSkillGuide(skillId);
    const styleSpec = resolveHumanizeStyle(style);
    const intensitySpec = resolveHumanizeIntensity(intensity);
    const trimmedCustom = String(customInstruction || '').trim();
    const customBlock = trimmedCustom
      ? `【用户补充改稿要求 / 参考声口样稿】：\n${trimmedCustom}`
      : '';

    // 按章节分隔线、段落拆分，单块独立处理或小块合并（<= 2200字），彻底防止吞章或截断
    const sepBlocks = content.split(/\n+={10,}\n+/).map((b) => b.trim()).filter(Boolean);
    const rawBlocks = [];
    for (const sb of sepBlocks) {
      if ((sb.match(/^【[^】\n]+】/gm) || []).length > 1) {
        sb.split(/\n+(?=【[^】\n]+】)/).map((s) => s.trim()).filter(Boolean).forEach((s) => rawBlocks.push(s));
      } else if (sb.length > 2200) {
        sb.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean).forEach((s) => rawBlocks.push(s));
      } else {
        rawBlocks.push(sb);
      }
    }
    const chunks = [];
    let curChunk = [];
    let curLen = 0;
    for (const blk of rawBlocks) {
      if (curLen > 0 && (curLen + blk.length > 2200 || blk.length > 1200)) {
        chunks.push(curChunk.join('\n\n'));
        curChunk = [blk];
        curLen = blk.length;
      } else {
        curChunk.push(blk);
        curLen += blk.length;
      }
    }
    if (curChunk.length > 0) chunks.push(curChunk.join('\n\n'));
    if (chunks.length === 0) chunks.push(content.trim());

    const sanitizeLeakedPrompt = (txt) => {
      const cleaned = String(txt || '')
        .replace(/<<<SCRIPT_CONTENT>>>|<<<END_SCRIPT_CONTENT>>>|<<<ORIGINAL_SCRIPT>>>|<<<END_ORIGINAL_SCRIPT>>>|<<<PASS1_DRAFT>>>|<<<END_PASS1_DRAFT>>>/g, '')
        .replace(/(?:^|\n)(?:【第\s*\d+\s*章：风格定位】\n?)?:?【(?:保留原声|冷静纪录片考证风|硬核深度拆解风|沉浸故事讲述风|幽默风趣主播风|幽默风趣主播型|睿智悬疑反转风|睿智悬疑反转型|亲切老友大白话|亲切老友大白话型)[^】]*】：[^\n]*\n*/g, '')
        .replace(/(?:^|\n)【待修复的第\s*\d+\/\d+\s*部分文案】：\s*\n*/g, '')
        .replace(/(?:^|\n)【(?:风格定位|修改强度|当前驱动\s*Skill|用户补充改稿要求[^】]*)】：[^\n]*\n*/g, '')
        .replace(/(?:^|\n)【门检】[^\n]*\n*/g, '')
        .replace(/^终稿\s*\n+/, '')
        .replace(/\n*\s*【(?:打磨报告|需作者确认)】[\s\S]*$/, '')
        .trim();
      return stripEditorialMetaCommentary(cleaned).text;
    };

    const parseChunkOutput = (aiText) => {
      if (!aiText) return { text: '', audit: null };
      const trimmed = aiText.trim();
      // 优先解析推荐的纯文本 + <<<AUDIT>>> 格式
      const auditIdx = trimmed.indexOf('<<<AUDIT>>>');
      if (auditIdx !== -1) {
        const bodyPart = sanitizeLeakedPrompt(trimmed.slice(0, auditIdx).trim().replace(/^```(?:\w+)?\n?|```$/g, '').trim());
        const auditJson = extractJsonFromText(trimmed.slice(auditIdx + '<<<AUDIT>>>'.length));
        return { text: bodyPart, audit: auditJson };
      }
      // 兼容模型/本地Mock返回 JSON 格式的情况
      const parsedJson = extractJsonFromText(trimmed);
      if (parsedJson && parsedJson.humanized_text) {
        return { text: sanitizeLeakedPrompt(parsedJson.humanized_text), audit: parsedJson };
      }
      // 兼容 JSON 被截断但已有 "humanized_text": "..." 前半段
      if (trimmed.startsWith('{') || trimmed.startsWith('```')) {
        const mPartial = trimmed.match(/"humanized_text"\s*:\s*"([\s\S]*?)(?:"\s*,\s*"stats"|"$)/);
        if (mPartial && mPartial[1] && mPartial[1].length > 20) {
          return {
            text: sanitizeLeakedPrompt(mPartial[1].replace(/\\n/g, '\n').replace(/\\"/g, '"')),
            audit: null,
          };
        }
        // 剥除代码围栏后再判断是否可用
        const stripped = trimmed.replace(/^```(?:\w+)?\n?/, '').replace(/```$/, '').trim();
        if (!stripped.startsWith('{') && stripped.length > 20) {
          return { text: sanitizeLeakedPrompt(stripped), audit: null };
        }
        return { text: '', audit: null };
      }
      return { text: sanitizeLeakedPrompt(trimmed), audit: null };
    };

    const collectAudit = (auditObj, mergedRemovedPhrases, mergedEditedPatterns, counters) => {
      const st = auditObj?.stats || auditObj || {};
      if (Array.isArray(st.removed_ai_phrases)) {
        st.removed_ai_phrases.forEach((p) => {
          const v = String(p || '').trim();
          if (v) mergedRemovedPhrases.add(v);
        });
      }
      if (Array.isArray(st.edited_patterns)) {
        st.edited_patterns.forEach((p) => {
          const v = String(p || '').trim();
          if (v) mergedEditedPatterns.add(v);
        });
      }
      if (st.split_long_sentences_count) {
        counters.splits += Number(st.split_long_sentences_count) || 0;
      }
      if (st.humorous_analogies_count) {
        counters.analogies += Number(st.humorous_analogies_count) || 0;
      }
      if (auditObj?.audit_report) {
        counters.lastReport = String(auditObj.audit_report).trim();
      }
    };

    try {
      const outParts = [];
      const mergedRemovedPhrases = new Set();
      const mergedEditedPatterns = new Set();
      const counters = { splits: 0, analogies: 0, lastReport: '' };
      let usedPass2Count = 0;

      for (let i = 0; i < chunks.length; i++) {
        const sys = renderWriterPrompt(paths.projectDir, 'W7_humanize', {
          style_guide: styleSpec.guide,
          style_key: styleSpec.id,
          skill_id: skillGuide.id,
          skill_name: skillGuide.label,
          skill_rules: skillGuide.rulesText || '（使用当前精简口播规则）',
          intensity_guide: intensitySpec.guide,
          custom_instruction: customBlock,
          chunk_index: i + 1,
          chunk_total: chunks.length,
        });
        const chunkUser = [
          `【当前驱动 Skill】：${skillGuide.label}`,
          `【修改强度】：${intensitySpec.short_label}`,
          `【风格定位】：${styleSpec.short_label}`,
          customBlock,
          '',
          `请编辑以下第 ${i + 1}/${chunks.length} 部分文案（仅输出改写后的纯口播正文与末尾 <<<AUDIT>>> 行，严禁回显输入标记或过程标签）：`,
          '<<<SCRIPT_CONTENT>>>',
          chunks[i],
          '<<<END_SCRIPT_CONTENT>>>',
        ].filter(Boolean).join('\n');

        const aiText = await callOpenRouterText(sys, chunkUser, {
          model: projectModel,
          apiKey: projectApiKey,
          baseUrl: projectBaseUrl,
          maxTokens: 6000,
        });
        const parsed = parseChunkOutput(aiText);
        if (!parsed.text || parsed.text.length < 10) {
          const detailErr = globalThis.__lastWriterLlmError
            ? `大模型调用失败（${globalThis.__lastWriterLlmError}）`
            : `第 ${i + 1}/${chunks.length} 段未能返回有效修复文本`;
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ ok: false, error: detailErr, rawAi: aiText }));
        }
        if (chunks[i].length > 100 && parsed.text.length > chunks[i].length * 1.65) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ ok: false, error: `第 ${i + 1} 段返回文本异常膨胀 (${chunks[i].length} -> ${parsed.text.length} 字)，已拦截防止破坏原文！` }));
        }

        let finalChunkText = parsed.text;
        collectAudit(parsed.audit, mergedRemovedPhrases, mergedEditedPatterns, counters);

        if (Boolean(twoPass)) {
          const pass2Prompts = buildTwoPassAuditPrompts({
            skillName: skillGuide.label,
            styleGuide: styleSpec.guide,
            intensityGuide: intensitySpec.guide,
            originalChunk: chunks[i],
            pass1Text: parsed.text,
            customInstruction: trimmedCustom,
          });
          const aiText2 = await callOpenRouterText(pass2Prompts.sys, pass2Prompts.user, {
            model: projectModel,
            apiKey: projectApiKey,
            baseUrl: projectBaseUrl,
            maxTokens: 6000,
          });
          const parsed2 = parseChunkOutput(aiText2);
          const pass2Valid = parsed2.text
            && parsed2.text.length >= 10
            && !(chunks[i].length > 100 && parsed2.text.length > chunks[i].length * 1.65);
          if (pass2Valid) {
            finalChunkText = parsed2.text;
            usedPass2Count += 1;
            collectAudit(parsed2.audit, mergedRemovedPhrases, mergedEditedPatterns, counters);
          }
        }

        outParts.push(finalChunkText);
      }

      const humanizedText = outParts.join('\n\n');
      const deltaChars = humanizedText.length - content.length;
      const pct = Math.round((Math.abs(deltaChars) / Math.max(1, content.length)) * 100);
      const compressionRate = deltaChars < 0 ? `精简 ${pct}%` : deltaChars > 0 ? `微调 +${pct}%` : '0%';
      const effectivePasses = usedPass2Count > 0 ? 2 : 1;

      const stats = {
        original_chars: content.length,
        humanized_chars: humanizedText.length,
        delta_chars: deltaChars,
        compression_rate: compressionRate,
        removed_ai_phrases: Array.from(mergedRemovedPhrases),
        edited_patterns: Array.from(mergedEditedPatterns),
        split_long_sentences_count: counters.splits,
        humorous_analogies_count: counters.analogies,
        passes: effectivePasses,
        skill_id: skillGuide.id,
        skill_name: skillGuide.label,
        skill_source_repo: skillGuide.source_repo,
        style_id: styleSpec.id,
        style_label: styleSpec.short_label,
        intensity_id: intensitySpec.id,
        intensity_label: intensitySpec.short_label,
      };
      const meta = {
        skill_id: skillGuide.id,
        skill_name: skillGuide.label,
        skill_source_repo: skillGuide.source_repo,
        style: styleSpec.id,
        intensity: intensitySpec.id,
        two_pass: Boolean(twoPass),
        passes: effectivePasses,
      };
      const audit_report = counters.lastReport
        || `已完成全篇 ${chunks.length} 个区块编辑（${skillGuide.short_label} · ${intensitySpec.short_label} · ${styleSpec.short_label} · ${effectivePasses}轮）。`;

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(
        JSON.stringify({
          ok: true,
          result: {
            humanized_text: humanizedText,
            stats,
            meta,
            audit_report,
          },
        })
      );
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: '文案修复请求失败: ' + err.message }));
    }
  }

  // 0.14 总编审稿与定向改稿台：历史快照列表 / 还原 / 方案规划 / 按章执行 / 采纳保存
  if (req.method === 'GET' && pathname === '/api/writer/revision/snapshots') {
    const snapshots = listScriptSnapshots(queryProject);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, snapshots }));
  }

  if (req.method === 'POST' && pathname === '/api/writer/revision/restore') {
    const body = await readBody(req);
    const result = restoreScriptSnapshot(queryProject, body.snapshotId);
    res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(result));
  }

  if (req.method === 'POST' && pathname === '/api/writer/revision/plan') {
    const body = await readBody(req);
    if (!body.instruction || !String(body.instruction).trim()) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: '请先输入你的审稿或改稿意见' }));
    }
    const result = await planEditorialRevision({
      projectId: queryProject,
      instruction: body.instruction,
      scope: body.scope || 'full',
      selectedSegIds: Array.isArray(body.selectedSegIds) ? body.selectedSegIds : [],
      useWebSearch: body.useWebSearch !== false,
      currentContent: body.currentContent || '',
      modelOptions: {
        model: body.model,
        apiKey: body.apiKey,
        baseUrl: body.baseUrl,
      },
    });
    res.writeHead(result.ok ? 200 : 500, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(result));
  }

  if (req.method === 'POST' && pathname === '/api/writer/revision/execute') {
    const body = await readBody(req);
    const result = await executeEditorialRevision({
      projectId: queryProject,
      instruction: body.instruction,
      plan: body.plan,
      researchedFacts: Array.isArray(body.researchedFacts) ? body.researchedFacts : [],
      currentContent: body.currentContent || '',
      modelOptions: {
        model: body.model,
        apiKey: body.apiKey,
        baseUrl: body.baseUrl,
      },
    });
    const status = result.ok
      ? 200
      : (result.error?.includes('为空') || result.error?.includes('未找到') || result.error?.includes('保持不动') ? 400 : 500);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(result));
  }

  if (req.method === 'POST' && pathname === '/api/writer/revision/apply') {
    const body = await readBody(req);
    const result = applyEditorialRevision({
      projectId: queryProject,
      revisedFinalScript: body.revisedFinalScript,
      instruction: body.instruction || '',
      researchedFacts: Array.isArray(body.researchedFacts) ? body.researchedFacts : [],
      saveNewEvidenceCards: Boolean(body.saveNewEvidenceCards),
    });
    res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(result));
  }

  return false;
}
