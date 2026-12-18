const state = {
  articles: [],
  filteredArticles: [],
  activeProjectId: null,
  activeLang: 'en',
  article: null,
  translations: { en: null, ja: null },
  dirty: false,
  settings: null,
  models: [],
  pollTimer: null,
};

const el = {
  articleSearch: document.getElementById('articleSearch'),
  articleList: document.getElementById('articleList'),
  activeTitle: document.getElementById('activeTitle'),
  activeMeta: document.getElementById('activeMeta'),
  translateAllBtn: document.getElementById('translateAllBtn'),
  saveManualBtn: document.getElementById('saveManualBtn'),
  copyAllBtn: document.getElementById('copyAllBtn'),
  exportBtn: document.getElementById('exportBtn'),
  exportMenu: document.getElementById('exportMenu'),
  quickModelSelect: document.getElementById('quickModelSelect'),
  settingsBtn: document.getElementById('settingsBtn'),
  progressBarWrap: document.getElementById('progressBarWrap'),
  progressLabel: document.getElementById('progressLabel'),
  progressCount: document.getElementById('progressCount'),
  progressFill: document.getElementById('progressFill'),
  statusBanner: document.getElementById('statusBanner'),
  editorContainer: document.getElementById('editorContainer'),
  settingsModal: document.getElementById('settingsModal'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  cancelSettingsBtn: document.getElementById('cancelSettingsBtn'),
  saveSettingsBtn: document.getElementById('saveSettingsBtn'),
  clearKeyBtn: document.getElementById('clearKeyBtn'),
  syncWhyVideoBtn: document.getElementById('syncWhyVideoBtn'),
  refreshModelsBtn: document.getElementById('refreshModelsBtn'),
  testConnectionBtn: document.getElementById('testConnectionBtn'),
  testResultBox: document.getElementById('testResultBox'),
  keyOriginNotice: document.getElementById('keyOriginNotice'),
  modelFilterInput: document.getElementById('modelFilterInput'),
  modelSelect: document.getElementById('modelSelect'),
  enModelSelect: document.getElementById('enModelSelect'),
  jaModelSelect: document.getElementById('jaModelSelect'),
  baseUrlInput: document.getElementById('baseUrlInput'),
  apiKeyInput: document.getElementById('apiKeyInput'),
};

function showBanner(msg, type = 'success') {
  el.statusBanner.textContent = msg;
  el.statusBanner.className = `status-banner ${type}`;
  el.statusBanner.classList.remove('hidden');
  clearTimeout(showBanner._tid);
  showBanner._tid = setTimeout(() => el.statusBanner.classList.add('hidden'), 4000);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderArticleList() {
  const q = el.articleSearch.value.trim().toLowerCase();
  state.filteredArticles = state.articles.filter(
    (a) => a.title.toLowerCase().includes(q) || a.projectId.toLowerCase().includes(q)
  );

  if (!state.filteredArticles.length) {
    el.articleList.innerHTML = '<div class="empty-hint">暂无符合条件的第五步定稿文章</div>';
    return;
  }

  el.articleList.innerHTML = state.filteredArticles
    .map((a) => {
      const isActive = a.projectId === state.activeProjectId;
      const enDone = a.translations?.en?.exists;
      const jaDone = a.translations?.ja?.exists;
      return `
        <button class="article-item ${isActive ? 'active' : ''}" data-id="${escapeHtml(a.projectId)}">
          <div class="article-item-title">${escapeHtml(a.title)}</div>
          <div class="article-item-meta">
            <span>${a.totalWordCount} 字 · ${a.sectionCount} 段</span>
            <span class="lang-badges">
              <span class="badge ${enDone ? 'done' : ''}">EN</span>
              <span class="badge ${jaDone ? 'done' : ''}">JA</span>
            </span>
          </div>
        </button>
      `;
    })
    .join('');

  el.articleList.querySelectorAll('.article-item').forEach((btn) => {
    btn.addEventListener('click', () => selectArticle(btn.dataset.id));
  });
}

function activeModelForLang() {
  if (!state.settings) return '';
  return (
    (state.activeLang === 'ja' ? state.settings.jaModel : state.settings.enModel) ||
    state.settings.model ||
    ''
  );
}

function buildSelectOptionsHtml(models, selectedVal, emptyLabel = '') {
  const q = (el.modelFilterInput?.value || '').trim().toLowerCase();
  const filtered = q
    ? models.filter(
        (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)
      )
    : models;

  let html = '';
  if (emptyLabel) {
    html += `<option value="">${escapeHtml(emptyLabel)}</option>`;
  }

  const hasSelected = !selectedVal || filtered.some((m) => m.id === selectedVal);
  if (!hasSelected && selectedVal) {
    html += `<option value="${escapeHtml(selectedVal)}">${escapeHtml(selectedVal)}</option>`;
  }

  html += filtered
    .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)} (${escapeHtml(m.id)})</option>`)
    .join('');
  return html;
}

function renderQuickModelSelect() {
  const current = activeModelForLang();
  const models = state.models || [];
  const hasCurrent = !current || models.some((m) => m.id === current);
  let html = '';
  if (!hasCurrent && current) {
    html += `<option value="${escapeHtml(current)}">${escapeHtml(current)}</option>`;
  }
  html += models
    .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.id)}</option>`)
    .join('');
  el.quickModelSelect.innerHTML = html;
  if (current) el.quickModelSelect.value = current;
}

function renderModalSelects(overrideValues = null) {
  const cfg = state.settings || {};
  const defaultVal = overrideValues?.model ?? (cfg.model || '');
  const enVal = overrideValues?.enModel ?? (cfg.enModel || '');
  const jaVal = overrideValues?.jaModel ?? (cfg.jaModel || '');

  el.modelSelect.innerHTML = buildSelectOptionsHtml(state.models, defaultVal);
  if (defaultVal) el.modelSelect.value = defaultVal;

  el.enModelSelect.innerHTML = buildSelectOptionsHtml(state.models, enVal, '跟随默认模型');
  el.enModelSelect.value = enVal;

  el.jaModelSelect.innerHTML = buildSelectOptionsHtml(state.models, jaVal, '跟随默认模型');
  el.jaModelSelect.value = jaVal;
}

function updateActionButtons(job = null) {
  const hasArticle = Boolean(state.article);
  const currentTr = state.translations[state.activeLang];
  const hasTranslation = Boolean(currentTr?.sections?.some((s) => s.translatedText?.trim()));
  const running = job?.status === 'running';

  el.translateAllBtn.disabled = !hasArticle;
  if (running) {
    el.translateAllBtn.textContent = '取消翻译';
    el.translateAllBtn.className = 'btn btn-danger';
  } else {
    el.translateAllBtn.textContent = hasTranslation ? '重新翻译全文' : '翻译全文';
    el.translateAllBtn.className = 'btn btn-primary';
  }

  el.saveManualBtn.disabled = !hasArticle || running || !state.dirty;
  el.copyAllBtn.disabled = !hasTranslation;
  el.exportBtn.disabled = !hasTranslation;
}

function splitParagraphs(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return [];
  return cleaned
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function autoResizeTextarea(ta) {
  ta.style.height = 'auto';
  ta.style.height = `${Math.max(72, ta.scrollHeight + 4)}px`;
}

function renderWorkspace() {
  if (!state.article) {
    el.activeTitle.textContent = '请选择左侧文章';
    el.activeMeta.textContent = '';
    el.editorContainer.innerHTML =
      '<div class="empty-workspace"><p>从左侧选择一篇已完成第五步定稿的文章，点击右上角「翻译全文」即可生成英文或日文口播读稿。</p></div>';
    updateActionButtons();
    return;
  }

  const art = state.article;
  const tr = state.translations[state.activeLang];
  const trMap = new Map((tr?.sections || []).map((s) => [s.id, s]));
  const langLabel = state.activeLang === 'ja' ? '日本語スクリプト' : 'English Script';
  const totalParas = art.sections.reduce((acc, s) => acc + Math.max(1, splitParagraphs(s.zhText).length), 0);

  el.activeTitle.textContent = art.title;
  el.activeMeta.textContent = `${art.projectId} · ${art.totalWordCount} 字 · ${art.sections.length} 章 / ${totalParas} 小段${
    tr?.model ? ` · 最近模型: ${tr.model}` : ''
  }`;

  const titleHtml = `
    <div class="title-card">
      <div>
        <div class="col-label">中文标题</div>
        <div class="title-zh">${escapeHtml(art.title)}</div>
      </div>
      <div>
        <div class="col-label">${langLabel} 标题</div>
        <input id="translatedTitleInput" class="title-input" type="text"
          value="${escapeHtml(tr?.translatedTitle || '')}"
          placeholder="点击「翻译全文」自动生成，或手动输入..." />
      </div>
    </div>
  `;

  const sectionsHtml = art.sections
    .map((sec) => {
      const item = trMap.get(sec.id) || {};
      const hasSubTitle = Boolean(sec.title);
      const zhParas = splitParagraphs(sec.zhText);
      const trParas = splitParagraphs(item.translatedText || '');
      const rowCount = Math.max(zhParas.length, trParas.length, 1);

      const subtitleHtml = hasSubTitle
        ? `
          <div class="section-subtitle-row">
            <div class="zh-sub-box">
              <span class="col-label">中文小标题</span>
              <div class="zh-sub">${escapeHtml(sec.title)}</div>
            </div>
            <div>
              <span class="col-label">${langLabel} 小标题</span>
              <input class="tr-title-input" type="text" value="${escapeHtml(item.translatedTitle || '')}" placeholder="章节标题译文..." />
            </div>
          </div>
        `
        : '';

      const paraRowsHtml = Array.from({ length: rowCount }, (_, i) => {
        const zhP = zhParas[i] || '';
        const trP = trParas[i] || '';
        return `
          <div class="para-row">
            <div class="para-zh">
              <span class="para-index">P${i + 1}</span>
              <div class="para-zh-text">${escapeHtml(zhP)}</div>
            </div>
            <div class="para-tr">
              <div class="para-tr-head">
                <span class="col-label">${langLabel} · P${i + 1}</span>
                <button class="btn-copy-para" type="button" title="复制这一小段">复制</button>
              </div>
              <textarea class="para-textarea" placeholder="等待翻译，或可直接在此编辑...">${escapeHtml(trP)}</textarea>
            </div>
          </div>
        `;
      }).join('');

      return `
        <article class="section-card" data-section-id="${escapeHtml(sec.id)}">
          <div class="section-header">
            <span class="section-tag">${escapeHtml(sec.label)}${hasSubTitle ? ` · ${escapeHtml(sec.title)}` : ''}（${rowCount} 段）</span>
            <div class="section-actions">
              <input class="instruction-input" type="text" placeholder="微调指令（可选，如：更口语一点）" />
              <button class="btn btn-secondary btn-sm retranslate-btn" type="button">重译本章</button>
            </div>
          </div>
          ${subtitleHtml}
          <div class="para-list">
            ${paraRowsHtml}
          </div>
        </article>
      `;
    })
    .join('');

  el.editorContainer.innerHTML = titleHtml + sectionsHtml;

  const titleInput = document.getElementById('translatedTitleInput');
  titleInput?.addEventListener('input', () => {
    state.dirty = true;
    updateActionButtons();
  });

  el.editorContainer.querySelectorAll('.section-card').forEach((card) => {
    const sectionId = card.dataset.sectionId;
    const subInput = card.querySelector('.tr-title-input');
    const instrInput = card.querySelector('.instruction-input');
    const btn = card.querySelector('.retranslate-btn');

    card.querySelectorAll('.para-textarea').forEach((ta) => {
      autoResizeTextarea(ta);
      ta.addEventListener('input', () => {
        autoResizeTextarea(ta);
        state.dirty = true;
        updateActionButtons();
      });
    });

    card.querySelectorAll('.btn-copy-para').forEach((copyBtn) => {
      copyBtn.addEventListener('click', async () => {
        const ta = copyBtn.closest('.para-tr')?.querySelector('.para-textarea');
        const text = ta?.value.trim() || '';
        if (!text) return;
        await navigator.clipboard.writeText(text);
        const old = copyBtn.textContent;
        copyBtn.textContent = '已复制';
        setTimeout(() => { copyBtn.textContent = old; }, 1200);
      });
    });

    subInput?.addEventListener('input', () => {
      state.dirty = true;
      updateActionButtons();
    });

    btn?.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = '翻译中...';
      try {
        const res = await api('/api/translate/section', {
          method: 'POST',
          body: JSON.stringify({
            projectId: state.activeProjectId,
            lang: state.activeLang,
            sectionId,
            instruction: instrInput?.value.trim() || '',
          }),
        });
        state.translations[state.activeLang] = res.translation;
        state.dirty = false;
        renderWorkspace();
        await loadArticlesList();
        showBanner('该章重译完成');
      } catch (err) {
        showBanner(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '重译本章';
      }
    });
  });

  updateActionButtons();
}

function collectEditorPayload() {
  const translatedTitle = document.getElementById('translatedTitleInput')?.value || '';
  const sections = [];
  el.editorContainer.querySelectorAll('.section-card').forEach((card) => {
    const paras = Array.from(card.querySelectorAll('.para-textarea'))
      .map((ta) => ta.value.trim())
      .filter(Boolean);
    sections.push({
      id: card.dataset.sectionId,
      translatedTitle: card.querySelector('.tr-title-input')?.value || '',
      translatedText: paras.join('\n\n'),
    });
  });
  return { translatedTitle, sections };
}

async function loadArticlesList() {
  const data = await api('/api/articles');
  state.articles = data.articles || [];
  renderArticleList();
}

async function selectArticle(projectId) {
  stopPolling();
  state.activeProjectId = projectId;
  state.dirty = false;
  renderArticleList();

  const data = await api(`/api/articles/${encodeURIComponent(projectId)}`);
  state.article = data.article;
  state.translations = data.translations || { en: null, ja: null };
  renderWorkspace();
  checkJobStatus();
}

function stopPolling() {
  if (state.pollTimer) {
    clearTimeout(state.pollTimer);
    state.pollTimer = null;
  }
  el.progressBarWrap.classList.add('hidden');
}

async function checkJobStatus() {
  if (!state.activeProjectId) return;
  try {
    const data = await api(
      `/api/translate/status?projectId=${encodeURIComponent(state.activeProjectId)}&lang=${state.activeLang}`
    );
    if (data.translation) {
      state.translations[state.activeLang] = data.translation;
    }
    const job = data.job;
    if (job && job.status === 'running') {
      el.progressBarWrap.classList.remove('hidden');
      el.progressLabel.textContent = job.currentLabel || '正在翻译...';
      el.progressCount.textContent = `${job.completedSections} / ${job.totalSections}`;
      const pct = job.totalSections > 0 ? Math.round((job.completedSections / job.totalSections) * 100) : 0;
      el.progressFill.style.width = `${pct}%`;
      renderWorkspace();
      updateActionButtons(job);
      state.pollTimer = setTimeout(checkJobStatus, 1500);
      return;
    }

    stopPolling();
    if (job?.status === 'completed') {
      renderWorkspace();
      await loadArticlesList();
      showBanner('全文翻译完成');
    } else if (job?.status === 'error') {
      renderWorkspace();
      showBanner(job.error || '翻译失败', 'error');
    } else {
      updateActionButtons(job);
    }
  } catch {
    stopPolling();
  }
}

async function loadSettingsAndModels() {
  const settingsData = await api('/api/settings');
  state.settings = settingsData.config;
  state.models = settingsData.presets || [];
  renderQuickModelSelect();

  try {
    const modelsData = await api('/api/models');
    if (Array.isArray(modelsData.models) && modelsData.models.length > 0) {
      state.models = modelsData.models;
      renderQuickModelSelect();
    }
  } catch {
    // Keep presets if offline
  }
}

function refreshModalNoticeAndInputs() {
  const cfg = state.settings || {};
  el.baseUrlInput.value = cfg.baseUrl || 'https://openrouter.ai/api/v1';
  el.apiKeyInput.value = cfg.apiKeyMasked || '';

  if (cfg.hasCustomApiKey) {
    el.keyOriginNotice.textContent = '✅ 当前使用本翻译台独立保存的 OpenRouter API Key。';
  } else if (cfg.usingSharedKey) {
    el.keyOriginNotice.textContent = '✅ 已自动同步 WhyVideo 主工程的 OpenRouter API Key，可直接使用或点击右侧按钮同步模型。';
  } else {
    el.keyOriginNotice.textContent = '⚠️ 尚未检测到 OpenRouter API Key，请点击「一键从 WhyVideo 同步」或在下方填写。';
  }
}

async function openSettingsModal() {
  el.settingsModal.classList.remove('hidden');
  el.modelFilterInput.value = '';
  el.testResultBox.classList.add('hidden');
  refreshModalNoticeAndInputs();
  renderModalSelects();
}

// Event bindings
el.articleSearch.addEventListener('input', renderArticleList);

document.querySelectorAll('.lang-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const lang = btn.dataset.lang;
    if (lang === state.activeLang) return;
    document.querySelectorAll('.lang-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.activeLang = lang;
    state.dirty = false;
    renderQuickModelSelect();
    renderWorkspace();
    checkJobStatus();
  });
});

el.quickModelSelect.addEventListener('change', async () => {
  const chosen = el.quickModelSelect.value;
  if (!chosen) return;
  try {
    const body = state.activeLang === 'ja' && state.settings?.jaModel
      ? { jaModel: chosen }
      : state.activeLang === 'en' && state.settings?.enModel
        ? { enModel: chosen }
        : { model: chosen };
    const res = await api('/api/settings', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    state.settings = res.config;
    renderQuickModelSelect();
    showBanner(`已切换模型为 ${chosen}`);
  } catch (err) {
    showBanner(err.message, 'error');
  }
});

el.translateAllBtn.addEventListener('click', async () => {
  if (!state.activeProjectId) return;
  try {
    const statusRes = await api(
      `/api/translate/status?projectId=${encodeURIComponent(state.activeProjectId)}&lang=${state.activeLang}`
    );
    if (statusRes.job?.status === 'running') {
      await api('/api/translate/cancel', {
        method: 'POST',
        body: JSON.stringify({ projectId: state.activeProjectId, lang: state.activeLang }),
      });
      stopPolling();
      showBanner('已取消翻译任务');
      updateActionButtons();
      return;
    }

    await api('/api/translate/start', {
      method: 'POST',
      body: JSON.stringify({ projectId: state.activeProjectId, lang: state.activeLang }),
    });
    state.dirty = false;
    checkJobStatus();
  } catch (err) {
    showBanner(err.message, 'error');
  }
});

el.saveManualBtn.addEventListener('click', async () => {
  if (!state.activeProjectId) return;
  try {
    const payload = collectEditorPayload();
    const res = await api(
      `/api/articles/${encodeURIComponent(state.activeProjectId)}/translations/${state.activeLang}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    );
    state.translations[state.activeLang] = res.translation;
    state.dirty = false;
    updateActionButtons();
    await loadArticlesList();
    showBanner('已保存修改');
  } catch (err) {
    showBanner(err.message, 'error');
  }
});

el.copyAllBtn.addEventListener('click', async () => {
  const tr = state.translations[state.activeLang];
  if (!tr) return;
  const blocks = [tr.translatedTitle, ...(tr.sections || []).map((s) => s.translatedText)]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  await navigator.clipboard.writeText(blocks.join('\n\n'));
  showBanner('已复制完整外语读稿到剪贴板');
});

el.exportBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  el.exportMenu.classList.toggle('hidden');
});

document.addEventListener('click', () => el.exportMenu.classList.add('hidden'));

el.exportMenu.querySelectorAll('button').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!state.activeProjectId) return;
    const fmt = btn.dataset.format;
    window.location.href = `/api/articles/${encodeURIComponent(state.activeProjectId)}/export?lang=${state.activeLang}&format=${fmt}`;
  });
});

el.settingsBtn.addEventListener('click', openSettingsModal);
el.closeSettingsBtn.addEventListener('click', () => el.settingsModal.classList.add('hidden'));
el.cancelSettingsBtn.addEventListener('click', () => el.settingsModal.classList.add('hidden'));

el.modelFilterInput.addEventListener('input', () => {
  renderModalSelects({
    model: el.modelSelect.value,
    enModel: el.enModelSelect.value,
    jaModel: el.jaModelSelect.value,
  });
});

el.syncWhyVideoBtn.addEventListener('click', async () => {
  el.syncWhyVideoBtn.disabled = true;
  try {
    const res = await api('/api/settings/sync-whyvideo', { method: 'POST', body: '{}' });
    state.settings = res.config;
    refreshModalNoticeAndInputs();
    renderModalSelects();
    renderQuickModelSelect();
    showBanner('已从 WhyVideo 同步 OpenRouter 配置');
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    el.syncWhyVideoBtn.disabled = false;
  }
});

el.refreshModelsBtn.addEventListener('click', async () => {
  el.refreshModelsBtn.disabled = true;
  el.refreshModelsBtn.textContent = '加载中...';
  try {
    const data = await api('/api/models?force=1');
    state.models = data.models || state.models;
    renderModalSelects({
      model: el.modelSelect.value,
      enModel: el.enModelSelect.value,
      jaModel: el.jaModelSelect.value,
    });
    renderQuickModelSelect();
    showBanner(data.source === 'openrouter' ? `已拉取 ${state.models.length} 个 OpenRouter 模型` : '已使用预设模型列表');
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    el.refreshModelsBtn.disabled = false;
    el.refreshModelsBtn.textContent = '刷新列表';
  }
});

el.testConnectionBtn.addEventListener('click', async () => {
  el.testConnectionBtn.disabled = true;
  el.testConnectionBtn.textContent = '测试中...';
  el.testResultBox.className = 'test-result';
  el.testResultBox.textContent = '正在向 OpenRouter 发送测试请求...';
  el.testResultBox.classList.remove('hidden');

  try {
    const res = await api('/api/test-openrouter', {
      method: 'POST',
      body: JSON.stringify({
        baseUrl: el.baseUrlInput.value.trim(),
        apiKey: el.apiKeyInput.value.trim(),
        model: el.modelSelect.value,
      }),
    });
    if (res.ok) {
      el.testResultBox.className = 'test-result ok';
      el.testResultBox.textContent = res.message || `连接成功（耗时 ${res.latencyMs}ms）`;
    } else {
      el.testResultBox.className = 'test-result err';
      el.testResultBox.textContent = res.error || '测试失败';
    }
  } catch (err) {
    el.testResultBox.className = 'test-result err';
    el.testResultBox.textContent = err.message;
  } finally {
    el.testConnectionBtn.disabled = false;
    el.testConnectionBtn.textContent = '🔌 测试连接';
  }
});

el.saveSettingsBtn.addEventListener('click', async () => {
  try {
    const res = await api('/api/settings', {
      method: 'POST',
      body: JSON.stringify({
        model: el.modelSelect.value,
        enModel: el.enModelSelect.value,
        jaModel: el.jaModelSelect.value,
        baseUrl: el.baseUrlInput.value.trim(),
        apiKey: el.apiKeyInput.value.trim(),
      }),
    });
    state.settings = res.config;
    renderQuickModelSelect();
    el.settingsModal.classList.add('hidden');
    showBanner('引擎设置已保存');
  } catch (err) {
    showBanner(err.message, 'error');
  }
});

el.clearKeyBtn.addEventListener('click', async () => {
  try {
    const res = await api('/api/settings', {
      method: 'POST',
      body: JSON.stringify({ clearApiKey: true }),
    });
    state.settings = res.config;
    refreshModalNoticeAndInputs();
    showBanner('已清除独立 Key，恢复继承主配置');
  } catch (err) {
    showBanner(err.message, 'error');
  }
});

(async function init() {
  await Promise.all([loadSettingsAndModels(), loadArticlesList()]);
  if (state.articles.length > 0) {
    await selectArticle(state.articles[0].projectId);
  }
})();
