// publish-foreign-dub.js — Foreign dubbing modal, TTS voice profiles and foreign SRT workbench (loaded after publish-studio.js).
let englishDubPollTimer = null;
let englishDubCurrentFileNames = { audio: '', srt: '' };
let producerForeignDubLang = 'en';
let producerForeignDubRequest = 0;

async function parseJsonResponseSafely(res) {
  if (typeof res?.text !== 'function') {
    return typeof res?.json === 'function' ? await res.json() : {};
  }
  const raw = await res.text();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(raw.slice(0, 120) || ('HTTP ' + res.status));
  }
}

function updateProducerForeignDubLangUi(lang = producerForeignDubLang) {
  const targetLang = lang === 'ja' ? 'ja' : 'en';
  const enTab = document.getElementById('producerDubLangTabEn');
  const jaTab = document.getElementById('producerDubLangTabJa');
  const activeCls = 'px-3.5 py-1.5 rounded-lg text-xs font-bold bg-action text-ink-inverse transition cursor-pointer';
  const idleCls = 'px-3.5 py-1.5 rounded-lg text-xs font-semibold text-ink hover:bg-surface transition cursor-pointer';
  if (enTab) enTab.className = targetLang === 'en' ? activeCls : idleCls;
  if (jaTab) jaTab.className = targetLang === 'ja' ? activeCls : idleCls;
  const hint = document.getElementById('producerDubLangHint');
  if (hint) hint.textContent = targetLang === 'ja' ? '当前目标：日语 (日本語)' : '当前目标：英语 (English)';
  const translateBtn = document.getElementById('englishDubTranslateScriptBtn');
  if (translateBtn) {
    translateBtn.textContent = targetLang === 'ja' ? '🌐 翻译生成日语旁白稿' : '🌐 翻译生成英语旁白稿';
  }
  const genBtn = document.getElementById('englishDubGenerateBtn');
  if (genBtn && !genBtn.disabled) {
    genBtn.textContent = targetLang === 'ja' ? '🎙️ 生成日语配音' : '🎙️ 生成英语配音';
  }
  if (document.getElementById('englishDubEngine')?.value === 'bailian' && window._bailianForeignDubCatalog) {
    applyBailianCatalogForLang(targetLang);
  }
}

async function openProducerForeignDubModal(lang) {
  const modal = document.getElementById('producerForeignDubModal');
  if (!modal) return;
  if (lang === 'en' || lang === 'ja') {
    producerForeignDubLang = lang;
  }
  updateProducerForeignDubLangUi(producerForeignDubLang);
  modal.classList.remove('hidden');
  const reqId = ++producerForeignDubRequest;
  await loadProducerForeignDubState(activeProjectId, producerForeignDubLang, reqId);
}

function closeProducerForeignDubModal() {
  const modal = document.getElementById('producerForeignDubModal');
  if (modal) modal.classList.add('hidden');
}

async function switchProducerForeignDubLang(lang) {
  const targetLang = lang === 'ja' ? 'ja' : 'en';
  producerForeignDubLang = targetLang;
  updateProducerForeignDubLangUi(targetLang);
  const reqId = ++producerForeignDubRequest;
  await loadProducerForeignDubState(activeProjectId, targetLang, reqId);
}

function openProducerForeignDubFromPublish(lang) {
  const targetLang = lang === 'ja' || lang === 'en' ? lang : (publishActiveLang === 'ja' ? 'ja' : 'en');
  if (typeof switchWorkspaceTab === 'function') {
    switchWorkspaceTab('producer');
  }
  void openProducerForeignDubModal(targetLang);
}

async function loadProducerForeignDubState(project, lang = producerForeignDubLang, reqId = ++producerForeignDubRequest) {
  stopEnglishDubPolling();
  onEnglishDubEngineChange();
  const targetLang = lang === 'ja' ? 'ja' : 'en';
  const scriptFileEl = document.getElementById('englishDubScriptFile');
  if (scriptFileEl) scriptFileEl.value = '';
  void loadEnglishDubVoiceboxProfiles(false, targetLang);
  setEnglishDubStatus('正在读取' + (targetLang === 'ja' ? '日语' : '英语') + '配音状态…');
  try {
    const langQuery = targetLang === 'ja' ? '&lang=ja' : '';
    const res = await fetch('/api/publish/english-dub?project=' + encodeURIComponent(project) + langQuery, { cache: 'no-store' });
    const data = await parseJsonResponseSafely(res);
    if (!res.ok) throw new Error(data?.error || '读取配音状态失败');
    if (project !== activeProjectId || reqId !== producerForeignDubRequest) return;
    applyEnglishDubArtifacts(data, { updateScript: true, syncToCaptions: false, lang: targetLang });
    if (data.job) {
      applyEnglishDubJobStatus(data.job, targetLang);
      if (['preparing', 'translating', 'generating', 'transcribing'].includes(data.job.status)) {
        pollEnglishDubStatus(project, targetLang);
      }
    } else if (data.audioUrl) {
      const durText = data.durationSec ? '（时长 ' + data.durationSec + 's）' : '';
      setEnglishDubStatus('✅ 已载入本工程' + (targetLang === 'ja' ? '日语' : '英语') + '配音音频' + durText + '。', { tone: 'success' });
    } else {
      setEnglishDubStatus('点击上方按钮，自动基于中文终稿翻译为' + (targetLang === 'ja' ? '日语' : '英语') + '并生成独立配音音轨。');
    }
  } catch (err) {
    if (project === activeProjectId && reqId === producerForeignDubRequest) {
      setEnglishDubStatus('读取配音状态失败：' + err.message, { tone: 'error' });
    }
  }
}

function stopEnglishDubPolling() {
  if (englishDubPollTimer) {
    clearInterval(englishDubPollTimer);
    englishDubPollTimer = null;
  }
}

function setEnglishDubStatus(message, { tone = 'muted' } = {}) {
  const el = document.getElementById('englishDubStatus');
  if (!el) return;
  const toneClass = tone === 'error' ? 'text-danger' : tone === 'success' ? 'text-ok' : 'text-ink-muted';
  el.textContent = message;
  el.className = 'text-xs ' + toneClass;
}

function setPublishForeignDubStatus(message, { tone = 'muted' } = {}) {
  const el = document.getElementById('publishForeignDubStatus');
  if (!el) return;
  const toneClass = tone === 'error' ? 'text-danger' : tone === 'success' ? 'text-ok' : 'text-ink-muted';
  el.textContent = message;
  el.className = 'text-xs ' + toneClass;
}

function populatePublishElevenlabsSelect(voices = []) {
  const select = document.getElementById('englishDubElevenlabsVoiceId');
  if (!select) return;
  const list = Array.isArray(voices) ? voices : [];
  const prev = select.value || (() => { try { return localStorage.getItem('whyvideo_elevenlabs_voice_id') || ''; } catch { return ''; } })();
  select.replaceChildren();
  if (!list.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '暂无可用音色，请点右侧拉取';
    select.appendChild(opt);
    return;
  }
  const customVoices = list.filter((v) => v.category !== 'premade');
  const premadeVoices = list.filter((v) => v.category === 'premade');
  const appendGroup = (label, items) => {
    if (!items.length) return;
    const grp = document.createElement('optgroup');
    grp.label = label;
    for (const v of items) {
      const opt = document.createElement('option');
      opt.value = v.voice_id;
      const catTag = v.category === 'cloned' ? '[克隆]' : v.category === 'professional' ? '[专业]' : v.category === 'generated' ? '[生成]' : '';
      opt.textContent = catTag ? `${catTag} ${v.name}` : v.name;
      grp.appendChild(opt);
    }
    select.appendChild(grp);
  };
  appendGroup(`我的定制/克隆音色 (${customVoices.length})`, customVoices);
  appendGroup(`ElevenLabs 官方预设 (${premadeVoices.length})`, premadeVoices);
  if (prev && list.some((v) => v.voice_id === prev)) {
    select.value = prev;
  } else if (list[0]?.voice_id) {
    select.value = list[0].voice_id;
  }
  try {
    if (select.value) localStorage.setItem('whyvideo_elevenlabs_voice_id', select.value);
  } catch {}
}

async function loadPublishElevenlabsVoices(showNotice = false) {
  const select = document.getElementById('englishDubElevenlabsVoiceId');
  const btn = document.getElementById('btnFetchPublishElevenlabsVoices');
  if (!select) return;
  if (!showNotice && Array.isArray(window._elevenlabsVoices) && window._elevenlabsVoices.length > 0) {
    populatePublishElevenlabsSelect(window._elevenlabsVoices);
    return;
  }
  const apiKey = (() => {
    try {
      const inputVal = (document.getElementById('elevenlabsKeyInput')?.value || '').trim();
      return inputVal || (localStorage.getItem('whyvideo_elevenlabs_api_key') || '').trim();
    } catch {
      return '';
    }
  })();
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ 拉取中...';
  }
  try {
    const res = await fetch('/api/elevenlabs/voices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey }),
    });
    const data = await res.json();
    if (!res.ok || !data?.ok) throw new Error(data?.error || '拉取 ElevenLabs 音色失败');
    const voices = Array.isArray(data.voices) ? data.voices : [];
    window._elevenlabsVoices = voices;
    populatePublishElevenlabsSelect(voices);
    if (showNotice) {
      setEnglishDubStatus(`已拉取 ${voices.length} 个 ElevenLabs 音色。`, { tone: 'success' });
      if (typeof showToast === 'function') showToast(`✅ 已拉取 ${voices.length} 个 ElevenLabs 音色`);
    }
  } catch (err) {
    if (showNotice) {
      setEnglishDubStatus('拉取 ElevenLabs 音色失败：' + err.message, { tone: 'error' });
      if (typeof showToast === 'function') showToast('❌ ' + err.message);
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '拉取音色';
    }
  }
}

function renameCurrentForeignDubBailianVoice() {
  const voiceSel = document.getElementById('englishDubBailianVoice');
  const voiceId = voiceSel?.value;
  if (!voiceId) {
    if (typeof showToast === 'function') showToast('请先选择一个百炼音色');
    return;
  }
  const getter = typeof window.getSharedBailianVoiceAlias === 'function'
    ? window.getSharedBailianVoiceAlias
    : () => '';
  const setter = typeof window.setSharedBailianVoiceAlias === 'function'
    ? window.setSharedBailianVoiceAlias
    : () => {};
  const cur = getter(voiceId);
  const input = typeof window.prompt === 'function' ? window.prompt('为该百炼音色设置自定义中文显示名称（例如：解说男声、英语女声）：', cur) : null;
  if (input !== null) {
    setter(voiceId, input);
    populateEnglishDubBailianVoices();
    if (window._bailianVoiceCatalog && typeof populateAudioBailianCatalog === 'function') {
      try { populateAudioBailianCatalog(window._bailianVoiceCatalog); } catch {}
    }
    if (typeof showToast === 'function') showToast('✅ 音色别名已更新为：' + (input.trim() || '默认'));
  }
}

function formatBailianVoiceLabel(v) {
  if (!v || !v.voiceId) return '';
  if (v.builtin) return v.label || v.voiceId;
  const alias = typeof window.getSharedBailianVoiceAlias === 'function'
    ? window.getSharedBailianVoiceAlias(v.voiceId)
    : '';
  const modelTag = (v.targetModel || '').replace(/^qwen-audio-/, '').replace(/-tts-/, '-') || 'custom';
  const shortId = v.voiceId.length > 8 ? v.voiceId.slice(-6) : v.voiceId;
  if (alias) {
    return `[${modelTag}] ⭐ ${alias} (${shortId})`;
  }
  const timePart = v.createdAt ? ' (' + v.createdAt.slice(5, 16) + ')' : '';
  return `[${modelTag}] 复刻音色 · ...${v.voiceId.slice(-8)}${timePart}`;
}

function applyBailianCatalogForLang(lang = producerForeignDubLang) {
  const catalog = window._bailianForeignDubCatalog;
  const modelSel = document.getElementById('englishDubBailianModel');
  if (!catalog || !modelSel) return;
  const targetLang = lang === 'ja' ? 'ja' : 'en';
  const models = Array.isArray(catalog.models) && catalog.models.length
    ? catalog.models
    : ['qwen-audio-3.1-tts-flash', 'qwen-audio-3.0-tts-plus'];
  modelSel.innerHTML = '';
  for (const m of models) {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m;
    modelSel.appendChild(opt);
  }
  let savedModel = '';
  try { savedModel = localStorage.getItem('whyvideo_bailian_dub_model_' + targetLang) || ''; } catch {}
  if (savedModel && models.includes(savedModel)) {
    modelSel.value = savedModel;
  } else if (catalog.defaultModel && models.includes(catalog.defaultModel)) {
    modelSel.value = catalog.defaultModel;
  }
  populateEnglishDubBailianVoices();
}

function populateEnglishDubBailianVoices() {
  const catalog = window._bailianForeignDubCatalog;
  const modelSel = document.getElementById('englishDubBailianModel');
  const voiceSel = document.getElementById('englishDubBailianVoice');
  if (!modelSel || !voiceSel) return;
  const allVoices = Array.isArray(catalog?.voices) ? catalog.voices : [];
  voiceSel.innerHTML = '';
  if (!allVoices.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '暂无可用音色';
    voiceSel.appendChild(opt);
    return;
  }
  for (const v of allVoices) {
    const opt = document.createElement('option');
    opt.value = v.voiceId;
    opt.textContent = formatBailianVoiceLabel(v);
    voiceSel.appendChild(opt);
  }
  const targetLang = producerForeignDubLang === 'ja' ? 'ja' : 'en';
  let savedVoice = '';
  try { savedVoice = localStorage.getItem('whyvideo_bailian_dub_voice_' + targetLang) || ''; } catch {}
  if (savedVoice && allVoices.some((v) => v.voiceId === savedVoice)) {
    voiceSel.value = savedVoice;
  } else {
    const selectedModel = modelSel.value || 'qwen-audio-3.0-tts-plus';
    const matched = allVoices.find((v) => !v.builtin && v.targetModel === selectedModel)
      || allVoices.find((v) => !v.builtin)
      || allVoices.find((v) => v.voiceId === catalog?.defaultVoice)
      || allVoices[0];
    voiceSel.value = matched.voiceId;
  }
  const picked = allVoices.find((v) => v.voiceId === voiceSel.value);
  if (picked?.targetModel) {
    modelSel.value = picked.targetModel;
  }
}

function onEnglishDubBailianModelChange() {
  const modelSel = document.getElementById('englishDubBailianModel');
  const voiceSel = document.getElementById('englishDubBailianVoice');
  const targetLang = producerForeignDubLang === 'ja' ? 'ja' : 'en';
  if (modelSel?.value) {
    try { localStorage.setItem('whyvideo_bailian_dub_model_' + targetLang, modelSel.value); } catch {}
  }
  const allVoices = Array.isArray(window._bailianForeignDubCatalog?.voices) ? window._bailianForeignDubCatalog.voices : [];
  if (allVoices.length && voiceSel && modelSel?.value) {
    const cur = allVoices.find((v) => v.voiceId === voiceSel.value);
    if (!cur || (cur.targetModel && cur.targetModel !== modelSel.value)) {
      const matched = allVoices.find((v) => !v.targetModel || v.targetModel === modelSel.value);
      if (matched) {
        voiceSel.value = matched.voiceId;
        try { localStorage.setItem('whyvideo_bailian_dub_voice_' + targetLang, matched.voiceId); } catch {}
      }
    }
  }
}

function onEnglishDubBailianVoiceChange() {
  const modelSel = document.getElementById('englishDubBailianModel');
  const voiceSel = document.getElementById('englishDubBailianVoice');
  const targetLang = producerForeignDubLang === 'ja' ? 'ja' : 'en';
  if (voiceSel?.value) {
    try { localStorage.setItem('whyvideo_bailian_dub_voice_' + targetLang, voiceSel.value); } catch {}
    const allVoices = Array.isArray(window._bailianForeignDubCatalog?.voices) ? window._bailianForeignDubCatalog.voices : [];
    const picked = allVoices.find((v) => v.voiceId === voiceSel.value);
    if (picked?.targetModel && modelSel) {
      modelSel.value = picked.targetModel;
      try { localStorage.setItem('whyvideo_bailian_dub_model_' + targetLang, picked.targetModel); } catch {}
    }
  }
}

async function loadEnglishDubBailianVoices(forceToast = false) {
  if (!forceToast && window._bailianForeignDubCatalog) {
    applyBailianCatalogForLang(producerForeignDubLang);
    return;
  }
  const btn = document.getElementById('btnFetchEnglishDubBailianVoices');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '刷新中…';
  }
  try {
    const res = await fetch('/api/bailian/voices', { cache: 'no-store' });
    const data = await parseJsonResponseSafely(res);
    if (!res.ok || !data?.ok) throw new Error(data?.error || '获取百炼音色失败');
    window._bailianForeignDubCatalog = data;
    applyBailianCatalogForLang(producerForeignDubLang);
    if (forceToast) {
      const customCount = (Array.isArray(data.voices) ? data.voices : []).filter((v) => !v.builtin).length;
      setEnglishDubStatus(`已拉取 ${customCount} 个百炼复刻音色。`, { tone: 'success' });
      if (typeof showToast === 'function') showToast(`✅ 已拉取 ${customCount} 个百炼复刻音色`);
    }
  } catch (err) {
    if (forceToast) {
      setEnglishDubStatus('获取百炼音色失败：' + err.message, { tone: 'error' });
      if (typeof showToast === 'function') showToast('❌ ' + err.message);
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '刷新音色';
    }
  }
}

function onEnglishDubEngineChange() {
  const engine = document.getElementById('englishDubEngine')?.value || 'voicebox';
  const vbRow = document.getElementById('englishDubVoiceboxRow');
  const elRow = document.getElementById('englishDubElevenlabsRow');
  const blRow = document.getElementById('englishDubBailianRow');
  if (vbRow) vbRow.classList.toggle('hidden', engine !== 'voicebox');
  if (elRow) elRow.classList.toggle('hidden', engine !== 'elevenlabs');
  if (blRow) blRow.classList.toggle('hidden', engine !== 'bailian');
  if (engine === 'elevenlabs') {
    void loadPublishElevenlabsVoices(false);
  } else if (engine === 'bailian') {
    void loadEnglishDubBailianVoices(false);
  }
}

async function loadEnglishDubVoiceboxProfiles(forceToast = false, lang = producerForeignDubLang) {
  const sel = document.getElementById('englishDubVoiceboxProfile');
  if (!sel) return;
  try {
    const res = await fetch('/api/voicebox/profiles', { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok || !data?.ok) throw new Error(data?.error || '获取 Voicebox 音色失败');
    const prev = sel.value;
    const profiles = Array.isArray(data.profiles) ? data.profiles : [];
    const targetPrefix = lang === 'ja' ? 'ja' : 'en';
    const optionsHtml = [`<option value="">自动选择${targetPrefix === 'ja' ? '日语' : '英语'}音色</option>`];
    for (const p of profiles) {
      const langTag = p.language ? ' [' + p.language + ']' : '';
      const safeId = String(p.id || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const safeName = String(p.name || p.id || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      optionsHtml.push('<option value="' + safeId + '">' + safeName + langTag + '</option>');
    }
    sel.innerHTML = optionsHtml.join('');
    if (prev && profiles.some((p) => p.id === prev)) {
      sel.value = prev;
    } else {
      const matchedProfile = profiles.find((p) => new RegExp('^' + targetPrefix, 'i').test(String(p.language || '')));
      if (matchedProfile) sel.value = matchedProfile.id;
    }
    if (forceToast && typeof showToast === 'function') {
      showToast('已加载 ' + profiles.length + ' 个 Voicebox 音色');
    }
  } catch (err) {
    if (forceToast && typeof showToast === 'function') {
      showToast('Voicebox 未启动或无法连接：' + err.message);
    }
  }
}

function applyEnglishDubArtifacts(data, { updateScript = true, syncToCaptions = true, lang = '' } = {}) {
  if (!data) return;
  if (data.copy && typeof data.copy === 'object') {
    for (const code of ['zh', 'en', 'ja']) {
      const serverLangCopy = data.copy[code];
      if (serverLangCopy && typeof serverLangCopy === 'object') {
        const cur = publishLangDrafts[code] || {};
        if (!cur.title && !cur.description && (serverLangCopy.title || serverLangCopy.description)) {
          publishLangDrafts[code] = {
            title: serverLangCopy.title || '',
            description: serverLangCopy.description || '',
            tags: serverLangCopy.tags || '',
            coverKeywords: serverLangCopy.coverKeywords || '',
          };
          if (publishActiveLang === code) applyPublishDraftToForm(code);
        }
      }
    }
  }
  const scriptEl = document.getElementById('englishDubScript');
  if (updateScript && scriptEl) {
    scriptEl.value = data.scriptText || '';
  }
  const publishScriptEl = document.getElementById('publishForeignNarrationScript');
  if (publishScriptEl) publishScriptEl.value = data.scriptText || '';
  const publishScriptBox = document.getElementById('publishForeignNarrationBox');
  if (publishScriptBox) publishScriptBox.classList.toggle('hidden', !['en', 'ja'].includes(data.lang || lang || producerForeignDubLang));
  englishDubCurrentFileNames.audio = data.audioFileName || '';
  englishDubCurrentFileNames.srt = data.srtFileName || '';

  const audioTargets = [
    { audioId: 'englishDubAudio', dlId: 'englishDubAudioDownload' },
    { audioId: 'publishForeignDubAudio', dlId: 'publishForeignDubDownload' },
  ];
  for (const { audioId, dlId } of audioTargets) {
    const audioEl = document.getElementById(audioId);
    const audioDlEl = document.getElementById(dlId);
    if (data.audioUrl) {
      if (audioEl) {
        audioEl.src = data.audioUrl;
        audioEl.classList.remove('hidden');
      }
      if (audioDlEl) {
        audioDlEl.href = data.audioUrl;
        audioDlEl.download = data.audioFileName || (activeProjectId + '_' + (data.lang || producerForeignDubLang) + '.mp3');
        audioDlEl.classList.remove('hidden');
      }
    } else {
      if (audioEl) {
        audioEl.removeAttribute?.('src');
        audioEl.load?.();
        audioEl.classList.add('hidden');
      }
      if (audioDlEl) {
        audioDlEl.removeAttribute?.('href');
        audioDlEl.classList.add('hidden');
      }
    }
  }

  const srtEl = document.getElementById('englishDubSrt');
  if (srtEl && typeof data.srtText === 'string') {
    srtEl.value = data.srtText;
  }
  const srtDlEl = document.getElementById('englishDubSrtDownload');
  if (srtDlEl) {
    if (data.srtUrl) {
      srtDlEl.href = data.srtUrl;
      srtDlEl.download = data.srtFileName || (activeProjectId + '_' + (data.lang || producerForeignDubLang) + '.srt');
      srtDlEl.classList.remove('hidden');
    } else {
      srtDlEl.removeAttribute?.('href');
      srtDlEl.classList.add('hidden');
    }
  }
  const artifactLang = data.lang || lang || (syncToCaptions ? publishActiveLang : producerForeignDubLang);
  if (['en', 'ja'].includes(artifactLang)) {
    if (typeof publishLangAudio === 'object' && publishLangAudio) {
      publishLangAudio[artifactLang] = Boolean(data.audioUrl);
    }
    if (typeof data.srtText === 'string' && data.srtText.trim()) {
      publishLangCaptions[artifactLang] = data.srtText;
    }
  }
  if (syncToCaptions && publishActiveLang !== 'zh' && typeof data.srtText === 'string') {
    const captionsEl = document.getElementById('publishCaptions');
    if (captionsEl) captionsEl.value = data.srtText;
  }
  refreshYoutubeBundleSummary();
}

function applyEnglishDubJobStatus(job, lang = producerForeignDubLang) {
  const genBtn = document.getElementById('englishDubGenerateBtn');
  const cancelBtn = document.getElementById('englishDubCancelBtn');
  const targetLang = job?.lang || lang || producerForeignDubLang;
  const status = job?.status || 'idle';
  const busy = ['preparing', 'translating', 'generating', 'transcribing'].includes(status);
  const idleBtnText = targetLang === 'ja'
    ? '🎙️ 生成日语配音'
    : '🎙️ 生成英语配音';
  if (genBtn) {
    genBtn.disabled = busy;
    genBtn.textContent = busy ? '⏳ 正在处理…' : idleBtnText;
  }
  if (cancelBtn) {
    cancelBtn.classList.toggle('hidden', !busy);
  }
  if (busy) {
    setEnglishDubStatus(job.progressText || '正在后台翻译并生成配音…');
  } else if (status === 'completed') {
    const durText = job.durationSec ? '（时长 ' + job.durationSec + 's）' : '';
    setEnglishDubStatus('✅ ' + (job.progressText || '外语配音已生成') + durText, { tone: 'success' });
  } else if (status === 'failed') {
    setEnglishDubStatus('❌ 生成失败：' + (job.error || '未知错误'), { tone: 'error' });
  } else if (status === 'cancelled') {
    setEnglishDubStatus('已取消配音任务。');
  }
}

function pollEnglishDubStatus(project, lang = producerForeignDubLang) {
  stopEnglishDubPolling();
  const targetLang = lang === 'ja' ? 'ja' : 'en';
  englishDubPollTimer = setInterval(async () => {
    if (activeProjectId !== project) {
      stopEnglishDubPolling();
      return;
    }
    try {
      const res = await fetch('/api/publish/english-dub/status?project=' + encodeURIComponent(project) + '&lang=' + encodeURIComponent(targetLang), { cache: 'no-store' });
      const data = await parseJsonResponseSafely(res);
      if (activeProjectId !== project) return;
      const job = data?.job || null;
      applyEnglishDubJobStatus(job, targetLang);
      const status = job?.status || 'idle';
      if (!['preparing', 'translating', 'generating', 'transcribing'].includes(status)) {
        stopEnglishDubPolling();
        if (data?.artifacts) {
          applyEnglishDubArtifacts(data.artifacts, { updateScript: true, syncToCaptions: publishActiveLang === targetLang, lang: targetLang });
        }
        if (publishActiveLang === targetLang && data?.artifacts?.audioUrl) {
          const durText = data.artifacts.durationSec ? '（时长 ' + data.artifacts.durationSec + 's）' : '';
          setPublishForeignDubStatus('✅ 已载入' + (targetLang === 'ja' ? '日语' : '英语') + '配音音轨' + durText + '，可直接试听或下载。', { tone: 'success' });
        }
        if (status === 'completed' && typeof showToast === 'function') {
          showToast((targetLang === 'ja' ? '日语' : '英语') + '配音音轨已生成');
        }
      }
    } catch {}
  }, 2000);
}

async function loadEnglishDubState(project, request, lang = 'en', { hydrateOnly = false } = {}) {
  const targetLang = lang === 'ja' ? 'ja' : 'en';
  try {
    const langQuery = targetLang === 'ja' ? '&lang=ja' : '';
    const res = await fetch('/api/publish/english-dub?project=' + encodeURIComponent(project) + langQuery, { cache: 'no-store' });
    const data = await parseJsonResponseSafely(res);
    if (!res.ok) throw new Error(data?.error || '读取配音状态失败');
    if (project !== activeProjectId || request !== publishRequest) return;
    applyEnglishDubArtifacts(data, { updateScript: !hydrateOnly, syncToCaptions: !hydrateOnly && publishActiveLang === targetLang, lang: targetLang });
    if (hydrateOnly) return;
    const langLabel = targetLang === 'ja' ? '日语' : '英语';
    if (data.job && ['preparing', 'translating', 'generating', 'transcribing'].includes(data.job.status)) {
      setPublishForeignDubStatus('⏳ 正在视觉分镜台后台生成' + langLabel + '配音：' + (data.job.progressText || '处理中…'));
    } else if (data.audioUrl) {
      const durText = data.durationSec ? '（时长 ' + data.durationSec + 's）' : '';
      setPublishForeignDubStatus('✅ 已载入本工程' + langLabel + '配音音轨' + durText + '，可直接试听或下载。', { tone: 'success' });
    } else {
      setPublishForeignDubStatus('⚠️ 尚未在分镜台生成' + langLabel + '配音音轨（可在第二步「视觉分镜台 → 外语配音」中生成）。', { tone: 'warn' });
    }
  } catch (err) {
    if (!hydrateOnly && project === activeProjectId && request === publishRequest) {
      setPublishForeignDubStatus('读取配音状态失败：' + err.message, { tone: 'error' });
    }
  }
}

async function translateScriptForDub() {
  const project = activeProjectId;
  const targetLang = producerForeignDubLang === 'ja' ? 'ja' : 'en';
  const langLabel = targetLang === 'ja' ? '日语' : '英语';
  setEnglishDubStatus('正在从中文终稿按段落翻译' + langLabel + '旁白稿，请稍候…');
  try {
    const res = await fetch('/api/publish/translate-script?project=' + encodeURIComponent(project), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetLang }),
    });
    const data = await parseJsonResponseSafely(res);
    if (!res.ok) throw new Error(data?.error || '翻译旁白稿失败');
    if (project !== activeProjectId) return;
    const scriptEl = document.getElementById('englishDubScript');
    if (scriptEl) scriptEl.value = data.scriptText || '';
    setEnglishDubStatus('✅ 已生成' + langLabel + '旁白稿。', { tone: 'success' });
    if (typeof showToast === 'function') showToast('已翻译' + langLabel + '旁白稿');
  } catch (err) {
    if (project === activeProjectId) {
      setEnglishDubStatus('翻译旁白稿失败：' + err.message, { tone: 'error' });
    }
  }
}

async function translatePublishSrt(explicitLang) {
  const project = activeProjectId;
  const targetLang = explicitLang === 'ja' || explicitLang === 'en'
    ? explicitLang
    : (publishActiveLang === 'ja' ? 'ja' : 'en');
  const langLabel = targetLang === 'ja' ? '日语' : '英语';
  if (publishActiveLang !== targetLang) {
    await switchPublishLanguage(targetLang);
  }
  const btn = document.getElementById('publishTranslateSrtBtn');
  const statusEl = document.getElementById('publishCaptionTranslateStatus');
  if (btn) {
    btn.disabled = true;
    btn.textContent = `⏳ 正在生成${langLabel}字幕…`;
  }
  if (statusEl) {
    statusEl.className = 'text-xs text-ink-muted';
    statusEl.textContent = `⏳ 正在按中文字幕时间轴生成${langLabel}字幕 (.srt)，请稍候…`;
  }
  try {
    const sourceSrt = (publishLangCaptions.zh || '').trim();
    const res = await fetch('/api/publish/translate-srt?project=' + encodeURIComponent(project), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetLang, ...(sourceSrt ? { sourceSrt } : {}) }),
    });
    const data = await parseJsonResponseSafely(res);
    if (!res.ok) throw new Error(data?.error || '翻译字幕失败');
    if (project !== activeProjectId) return;

    publishLangCaptions[targetLang] = data.srtText || '';
    englishDubCurrentFileNames.srt = data.fileName || (project + '_' + targetLang + '.srt');
    if (publishActiveLang === targetLang) {
      const captionsEl = document.getElementById('publishCaptions');
      if (captionsEl) captionsEl.value = data.srtText || '';
      const summaryEl = document.getElementById('publishCaptionSummary');
      if (summaryEl) summaryEl.textContent = `已加载${langLabel}字幕（${data.cueCount || 0} 条）`;
      const detailsEl = document.getElementById('publishSrtDetails');
      if (detailsEl) detailsEl.open = true;
    }
    if (statusEl) {
      statusEl.className = 'text-xs text-ok';
      statusEl.textContent = `✅ 已生成${langLabel}字幕（共 ${data.cueCount || 0} 条，时间轴与中文字幕完全同步），已保存至 output/${englishDubCurrentFileNames.srt}`;
    }
    refreshYoutubeBundleSummary();
    if (typeof showToast === 'function') showToast(`✅ 已生成并保存${langLabel}字幕 (.srt)`);
  } catch (err) {
    if (project === activeProjectId && statusEl) {
      statusEl.className = 'text-xs text-danger';
      statusEl.textContent = `翻译${langLabel}字幕失败：${err.message}`;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = publishActiveLang === 'ja'
        ? '🌐 按中文字幕时间轴生成日语字幕'
        : '🌐 按中文字幕时间轴生成英语字幕';
    }
  }
}

async function startEnglishDubGenerate() {
  const project = activeProjectId;
  const lang = producerForeignDubLang === 'ja' ? 'ja' : 'en';
  const langLabel = lang === 'ja' ? '日语' : '英语';
  const text = (document.getElementById('englishDubScript')?.value || '').trim();
  const engine = document.getElementById('englishDubEngine')?.value || 'voicebox';
  const profileId = engine === 'voicebox' ? (document.getElementById('englishDubVoiceboxProfile')?.value || '') : '';
  const modelId = engine === 'bailian' ? (document.getElementById('englishDubBailianModel')?.value || '').trim() : '';
  const voiceId = engine === 'elevenlabs'
    ? ((document.getElementById('englishDubElevenlabsVoiceId')?.value || '').trim()
      || (() => { try { return (localStorage.getItem('whyvideo_elevenlabs_voice_id') || '').trim(); } catch { return ''; } })())
    : engine === 'bailian'
      ? (document.getElementById('englishDubBailianVoice')?.value || '').trim()
      : '';
  const apiKey = engine === 'elevenlabs'
    ? (() => {
      try {
        const inputVal = (document.getElementById('elevenlabsKeyInput')?.value || '').trim();
        return inputVal || (localStorage.getItem('whyvideo_elevenlabs_api_key') || '').trim();
      } catch {
        return '';
      }
    })()
    : engine === 'bailian'
      ? (() => {
        try {
          return (localStorage.getItem('whyvideo_bailian_api_key') || '').trim();
        } catch {
          return '';
        }
      })()
      : '';
  setEnglishDubStatus(text ? `⏳ 正在启动${langLabel}配音生成…` : `⏳ 正在启动：自动翻译中文终稿 → ${langLabel}配音…`);
  try {
    const res = await fetch('/api/publish/english-dub/generate?project=' + encodeURIComponent(project), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang, text, autoTranslate: !text, engine, profileId, voiceId, modelId, apiKey }),
    });
    const data = await parseJsonResponseSafely(res);
    if (!res.ok) throw new Error(data?.error || '启动生成任务失败');
    if (project !== activeProjectId) return;
    applyEnglishDubJobStatus(data.job, lang);
    pollEnglishDubStatus(project, lang);
  } catch (err) {
    if (project === activeProjectId) {
      setEnglishDubStatus('启动失败：' + err.message, { tone: 'error' });
    }
  }
}

async function cancelEnglishDubGenerate() {
  const project = activeProjectId;
  const lang = producerForeignDubLang === 'ja' ? 'ja' : 'en';
  try {
    await fetch('/api/publish/english-dub/cancel?project=' + encodeURIComponent(project), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang }),
    });
    setEnglishDubStatus('正在取消配音任务…');
  } catch {}
}

async function savePublishCurrentSrt() {
  const project = activeProjectId;
  const lang = publishActiveLang === 'ja' ? 'ja' : 'en';
  const statusEl = document.getElementById('publishCaptionTranslateStatus');
  const srt = (document.getElementById('publishCaptions')?.value || document.getElementById('englishDubSrt')?.value || '');
  if (!srt.trim()) {
    if (statusEl) {
      statusEl.className = 'text-xs text-danger';
      statusEl.textContent = '当前没有可保存的 SRT 内容。';
    }
    return;
  }
  try {
    const res = await fetch('/api/publish/english-dub/save-srt?project=' + encodeURIComponent(project), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang, srt }),
    });
    const data = await parseJsonResponseSafely(res);
    if (!res.ok) throw new Error(data?.error || '保存失败');
    if (project !== activeProjectId) return;
    englishDubCurrentFileNames.srt = data.fileName || (project + '_' + lang + '.srt');
    if (statusEl) {
      statusEl.className = 'text-xs text-ok';
      statusEl.textContent = '✅ 已保存 SRT 到工程 output/' + englishDubCurrentFileNames.srt;
    }
    if (typeof showToast === 'function') showToast('已保存 ' + englishDubCurrentFileNames.srt);
  } catch (err) {
    if (project === activeProjectId && statusEl) {
      statusEl.className = 'text-xs text-danger';
      statusEl.textContent = '保存失败：' + err.message;
    }
  }
}

async function saveEnglishDubSrt() {
  return await savePublishCurrentSrt();
}

function downloadEnglishDubSrt() {
  return downloadPublishCaptions();
}

document.getElementById('englishDubScriptFile')?.addEventListener?.('change', async function () {
  const file = this.files && this.files[0];
  if (!file) return;
  try {
    const content = await file.text();
    const el = document.getElementById('englishDubScript');
    if (el) el.value = content;
    setEnglishDubStatus('已导入英文稿：' + file.name);
  } catch (err) {
    setEnglishDubStatus('读取英文稿文件失败：' + err.message, { tone: 'error' });
  }
});
