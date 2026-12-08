// writer-autopilot.js — 确认式自动流水线（Human-in-the-loop Guided Autopilot，步骤 1→5 串行编排）

const writerAutopilotState = {
  active: false,
  mode: 'confirm',
  running: false,
  paused: false,
  pauseRequested: false,
  pendingStage: null,
  pendingChapterIndex: 0,
  batchChapters: false,
  projectId: '',
  runId: 0,
};

function apEsc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isAutopilotRunValid(runId, projectId) {
  return writerAutopilotState.runId === runId && activeProjectId === projectId;
}

function closeWriterAutopilotModal() {
  const modal = document.getElementById('writerAutopilotModal');
  if (modal) modal.classList.add('hidden');
}

function updateWriterAutopilotBanner() {
  const banner = document.getElementById('wAutopilotBanner');
  if (!banner) return;
  const iconEl = document.getElementById('wAutopilotBannerIcon');
  const textEl = document.getElementById('wAutopilotBannerText');
  const resumeBtn = document.getElementById('btnAutopilotResume');
  const pauseBtn = document.getElementById('btnAutopilotPause');
  const startBtn = document.getElementById('btnStartWriterAutopilot');

  if (startBtn) startBtn.disabled = Boolean(writerAutopilotState.running);

  if (!writerAutopilotState.active) {
    banner.classList.add('hidden');
    return;
  }

  banner.classList.remove('hidden');
  if (resumeBtn) resumeBtn.classList.toggle('hidden', !writerAutopilotState.paused);
  if (pauseBtn) pauseBtn.classList.toggle('hidden', !writerAutopilotState.running || writerAutopilotState.pauseRequested);

  const stageLabels = {
    step1: '阶段 1 · 立项 Brief',
    step2: '阶段 2 · 证据卡提取与核验',
    step3: '阶段 3 · 完整大纲策划',
    step4_chapter: `阶段 4 · 第 ${(writerAutopilotState.pendingChapterIndex || 0) + 1} 章撰写`,
    step4_all: '阶段 4 · 全部章节撰写',
    step5: '阶段 5 · 全文统稿与定稿',
  };
  const label = stageLabels[writerAutopilotState.pendingStage] || '文案流水线';

  if (writerAutopilotState.paused) {
    if (iconEl) iconEl.textContent = '⏸️';
    if (textEl) textEl.textContent = `已暂停于【${label}】——修改满意后点击右侧「保存并继续下一步」`;
  } else if (writerAutopilotState.pauseRequested) {
    if (iconEl) iconEl.textContent = '⏳';
    if (textEl) textEl.textContent = `正在执行【${label}】，本步完成后将自动暂停供你修改...`;
  } else if (writerAutopilotState.running) {
    if (iconEl) iconEl.textContent = '🚀';
    if (textEl) textEl.textContent = `引导式流水线运行中：正在执行【${label}】...`;
  } else {
    if (iconEl) iconEl.textContent = '🧭';
    if (textEl) textEl.textContent = `引导式流水线等待确认：【${label}】`;
  }
}

function resetWriterAutopilot(reason = 'reset') {
  writerAutopilotState.runId += 1;
  writerAutopilotState.active = false;
  writerAutopilotState.running = false;
  writerAutopilotState.paused = false;
  writerAutopilotState.pauseRequested = false;
  writerAutopilotState.pendingStage = null;
  writerAutopilotState.pendingChapterIndex = 0;
  writerAutopilotState.batchChapters = false;
  writerAutopilotState.projectId = reason === 'switch_project' ? '' : activeProjectId;
  closeWriterAutopilotModal();
  updateWriterAutopilotBanner();
}

function stopWriterAutopilot() {
  resetWriterAutopilot('user_stop');
  showToast('⏹️ 已退出引导式流水线，当前已生成内容均已保留。');
}

function requestPauseWriterAutopilot() {
  if (!writerAutopilotState.running) return;
  writerAutopilotState.pauseRequested = true;
  updateWriterAutopilotBanner();
  showToast('⏸️ 已标记：当前步骤完成后将暂停供你修改。');
}

function getChapterDraftByNumber(chapterNo) {
  const chapters = Array.isArray(writerData?.chapters) ? writerData.chapters : [];
  return chapters.find((c) => Number(c?.chapter_number) === Number(chapterNo));
}

function isChapterDrafted(outlineChapter, index) {
  const chNo = Number(outlineChapter?.chapter_number || index + 1);
  const draft = getChapterDraftByNumber(chNo);
  const text = String(
    draft?.full_chapter_narration ||
    draft?.narration_text ||
    Object.values(draft?.sections || {}).filter(Boolean).join('')
  ).trim();
  return text.length > 0;
}

function findFirstUnwrittenChapterIndex() {
  const outlineChapters = Array.isArray(writerData?.outline?.chapters) ? writerData.outline.chapters : [];
  for (let i = 0; i < outlineChapters.length; i++) {
    if (!isChapterDrafted(outlineChapters[i], i)) return i;
  }
  return -1;
}

function detectWriterResumeStage() {
  const brief = writerData?.brief;
  const hasBrief = Boolean(
    brief &&
    String(brief.core_question || '').trim() &&
    String(brief.short_answer || '').trim() &&
    !brief._blank_draft
  );
  if (!hasBrief) return { stage: 'step1', chapterIndex: 0 };

  const cards = Array.isArray(writerData?.evidenceCards) ? writerData.evidenceCards : [];
  if (!cards.length) return { stage: 'step2', chapterIndex: 0 };

  const outlineChapters = Array.isArray(writerData?.outline?.chapters) ? writerData.outline.chapters : [];
  if (!outlineChapters.length) return { stage: 'step3', chapterIndex: 0 };

  const firstUnwritten = findFirstUnwrittenChapterIndex();
  if (firstUnwritten >= 0) return { stage: 'step4', chapterIndex: firstUnwritten };

  return { stage: 'step5', chapterIndex: 0 };
}

function getApprovedEvidenceStats() {
  const cards = Array.isArray(writerData?.evidenceCards) ? writerData.evidenceCards : [];
  const pendingCount = cards.filter((c) => c?.claim_type === 'unverified_fact').length;
  return {
    totalCount: cards.length,
    approvedCount: cards.length - pendingCount,
    pendingCount,
  };
}

async function startWriterAutopilot() {
  const titleEl = document.getElementById('wInputTitle');
  const title = titleEl ? titleEl.value.trim() : '';
  if (!title) {
    const msg = '请先输入视频题目，再启动一键引导生成！';
    setWriterStepStatus(1, msg, 'error');
    showToast('⚠️ ' + msg);
    if (titleEl) titleEl.focus();
    return;
  }

  const modeSelect = document.getElementById('wAutopilotModeSelect');
  const mode = modeSelect?.value === 'auto' ? 'auto' : 'confirm';
  const resumeTarget = detectWriterResumeStage();

  writerAutopilotState.runId += 1;
  writerAutopilotState.active = true;
  writerAutopilotState.mode = mode;
  writerAutopilotState.running = false;
  writerAutopilotState.paused = false;
  writerAutopilotState.pauseRequested = false;
  writerAutopilotState.batchChapters = mode === 'auto';
  writerAutopilotState.projectId = activeProjectId;
  writerAutopilotState.pendingStage = resumeTarget.stage === 'step4' ? 'step4_chapter' : resumeTarget.stage;
  writerAutopilotState.pendingChapterIndex = resumeTarget.chapterIndex || 0;

  updateWriterAutopilotBanner();
  await runAutopilotStage(resumeTarget.stage, {
    chapterIndex: resumeTarget.chapterIndex || 0,
    batchChapters: mode === 'auto',
  });
}

async function startBatchWriteRemainingChapters() {
  const outlineChapters = Array.isArray(writerData?.outline?.chapters) ? writerData.outline.chapters : [];
  if (!outlineChapters.length) {
    const msg = '请先在阶段 3 生成大纲后再连写章节！';
    setWriterStepStatus(4, msg, 'error');
    showToast('⚠️ ' + msg);
    return;
  }

  let startIdx = findFirstUnwrittenChapterIndex();
  if (startIdx < 0) {
    if (!window.confirm('全部章节已有初稿，是否从当前选中章节开始重新连写？')) return;
    startIdx = Math.max(0, currentChapterIndex || 0);
  }

  writerAutopilotState.runId += 1;
  writerAutopilotState.active = true;
  writerAutopilotState.mode = document.getElementById('wAutopilotModeSelect')?.value === 'auto' ? 'auto' : 'confirm';
  writerAutopilotState.paused = false;
  writerAutopilotState.pauseRequested = false;
  writerAutopilotState.batchChapters = true;
  writerAutopilotState.projectId = activeProjectId;

  await runAutopilotStage('step4', {
    chapterIndex: startIdx,
    batchChapters: true,
    forceRewriteFromIndex: startIdx,
  });
}

async function runAutopilotStage(stage, opts = {}) {
  const runId = writerAutopilotState.runId;
  const projectId = activeProjectId;
  writerAutopilotState.active = true;
  writerAutopilotState.running = true;
  writerAutopilotState.paused = false;
  writerAutopilotState.projectId = projectId;
  closeWriterAutopilotModal();

  if (stage === 'step1') {
    writerAutopilotState.pendingStage = 'step1';
    setWriterStep(1);
    updateWriterAutopilotBanner();
    const res = await aiGenerateBrief({ silentModal: true });
    if (!isAutopilotRunValid(runId, projectId)) return;
    writerAutopilotState.running = false;
    if (!res?.ok) {
      openAutopilotErrorModal('step1', res?.error || '生成 Brief 失败');
      return;
    }
    if (writerAutopilotState.mode === 'auto' && !writerAutopilotState.pauseRequested) {
      await runAutopilotStage('step2');
      return;
    }
    writerAutopilotState.pauseRequested = false;
    updateWriterAutopilotBanner();
    openWriterStepReviewModal('step1', res);
    return;
  }

  if (stage === 'step2') {
    writerAutopilotState.pendingStage = 'step2';
    setWriterStep(2);
    updateWriterAutopilotBanner();
    const res = await aiExtractEvidence({ silentModal: true, awaitVerify: true });
    if (!isAutopilotRunValid(runId, projectId)) return;
    writerAutopilotState.running = false;
    if (!res?.ok) {
      openAutopilotErrorModal('step2', res?.error || '提取证据卡失败');
      return;
    }
    const stats = getApprovedEvidenceStats();
    if (writerAutopilotState.mode === 'auto' && !writerAutopilotState.pauseRequested && stats.approvedCount > 0) {
      await runAutopilotStage('step3');
      return;
    }
    writerAutopilotState.pauseRequested = false;
    updateWriterAutopilotBanner();
    openWriterStepReviewModal('step2', res);
    return;
  }

  if (stage === 'step3') {
    const stats = getApprovedEvidenceStats();
    if (stats.approvedCount === 0) {
      writerAutopilotState.running = false;
      openWriterStepReviewModal('step2', {
        ok: true,
        evidenceCards: writerData?.evidenceCards || [],
        approvedCount: 0,
        pendingEvidenceCount: stats.pendingCount,
      });
      return;
    }
    writerAutopilotState.pendingStage = 'step3';
    setWriterStep(3);
    updateWriterAutopilotBanner();
    const res = await aiBuildOutline({ silentModal: true });
    if (!isAutopilotRunValid(runId, projectId)) return;
    writerAutopilotState.running = false;
    if (!res?.ok) {
      openAutopilotErrorModal('step3', res?.error || '生成大纲失败');
      return;
    }
    if (writerAutopilotState.mode === 'auto' && !writerAutopilotState.pauseRequested) {
      await runAutopilotStage('step4', { chapterIndex: 0, batchChapters: true });
      return;
    }
    writerAutopilotState.pauseRequested = false;
    updateWriterAutopilotBanner();
    openWriterStepReviewModal('step3', res);
    return;
  }

  if (stage === 'step4') {
    const outline = writerData?.outline;
    const outlineChapters = Array.isArray(outline?.chapters) ? outline.chapters : [];
    if (!outlineChapters.length) {
      writerAutopilotState.running = false;
      openAutopilotErrorModal('step3', '当前还没有大纲，请先完成阶段 3 大纲策划。');
      return;
    }
    if (outline.approval_status !== 'approved') {
      outline.approval_status = 'approved';
      void saveWriterProjectDataAsync('outline', outline);
    }
    setWriterStep(4);

    const startIdx = Math.max(0, Math.min(outlineChapters.length - 1, Number(opts.chapterIndex ?? currentChapterIndex) || 0));
    const batchMode = Boolean(opts.batchChapters);
    writerAutopilotState.batchChapters = batchMode;

    if (!batchMode) {
      writerAutopilotState.pendingStage = 'step4_chapter';
      writerAutopilotState.pendingChapterIndex = startIdx;
      currentChapterIndex = startIdx;
      renderChapterTabs();
      renderCurrentChapterEditor();
      updateWriterAutopilotBanner();

      const res = await aiWriteCurrentChapter({ silentModal: true });
      if (!isAutopilotRunValid(runId, projectId)) return;
      writerAutopilotState.running = false;
      if (!res?.ok) {
        openAutopilotErrorModal('step4_chapter', res?.error || '章节撰写失败', startIdx);
        return;
      }
      writerAutopilotState.pauseRequested = false;
      updateWriterAutopilotBanner();
      openWriterStepReviewModal('step4_chapter', res);
      return;
    }

    // 严格按 1→2→...→N 串行撰写（每章依赖上一章末尾过渡句上下文）
    let writtenCount = 0;
    let lastChapterResult = null;
    for (let idx = startIdx; idx < outlineChapters.length; idx++) {
      if (!isAutopilotRunValid(runId, projectId)) return;
      const shouldForce = opts.forceRewriteFromIndex !== undefined && idx >= opts.forceRewriteFromIndex;
      if (!shouldForce && isChapterDrafted(outlineChapters[idx], idx)) {
        continue;
      }
      writerAutopilotState.pendingStage = 'step4_chapter';
      writerAutopilotState.pendingChapterIndex = idx;
      currentChapterIndex = idx;
      renderChapterTabs();
      renderCurrentChapterEditor();
      updateWriterAutopilotBanner();

      const res = await aiWriteCurrentChapter({ silentModal: true });
      if (!isAutopilotRunValid(runId, projectId)) return;
      if (!res?.ok) {
        writerAutopilotState.running = false;
        openAutopilotErrorModal('step4_chapter', res?.error || `第 ${idx + 1} 章撰写失败`, idx);
        return;
      }
      writtenCount += 1;
      lastChapterResult = res;

      if (writerAutopilotState.pauseRequested && idx < outlineChapters.length - 1) {
        writerAutopilotState.running = false;
        writerAutopilotState.pauseRequested = false;
        updateWriterAutopilotBanner();
        openWriterStepReviewModal('step4_chapter', res);
        return;
      }
    }

    writerAutopilotState.running = false;
    writerAutopilotState.pendingStage = 'step4_all';
    if (writerAutopilotState.mode === 'auto' && !writerAutopilotState.pauseRequested) {
      await runAutopilotStage('step5');
      return;
    }
    writerAutopilotState.pauseRequested = false;
    updateWriterAutopilotBanner();
    openWriterStepReviewModal('step4_all', {
      ok: true,
      writtenCount,
      totalChapters: outlineChapters.length,
      lastChapter: lastChapterResult?.chapter || null,
    });
    return;
  }

  if (stage === 'step5') {
    writerAutopilotState.pendingStage = 'step5';
    setWriterStep(5);
    updateWriterAutopilotBanner();
    const res = await aiFinalizeFullScript({ silentModal: true, skipOverwriteConfirm: true });
    if (!isAutopilotRunValid(runId, projectId)) return;
    writerAutopilotState.running = false;
    writerAutopilotState.pauseRequested = false;
    if (!res?.ok) {
      openAutopilotErrorModal('step5', res?.error || '全文统稿失败');
      return;
    }
    updateWriterAutopilotBanner();
    openWriterStepReviewModal('step5', res);
  }
}

function pauseWriterAutopilotForEdit(stage, chapterIndex = 0) {
  closeWriterAutopilotModal();
  if (!writerAutopilotState.active) {
    writerAutopilotState.active = true;
    writerAutopilotState.projectId = activeProjectId;
  }
  writerAutopilotState.running = false;
  writerAutopilotState.paused = true;
  writerAutopilotState.pauseRequested = false;
  writerAutopilotState.pendingStage = stage;
  writerAutopilotState.pendingChapterIndex = chapterIndex;
  updateWriterAutopilotBanner();
  showToast('✏️ 已暂停引导，修改完成后可点击顶部「▶️ 保存并继续下一步」。');
}

function handleAutopilotModalBackdrop() {
  if (writerAutopilotState.active) {
    pauseWriterAutopilotForEdit(
      writerAutopilotState.pendingStage || 'step1',
      writerAutopilotState.pendingChapterIndex || 0
    );
  } else {
    closeWriterAutopilotModal();
  }
}

async function resumeWriterAutopilotFromPause() {
  const stage = writerAutopilotState.pendingStage;
  const chIdx = writerAutopilotState.pendingChapterIndex || 0;
  writerAutopilotState.paused = false;
  updateWriterAutopilotBanner();

  if (typeof saveCurrentWriterPart === 'function') {
    await saveCurrentWriterPart();
  }
  closeCompletionModal();

  if (stage === 'step1') {
    await runAutopilotStage('step2');
    return;
  }
  if (stage === 'step2') {
    await runAutopilotStage('step3');
    return;
  }
  if (stage === 'step3') {
    await runAutopilotStage('step4', { chapterIndex: 0, batchChapters: writerAutopilotState.batchChapters });
    return;
  }
  if (stage === 'step4_chapter') {
    const total = writerData?.outline?.chapters?.length || 0;
    const nextIdx = chIdx + 1;
    if (nextIdx < total) {
      await runAutopilotStage('step4', { chapterIndex: nextIdx, batchChapters: writerAutopilotState.batchChapters });
    } else {
      await runAutopilotStage('step5');
    }
    return;
  }
  if (stage === 'step4_all') {
    await runAutopilotStage('step5');
    return;
  }
  if (stage === 'step5') {
    if (pendingFinalizedScript) {
      await acceptFinalizedScript();
    }
    stopWriterAutopilot();
  }
}

function renderAutopilotModalButtons(buttons) {
  const actionsEl = document.getElementById('wAutopilotModalActions');
  if (!actionsEl) return;
  actionsEl.innerHTML = '';
  for (const cfg of buttons) {
    if (!cfg) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = cfg.label;
    btn.disabled = Boolean(cfg.disabled);
    const variantClasses = {
      primary: 'px-4 py-2 rounded-xl bg-ok-solid hover:bg-ok-hover disabled:opacity-50 disabled:cursor-not-allowed text-ink-inverse text-xs font-extrabold shadow transition cursor-pointer',
      secondary: 'px-3.5 py-2 rounded-xl bg-action hover:bg-action-hover disabled:opacity-50 disabled:cursor-not-allowed text-ink-inverse text-xs font-bold shadow transition cursor-pointer',
      neutral: 'px-3.5 py-2 rounded-xl bg-surface hover:bg-muted border border-line text-ink-secondary text-xs font-bold transition cursor-pointer',
      warn: 'px-3.5 py-2 rounded-xl bg-warn-soft hover:bg-warn-soft border border-warn-line text-warn text-xs font-bold transition cursor-pointer',
    };
    btn.className = variantClasses[cfg.variant || 'neutral'] || variantClasses.neutral;
    btn.onclick = cfg.onClick;
    actionsEl.appendChild(btn);
  }
  const firstEnabled = actionsEl.querySelector('button:not([disabled])');
  if (firstEnabled) setTimeout(() => firstEnabled.focus(), 20);
}

function openAutopilotErrorModal(stage, errorMsg, chapterIndex = 0) {
  const modal = document.getElementById('writerAutopilotModal');
  if (!modal) {
    alert(errorMsg);
    return;
  }
  writerAutopilotState.pendingStage = stage;
  writerAutopilotState.pendingChapterIndex = chapterIndex;
  updateWriterAutopilotBanner();

  document.getElementById('wAutopilotModalBadge').textContent = '⚠️ 执行中断';
  document.getElementById('wAutopilotModalTitle').textContent = '当前步骤未能完成';
  document.getElementById('wAutopilotModalSubtitle').textContent = '已生成和保存的前置步骤不会丢失，你可以重试或暂留修改。';
  const warnEl = document.getElementById('wAutopilotModalWarn');
  warnEl.textContent = errorMsg;
  warnEl.classList.remove('hidden');
  document.getElementById('wAutopilotModalPreview').innerHTML =
    '<div class="p-3 rounded-xl bg-subtle border border-line text-ink-secondary">提示：若因模型超时或网络波动导致失败，点击「🔄 重试本步」即可接着继续。</div>';

  renderAutopilotModalButtons([
    {
      label: '✏️ 留在本步检查',
      variant: 'neutral',
      onClick: () => pauseWriterAutopilotForEdit(stage, chapterIndex),
    },
    {
      label: '🔄 重试本步',
      variant: 'primary',
      onClick: () => {
        const mappedStage = stage === 'step4_chapter' || stage === 'step4_all' ? 'step4' : stage;
        void runAutopilotStage(mappedStage, {
          chapterIndex,
          batchChapters: writerAutopilotState.batchChapters,
        });
      },
    },
  ]);
  modal.classList.remove('hidden');
}

function openWriterStepReviewModal(stage, payload = {}) {
  const modal = document.getElementById('writerAutopilotModal');
  if (!modal) return;

  const badgeEl = document.getElementById('wAutopilotModalBadge');
  const titleEl = document.getElementById('wAutopilotModalTitle');
  const subEl = document.getElementById('wAutopilotModalSubtitle');
  const warnEl = document.getElementById('wAutopilotModalWarn');
  const previewEl = document.getElementById('wAutopilotModalPreview');

  writerAutopilotState.pendingStage = stage;
  if (stage === 'step4_chapter') {
    writerAutopilotState.pendingChapterIndex = Number(payload.chapterIndex ?? currentChapterIndex) || 0;
  }

  const warnMessages = [];
  if (Array.isArray(payload.failedUrls) && payload.failedUrls.length) {
    warnMessages.push(`有 ${payload.failedUrls.length} 条补充链接因付费墙或反爬未能自动抓到全文：${payload.failedUrls.map((f) => f.url).join('、')}`);
  }

  if (stage === 'step1') {
    const brief = payload.brief || writerData?.brief || {};
    badgeEl.textContent = '阶段 1 / 5 已完成';
    titleEl.textContent = '📋 Brief 立项与核心问题已生成';
    subEl.textContent = '确认无误后点「OK」将自动进入阶段 2 提取并核验证据卡。';
    const drivers = brief?.causal_pillars?.internal_drivers || [];
    const conditions = brief?.causal_pillars?.external_conditions_and_boundaries || [];
    previewEl.innerHTML = `
      <div class="p-3 rounded-xl bg-subtle border border-line space-y-2">
        <div><span class="font-bold text-ink-secondary">🎯 核心设问：</span><span>${apEsc(brief.core_question || '未填写')}</span></div>
        <div><span class="font-bold text-ink-secondary">⚡ 开篇简短答案：</span><span>${apEsc(brief.short_answer || '未填写')}</span></div>
        <div class="text-ink-muted">📐 规划篇幅：${apEsc(brief.target_duration_minutes || 5)} 分钟 · ${apEsc(brief.planned_chapter_count || 3)} 章</div>
      </div>
      ${drivers.length || conditions.length ? `
        <div class="p-3 rounded-xl bg-subtle border border-line space-y-1.5">
          <div class="font-bold text-ink-secondary">🧭 因果支柱预览</div>
          ${drivers.slice(0, 3).map((d) => `<div class="text-ink-muted">• ${apEsc(d)}</div>`).join('')}
          ${conditions.slice(0, 2).map((c) => `<div class="text-ink-muted">• ${apEsc(c)}</div>`).join('')}
        </div>
      ` : ''}
    `;
    renderAutopilotModalButtons([
      { label: '🔄 重新生成 Brief', variant: 'warn', onClick: () => { void runAutopilotStage('step1'); } },
      { label: '✏️ 我要修改', variant: 'neutral', onClick: () => pauseWriterAutopilotForEdit('step1') },
      { label: '✅ OK，进入阶段 2 提取证据卡', variant: 'primary', onClick: () => { void runAutopilotStage('step2'); } },
    ]);
  } else if (stage === 'step2') {
    const stats = getApprovedEvidenceStats();
    const cards = Array.isArray(payload.evidenceCards) ? payload.evidenceCards : (writerData?.evidenceCards || []);
    badgeEl.textContent = '阶段 2 / 5 已完成';
    titleEl.textContent = '🃏 原子化证据卡已提取并核验';
    subEl.textContent = `共 ${stats.totalCount} 张证据卡：可用 ${stats.approvedCount} 张，待人工复核 ${stats.pendingCount} 张。`;
    if (stats.approvedCount === 0) {
      warnMessages.push('当前没有通过自动核验的可用证据卡，无法直接生成大纲。请点击「我去核对卡片」人工复核或补充资料。');
    } else if (stats.pendingCount > 0) {
      warnMessages.push(`其中 ${stats.pendingCount} 张待人工复核卡片不会作为已核实事实进入大纲，你也可以稍后单独复核。`);
    }
    previewEl.innerHTML = cards.slice(0, 8).map((card) => {
      const isPending = card?.claim_type === 'unverified_fact';
      const pill = isPending
        ? '<span class="px-1.5 py-0.5 rounded bg-warn-soft text-warn text-[10px] font-bold">待复核</span>'
        : '<span class="px-1.5 py-0.5 rounded bg-ok-soft text-ok text-[10px] font-bold">已核验</span>';
      return `
        <div class="p-2.5 rounded-xl bg-subtle border border-line flex items-start justify-between gap-2">
          <div class="min-w-0 space-y-0.5">
            <div class="font-bold text-ink">${apEsc(card.evidence_id || '')} ${pill}</div>
            <div class="text-ink-secondary">${apEsc(card.evidence_summary || '')}</div>
          </div>
        </div>
      `;
    }).join('') + (cards.length > 8 ? `<div class="text-center text-ink-muted">...其余 ${cards.length - 8} 张请在列表查看</div>` : '');

    renderAutopilotModalButtons([
      { label: '🔄 重新提取', variant: 'warn', onClick: () => { void runAutopilotStage('step2'); } },
      { label: stats.approvedCount === 0 ? '✏️ 我去核对卡片' : '✏️ 我要修改', variant: 'neutral', onClick: () => pauseWriterAutopilotForEdit('step2') },
      {
        label: '✅ OK，进入阶段 3 生成大纲',
        variant: 'primary',
        disabled: stats.approvedCount === 0,
        onClick: () => { void runAutopilotStage('step3'); },
      },
    ]);
  } else if (stage === 'step3') {
    const outline = payload.outline || writerData?.outline || {};
    const chapters = Array.isArray(outline.chapters) ? outline.chapters : [];
    badgeEl.textContent = '阶段 3 / 5 已完成';
    titleEl.textContent = `🗂️ ${chapters.length} 章结构化大纲已生成`;
    subEl.textContent = '你可以逐章点 OK，也可以直接让系统按顺序连写全部章节。';
    previewEl.innerHTML = `
      <div class="p-3 rounded-xl bg-subtle border border-line space-y-1">
        <div class="font-bold text-ink-secondary">🎣 开篇钩子</div>
        <div>${apEsc(outline?.opening_hook?.opening_question || '')}</div>
      </div>
      ${chapters.map((ch, idx) => `
        <div class="p-2.5 rounded-xl bg-subtle border border-line space-y-0.5">
          <div class="font-bold text-ink">第 ${apEsc(ch.chapter_number || idx + 1)} 章：${apEsc(ch.chapter_title || '')}</div>
          <div class="text-ink-muted">${apEsc(ch.direct_reason_to_title || ch.sub_question || '')}</div>
        </div>
      `).join('')}
    `;
    renderAutopilotModalButtons([
      { label: '🔄 重新生成大纲', variant: 'warn', onClick: () => { void runAutopilotStage('step3'); } },
      { label: '✏️ 修改大纲', variant: 'neutral', onClick: () => pauseWriterAutopilotForEdit('step3') },
      { label: '✍️ OK，先写第 1 章', variant: 'secondary', onClick: () => { void runAutopilotStage('step4', { chapterIndex: 0, batchChapters: false }); } },
      { label: `⚡ OK，连写全部 ${chapters.length} 章`, variant: 'primary', onClick: () => { void runAutopilotStage('step4', { chapterIndex: 0, batchChapters: true }); } },
    ]);
  } else if (stage === 'step4_chapter') {
    const ch = payload.chapter || {};
    const chIdx = Number(payload.chapterIndex ?? currentChapterIndex) || 0;
    const chapters = writerData?.outline?.chapters || [];
    const total = chapters.length || 1;
    const chNo = ch.chapter_number || chIdx + 1;
    const hasNext = chIdx + 1 < total;
    const excerpt = String(ch.full_chapter_narration || '').trim();
    badgeEl.textContent = `阶段 4 / 5 · 第 ${chNo}/${total} 章完成`;
    titleEl.textContent = `✍️ 第 ${chNo} 章《${ch.chapter_title || ''}》已写完`;
    subEl.textContent = `本章共 ${ch.word_count || excerpt.length} 字，已自动保存至本地。`;
    previewEl.innerHTML = `
      <div class="p-3 rounded-xl bg-subtle border border-line whitespace-pre-wrap text-ink-secondary">${apEsc(excerpt.slice(0, 650))}${excerpt.length > 650 ? '\n...(后略，可在编辑区查看全文)' : ''}</div>
    `;
    const btns = [
      { label: '🔄 重写本章', variant: 'warn', onClick: () => { void runAutopilotStage('step4', { chapterIndex: chIdx, batchChapters: false }); } },
      { label: '✏️ 修改本章', variant: 'neutral', onClick: () => pauseWriterAutopilotForEdit('step4_chapter', chIdx) },
    ];
    if (hasNext) {
      btns.push({ label: `✍️ OK，写第 ${chIdx + 2} 章`, variant: 'secondary', onClick: () => { void runAutopilotStage('step4', { chapterIndex: chIdx + 1, batchChapters: false }); } });
      btns.push({ label: `⚡ 连写剩余 ${total - chIdx - 1} 章`, variant: 'primary', onClick: () => { void runAutopilotStage('step4', { chapterIndex: chIdx + 1, batchChapters: true }); } });
    } else {
      btns.push({ label: '✅ OK，进入阶段 5 全文统稿', variant: 'primary', onClick: () => { void runAutopilotStage('step5'); } });
    }
    renderAutopilotModalButtons(btns);
  } else if (stage === 'step4_all') {
    const total = payload.totalChapters || writerData?.outline?.chapters?.length || 0;
    const totalWords = (writerData?.chapters || []).reduce((acc, c) => acc + (Number(c?.word_count) || 0), 0);
    badgeEl.textContent = '阶段 4 / 5 全部完成';
    titleEl.textContent = `🎉 全部 ${total} 个正文章节撰写完成`;
    subEl.textContent = `正文累计约 ${totalWords} 字，已按大纲顺序逐章保存。`;
    previewEl.innerHTML = (writerData?.outline?.chapters || []).map((ch, idx) => {
      const draft = getChapterDraftByNumber(ch.chapter_number || idx + 1);
      return `
        <div class="p-2.5 rounded-xl bg-subtle border border-line flex items-center justify-between gap-2">
          <span class="font-bold text-ink truncate">第 ${apEsc(ch.chapter_number || idx + 1)} 章：${apEsc(ch.chapter_title || '')}</span>
          <span class="text-ok font-mono shrink-0">${apEsc(draft?.word_count || 0)} 字</span>
        </div>
      `;
    }).join('');
    renderAutopilotModalButtons([
      { label: '✏️ 逐章检查修改', variant: 'neutral', onClick: () => pauseWriterAutopilotForEdit('step4_all', 0) },
      { label: '✅ OK，进入阶段 5 全文统稿', variant: 'primary', onClick: () => { void runAutopilotStage('step5'); } },
    ]);
  } else if (stage === 'step5') {
    const script = payload.finalScript || pendingFinalizedScript?.result || {};
    const fullText = typeof getFinalizedScriptText === 'function' ? getFinalizedScriptText(script) : '';
    const words = fullText.length || script.total_word_count || 0;
    const mins = (words / 240).toFixed(1);
    badgeEl.textContent = '阶段 5 / 5 统稿完成';
    titleEl.textContent = '🏁 AI 全文统稿结果已生成';
    subEl.textContent = `统稿全文约 ${words} 字（预计时长 ${mins} 分钟），确认后将正式写入定稿。`;
    if (payload.usedFallback) {
      warnMessages.push('本次模型未返回完整统稿，当前展示为合并后的章节稿，建议查看对比后再决定是否替换。');
    }
    previewEl.innerHTML = `
      <div class="p-3 rounded-xl bg-subtle border border-line space-y-1.5">
        <div class="font-bold text-ink-secondary">📖 开篇预览</div>
        <div class="text-ink-secondary">${apEsc((script?.script_segments?.opening || fullText).slice(0, 300))}</div>
      </div>
      ${script?.script_segments?.ending ? `
        <div class="p-3 rounded-xl bg-subtle border border-line space-y-1.5">
          <div class="font-bold text-ink-secondary">🎬 结尾收束预览</div>
          <div class="text-ink-secondary">${apEsc(script.script_segments.ending.slice(0, 300))}</div>
        </div>
      ` : ''}
    `;
    renderAutopilotModalButtons([
      { label: '🔄 重新统稿', variant: 'warn', onClick: () => { void runAutopilotStage('step5'); } },
      { label: '👀 查看左右对比差异', variant: 'neutral', onClick: () => pauseWriterAutopilotForEdit('step5') },
      {
        label: '✅ OK，确认替换并保存定稿',
        variant: 'primary',
        onClick: async () => {
          closeWriterAutopilotModal();
          if (pendingFinalizedScript) {
            await acceptFinalizedScript();
          }
          resetWriterAutopilot('completed');
        },
      },
    ]);
  }

  if (warnMessages.length) {
    warnEl.textContent = warnMessages.join(' ');
    warnEl.classList.remove('hidden');
  } else {
    warnEl.textContent = '';
    warnEl.classList.add('hidden');
  }

  modal.classList.remove('hidden');
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const modal = document.getElementById('writerAutopilotModal');
  if (modal && !modal.classList.contains('hidden')) {
    handleAutopilotModalBackdrop();
  }
});
