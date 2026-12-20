// writer-humanize.js — shared classic-script scope; loaded before studio initialization.
let selectedHumanizeSkill = 'humanizer_zh';
    let selectedHumanizeStyle = 'preserve_original';
    let selectedHumanizeIntensity = 'balanced';
    let selectedHumanizeTwoPass = false;
    let humanizeCatalogCache = null;
    let rawScriptBackupBeforeHumanize = '';
    let latestHumanizedText = '';
    let humanizeDiffMode = 'split';
    let pendingHumanizeMeta = null;

    const HUMANIZE_SKILL_LABELS = {
      humanizer_zh: 'Humanizer-zh',
      shuorenhua: '说人话',
      qu_ai_wei: 'qu-ai-wei',
      remove_ai_flavor: '句式壳清理',
      blader_humanizer: 'Humanizer原版',
      stop_slop: 'Stop-Slop',
      hybrid_video: '多Skill融合',
      classic_whyvideo: '经典原版',
    };

    const HUMANIZE_STYLE_LABELS = {
      preserve_original: '保留原声',
      documentary: '纪录片考证',
      deep_explainer: '硬核拆解',
      storyteller: '故事讲述',
      humorous: '幽默风趣',
      suspense: '悬疑反转',
      colloquial: '亲切大白话',
    };

    const HUMANIZE_INTENSITY_LABELS = {
      light: '轻度去痕',
      balanced: '标准去AI味',
      deep: '深度重构',
    };

    const HUMANIZE_SKILL_META = {
      humanizer_zh: {
        short_label: 'Humanizer-zh',
        source_repo: 'op7418/Humanizer-zh',
        source_url: 'https://github.com/op7418/Humanizer-zh',
        license: 'MIT',
        local_path: '.agents/skills/humanizer-zh/SKILL.md',
        description: '基于 blader/humanizer v3.0 汉化重构的 31 项中文 AI 痕迹检查点（A–F 组），强调克制保真、不乱编数据、不盲目套黑名单。',
      },
      shuorenhua: {
        short_label: '说人话',
        source_repo: 'MrGeDiao/shuorenhua',
        source_url: 'https://github.com/MrGeDiao/shuorenhua',
        license: 'MIT',
        local_path: '.agents/skills/shuorenhua/SKILL.md',
        description: '改掉稿子里的 AI 味并留下作者原本的口气，避免把有温度的中文润色成冷冰冰的标准公文或模板腔。',
      },
      qu_ai_wei: {
        short_label: 'qu-ai-wei',
        source_repo: 'LifelongLazyLearner/qu-ai-wei',
        source_url: 'https://github.com/LifelongLazyLearner/qu-ai-wei',
        license: 'MIT',
        local_path: '.agents/skills/qu-ai-wei/SKILL.md',
        description: '专注简体中文深度重写，包含信息账本核对、八大模式族与读者认知顺序重组，适合结构发僵或车轱辘话较多的文稿。',
      },
      remove_ai_flavor: {
        short_label: '句式壳清理',
        source_repo: 'meikis/remove-ai-flavor-writing-skill',
        source_url: 'https://github.com/meikis/remove-ai-flavor-writing-skill',
        license: 'MIT',
        local_path: '.agents/skills/remove-ai-flavor/SKILL.md',
        description: '轻量精准打击中文 AI 写作高频模板句式壳，如“不是A而是B”“先A再B”“本质上”及假互动结尾。',
      },
      blader_humanizer: {
        short_label: 'Humanizer原版',
        source_repo: 'blader/humanizer',
        source_url: 'https://github.com/blader/humanizer',
        license: 'MIT',
        local_path: '.agents/skills/humanizer/SKILL.md',
        description: 'GitHub 去 AI 味 Skill 鼻祖（基于 Wikipedia Signs of AI writing），按读者视角重写，直击铺垫、机械节奏与权威借壳。',
      },
      stop_slop: {
        short_label: 'Stop-Slop',
        source_repo: 'hardikpandya/stop-slop',
        source_url: 'https://github.com/hardikpandya/stop-slop',
        license: 'MIT',
        local_path: '.agents/skills/stop-slop/SKILL.md',
        description: '极简凌厉的去 AI 废话规则库（含 structures.md 与 phrases.md），专砍拐弯抹角的填充词和结构性装腔。',
      },
      hybrid_video: {
        short_label: '多Skill融合',
        source_repo: 'Humanizer-zh + qu-ai-wei + remove-ai-flavor',
        source_url: 'https://github.com/op7418/Humanizer-zh',
        license: 'MIT',
        local_path: '.agents/skills/humanizer-zh/SKILL.md',
        description: '融合 Humanizer-zh 31 条规则、qu-ai-wei 仲裁与结构重组、remove-ai-flavor 中文句式壳清单，专为长视频旁白优化。',
      },
      classic_whyvideo: {
        short_label: '经典原版',
        source_repo: 'WhyVideo 内置',
        source_url: '',
        license: '内置',
        local_path: '',
        description: '不附加外部 GitHub Skill 长规则，仅使用精简版 W7 口播改稿模板，响应最快、最节省 Token。',
      },
    };

    const HUMANIZE_SKILL_IDS = Object.keys(HUMANIZE_SKILL_META);
    const HUMANIZE_STYLE_BTN_MAP = {
      preserve_original: 'btnStylePreserveOriginal',
      documentary: 'btnStyleDocumentary',
      deep_explainer: 'btnStyleDeepExplainer',
      storyteller: 'btnStyleStoryteller',
      humorous: 'btnStyleHumor',
      suspense: 'btnStyleSuspense',
      colloquial: 'btnStyleColloquial',
    };
    const HUMANIZE_INTENSITY_IDS = ['light', 'balanced', 'deep'];

    function escHumanizeHtml(s) {
      return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function updateHumanizeVersionUI(meta, isPreview = false) {
      const badge = document.getElementById('wHumanizeVersionBadge');
      const btn = document.getElementById('btnExecuteHumanize');
      const acceptBtn = document.getElementById('btnAcceptHumanize');
      const skillName = meta?.skillId ? (HUMANIZE_SKILL_LABELS[meta.skillId] || meta.skillId) : '';
      const intensityName = meta?.intensity ? (HUMANIZE_INTENSITY_LABELS[meta.intensity] || meta.intensity) : '';
      const styleName = meta?.style ? (HUMANIZE_STYLE_LABELS[meta.style] || meta.style) : '';
      const ver = meta?.version || '';
      const tags = [skillName, intensityName, styleName].filter(Boolean).join(' · ');

      if (badge) {
        if (isPreview && meta) {
          badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-warn-soft text-warn border border-warn-line';
          badge.textContent = `⏳ 待确认替换 · ${ver}${tags ? ' · ' + tags : ''}`;
        } else if (meta && meta.version) {
          badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-ok-soft text-ok border border-ok-line';
          badge.textContent = `✅ 已修复 · ${ver}${tags ? ' · ' + tags : ''}${meta.humanized_at ? ' · ' + meta.humanized_at : ''}`;
        } else {
          badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-subtle text-ink-muted border border-line';
          badge.textContent = '📄 原稿未修复 (v1.0)';
        }
      }

      if (btn) {
        if (isPreview && meta) {
          btn.disabled = false;
          btn.className = 'px-4 py-2 text-xs font-black rounded-xl text-ink-inverse transition shadow-lg flex items-center gap-1.5 shrink-0 cursor-pointer bg-ok-solid hover:bg-ok-hover';
          btn.innerHTML = '<span>✅ 确认替换定稿文案</span>';
        } else if (meta && meta.version) {
          btn.disabled = false;
          btn.className = 'px-4 py-2 text-xs font-black rounded-xl text-ink-inverse transition shadow-lg flex items-center gap-1.5 shrink-0 cursor-pointer bg-action hover:bg-action-hover';
          btn.innerHTML = '<span>🪄 再次执行真人化修复</span>';
        } else {
          btn.disabled = false;
          btn.className = 'px-4 py-2 text-xs font-black rounded-xl text-ink-inverse transition shadow-lg flex items-center gap-1.5 shrink-0 cursor-pointer bg-action hover:bg-action-hover';
          btn.innerHTML = '<span>🪄 启动全篇 AI 真人化修复</span>';
        }
      }

      if (acceptBtn) {
        if (isPreview && meta) {
          acceptBtn.disabled = false;
          acceptBtn.className = 'px-3 py-1 rounded-lg bg-ok-solid hover:bg-ok-hover text-ink-inverse text-[11px] font-black shadow transition cursor-pointer';
          acceptBtn.textContent = '✅ 确认替换定稿文案';
        } else if (meta && meta.version) {
          acceptBtn.disabled = true;
          acceptBtn.className = 'px-3 py-1 rounded-lg bg-ok-soft border border-ok-line text-ok text-[11px] font-bold cursor-default';
          acceptBtn.textContent = '✅ 已修复';
        }
      }
    }

    function setStep5StageMode(mode = 'editor') {
      const editorStage = document.getElementById('wFinalScriptEditorStage');
      const humanizeStage = document.getElementById('wHumanizeAuditBox');
      const finalizeStage = document.getElementById('wFinalizeReview');
      if (editorStage) editorStage.classList.toggle('hidden', mode !== 'editor');
      if (humanizeStage) humanizeStage.classList.toggle('hidden', mode !== 'humanize_diff');
      if (finalizeStage) finalizeStage.classList.toggle('hidden', mode !== 'finalize_diff');
    }

    function setHumanizeDiffMode(mode) {
      humanizeDiffMode = mode;
      const btnU = document.getElementById('btnDiffUnified');
      const btnS = document.getElementById('btnDiffSplit');
      if (btnU && btnS) {
        btnU.className = mode === 'unified'
          ? 'px-2.5 py-0.5 rounded bg-action text-ink-inverse font-bold cursor-pointer'
          : 'px-2.5 py-0.5 rounded text-ink-muted hover:text-ink font-bold cursor-pointer';
        btnS.className = mode === 'split'
          ? 'px-2.5 py-0.5 rounded bg-action text-ink-inverse font-bold cursor-pointer'
          : 'px-2.5 py-0.5 rounded text-ink-muted hover:text-ink font-bold cursor-pointer';
      }
      renderHumanizeDiffView();
    }

    function tokenizeScriptForDiff(text) {
      const lines = String(text || '').split(/\n+/);
      const tokens = [];
      for (const line of lines) {
        const t = line.trim();
        if (!t || /^={10,}$/.test(t)) continue;
        if (t.startsWith('【') && t.endsWith('】')) {
          tokens.push(t);
          continue;
        }
        const sentences = t.split(/(?<=[。！？!?])\s*/).map((s) => s.trim()).filter(Boolean);
        for (const s of sentences) tokens.push(s);
      }
      return tokens;
    }

    function computeLineDiff(beforeArr, afterArr) {
      const n = beforeArr.length;
      const m = afterArr.length;
      // 长度适中时用标准 LCS；超长时先剥除公共前后缀，保证毫秒级响应
      let prefix = 0;
      while (prefix < n && prefix < m && beforeArr[prefix] === afterArr[prefix]) prefix++;
      let suffix = 0;
      while (suffix < (n - prefix) && suffix < (m - prefix) && beforeArr[n - 1 - suffix] === afterArr[m - 1 - suffix]) suffix++;

      const result = [];
      for (let i = 0; i < prefix; i++) {
        result.push({ type: 'same', text: beforeArr[i], oldLine: i + 1, newLine: i + 1 });
      }

      const aMid = beforeArr.slice(prefix, n - suffix);
      const bMid = afterArr.slice(prefix, m - suffix);
      const am = aMid.length;
      const bm = bMid.length;

      if (am * bm <= 200000) {
        const dp = Array.from({ length: am + 1 }, () => new Int32Array(bm + 1));
        for (let i = am - 1; i >= 0; i--) {
          for (let j = bm - 1; j >= 0; j--) {
            dp[i][j] = aMid[i] === bMid[j]
              ? dp[i + 1][j + 1] + 1
              : Math.max(dp[i + 1][j], dp[i][j + 1]);
          }
        }
        let i = 0, j = 0;
        while (i < am && j < bm) {
          if (aMid[i] === bMid[j]) {
            result.push({ type: 'same', text: aMid[i], oldLine: prefix + i + 1, newLine: prefix + j + 1 });
            i++; j++;
          } else if (dp[i + 1][j] >= dp[i][j + 1]) {
            result.push({ type: 'del', text: aMid[i], oldLine: prefix + i + 1 });
            i++;
          } else {
            result.push({ type: 'add', text: bMid[j], newLine: prefix + j + 1 });
            j++;
          }
        }
        while (i < am) { result.push({ type: 'del', text: aMid[i], oldLine: prefix + i + 1 }); i++; }
        while (j < bm) { result.push({ type: 'add', text: bMid[j], newLine: prefix + j + 1 }); j++; }
      } else {
        for (let i = 0; i < am; i++) result.push({ type: 'del', text: aMid[i], oldLine: prefix + i + 1 });
        for (let j = 0; j < bm; j++) result.push({ type: 'add', text: bMid[j], newLine: prefix + j + 1 });
      }

      for (let k = 0; k < suffix; k++) {
        const oi = n - suffix + k;
        const ni = m - suffix + k;
        result.push({ type: 'same', text: beforeArr[oi], oldLine: oi + 1, newLine: ni + 1 });
      }
      return result;
    }

    function renderHumanizeDiffView() {
      renderScriptDiff({ bodyId: 'wHumanizeDiffBody', addedId: 'wDiffAddedCount', removedId: 'wDiffRemovedCount', changesId: 'wDiffChangesOnlyCheckbox', before: rawScriptBackupBeforeHumanize, after: latestHumanizedText || document.getElementById('wFinalScriptFullText')?.value || '', mode: humanizeDiffMode, leftLabel: '修复前原稿', rightLabel: '修复后新版' });
    }

    function renderScriptDiff({ bodyId, addedId, removedId, changesId, before, after, mode, leftLabel, rightLabel }) {
      const bodyEl = document.getElementById(bodyId);
      if (!bodyEl) return;
      const beforeTokens = tokenizeScriptForDiff(before);
      const afterTokens = tokenizeScriptForDiff(after);
      const diffOps = computeLineDiff(beforeTokens, afterTokens);

      const addedCount = diffOps.filter((o) => o.type === 'add').length;
      const removedCount = diffOps.filter((o) => o.type === 'del').length;
      const addEl = document.getElementById(addedId);
      const remEl = document.getElementById(removedId);
      if (addEl) addEl.textContent = addedCount;
      if (remEl) remEl.textContent = removedCount;

      const changesOnly = Boolean(document.getElementById(changesId)?.checked);
      const visibleOps = changesOnly ? diffOps.filter((o) => o.type !== 'same') : diffOps;

      const escHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

      if (visibleOps.length === 0) {
        bodyEl.innerHTML = '<div class="p-4 text-center text-ink-muted">前后语句完全一致，未产生文字差异。</div>';
        return;
      }

      if (mode === 'unified') {
        bodyEl.innerHTML = visibleOps
          .map((op) => {
            if (op.type === 'del') {
              return `<div class="flex items-start gap-2 px-3 py-1.5 bg-danger-soft border-l-2 border-danger-line text-danger"><span class="w-8 shrink-0 font-mono text-[11px] text-right text-danger select-none">${op.oldLine}</span><span class="w-4 shrink-0 font-mono text-danger font-black select-none">-</span><span class="flex-1 min-w-0 font-sans text-[13px] leading-relaxed whitespace-pre-wrap break-words">${escHtml(op.text)}</span></div>`;
            }
            if (op.type === 'add') {
              return `<div class="flex items-start gap-2 px-3 py-1.5 bg-ok-soft border-l-2 border-ok-line text-ok"><span class="w-8 shrink-0 font-mono text-[11px] text-right text-ok select-none">${op.newLine}</span><span class="w-4 shrink-0 font-mono text-ok font-black select-none">+</span><span class="flex-1 min-w-0 font-sans text-[13px] leading-relaxed whitespace-pre-wrap break-words">${escHtml(op.text)}</span></div>`;
            }
            return `<div class="flex items-start gap-2 px-3 py-1.5 bg-transparent text-ink-secondary"><span class="w-8 shrink-0 font-mono text-[11px] text-right text-ink-muted select-none">${op.newLine}</span><span class="w-4 shrink-0 font-mono text-ink-muted select-none"> </span><span class="flex-1 min-w-0 font-sans text-[13px] leading-relaxed whitespace-pre-wrap break-words">${escHtml(op.text)}</span></div>`;
          })
          .join('');
      } else {
        // GitHub 风格左右并排 Split Diff：将连续的 del 与 add 配对对齐
        const rows = [];
        let idx = 0;
        while (idx < visibleOps.length) {
          const cur = visibleOps[idx];
          if (cur.type === 'same') {
            rows.push({ left: cur, right: cur });
            idx++;
          } else {
            const dels = [];
            const adds = [];
            while (idx < visibleOps.length && visibleOps[idx].type !== 'same') {
              if (visibleOps[idx].type === 'del') dels.push(visibleOps[idx]);
              else adds.push(visibleOps[idx]);
              idx++;
            }
            const maxLen = Math.max(dels.length, adds.length);
            for (let k = 0; k < maxLen; k++) {
              rows.push({ left: dels[k] || null, right: adds[k] || null });
            }
          }
        }
        const renderSplitCell = (op, side) => {
          if (!op) {
            return '<div class="flex items-stretch min-w-0 bg-subtle text-ink-muted select-none"><span class="w-10 shrink-0 font-mono border-r border-line bg-subtle"></span><span class="flex-1 px-2.5 py-1.5"></span></div>';
          }
          const isDel = side === 'left' && op.type === 'del';
          const isAdd = side === 'right' && op.type === 'add';
          const lineNo = side === 'left' ? op.oldLine : op.newLine;
          if (isDel) {
            return `<div class="flex items-stretch min-w-0 bg-danger-soft border-l-2 border-danger-line text-danger"><span class="w-10 shrink-0 font-mono px-1.5 py-1.5 text-right text-[11px] text-danger bg-danger-soft border-r border-danger-line select-none">${lineNo}</span><span class="w-5 shrink-0 font-mono py-1.5 text-center text-danger font-black select-none">-</span><span class="flex-1 min-w-0 font-sans text-[13px] leading-relaxed px-2.5 py-1.5 whitespace-pre-wrap break-words">${escHtml(op.text)}</span></div>`;
          }
          if (isAdd) {
            return `<div class="flex items-stretch min-w-0 bg-ok-soft border-l-2 border-ok-line text-ok"><span class="w-10 shrink-0 font-mono px-1.5 py-1.5 text-right text-[11px] text-ok bg-ok-soft border-r border-ok-line select-none">${lineNo}</span><span class="w-5 shrink-0 font-mono py-1.5 text-center text-ok font-black select-none">+</span><span class="flex-1 min-w-0 font-sans text-[13px] leading-relaxed px-2.5 py-1.5 whitespace-pre-wrap break-words">${escHtml(op.text)}</span></div>`;
          }
          return `<div class="flex items-stretch min-w-0 bg-surface text-ink"><span class="w-10 shrink-0 font-mono px-1.5 py-1.5 text-right text-[11px] text-ink-muted bg-subtle border-r border-line select-none">${lineNo}</span><span class="w-5 shrink-0 font-mono py-1.5 text-center text-ink-muted select-none"> </span><span class="flex-1 min-w-0 font-sans text-[13px] leading-relaxed px-2.5 py-1.5 whitespace-pre-wrap break-words">${escHtml(op.text)}</span></div>`;
        };
        bodyEl.innerHTML =
          `<div class="grid grid-cols-2 bg-subtle text-[11px] font-bold text-ink-secondary sticky top-0 z-10 border-b border-line divide-x divide-line"><div class="px-3 py-2 flex items-center gap-1.5 text-danger">📄 ${escHtml(leftLabel)}</div><div class="px-3 py-2 flex items-center gap-1.5 text-ok">✨ ${escHtml(rightLabel)}</div></div>` +
          rows
            .map((r) => `<div class="grid grid-cols-2 divide-x divide-line">${renderSplitCell(r.left, 'left')}${renderSplitCell(r.right, 'right')}</div>`)
            .join('');
      }
    }

    async function acceptHumanizedScript() {
      const btn = document.getElementById('btnAcceptHumanize');
      const topBtn = document.getElementById('btnExecuteHumanize');
      const badge = document.getElementById('wHumanizePendingBadge');
      const textarea = document.getElementById('wFinalScriptFullText');

      if (latestHumanizedText && textarea) {
        textarea.value = latestHumanizedText;
        updateFinalScriptLiveStats();
      }

      if (btn) {
        btn.disabled = true;
        btn.textContent = '⏳ 正在替换并保存...';
      }
      if (topBtn) {
        topBtn.disabled = true;
        topBtn.innerHTML = '<span>⏳ 正在替换并保存...</span>';
      }

      const nextCount = pendingHumanizeMeta?.count || ((writerData?.finalScript?.humanize_meta?.count || 0) + 1);
      const nextVer = pendingHumanizeMeta?.version || ('v2.' + String(nextCount).padStart(2, '0'));
      const metaToSave = {
        count: nextCount,
        version: nextVer,
        skillId: pendingHumanizeMeta?.skillId || selectedHumanizeSkill,
        intensity: pendingHumanizeMeta?.intensity || selectedHumanizeIntensity,
        style: pendingHumanizeMeta?.style || selectedHumanizeStyle,
        twoPass: Boolean(pendingHumanizeMeta?.twoPass ?? selectedHumanizeTwoPass),
        humanized_at: pendingHumanizeMeta?.humanized_at || new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      };
      try {
        const saved = await saveWriterPartManual('finalScript', metaToSave);
        if (!saved?.ok) {
          alert('替换并保存定稿失败：' + (saved?.error || '请重试'));
          return;
        }
        pendingHumanizeMeta = null;
        latestHumanizedText = '';
        updateHumanizeVersionUI(writerData?.finalScript?.humanize_meta || metaToSave, false);
        closeHumanizeWorkbenchModal();
        setStep5StageMode('editor');
        if (badge) {
          badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-ok-soft text-ok border border-ok-line';
          badge.textContent = `✅ 已替换定稿文案并保存 (${metaToSave.version})`;
        }
        showToast('✅ 已将修复后的文字置换到「完整长视频定稿文案」并保存！');
        showCompletionModal({
          icon: '✅',
          title: '定稿文案替换已完成',
          message: '修复后的文案已替换到「完整长视频定稿文案」并保存！',
          detail: '当前版本：' + metaToSave.version,
        });
      } finally {
        if (btn) btn.disabled = false;
        if (topBtn) topBtn.disabled = false;
      }
    }

    function clearPendingHumanizePreviewIfChanged() {
      if (!pendingHumanizeMeta) {
        updateHumanizeVersionUI(writerData?.finalScript?.humanize_meta || null, false);
        return;
      }
      const changed = pendingHumanizeMeta.skillId !== selectedHumanizeSkill
        || pendingHumanizeMeta.intensity !== selectedHumanizeIntensity
        || pendingHumanizeMeta.style !== selectedHumanizeStyle
        || Boolean(pendingHumanizeMeta.twoPass) !== Boolean(selectedHumanizeTwoPass);
      if (changed) {
        pendingHumanizeMeta = null;
        latestHumanizedText = '';
        updateHumanizeVersionUI(writerData?.finalScript?.humanize_meta || null, false);
      }
    }

    function renderHumanizeSkillInfo() {
      const box = document.getElementById('humanizeSkillInfoBar');
      if (!box) return;
      const fromCatalog = Array.isArray(humanizeCatalogCache?.skills)
        ? humanizeCatalogCache.skills.find((s) => s.id === selectedHumanizeSkill)
        : null;
      const fallback = HUMANIZE_SKILL_META[selectedHumanizeSkill] || HUMANIZE_SKILL_META.humanizer_zh;
      const info = { ...fallback, ...(fromCatalog || {}) };
      const repoHtml = info.source_url
        ? `<a href="${escHumanizeHtml(info.source_url)}" target="_blank" rel="noopener noreferrer" class="font-mono font-bold text-accent hover:underline">${escHumanizeHtml(info.source_repo)}</a>`
        : `<span class="font-mono font-bold text-ink">${escHumanizeHtml(info.source_repo || 'WhyVideo 内置')}</span>`;
      const licenseHtml = info.license
        ? `<span class="px-1.5 py-0.5 rounded bg-ok-soft text-ok border border-ok-line text-[10px] font-bold">${escHumanizeHtml(info.license)}</span>`
        : '';
      const pathHtml = info.local_path
        ? `<span class="font-mono text-[10px] text-ink-muted">${escHumanizeHtml(info.local_path)}</span>`
        : '';
      const loadedHtml = fromCatalog
        ? (fromCatalog.loaded
          ? `<span class="px-1.5 py-0.5 rounded bg-info-soft text-info border border-info-line text-[10px] font-mono">已加载${fromCatalog.rule_chars ? ' · ' + fromCatalog.rule_chars + '字规则' : ''}</span>`
          : `<span class="px-1.5 py-0.5 rounded bg-danger-soft text-danger border border-danger-line text-[10px] font-bold">文件未找到</span>`)
        : '';
      box.innerHTML = `<div class="flex flex-wrap items-center gap-2">${repoHtml}${licenseHtml}${loadedHtml}${pathHtml}</div><div class="leading-relaxed">${escHumanizeHtml(info.description || '')}</div>`;
    }

    async function loadHumanizeSkillsCatalog() {
      try {
        const res = await fetch('/api/writer/humanize-skills');
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.ok && Array.isArray(data.skills)) {
          humanizeCatalogCache = data;
          renderHumanizeSkillInfo();
        }
      } catch (e) {
        // 静默降级使用本地元数据展示
      }
    }

    function selectHumanizeSkill(skillId) {
      if (!HUMANIZE_SKILL_META[skillId]) return;
      selectedHumanizeSkill = skillId;
      const activeClass = 'px-2.5 py-2 rounded-lg text-left transition cursor-pointer bg-action text-ink-inverse shadow border border-transparent';
      const inactiveClass = 'px-2.5 py-2 rounded-lg text-left transition cursor-pointer bg-subtle text-ink-secondary hover:text-ink border border-line';
      for (const id of HUMANIZE_SKILL_IDS) {
        const el = document.getElementById('btnHumanizeSkill_' + id);
        if (!el) continue;
        el.className = id === skillId ? activeClass : inactiveClass;
        const sub = el.querySelector('div:nth-child(2)');
        if (sub) {
          sub.className = id === skillId
            ? 'text-[10px] opacity-85 mt-0.5'
            : 'text-[10px] text-ink-muted mt-0.5';
        }
      }
      renderHumanizeSkillInfo();
      clearPendingHumanizePreviewIfChanged();
    }

    function selectHumanizeIntensity(intensityId) {
      if (!HUMANIZE_INTENSITY_IDS.includes(intensityId)) return;
      selectedHumanizeIntensity = intensityId;
      const activeClass = 'px-2.5 py-1 rounded-lg text-xs font-bold bg-action text-ink-inverse transition shadow cursor-pointer';
      const inactiveClass = 'px-2.5 py-1 rounded-lg text-xs font-bold bg-subtle text-ink-muted hover:text-ink border border-line transition cursor-pointer';
      for (const id of HUMANIZE_INTENSITY_IDS) {
        const el = document.getElementById('btnHumanizeIntensity_' + id);
        if (el) el.className = id === intensityId ? activeClass : inactiveClass;
      }
      clearPendingHumanizePreviewIfChanged();
    }

    function toggleHumanizeTwoPass() {
      const chk = document.getElementById('chkHumanizeTwoPass');
      selectedHumanizeTwoPass = Boolean(chk?.checked);
      clearPendingHumanizePreviewIfChanged();
    }

    function selectHumanizeStyle(style) {
      selectedHumanizeStyle = style;
      const activeClass = 'px-2.5 py-1 rounded-lg text-xs font-bold bg-action text-ink-inverse transition shadow cursor-pointer';
      const inactiveClass = 'px-2.5 py-1 rounded-lg text-xs font-bold bg-subtle text-ink-muted hover:text-ink border border-line transition cursor-pointer';
      for (const [key, btnId] of Object.entries(HUMANIZE_STYLE_BTN_MAP)) {
        const btn = document.getElementById(btnId);
        if (btn) btn.className = key === style ? activeClass : inactiveClass;
      }
      clearPendingHumanizePreviewIfChanged();
    }

    function openHumanizeWorkbenchModal() {
      const modal = document.getElementById('humanizeWorkbenchModal');
      if (modal) modal.classList.remove('hidden');
      renderHumanizeSkillInfo();
      loadHumanizeSkillsCatalog();
    }

    function closeHumanizeWorkbenchModal() {
      const modal = document.getElementById('humanizeWorkbenchModal');
      if (modal) modal.classList.add('hidden');
    }

    async function executeFullScriptHumanize() {
      // 若已完成 AI 修复、正处于等待用户确认状态，点击主按钮即执行「确认替换定稿文案」
      if (pendingHumanizeMeta && latestHumanizedText) {
        await acceptHumanizedScript();
        return;
      }

      const textarea = document.getElementById('wFinalScriptFullText');
      let content = textarea.value.trim();

      if (!content && writerData?.chapters && writerData.chapters.length > 0) {
        content = writerData.chapters.map((c) => c.full_chapter_narration || Object.values(c.sections || {}).join('\n\n')).join('\n\n');
        textarea.value = content;
      }

      if (!content) {
        alert('请先在下方输入或生成待修复的文案！');
        return;
      }

      const btn = document.getElementById('btnExecuteHumanize');
      const model = document.getElementById('wInputModel')?.value || 'deepseek/deepseek-chat';
      const auditBox = document.getElementById('wHumanizeAuditBox');
      const auditContent = document.getElementById('wHumanizeAuditContent');
      const auditSummary = document.getElementById('wHumanizeAuditSummary');
      const revertBtn = document.getElementById('btnRevertScript');
      const customInstruction = (document.getElementById('wHumanizeCustomInstruction')?.value || '').trim();
      const twoPass = Boolean(document.getElementById('chkHumanizeTwoPass')?.checked ?? selectedHumanizeTwoPass);
      selectedHumanizeTwoPass = twoPass;

      const skillShort = HUMANIZE_SKILL_LABELS[selectedHumanizeSkill] || selectedHumanizeSkill;
      btn.disabled = true;
      btn.innerHTML = `<span>⏳ 正在用 ${escHumanizeHtml(skillShort)}${twoPass ? ' (双轮自检)' : ''} 去AI味编辑中...</span>`;
      rawScriptBackupBeforeHumanize = content;
      let humanizedSucceeded = false;

      try {
        const res = await fetch('/api/writer/ai/humanize-script?project=' + activeProjectId, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content,
            skillId: selectedHumanizeSkill,
            style: selectedHumanizeStyle,
            intensity: selectedHumanizeIntensity,
            twoPass,
            customInstruction,
            model,
            apiKey: visualConfig.apiKey,
            baseUrl: visualConfig.baseUrl,
          }),
        });
        const data = await res.json();
        if (data.ok && data.result) {
          const resObj = data.result;
          const resMeta = resObj.meta || {};
          // 仅暂存修复结果用于对比预览，不直接覆盖「完整长视频定稿文案」，待用户点击确认后再置换
          latestHumanizedText = resObj.humanized_text;
          setWriterPersistenceStatus('dirty', '● AI 修复已完成，请点击「✅ 确认替换定稿文案」生效');

          const nextCount = (writerData?.finalScript?.humanize_meta?.count || 0) + 1;
          const nextVer = 'v2.' + String(nextCount).padStart(2, '0');
          pendingHumanizeMeta = {
            count: nextCount,
            version: nextVer,
            skillId: resMeta.skill_id || selectedHumanizeSkill,
            intensity: resMeta.intensity || selectedHumanizeIntensity,
            style: resMeta.style || selectedHumanizeStyle,
            twoPass: Boolean(resMeta.two_pass ?? twoPass),
            humanized_at: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
          };
          humanizedSucceeded = true;
          updateHumanizeVersionUI(pendingHumanizeMeta, true);

          const badge = document.getElementById('wHumanizePendingBadge');
          if (badge) {
            badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-warn-soft text-warn border border-warn-line';
            badge.textContent = `⏳ ${nextVer} 待确认 · 确认后将置换下方定稿文案`;
          }

          if (auditBox && auditContent) {
            const stats = resObj.stats || {};
            const wordCount = resObj.humanized_text.length;
            const removedArr = Array.isArray(stats.removed_ai_phrases) ? stats.removed_ai_phrases : [];
            const patternsArr = Array.isArray(stats.edited_patterns) ? stats.edited_patterns : [];
            const cleanedItems = removedArr.length ? removedArr : patternsArr;
            const cleanedText = cleanedItems.length ? cleanedItems.slice(0, 3).join('、') : '未上报特定黑词（以对比为准）';
            const passesLabel = (stats.passes || (twoPass ? 2 : 1)) + ' 轮';
            const skillDisplay = HUMANIZE_SKILL_LABELS[stats.skill_id || selectedHumanizeSkill] || stats.skill_name || skillShort;
            const styleDisplay = stats.style_label || HUMANIZE_STYLE_LABELS[selectedHumanizeStyle] || selectedHumanizeStyle;
            const intensityDisplay = stats.intensity_label || HUMANIZE_INTENSITY_LABELS[selectedHumanizeIntensity] || selectedHumanizeIntensity;

            auditContent.innerHTML = `
              <div class="bg-subtle p-2 rounded border border-line">
                <div class="text-[10px] text-ink-muted">字数变化</div>
                <div class="text-xs font-bold text-ink">${stats.original_chars || content.length} ➔ ${stats.humanized_chars || wordCount} 字 <span class="text-ok">(${escHumanizeHtml(stats.compression_rate || '0%')})</span></div>
              </div>
              <div class="bg-subtle p-2 rounded border border-line">
                <div class="text-[10px] text-ink-muted">Skill 引擎与轮次</div>
                <div class="text-xs font-bold text-info truncate" title="${escHumanizeHtml(stats.skill_source_repo || '')}">${escHumanizeHtml(skillDisplay)} · ${escHumanizeHtml(passesLabel)}</div>
              </div>
              <div class="bg-subtle p-2 rounded border border-line">
                <div class="text-[10px] text-ink-muted">已清理 AI 痕迹词 / 模式</div>
                <div class="text-xs font-bold text-danger truncate" title="${escHumanizeHtml(cleanedItems.join(', '))}">${escHumanizeHtml(cleanedText)}</div>
              </div>
              <div class="bg-subtle p-2 rounded border border-line">
                <div class="text-[10px] text-ink-muted">风格与强度</div>
                <div class="text-xs font-bold text-warn truncate">${escHumanizeHtml(intensityDisplay)} · ${escHumanizeHtml(styleDisplay)}</div>
              </div>
            `;
            auditSummary.textContent = resObj.audit_report || `已完成编辑（${skillDisplay} · ${intensityDisplay} · ${styleDisplay} · ${passesLabel}）。`;
            closeHumanizeWorkbenchModal();
            setStep5StageMode('humanize_diff');
            setHumanizeDiffMode(humanizeDiffMode);
            document.getElementById('wStep5MainStage')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }

          if (revertBtn) revertBtn.classList.remove('hidden');
          showToast('🎉 AI 修复已完成！请对比审阅后点击「✅ 确认替换定稿文案」。');
          showCompletionModal({
            icon: '🪄',
            title: '全篇去 AI 味编辑已完成',
            message: `已使用 ${skillShort} 完成全篇编辑（${twoPass ? '双轮自检' : '单轮'}）。`,
            detail: '请在对比视图审阅修改差异，确认后点击「✅ 确认替换定稿文案」。',
          });
        } else {
          showToast('❌ 修复失败：' + (data.error || '未知异常'));
          alert('修复文案失败: ' + (data.error || '未知异常'));
        }
      } catch (err) {
        showToast('❌ 文案修复请求异常：' + err.message);
        alert('文案修复请求异常: ' + err.message);
      } finally {
        if (!humanizedSucceeded) {
          btn.disabled = false;
          updateHumanizeVersionUI(writerData?.finalScript?.humanize_meta || null, false);
        }
      }
    }

    function revertHumanizedScript() {
      if (rawScriptBackupBeforeHumanize) {
        document.getElementById('wFinalScriptFullText').value = rawScriptBackupBeforeHumanize;
        updateFinalScriptLiveStats();
      }
      latestHumanizedText = '';
      pendingHumanizeMeta = null;
      setWriterPersistenceStatus('saved', '✅ 已还原原稿');
      updateHumanizeVersionUI(writerData?.finalScript?.humanize_meta || null, false);
      const revertBtn = document.getElementById('btnRevertScript');
      if (revertBtn) revertBtn.classList.add('hidden');
      setStep5StageMode('editor');
      showToast('↩️ 已放弃本次修复并保持原稿。');
    }

    function copyHumanizedScript() {
      const text = latestHumanizedText || document.getElementById('wFinalScriptFullText').value;
      if (!text) return;
      navigator.clipboard.writeText(text).then(() => {
        showToast('📋 已复制全篇修复文案到剪贴板！');
      });
    }

    function loadSelectedScriptToStep5ForHumanize() {
      if (!step1SelectedScriptText) {
        alert('请先选择要导入的文案！');
        return;
      }
      document.getElementById('wFinalScriptFullText').value = step1SelectedScriptText;
      updateFinalScriptSaveButton();
      latestHumanizedText = '';
      pendingHumanizeMeta = null;
      updateHumanizeVersionUI(null, false);
      setStep5StageMode('editor');
      const wordCount = step1SelectedScriptText.length;
      document.getElementById('wFinalScriptWords').textContent = wordCount;
      document.getElementById('wFinalScriptMin').textContent = (wordCount / 240).toFixed(1);
      setWriterStep(5);
      showToast('✨ 已将文案载入阶段 5，现在可一键执行全篇 AI 修复！');
    }

    async function syncWriterToProducerUI() {
      const fullText = document.getElementById('wFinalScriptFullText').value.trim();
      const title = document.getElementById('wInputTitle').value.trim();

      if (!fullText && !writerData?.finalScript) {
        alert('当前没有可同步的终稿文案，请先在阶段 5 统稿或粘贴文案！');
        return;
      }

      showToast('🚀 正在保存定稿并同步切镜至制作台（自动保留已有素材）...');
      try {
        const res = await fetch('/api/writer/sync-to-producer?project=' + encodeURIComponent(activeProjectId), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title,
            content: fullText,
            finalScript: writerData?.finalScript,
            preserveAssets: true,
          }),
        });
        const data = await res.json();
        if (data.ok) {
          const preservedTip = data.preservedAssetsCount > 0 ? `，自动保留 ${data.preservedAssetsCount} 个已有素材` : '';
          showToast(`🎉 成功同步！共 ${data.totalScenes} 个镜头${preservedTip}，正在进入制作台...`);
          switchWorkspaceTab('producer');
          await loadProjects();
          await loadWorkflow();
          showCompletionModal({
            icon: '🚀',
            title: '文案定稿同步已完成',
            message: '已同步至视觉分镜台，共 ' + data.totalScenes + ' 个镜头' + preservedTip + '！',
          });
        } else {
          alert('流转制作台失败: ' + (data.error || '未知错误'));
        }
      } catch (err) {
        alert('流转异常: ' + err.message);
      }
    }

    function loadSampleMaterialToWriter() {
      document.getElementById('wInputTitle').value = '富士山，日本象征，富士山为什么如此出名';
      document.getElementById('wInputMaterials').value = `【参考资料 1】：日本气象厅火山调查档案
富士山标高 3776 米，为日本最高成层火山。地质演变经历小御岳、古富士（约10万年前）与新富士（约1万年前）三阶段。公元864年贞观大喷发喷出大量熔岩填平部分湖泊，形成青木原树海与富士五湖雏形。

【参考资料 2】：神道与民间信仰史
古代因狂暴喷发被视为神灵化身，建立浅间神社以镇平火山神怒。江户时期诞生“富士讲”，庶民阶层通过互助金制度组织群体登顶朝圣，并修建人造富士冢。

【参考资料 3】：艺术与全球传播
江户晚期葛饰北斋创作浮世绘《富岳三十六景》，大量使用普鲁士蓝（ベロ藍），随后通过万国博览会传入欧洲，对印象派画家及德彪西音乐创作产生深刻影响。

【参考资料 4】：现代治理
2013年登录世界文化遗产（信仰的对象与艺术的源泉）。近年面临游客拥堵、弹丸登山安全隐患，2024年吉田路线推行限流与通行费配额管理。`;
      document.getElementById('wMaterialWordCount').textContent = `已输入 ${document.getElementById('wInputMaterials').value.length} 字资料`;
      showToast('💡 已成功填入富士山真实考证资料范例！');
    }

    function switchStep1SubTab(tab) {
      const isCreate = tab === 'create';
      const btnCreate = document.getElementById('wStep1SubTabCreateBtn');
      const btnImport = document.getElementById('wStep1SubTabImportBtn');
      const viewCreate = document.getElementById('wStep1SubViewCreate');
      const viewImport = document.getElementById('wStep1SubViewImport');

      if (btnCreate && btnImport && viewCreate && viewImport) {
        btnCreate.className = isCreate
          ? 'px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 bg-action text-ink-inverse shadow cursor-pointer'
          : 'px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 text-ink-muted hover:text-ink cursor-pointer';

        btnImport.className = !isCreate
          ? 'px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 bg-action text-ink-inverse shadow cursor-pointer'
          : 'px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 text-ink-muted hover:text-ink cursor-pointer';

        viewCreate.classList.toggle('hidden', !isCreate);
        viewImport.classList.toggle('hidden', isCreate);
      }

      if (!isCreate) {
        loadStep1ScannedScripts();
      }
    }

    function openWriterImportDirectly() {
      setWriterStep(1);
      switchStep1SubTab('import');
      const el = document.getElementById('wPanelStep1');
      if (el) el.scrollIntoView({ behavior: 'smooth' });
    }
