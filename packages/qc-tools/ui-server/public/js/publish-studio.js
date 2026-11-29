let publishRequest = 0;
let publishCaptionRequest = 0;
let publishCoverRequest = 0;
let publishGeneratedCoverUrl = '';
let publishResolvedVideo = { project: '', url: '' };
let publishActiveLang = 'zh';
let publishLangDrafts = { zh: {}, en: {}, ja: {} };
let publishLangCaptions = { zh: '', en: '', ja: '' };
let publishLangAudio = { zh: false, en: false, ja: false };
let youtubeFirstMissingForeignLang = '';
const PUBLISH_LANG_META = {
  zh: { label: '中文', ytCode: 'zh-Hans' },
  en: { label: 'English', ytCode: 'en' },
  ja: { label: '日本語', ytCode: 'ja' },
};

function getPublishStorageKey(project, lang = 'zh') {
  return lang === 'zh' ? ('whyvideo_publish_' + project) : ('whyvideo_publish_' + project + '_' + lang);
}

function readLocalPublishDraft(project, lang = 'zh') {
  try {
    return JSON.parse(localStorage.getItem(getPublishStorageKey(project, lang)) || '{}') || {};
  } catch {
    return {};
  }
}

const publishCopySaveTimers = new Map();

function hasDraftContent(draft) {
  return Boolean(
    draft &&
    (String(draft.title || '').trim() ||
      String(draft.description || '').trim() ||
      String(draft.tags || '').trim() ||
      String(draft.coverKeywords || '').trim())
  );
}

function writeLocalPublishDraft(project, lang, draft) {
  try {
    localStorage.setItem(getPublishStorageKey(project, lang), JSON.stringify(draft));
  } catch {}
}

async function savePublishDraftToServer(project, lang, draft) {
  if (!project) return;
  try {
    await fetch('/api/publish/copy?project=' + encodeURIComponent(project), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang, ...draft }),
    });
  } catch {}
}

function scheduleSavePublishDraftToServer(project, lang, draft) {
  if (!project) return;
  const key = project + ':' + lang;
  const prev = publishCopySaveTimers.get(key);
  if (prev) clearTimeout(prev);
  const snapshot = { ...draft };
  const timer = setTimeout(() => {
    publishCopySaveTimers.delete(key);
    void savePublishDraftToServer(project, lang, snapshot);
  }, 600);
  publishCopySaveTimers.set(key, timer);
}

function captureCurrentPublishFormToDraft(project = activeProjectId, lang = publishActiveLang, { syncServer = true } = {}) {
  if (!project) return {};
  const draft = {
    title: document.getElementById('publishTitle')?.value || '',
    description: document.getElementById('publishDescription')?.value || '',
    tags: document.getElementById('publishTags')?.value || '',
    coverKeywords: document.getElementById('publishCoverKeywords')?.value || '',
    updatedAt: new Date().toISOString(),
  };
  publishLangDrafts[lang] = draft;
  writeLocalPublishDraft(project, lang, draft);
  if (syncServer) {
    scheduleSavePublishDraftToServer(project, lang, draft);
  }
  refreshYoutubeBundleSummary();
  return draft;
}

function mergeMultilingualTags(drafts, maxLen = 500) {
  const seen = new Set();
  const merged = [];
  for (const code of ['zh', 'en', 'ja']) {
    const raw = String(drafts?.[code]?.tags || '');
    for (const part of raw.split(/[,，\n]/)) {
      const tag = part.trim();
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      const candidate = [...merged, tag];
      const encodedLen = candidate.map((t) => (t.includes(' ') ? '"' + t + '"' : t)).join(',').length;
      if (encodedLen > maxLen) continue;
      seen.add(key);
      merged.push(tag);
    }
  }
  return merged;
}

function buildYoutubeDescription(description, tags) {
  const original = String(description || '').trim();
  const hashtagPattern = /[#＃]([\p{L}\p{M}\p{N}_]+)/gu;
  const seen = new Set([...original.matchAll(hashtagPattern)].map((m) => m[1].toLowerCase()));
  const additions = [];
  const parts = Array.isArray(tags) ? tags : String(tags || '').split(/[,，\n]/);
  for (const part of parts) {
    const tag = String(part).normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}_]/gu, '');
    if (!tag || seen.has(tag.toLowerCase()) || seen.size >= 15) continue;
    const candidate = original + (original ? '\n\n' : '') + [...additions, '#' + tag].join(' ');
    if (new TextEncoder().encode(candidate).length > 5000) continue;
    seen.add(tag.toLowerCase());
    additions.push('#' + tag);
  }
  return additions.length ? original + (original ? '\n\n' : '') + additions.join(' ') : original;
}

function getSelectedYoutubePublishLangs() {
  const map = [
    ['zh', document.getElementById('youtubePublishLangZh')],
    ['en', document.getElementById('youtubePublishLangEn')],
    ['ja', document.getElementById('youtubePublishLangJa')],
  ];
  const hasCheckboxes = map.some(([, el]) => el && typeof el.checked === 'boolean');
  if (!hasCheckboxes) return ['zh'];
  return map.filter(([, el]) => Boolean(el?.checked)).map(([code]) => code);
}

function restoreYoutubePublishLangSelection(project) {
  let saved = null;
  try {
    const raw = localStorage.getItem('whyvideo_youtube_publish_langs_' + project);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) saved = parsed.filter((c) => ['zh', 'en', 'ja'].includes(c));
    }
  } catch {}
  const target = saved || ['zh'];
  const zhEl = document.getElementById('youtubePublishLangZh');
  const enEl = document.getElementById('youtubePublishLangEn');
  const jaEl = document.getElementById('youtubePublishLangJa');
  if (zhEl) zhEl.checked = target.includes('zh');
  if (enEl) enEl.checked = target.includes('en');
  if (jaEl) jaEl.checked = target.includes('ja');
}

function onYoutubePublishLangChange() {
  try {
    localStorage.setItem('whyvideo_youtube_publish_langs_' + activeProjectId, JSON.stringify(getSelectedYoutubePublishLangs()));
  } catch {}
  refreshYoutubeBundleSummary();
}

function evaluateYoutubePublishReadiness(snapshotCaps) {
  const selectedLangs = getSelectedYoutubePublishLangs();
  const missingItems = [];
  let firstMissingForeignLang = '';
  for (const code of selectedLangs) {
    if (code === 'zh') {
      if (!String(snapshotCaps.zh || '').trim()) {
        missingItems.push('中文字幕未生成');
      }
      continue;
    }
    const label = code === 'ja' ? '日语' : '英语';
    const hasAudio = Boolean(publishLangAudio[code]);
    const hasSrt = Boolean(String(snapshotCaps[code] || '').trim());
    if (!hasAudio) {
      missingItems.push(label + '配音音频未生成');
      if (!firstMissingForeignLang) firstMissingForeignLang = code;
    }
    if (!hasSrt) {
      missingItems.push(label + '字幕未生成');
      if (!firstMissingForeignLang) firstMissingForeignLang = code;
    }
  }
  return { selectedLangs, missingItems, firstMissingForeignLang };
}

function refreshYoutubeBundleSummary() {
  const summaryEl = document.getElementById('youtubeMultiLangSummary');
  if (!summaryEl) return;
  const activeTitle = document.getElementById('publishTitle')?.value || '';
  const activeDesc = document.getElementById('publishDescription')?.value || '';
  const activeCap = document.getElementById('publishCaptions')?.value || '';
  const snapshotDrafts = {
    zh: publishActiveLang === 'zh' ? { ...(publishLangDrafts.zh || {}), title: activeTitle, description: activeDesc, tags: document.getElementById('publishTags')?.value || '' } : (publishLangDrafts.zh || {}),
    en: publishActiveLang === 'en' ? { ...(publishLangDrafts.en || {}), title: activeTitle, description: activeDesc, tags: document.getElementById('publishTags')?.value || '' } : (publishLangDrafts.en || {}),
    ja: publishActiveLang === 'ja' ? { ...(publishLangDrafts.ja || {}), title: activeTitle, description: activeDesc, tags: document.getElementById('publishTags')?.value || '' } : (publishLangDrafts.ja || {}),
  };
  const snapshotCaps = {
    zh: publishActiveLang === 'zh' ? activeCap : (publishLangCaptions.zh || ''),
    en: publishActiveLang === 'en' ? activeCap : (publishLangCaptions.en || ''),
    ja: publishActiveLang === 'ja' ? activeCap : (publishLangCaptions.ja || ''),
  };
  const { selectedLangs, missingItems, firstMissingForeignLang } = evaluateYoutubePublishReadiness(snapshotCaps);
  youtubeFirstMissingForeignLang = firstMissingForeignLang;

  const langStatuses = selectedLangs.map((code) => {
    if (code === 'zh') {
      const hasTitle = Boolean((snapshotDrafts.zh.title || '').trim());
      const hasSrt = Boolean(snapshotCaps.zh.trim());
      return '中文（资料 ' + (hasTitle ? '✓' : '未填') + ' · 字幕 ' + (hasSrt ? '✓' : '未生成') + '）';
    }
    const label = code === 'ja' ? '日本語' : 'English';
    const hasTitle = Boolean((snapshotDrafts[code]?.title || '').trim());
    const hasAudio = Boolean(publishLangAudio[code]);
    const hasSrt = Boolean((snapshotCaps[code] || '').trim());
    return label + '（资料 ' + (hasTitle ? '✓' : '未填') + ' · 配音 ' + (hasAudio ? '✓' : '未生成') + ' · 字幕 ' + (hasSrt ? '✓' : '未生成') + '）';
  });
  const mergedTagCount = mergeMultilingualTags(snapshotDrafts, 500).length;

  summaryEl.textContent = selectedLangs.length
    ? ('已选发布语言：' + langStatuses.join('｜') + '｜合并搜索标签（' + mergedTagCount + ' 个）。注：YouTube API 仅支持 1 张主封面，外语独立封面与配音音轨请在上传后前往 YouTube Studio 补充。')
    : '当前未勾选任何发布语言，请至少勾选一种语言后再发布。';

  const alertEl = document.getElementById('youtubePublishReadinessAlert');
  const alertTextEl = document.getElementById('youtubePublishReadinessText');
  const gotoBtn = document.getElementById('youtubePublishGotoForeignDubBtn');
  if (alertEl && alertTextEl) {
    if (selectedLangs.length === 0) {
      alertTextEl.textContent = '请至少勾选一种要发布的语言（中文 / 英语 / 日语）。';
      alertEl.classList.remove('hidden');
      if (gotoBtn) gotoBtn.classList.add('hidden');
    } else if (missingItems.length > 0) {
      alertTextEl.textContent = '⚠️ 以下已勾选语言尚未生成完整内容：' + missingItems.join('；') + '。请先生成后再发布，或取消勾选该语言。';
      alertEl.classList.remove('hidden');
      if (gotoBtn) gotoBtn.classList.toggle('hidden', !firstMissingForeignLang);
    } else {
      alertTextEl.textContent = '';
      alertEl.classList.add('hidden');
      if (gotoBtn) gotoBtn.classList.add('hidden');
    }
  }

  const summaryCaptionEl = document.getElementById('publishCaptionSummary');
  if (summaryCaptionEl) {
    const curSrt = snapshotCaps[publishActiveLang] || '';
    if (curSrt.trim()) {
      const cueCount = curSrt.trim().split(/\n\s*\n/).length;
      summaryCaptionEl.textContent = '✅ 已就绪（约 ' + cueCount + ' 段）';
    } else {
      summaryCaptionEl.textContent = publishActiveLang === 'zh' ? '尚未载入字幕' : '尚未生成';
    }
  }
}

function applyPublishDraftToForm(lang = publishActiveLang) {
  const draft = publishLangDrafts[lang] || {};
  const titleEl = document.getElementById('publishTitle');
  const descEl = document.getElementById('publishDescription');
  const tagsEl = document.getElementById('publishTags');
  const kwInput = document.getElementById('publishCoverKeywords');
  if (titleEl) titleEl.value = draft.title || '';
  if (descEl) descEl.value = draft.description || '';
  if (tagsEl) tagsEl.value = draft.tags || '';
  if (kwInput) kwInput.value = draft.coverKeywords || '';
}

function setPublishTranslateBanner(message, { visible = true, tone = 'info' } = {}) {
  const banner = document.getElementById('publishTranslateBanner');
  if (!banner) return;
  if (!visible || !message) {
    banner.textContent = '';
    banner.classList.add('hidden');
    return;
  }
  const toneClass = tone === 'error'
    ? 'border-danger text-danger bg-subtle'
    : (tone === 'success' ? 'border-ok-line text-ok bg-ok-soft' : 'border-line-strong text-ink bg-subtle');
  banner.className = 'rounded-xl border px-4 py-3 text-sm font-medium ' + toneClass;
  banner.textContent = message;
  banner.classList.remove('hidden');
}

function updatePublishLanguageUi(lang = publishActiveLang) {
  const meta = PUBLISH_LANG_META[lang] || PUBLISH_LANG_META.zh;
  const tabMap = { zh: 'publishLangTabZh', en: 'publishLangTabEn', ja: 'publishLangTabJa' };
  for (const [code, id] of Object.entries(tabMap)) {
    const btn = document.getElementById(id);
    if (!btn) continue;
    const active = code === lang;
    btn.className = active
      ? 'flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-bold bg-action text-ink-inverse transition cursor-pointer text-center'
      : 'flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-semibold text-ink hover:bg-surface transition cursor-pointer text-center';
  }
  for (const badgeId of ['publishCoverLangBadge', 'publishCopyLangBadge', 'publishCaptionLangBadge']) {
    const el = document.getElementById(badgeId);
    if (el) el.textContent = meta.label;
  }
  refreshYoutubeBundleSummary();

  const zhRow = document.getElementById('publishZhTranslateRow');
  if (zhRow) zhRow.classList.toggle('hidden', lang !== 'zh');
  const zhCaptionBar = document.getElementById('publishZhCaptionBar');
  if (zhCaptionBar) zhCaptionBar.classList.toggle('hidden', lang !== 'zh');
  const foreignCaptionBar = document.getElementById('publishForeignCaptionBar');
  if (foreignCaptionBar) foreignCaptionBar.classList.toggle('hidden', lang === 'zh');
  const translateSrtBtn = document.getElementById('publishTranslateSrtBtn');
  if (translateSrtBtn && !translateSrtBtn.disabled) {
    translateSrtBtn.textContent = lang === 'ja' ? '🌐 一键翻译中文字幕 → 日语字幕 (.srt)' : '🌐 一键翻译中文字幕 → 英语字幕 (.srt)';
  }
  const srtStatusEl = document.getElementById('publishCaptionTranslateStatus');
  if (srtStatusEl) srtStatusEl.textContent = '';
  const dubBox = document.getElementById('publishForeignDubBox');
  if (dubBox) dubBox.classList.toggle('hidden', lang === 'zh');
  const dubLangBadge = document.getElementById('publishForeignDubLangBadge');
  if (dubLangBadge) dubLangBadge.textContent = meta.label;
}
function showPublishCoverPreview(url, { isBlob = false, downloadName = 'cover.jpg' } = {}) {
  const preview = document.getElementById('publishCoverPreview');
  if (preview) {
    if (!preview.dataset) preview.dataset = {};
    if (preview.dataset.blobUrl) URL.revokeObjectURL(preview.dataset.blobUrl);
    preview.dataset.blobUrl = isBlob ? url : '';
    preview.src = url;
    preview.classList.remove('hidden');
  }
  const dl = document.getElementById('publishCoverDownload');
  if (dl) {
    dl.href = url;
    dl.download = downloadName;
    dl.classList.remove('hidden');
  }
}
function clearPublishCoverPreview() {
  const preview = document.getElementById('publishCoverPreview');
  if (preview) {
    if (!preview.dataset) preview.dataset = {};
    if (preview.dataset.blobUrl) URL.revokeObjectURL(preview.dataset.blobUrl);
    preview.dataset.blobUrl = '';
    preview.removeAttribute?.('src');
    preview.classList.add('hidden');
  }
  const dl = document.getElementById('publishCoverDownload');
  if (dl) {
    dl.removeAttribute?.('href');
    dl.classList.add('hidden');
  }
  publishGeneratedCoverUrl = '';
}
async function resolveSelectedPublishCover() {
  const localFile = document.getElementById('publishCover')?.files?.[0] || null;
  if (localFile) return localFile;
  if (!publishGeneratedCoverUrl) return null;
  const resp = await fetch(publishGeneratedCoverUrl, { cache: 'no-store' });
  if (!resp.ok) throw new Error('无法读取已生成的封面图片，请重新生成或选择本地图片。');
  const blob = await resp.blob();
  if (!blob || !blob.size) throw new Error('已生成的封面图片为空，请重新生成。');
  return blob;
}
async function loadPublishCoverForLang(project, lang, request, coverRequest) {
  const coverInput = document.getElementById('publishCover');
  if (coverInput) coverInput.value = '';
  clearPublishCoverPreview();
  const coverStatus = document.getElementById('publishCoverStatus');
  if (coverStatus) coverStatus.textContent = '';
  try {
    const langQuery = lang && lang !== 'zh' ? ('&lang=' + encodeURIComponent(lang)) : '';
    const response = await fetch('/api/publish/cover?project=' + encodeURIComponent(project) + langQuery, { cache: 'no-store' });
    if (response.ok) {
      const data = await response.json();
      if (request === publishRequest && coverRequest === publishCoverRequest && data?.coverUrl) {
        publishGeneratedCoverUrl = data.coverUrl;
        showPublishCoverPreview(data.coverUrl, { downloadName: data.fileName || 'cover.jpg' });
        if (coverStatus) {
          coverStatus.textContent = data.isFallback
            ? '当前语言尚未单独生成封面，默认复用中文封面。'
            : '已载入当前工程保存的 AI 封面。';
        }
      }
    }
  } catch {}
}

async function loadPublishCaptionsForZh(project, request, captionRequest) {
  const captionFileInput = document.getElementById('publishCaptionFile');
  if (captionFileInput) captionFileInput.value = '';
  const captions = document.getElementById('publishCaptions');
  if (captions) captions.value = '';
  try {
    const response = await fetch('/public/' + encodeURIComponent(project) + '/captions/captions.srt', { cache: 'no-store' });
    if (response.ok) {
      const text = await response.text();
      if (request === publishRequest) {
        publishLangCaptions.zh = text;
        if (captionRequest === publishCaptionRequest && publishActiveLang === 'zh' && captions) {
          captions.value = text;
        }
        refreshYoutubeBundleSummary();
      }
    }
  } catch {}
}

async function loadPublishCopyFromServer(project, request) {
  try {
    const response = await fetch('/api/publish/copy?project=' + encodeURIComponent(project), { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    if (request !== publishRequest || activeProjectId !== project) return;
    const serverCopy = data?.copy || {};
    let changedActive = false;
    for (const code of ['zh', 'en', 'ja']) {
      const remote = serverCopy[code] && typeof serverCopy[code] === 'object' ? serverCopy[code] : {};
      const local = publishLangDrafts[code] && typeof publishLangDrafts[code] === 'object' ? publishLangDrafts[code] : {};
      const remoteHas = hasDraftContent(remote);
      const localHas = hasDraftContent(local);
      if (remoteHas) {
        const remoteTs = Date.parse(remote.updatedAt || '') || 0;
        const localTs = Date.parse(local.updatedAt || '') || 0;
        if (!localHas || remoteTs >= localTs) {
          publishLangDrafts[code] = {
            title: remote.title || '',
            description: remote.description || '',
            tags: remote.tags || '',
            coverKeywords: remote.coverKeywords || '',
            updatedAt: remote.updatedAt || local.updatedAt || '',
          };
          writeLocalPublishDraft(project, code, publishLangDrafts[code]);
          if (code === publishActiveLang) changedActive = true;
        }
      } else if (localHas) {
        // 若仅有浏览器旧缓存而服务端尚未保存，自动补存到工程目录
        void savePublishDraftToServer(project, code, local);
      }
    }
    if (changedActive) {
      applyPublishDraftToForm(publishActiveLang);
    }
    refreshYoutubeBundleSummary();
  } catch {}
}

async function loadPublishProject() {
  const project = activeProjectId;
  const request = ++publishRequest;
  const captionRequest = ++publishCaptionRequest;
  const coverRequest = ++publishCoverRequest;
  publishActiveLang = 'zh';
  publishLangCaptions = { zh: '', en: '', ja: '' };
  publishLangAudio = { zh: false, en: false, ja: false };
  restoreYoutubePublishLangSelection(project);
  setPublishTranslateBanner('', { visible: false });
  restoreYoutubeUpload(project);
  publishLangDrafts = {
    zh: readLocalPublishDraft(project, 'zh'),
    en: readLocalPublishDraft(project, 'en'),
    ja: readLocalPublishDraft(project, 'ja'),
  };
  updatePublishLanguageUi('zh');
  applyPublishDraftToForm('zh');
  refreshYoutubeBundleSummary();
  publishResolvedVideo = { project: '', url: '' };
  const video = document.getElementById('publishVideo');
  const status = document.getElementById('publishVideoStatus');
  video.onloadedmetadata = null;
  video.onerror = null;
  video.removeAttribute?.('src');
  video.load?.();
  status.textContent = '正在查找当前工程的最终成片…';
  const videoPromise = (async () => {
    try {
      const response = await fetch('/api/publish/video?project=' + encodeURIComponent(project), { cache: 'no-store' });
      if (response.ok) {
        const data = await response.json();
        if (request === publishRequest) {
          if (data?.videoUrl) {
            publishResolvedVideo = { project, url: data.videoUrl };
            publishLangAudio.zh = true;
            refreshYoutubeBundleSummary();
            video.onloadedmetadata = () => {
              if (request === publishRequest) {
                status.textContent = '已载入当前工程的最终成片' + (data.fileName ? '（' + data.fileName + '）' : '') + '。';
              }
            };
            video.onerror = () => {
              if (request === publishRequest) {
                status.textContent = '未找到可播放的最终成片，请先在视觉分镜台完成最终渲染。';
              }
            };
            video.src = data.videoUrl;
            return;
          }
          status.textContent = '未找到可播放的最终成片，请先在视觉分镜台完成最终渲染。';
          return;
        }
      }
    } catch {}
    if (request === publishRequest) {
      status.textContent = '未找到可播放的最终成片，请先在视觉分镜台完成最终渲染。';
    }
  })();
  const captionsPromise = loadPublishCaptionsForZh(project, request, captionRequest);
  const coverPromise = loadPublishCoverForLang(project, 'zh', request, coverRequest);
  await Promise.all([
    videoPromise,
    captionsPromise,
    coverPromise,
    loadPublishCopyFromServer(project, request),
    typeof loadPublishHistory === 'function' ? loadPublishHistory(project, request) : Promise.resolve(),
    loadEnglishDubState(project, request, 'en', { hydrateOnly: true }),
    loadEnglishDubState(project, request, 'ja', { hydrateOnly: true }),
  ]);
}

async function switchPublishLanguage(lang, { skipSaveCurrent = false, keepBanner = false } = {}) {
  const targetLang = ['zh', 'en', 'ja'].includes(lang) ? lang : 'zh';
  const project = activeProjectId;
  if (!skipSaveCurrent) {
    captureCurrentPublishFormToDraft(project, publishActiveLang);
    const curSrt = document.getElementById('publishCaptions')?.value;
    if (typeof curSrt === 'string') {
      publishLangCaptions[publishActiveLang] = curSrt;
    }
  }
  publishActiveLang = targetLang;
  if (!keepBanner) {
    setPublishTranslateBanner('', { visible: false });
  }
  updatePublishLanguageUi(targetLang);
  applyPublishDraftToForm(targetLang);
  const request = publishRequest;
  const captionRequest = ++publishCaptionRequest;
  const coverRequest = ++publishCoverRequest;
  const coverPromise = loadPublishCoverForLang(project, targetLang, request, coverRequest);
  if (targetLang === 'zh') {
    stopEnglishDubPolling();
    const captions = document.getElementById('publishCaptions');
    if (publishLangCaptions.zh && captions) {
      captions.value = publishLangCaptions.zh;
      refreshYoutubeBundleSummary();
      await coverPromise;
    } else {
      await Promise.all([coverPromise, loadPublishCaptionsForZh(project, request, captionRequest)]);
    }
  } else {
    const captionFileInput = document.getElementById('publishCaptionFile');
    if (captionFileInput) captionFileInput.value = '';
    const captions = document.getElementById('publishCaptions');
    if (captions) captions.value = publishLangCaptions[targetLang] || '';
    await Promise.all([coverPromise, loadEnglishDubState(project, request, targetLang, { hydrateOnly: false })]);
  }
}

async function savePublishDraft() {
  const project = activeProjectId;
  const lang = publishActiveLang;
  const draft = captureCurrentPublishFormToDraft(project, lang);
  try {
    await fetch('/api/publish/copy?project=' + encodeURIComponent(project), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang, ...draft }),
    });
  } catch {}
  showToast('已保存当前语言（' + (PUBLISH_LANG_META[lang]?.label || lang) + '）的发布资料');
}

async function translatePublishToLanguage(targetLang) {
  if (!['en', 'ja'].includes(targetLang)) return;
  const project = activeProjectId;
  const zhDraft = captureCurrentPublishFormToDraft(project, 'zh');
  const langLabel = targetLang === 'ja' ? '日语 (日本語)' : '英语 (English)';
  const enBtn = document.getElementById('publishTranslateToEnBtn');
  const jaBtn = document.getElementById('publishTranslateToJaBtn');
  if (enBtn) enBtn.disabled = true;
  if (jaBtn) jaBtn.disabled = true;

  await switchPublishLanguage(targetLang, { skipSaveCurrent: true, keepBanner: true });
  setPublishTranslateBanner('⏳ 正在将中文标题、简介、标签翻译为' + langLabel + '，请稍候…', { visible: true, tone: 'info' });

  try {
    const res = await fetch('/api/publish/translate-copy?project=' + encodeURIComponent(project), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetLang, ...zhDraft }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || '翻译失败');
    if (project !== activeProjectId) return;
    const translated = data?.data || {};
    publishLangDrafts[targetLang] = {
      title: translated.title || '',
      description: translated.description || '',
      tags: translated.tags || '',
      coverKeywords: translated.coverKeywords || zhDraft.coverKeywords || '',
    };
    try {
      localStorage.setItem(getPublishStorageKey(project, targetLang), JSON.stringify(publishLangDrafts[targetLang]));
    } catch {}
    if (publishActiveLang === targetLang) {
      applyPublishDraftToForm(targetLang);
    }
    setPublishTranslateBanner(
      '✅ 已完成' + langLabel + '标题、简介、标签翻译并填入当前界面（如需外语配音与同步字幕，请前往第二步「视觉分镜台 → 🌐 外语配音」生成）。',
      { visible: true, tone: 'success' }
    );
    if (typeof showToast === 'function') showToast('已完成' + langLabel + '发布资料翻译');
  } catch (err) {
    if (project === activeProjectId) {
      setPublishTranslateBanner('❌ 翻译失败：' + err.message, { visible: true, tone: 'error' });
    }
  } finally {
    if (enBtn) enBtn.disabled = false;
    if (jaBtn) jaBtn.disabled = false;
  }
}

function downloadPublishCaptions() {
  const content = document.getElementById('publishCaptions')?.value || '';
  const url = URL.createObjectURL(new Blob([content], { type: 'application/x-subrip;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = publishActiveLang === 'zh'
    ? 'captions.srt'
    : (englishDubCurrentFileNames.srt || (activeProjectId + '_' + publishActiveLang + '.srt'));
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
document.getElementById('publishCover').addEventListener('change', function () {
  const coverRequest = ++publishCoverRequest;
  const project = activeProjectId;
  const lang = publishActiveLang;
  publishGeneratedCoverUrl = '';
  const coverStatus = document.getElementById('publishCoverStatus');
  const file = this.files[0];
  if (!file) {
    clearPublishCoverPreview();
    if (coverStatus) coverStatus.textContent = '';
    return;
  }
  showPublishCoverPreview(URL.createObjectURL(file), { isBlob: true, downloadName: file.name || 'cover.jpg' });
  if (coverStatus) coverStatus.textContent = '正在保存封面到当前工程…';
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const response = await fetch('/api/publish/cover?project=' + encodeURIComponent(project), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang, dataUrl: reader.result }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '保存封面失败');
      if (project !== activeProjectId || coverRequest !== publishCoverRequest) return;
      publishGeneratedCoverUrl = data.coverUrl;
      showPublishCoverPreview(data.coverUrl, { downloadName: data.fileName || 'cover.jpg' });
      if (coverStatus) coverStatus.textContent = '已保存本地封面到当前工程，切换相簿或刷新后仍可查看。';
    } catch (err) {
      if (project === activeProjectId && coverRequest === publishCoverRequest && coverStatus) {
        coverStatus.textContent = '已选择本地封面（仅当前页面有效：' + err.message + '）。';
      }
    }
  };
  reader.readAsDataURL(file);
});
async function generatePublishCover() {
  const kwInput = document.getElementById('publishCoverKeywords');
  const statusEl = document.getElementById('publishCoverStatus');
  const btn = document.getElementById('publishCoverGenerateBtn');
  const keywords = (kwInput?.value || '').trim();
  if (!keywords) {
    if (statusEl) statusEl.textContent = '请先输入封面关键词。';
    kwInput?.focus?.();
    return;
  }
  const project = activeProjectId;
  const coverRequest = ++publishCoverRequest;
  if (btn) {
    btn.disabled = true;
    btn.textContent = '正在生成…';
  }
  if (statusEl) statusEl.textContent = '正在调用生图模型生成 16:9 封面…';
  try {
    const title = (document.getElementById('publishTitle')?.value || '').trim();
    const coverBody = publishActiveLang === 'zh' ? { keywords, title } : { keywords, title, lang: publishActiveLang };
    const response = await fetch('/api/publish/generate-cover?project=' + encodeURIComponent(project), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(coverBody),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '生成封面失败');
    if (project !== activeProjectId || coverRequest !== publishCoverRequest) {
      showToast('工程已切换或封面已变更，生成结果未覆盖');
      return;
    }
    const coverInput = document.getElementById('publishCover');
    if (coverInput) coverInput.value = '';
    publishGeneratedCoverUrl = data.coverUrl;
    showPublishCoverPreview(data.coverUrl, { downloadName: data.fileName || 'cover.jpg' });
    if (statusEl) {
      statusEl.textContent = '已生成 AI 封面（模型：' + (data.model || '默认生图模型') + '），上传视频时会一并提交。';
    }
    showToast('AI 视频封面已生成');
  } catch (err) {
    if (statusEl) statusEl.textContent = '生成失败：' + err.message;
    alert(err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '✨ AI 生成封面';
    }
  }
}

async function generatePublishCopy() {
  const button = document.getElementById('publishGenerate');
  const project = activeProjectId;
  const lang = publishActiveLang;
  button.disabled = true; button.textContent = '正在生成…';
  try {
    const fetchOpts = lang === 'zh'
      ? { method: 'POST' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang }) };
    const response = await fetch('/api/publish/generate?project=' + encodeURIComponent(project), fetchOpts);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '生成失败');
    if (project !== activeProjectId || lang !== publishActiveLang) { showToast('工程或语言已切换，生成结果未应用'); return; }
    document.getElementById('publishTitle').value = data.title;
    document.getElementById('publishDescription').value = data.description;
    document.getElementById('publishTags').value = data.tags.join(', ');
    captureCurrentPublishFormToDraft(project, lang);
    showToast('已生成标题、简介和标签，请检查后保存');
  } catch (err) { alert(err.message); }
  finally { button.disabled = false; button.textContent = '✨ AI 生成发布资料'; }
}
document.getElementById('publishCaptionFile').addEventListener('change', async function() {
  const file = this.files[0]; if (!file) return;
  const project = activeProjectId;
  const lang = publishActiveLang;
  const captionRequest = ++publishCaptionRequest;
  const text = await file.text();
  if (project === activeProjectId && captionRequest === publishCaptionRequest && lang === publishActiveLang) {
    document.getElementById('publishCaptions').value = text;
    publishLangCaptions[lang] = text;
    refreshYoutubeBundleSummary();
    showToast('已载入本地 SRT 字幕，可编辑、下载或在上传 YouTube 时一并提交');
  }
});
document.getElementById('publishForeignCaptionFile')?.addEventListener?.('change', async function() {
  const file = this.files[0]; if (!file) return;
  const project = activeProjectId;
  const lang = publishActiveLang;
  if (lang === 'zh') return;
  const captionRequest = ++publishCaptionRequest;
  const text = await file.text();
  if (project === activeProjectId && captionRequest === publishCaptionRequest && lang === publishActiveLang) {
    document.getElementById('publishCaptions').value = text;
    publishLangCaptions[lang] = text;
    refreshYoutubeBundleSummary();
    await savePublishCurrentSrt();
  }
});
for (const fieldId of ['publishTitle', 'publishDescription', 'publishTags', 'publishCoverKeywords']) {
  document.getElementById(fieldId)?.addEventListener?.('input', () => {
    captureCurrentPublishFormToDraft(activeProjectId, publishActiveLang);
  });
}
document.getElementById('publishCaptions')?.addEventListener?.('input', function() {
  publishLangCaptions[publishActiveLang] = this.value || '';
  refreshYoutubeBundleSummary();
});

let publishPromptProject = null;
async function openPublishAiSettings() {
  const project = activeProjectId;
  publishPromptProject = project;
  document.getElementById('publishPromptModal').classList.remove('hidden');
  document.getElementById('publishPromptStatus').textContent = '正在读取发布台 AI 设置…';
  if (typeof loadOpenRouterModels === 'function') void loadOpenRouterModels();
  if (typeof loadOpenRouterImageModels === 'function') void loadOpenRouterImageModels();
  try {
    const res = await fetch('/api/publish/ai-settings?project=' + encodeURIComponent(project), { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '读取失败');
    if (publishPromptProject !== project) return;
    const trInput = document.getElementById('publishTranslateModelInput');
    if (trInput) {
      trInput.value = data.translateModel || '';
      trInput.placeholder = '留空默认：' + (data.fallbackTranslateModel || 'deepseek/deepseek-chat');
    }
    const cvInput = document.getElementById('publishCoverModelInput');
    if (cvInput) {
      cvInput.value = data.coverModel || '';
      cvInput.placeholder = '留空默认：' + (data.fallbackCoverModel || 'black-forest-labs/flux-3-image');
    }
    document.getElementById('publishPrompt').value = data.prompt || '';
    const cpEl = document.getElementById('publishCoverPrompt');
    if (cpEl) cpEl.value = data.coverPrompt || '';
    document.getElementById('publishPromptStatus').textContent = '';
  } catch (err) {
    document.getElementById('publishPromptStatus').textContent = '读取失败：' + err.message;
  }
}
async function openPublishPrompt() { return await openPublishAiSettings(); }
function closePublishPrompt() { document.getElementById('publishPromptModal').classList.add('hidden'); publishPromptProject = null; }
async function savePublishAiSettings(reset) {
  const project = publishPromptProject;
  if (!project || project !== activeProjectId) {
    document.getElementById('publishPromptStatus').textContent = '工程已切换，请关闭后重新打开。';
    return;
  }
  const status = document.getElementById('publishPromptStatus');
  status.textContent = '正在保存…';
  try {
    const body = reset
      ? { reset: true }
      : {
          translateModel: (document.getElementById('publishTranslateModelInput')?.value || '').trim(),
          coverModel: (document.getElementById('publishCoverModelInput')?.value || '').trim(),
          prompt: document.getElementById('publishPrompt').value,
          coverPrompt: document.getElementById('publishCoverPrompt')?.value || '',
        };
    const res = await fetch('/api/publish/ai-settings?project=' + encodeURIComponent(project), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '保存失败');
    if (publishPromptProject !== project) return;
    document.getElementById('publishPrompt').value = data.prompt || '';
    const cpEl = document.getElementById('publishCoverPrompt');
    if (cpEl) cpEl.value = data.coverPrompt || '';
    const globalTr = document.getElementById('currentTranslateModelInput');
    if (globalTr && typeof data.translateModel === 'string' && data.translateModel) {
      globalTr.value = data.translateModel;
      if (typeof visualConfig === 'object' && visualConfig) visualConfig.translateModel = data.translateModel;
      if (typeof updateModelHeaderBadges === 'function') updateModelHeaderBadges();
    }
    status.textContent = reset ? '已恢复默认提示词。' : '✅ 发布台模型与提示词设置已保存到当前工程。';
    if (typeof showToast === 'function') showToast(reset ? '已恢复默认提示词' : '发布台 AI 设置已保存');
  } catch (err) {
    status.textContent = '保存失败：' + err.message;
  }
}
async function savePublishPrompt(reset) { return await savePublishAiSettings(reset); }
