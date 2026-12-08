// publish-youtube.js — YouTube OAuth authorization, video upload and asset retry (loaded after publish-studio.js).
const YOUTUBE_TOKEN_KEY = 'whyvideo_youtube_access_token';
let youtubeAccessToken = '';
let youtubeAuthMode = 'none';
let youtubeTokenExpiresAt = 0;
let youtubeCheckVersion = 0;

function getYoutubeRedirectUri() {
  const origin = (typeof window !== 'undefined' && window.location?.origin) ? window.location.origin : '';
  return origin + '/api/publish/youtube/oauth/callback';
}

function syncYoutubeRedirectUriField() {
  const field = document.getElementById('youtubeRedirectUri');
  if (field) field.value = getYoutubeRedirectUri();
}

function setYoutubeStatus(state, message) {
  const badge = document.getElementById('youtubeSettingsButton');
  const status = document.getElementById('youtubeSettingsStatus');
  const summary = document.getElementById('youtubeConnectionStatus');
  const button = document.getElementById('youtubeConnect');
  badge.textContent = state === 'connected' ? '🟢 YouTube · 已连接' : state === 'checking' ? '⏳ YouTube · 验证中' : state === 'expired' ? '🟠 YouTube · 需重新授权' : '⚙️ YouTube · 未连接';
  badge.className = 'px-4 py-2 rounded-lg border ' + (state === 'connected' ? 'bg-ok-soft border-ok-line text-ok' : 'bg-subtle border-line-strong');
  status.textContent = message;
  summary.textContent = message;
  if (button) button.textContent = state === 'connected' && youtubeAuthMode === 'manual' ? '重新验证' : '验证并连接';
}

function openYoutubeSettings() {
  syncYoutubeRedirectUriField();
  document.getElementById('youtubeSettings').classList.remove('hidden');
}

function closeYoutubeSettings() {
  document.getElementById('youtubeSettings').classList.add('hidden');
}

async function copyYoutubeRedirectUri() {
  syncYoutubeRedirectUriField();
  const field = document.getElementById('youtubeRedirectUri');
  const value = field ? field.value : getYoutubeRedirectUri();
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
    } else if (field) {
      field.select();
      document.execCommand('copy');
    }
    showToast('已复制 OAuth 回调地址');
  } catch {
    if (field) field.select();
    showToast('请手动复制输入框中的回调地址');
  }
}

async function refreshYoutubeOAuthStatus(forceRefresh = false) {
  syncYoutubeRedirectUriField();
  const version = ++youtubeCheckVersion;
  try {
    const response = await fetch('/api/publish/youtube/token' + (forceRefresh ? '?force=1' : ''), { cache: 'no-store' });
    const data = await response.json();
    if (version !== youtubeCheckVersion) return false;

    const clientIdInput = document.getElementById('youtubeClientId');
    const clientSecretInput = document.getElementById('youtubeClientSecret');
    if (clientIdInput && data.clientId && !clientIdInput.value) {
      clientIdInput.value = data.clientId;
    }
    if (clientSecretInput) {
      clientSecretInput.placeholder = data.hasCredentials
        ? '已保存（留空则沿用已保存的 Secret）'
        : '输入 Google OAuth Client Secret';
    }

    if (data.connected && data.accessToken) {
      youtubeAccessToken = data.accessToken;
      youtubeAuthMode = 'oauth';
      youtubeTokenExpiresAt = Number(data.expiresAt) || 0;
      setYoutubeStatus('connected', '已连接频道：' + (data.channelTitle || 'YouTube 频道') + '（长期自动续期）');
      return true;
    }

    youtubeAccessToken = '';
    youtubeTokenExpiresAt = 0;

    if (data.expired) {
      youtubeAuthMode = 'oauth';
      setYoutubeStatus('expired', data.error || '刷新令牌已过期，请重新前往 Google 授权。');
      return false;
    }

    if (data.error) {
      youtubeAuthMode = 'oauth';
      setYoutubeStatus('disconnected', data.error);
      return false;
    }

    youtubeAuthMode = 'none';
    try {
      const savedYoutubeToken = localStorage.getItem(YOUTUBE_TOKEN_KEY);
      if (savedYoutubeToken) {
        const manualInput = document.getElementById('youtubeToken');
        if (manualInput) manualInput.value = savedYoutubeToken;
        await connectYoutube();
        return Boolean(youtubeAccessToken);
      }
    } catch {}

    setYoutubeStatus(
      'disconnected',
      data.hasCredentials
        ? '已保存 OAuth 凭据，请点击「保存并前往 Google 授权」完成连接。'
        : '尚未连接频道，请配置 Google OAuth 或临时令牌。'
    );
    return false;
  } catch (err) {
    if (version === youtubeCheckVersion) {
      youtubeAccessToken = '';
      youtubeTokenExpiresAt = 0;
      setYoutubeStatus('disconnected', '读取 YouTube 授权状态失败：' + err.message);
    }
    return false;
  }
}

async function ensureYoutubeToken(forceRefresh = false) {
  if (youtubeAuthMode !== 'oauth') return youtubeAccessToken;
  if (!forceRefresh && youtubeAccessToken && Date.now() < youtubeTokenExpiresAt - 120000) {
    return youtubeAccessToken;
  }
  const response = await fetch('/api/publish/youtube/token?force=1', { cache: 'no-store' });
  const data = await response.json();
  if (data.connected && data.accessToken) {
    youtubeAccessToken = data.accessToken;
    youtubeTokenExpiresAt = Number(data.expiresAt) || 0;
    setYoutubeStatus('connected', '已连接频道：' + (data.channelTitle || 'YouTube 频道') + '（长期自动续期）');
    return youtubeAccessToken;
  }
  youtubeAccessToken = '';
  youtubeTokenExpiresAt = 0;
  setYoutubeStatus(data.expired ? 'expired' : 'disconnected', data.error || 'YouTube 授权已失效，请重新授权。');
  throw new Error(data.error || 'YouTube 授权已失效，请重新授权。');
}

async function startYoutubeOAuth() {
  const button = document.getElementById('youtubeOAuthStartButton');
  const fallback = document.getElementById('youtubeOAuthFallbackLink');
  const clientId = document.getElementById('youtubeClientId')?.value.trim() || '';
  const clientSecret = document.getElementById('youtubeClientSecret')?.value.trim() || '';
  if (fallback) fallback.classList.add('hidden');
  if (button) button.disabled = true;
  setYoutubeStatus('checking', '正在保存 OAuth 配置并生成授权链接…');
  try {
    const response = await fetch('/api/publish/youtube/oauth/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, clientSecret }),
    });
    const data = await response.json();
    if (!response.ok || !data.authUrl) {
      throw new Error(data.error || '无法生成 Google 授权链接');
    }
    const secretField = document.getElementById('youtubeClientSecret');
    if (secretField) {
      secretField.value = '';
      secretField.placeholder = '已保存（留空则沿用已保存的 Secret）';
    }
    const popup = window.open(data.authUrl, 'whyvideo_youtube_oauth', 'width=560,height=720,menubar=no,toolbar=no');
    if (!popup) {
      if (fallback) {
        fallback.href = data.authUrl;
        fallback.classList.remove('hidden');
      }
      setYoutubeStatus('disconnected', '浏览器拦截了弹窗，请点击下方链接前往 Google 完成授权；授权完成后刷新状态即可。');
    } else {
      setYoutubeStatus('checking', '已打开 Google 授权窗口，请在弹窗中完成登录并授予权限…');
    }
  } catch (err) {
    setYoutubeStatus('disconnected', err.message);
  } finally {
    if (button) button.disabled = false;
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin) return;
    if (!event.data || event.data.type !== 'whyvideo-youtube-oauth') return;
    const fallback = document.getElementById('youtubeOAuthFallbackLink');
    if (fallback) fallback.classList.add('hidden');
    if (event.data.ok) {
      const secretField = document.getElementById('youtubeClientSecret');
      if (secretField) secretField.value = '';
      if (typeof window !== 'undefined') void refreshYoutubeOAuthStatus(false);
      showToast('✅ YouTube 长期授权已连接：' + (event.data.channelTitle || '频道'));
    } else {
      setYoutubeStatus('disconnected', '授权未完成：' + (event.data.error || '未知错误'));
    }
  });
}

async function connectYoutube() {
  const input = document.getElementById('youtubeToken');
  const button = document.getElementById('youtubeConnect');
  const token = input.value.trim();
  if (!token) { setYoutubeStatus('disconnected', '请输入 OAuth 访问令牌'); return; }
  const version = ++youtubeCheckVersion;
  button.disabled = true; setYoutubeStatus('checking', '正在验证 YouTube 频道…');
  try {
    const response = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {headers:{Authorization:'Bearer ' + token}});
    const data = await response.json();
    if (version !== youtubeCheckVersion) return;
    if (!response.ok) {
      if (response.status === 401) { youtubeAccessToken = ''; youtubeAuthMode = 'none'; setYoutubeStatus('expired', '令牌无效或已过期，请重新获取后验证。'); return; }
      const reasons = (data.error?.errors || []).map(item => item.reason);
      if (reasons.some(reason => /quotaExceeded|dailyLimitExceeded|rateLimitExceeded/i.test(reason)) || /quota/i.test(data.error?.message || '')) {
        setYoutubeStatus('disconnected', 'YouTube API 配额已用尽。OAuth Playground 默认使用共享项目；请使用自己的 Google Cloud OAuth 凭据重新授权，或等待配额恢复。');
        return;
      }
      throw new Error((data.error?.message || '验证失败').replace(/<[^>]*>/g, ''));
    }
    const channel = data.items?.[0];
    if (!channel) throw new Error('未找到频道，请检查账号及授权范围');
    try { localStorage.setItem(YOUTUBE_TOKEN_KEY, token); }
    catch { youtubeAccessToken = ''; setYoutubeStatus('disconnected', '无法保存到浏览器，请检查浏览器存储设置。'); return; }
    youtubeAccessToken = token;
    youtubeAuthMode = 'manual';
    youtubeTokenExpiresAt = 0;
    setYoutubeStatus('connected', '已连接频道：' + channel.snippet.title + '（临时令牌）');
  } catch (err) {
    if (version === youtubeCheckVersion) { youtubeAccessToken = ''; youtubeAuthMode = 'none'; setYoutubeStatus('disconnected', '验证失败：' + err.message + '。请检查网络或授权后重试。'); }
  } finally { if (version === youtubeCheckVersion) button.disabled = false; }
}

async function disconnectYoutube() {
  ++youtubeCheckVersion;
  youtubeAccessToken = '';
  youtubeAuthMode = 'none';
  youtubeTokenExpiresAt = 0;
  try { localStorage.removeItem(YOUTUBE_TOKEN_KEY); } catch {}
  const manualInput = document.getElementById('youtubeToken');
  if (manualInput) manualInput.value = '';
  const connectBtn = document.getElementById('youtubeConnect');
  if (connectBtn) connectBtn.disabled = false;
  try {
    await fetch('/api/publish/youtube/oauth/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearCredentials: false }),
    });
  } catch {}
  setYoutubeStatus('disconnected', '已断开连接并清除保存的授权令牌。');
}

if (typeof window !== 'undefined') void refreshYoutubeOAuthStatus(false);

let youtubeUploadBusy = false;
let youtubeAssetVideo = null;

function formatPublishHistoryTime(isoStr) {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function escapePublishHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function renderPublishHistory(records) {
  const section = document.getElementById('publishHistorySection');
  const list = document.getElementById('publishHistoryList');
  const count = document.getElementById('publishHistoryCount');
  if (!section || !list) return;
  const items = Array.isArray(records) ? records.filter((r) => r && r.videoId) : [];
  if (!items.length) {
    section.classList.add('hidden');
    list.innerHTML = '';
    if (count) count.textContent = '';
    return;
  }
  section.classList.remove('hidden');
  if (count) count.textContent = '共 ' + items.length + ' 次';
  const privacyMap = { public: '公开', unlisted: '不公开', private: '私密' };
  const langMap = { zh: '中文', en: 'EN', ja: '日本語' };
  list.innerHTML = items.map((item) => {
    const videoId = String(item.videoId || '');
    const watchUrl = 'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId);
    const studioUrl = 'https://studio.youtube.com/video/' + encodeURIComponent(videoId) + '/translations';
    const timeLabel = formatPublishHistoryTime(item.publishedAt || item.updatedAt);
    const privacyLabel = privacyMap[item.privacyStatus] || item.privacyStatus || '';
    const langBadges = (Array.isArray(item.langs) ? item.langs : []).map((l) => langMap[l] || l).join(' / ');
    const titleText = String(item.title || item.titles?.zh || item.titles?.en || item.titles?.ja || videoId);
    const statusParts = [];
    if (item.coverDone) statusParts.push('封面✓');
    if (item.localizationsDone) statusParts.push('多语言✓');
    if (item.captionsDone) statusParts.push('字幕✓');
    return (
      '<div class="rounded-lg bg-subtle border border-line px-2.5 py-1.5 text-[11px] space-y-1">' +
        '<div class="flex items-center justify-between gap-2">' +
          '<span class="font-semibold text-ink truncate" title="' + escapePublishHtml(titleText) + '">' + escapePublishHtml(titleText) + '</span>' +
          '<span class="text-[10px] text-ink-muted shrink-0">' + escapePublishHtml(timeLabel) + '</span>' +
        '</div>' +
        '<div class="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-ink-secondary">' +
          '<span class="truncate">' + escapePublishHtml([langBadges, privacyLabel, statusParts.join(' ')].filter(Boolean).join(' · ')) + '</span>' +
          '<span class="flex items-center gap-2 shrink-0">' +
            '<a href="' + watchUrl + '" target="_blank" rel="noopener noreferrer" class="text-info underline">查看视频 ↗</a>' +
            '<a href="' + studioUrl + '" target="_blank" rel="noopener noreferrer" class="text-info underline">Studio ↗</a>' +
          '</span>' +
        '</div>' +
      '</div>'
    );
  }).join('');
}

async function persistYoutubePublishHistory(project, record) {
  if (!project || !record?.videoId) return;
  try {
    const response = await fetch('/api/publish/history?project=' + encodeURIComponent(project), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    });
    if (response.ok) {
      const data = await response.json();
      if (project === activeProjectId && Array.isArray(data?.records)) {
        renderPublishHistory(data.records);
      }
    }
  } catch {}
}

async function loadPublishHistory(project, request) {
  renderPublishHistory([]);
  try {
    const response = await fetch('/api/publish/history?project=' + encodeURIComponent(project), { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    if (activeProjectId !== project) return;
    if (typeof publishRequest === 'number' && typeof request === 'number' && request !== publishRequest) return;
    const records = Array.isArray(data?.records) ? data.records : [];
    renderPublishHistory(records);
    if (!youtubeAssetVideo && records.length > 0) {
      const latest = records[0];
      const locDone = latest.localizationsDone ?? true;
      youtubeAssetVideo = {
        project,
        videoId: latest.videoId,
        cover: null,
        localizations: null,
        captionTracks: [],
        coverDone: Boolean(latest.coverDone),
        localizationsDone: Boolean(locDone),
        captionsDone: Boolean(latest.captionsDone),
      };
      showYoutubeVideo(latest.videoId);
      const timeLabel = formatPublishHistoryTime(latest.publishedAt || latest.updatedAt);
      uploadMessage('已有历史发布记录' + (timeLabel ? '（最近一次：' + timeLabel + '）' : '') + '。');
      const retry = document.getElementById('youtubeRetryAssets');
      if (retry) {
        retry.classList.toggle('hidden', youtubeAssetVideo.coverDone && youtubeAssetVideo.localizationsDone && youtubeAssetVideo.captionsDone);
      }
    }
  } catch {}
}

function restoreYoutubeUpload(project) {
  try {
    const record = JSON.parse(sessionStorage.getItem('whyvideo_uploaded_' + project) || 'null');
    const locDone = record ? (record.localizationsDone ?? true) : true;
    youtubeAssetVideo = record ? { ...record, project, cover: null, localizations: null, captionTracks: [], localizationsDone: locDone } : null;
    const link = document.getElementById('youtubeVideoLink');
    const studioLink = document.getElementById('youtubeStudioLanguagesLink');
    const retry = document.getElementById('youtubeRetryAssets');
    if (record) {
      showYoutubeVideo(record.videoId);
      uploadMessage('本次浏览器会话已有上传记录。');
    } else {
      link.classList.add('hidden');
      if (studioLink) studioLink.classList.add('hidden');
      uploadMessage('');
    }
    retry.classList.toggle('hidden', !record || (record.coverDone && locDone && record.captionsDone));
  } catch {}
}
function youtubeHeaders() { return {Authorization: 'Bearer ' + youtubeAccessToken}; }
async function youtubeError(response) {
  let data; try { data = await response.json(); } catch {}
  const reason = data?.error?.errors?.[0]?.reason || '';
  if (response.status === 401) return '令牌已失效，请重新授权并连接。';
  if (reason === 'insufficientPermissions' || response.status === 403 && /scope|permission|insufficient/i.test(data?.error?.message || '')) return '授权权限不足：请重新获取带 youtube.force-ssl 权限的令牌。';
  return (data?.error?.message || ('请求失败（HTTP ' + response.status + '）')).replace(/<[^>]*>/g, '');
}
function uploadMessage(text) { document.getElementById('youtubeUploadStatus').textContent = text; }
function setUploadBusy(busy) {
  youtubeUploadBusy = busy;
  document.getElementById('youtubeUploadButton').disabled = busy;
  document.getElementById('youtubeRetryAssets').disabled = busy;
}
function showYoutubeVideo(videoId) {
  const link = document.getElementById('youtubeVideoLink');
  link.href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId);
  link.textContent = '打开已上传的视频';
  link.classList.remove('hidden');
  const studioLink = document.getElementById('youtubeStudioLanguagesLink');
  if (studioLink) {
    studioLink.href = 'https://studio.youtube.com/video/' + encodeURIComponent(videoId) + '/translations';
    studioLink.classList.remove('hidden');
  }
}
function sendYoutubeVideo(sessionUrl, file) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', sessionUrl);
    xhr.setRequestHeader('Authorization', 'Bearer ' + youtubeAccessToken);
    xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
    xhr.upload.onprogress = event => { if (event.lengthComputable) uploadMessage('视频上传中：' + Math.round(event.loaded / event.total * 100) + '%'); };
    xhr.onload = () => {
      let data; try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && data?.id) resolve(data.id);
      else reject(new Error((data?.error?.message || ('上传结果不明确（HTTP ' + xhr.status + '）')).replace(/<[^>]*>/g, '')));
    };
    xhr.onerror = () => reject(new Error('网络中断，上传结果可能尚未确认。请先检查 YouTube Studio，避免重复上传。'));
    xhr.send(file);
  });
}
async function youtubeFetchWithRefresh(url, initFactory) {
  if (youtubeAuthMode === 'oauth') await ensureYoutubeToken(false);
  let response = await fetch(url, initFactory());
  if (response.status === 401 && youtubeAuthMode === 'oauth') {
    await ensureYoutubeToken(true);
    response = await fetch(url, initFactory());
  }
  return response;
}
async function resolvePrimaryYoutubeCover(project) {
  const localFile = document.getElementById('publishCover')?.files?.[0] || null;
  if (localFile) return localFile;
  if (publishActiveLang === 'zh') {
    return await resolveSelectedPublishCover();
  }
  const resp = await fetch('/api/publish/cover?project=' + encodeURIComponent(project), { cache: 'no-store' });
  if (!resp.ok) return null;
  const data = await resp.json();
  if (!data?.coverUrl) return null;
  const imgResp = await fetch(data.coverUrl, { cache: 'no-store' });
  if (!imgResp.ok) return null;
  const blob = await imgResp.blob();
  return blob && blob.size ? blob : null;
}

async function collectAllYoutubeCaptionTracks(project, primaryLangCode, selectedLangs = ['zh', 'en', 'ja']) {
  const tracks = [];
  if (selectedLangs.includes('zh')) {
    let zhText = (publishLangCaptions.zh || '').trim();
    if (!zhText) {
      try {
        const res = await fetch('/public/' + encodeURIComponent(project) + '/captions/captions.srt', { cache: 'no-store' });
        if (res.ok) {
          zhText = (await res.text()).trim();
          if (zhText) publishLangCaptions.zh = zhText;
        }
      } catch {}
    }
    if (zhText) {
      tracks.push({ key: 'zh', language: primaryLangCode || 'zh-Hans', name: '中文', text: zhText, done: false });
    }
  }
  for (const code of ['en', 'ja']) {
    if (!selectedLangs.includes(code)) continue;
    let text = (publishLangCaptions[code] || '').trim();
    if (!text) {
      try {
        const res = await fetch('/api/publish/english-dub?project=' + encodeURIComponent(project) + (code === 'ja' ? '&lang=ja' : ''), { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data?.srtText && String(data.srtText).trim()) {
            text = String(data.srtText).trim();
            publishLangCaptions[code] = text;
          }
        }
      } catch {}
    }
    if (text) {
      tracks.push({ key: code, language: code, name: code === 'en' ? 'English' : '日本語', text, done: false });
    }
  }
  return tracks;
}

async function uploadYoutubeVideo() {
  if (youtubeUploadBusy) return;
  const project = activeProjectId;
  captureCurrentPublishFormToDraft(project, publishActiveLang);
  const activeSrt = document.getElementById('publishCaptions')?.value;
  if (typeof activeSrt === 'string') {
    publishLangCaptions[publishActiveLang] = activeSrt;
  }

  const selectedLangs = typeof getSelectedYoutubePublishLangs === 'function'
    ? getSelectedYoutubePublishLangs()
    : ['zh', 'en', 'ja'];
  if (!selectedLangs.length) {
    uploadMessage('请至少勾选一种要发布的语言（中文 / 英语 / 日语）。');
    return;
  }

  if (selectedLangs.includes('zh') && !String(publishLangCaptions.zh || '').trim()) {
    try {
      const res = await fetch('/public/' + encodeURIComponent(project) + '/captions/captions.srt', { cache: 'no-store' });
      if (res.ok) {
        const zhText = (await res.text()).trim();
        if (zhText) publishLangCaptions.zh = zhText;
      }
    } catch {}
  }
  for (const code of ['en', 'ja']) {
    if (!selectedLangs.includes(code)) continue;
    if (!publishLangAudio[code] || !String(publishLangCaptions[code] || '').trim()) {
      try {
        const res = await fetch('/api/publish/english-dub?project=' + encodeURIComponent(project) + (code === 'ja' ? '&lang=ja' : ''), { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data?.audioUrl) publishLangAudio[code] = true;
          if (data?.srtText && String(data.srtText).trim()) {
            publishLangCaptions[code] = String(data.srtText).trim();
          }
        }
      } catch {}
    }
  }
  if (typeof evaluateYoutubePublishReadiness === 'function') {
    const readiness = evaluateYoutubePublishReadiness(publishLangCaptions);
    if (readiness.missingItems.length > 0) {
      refreshYoutubeBundleSummary();
      uploadMessage('⚠️ 无法上传：' + readiness.missingItems.join('；') + '。请先前往「视觉分镜台 → 🌐 外语配音」生成，或取消勾选该语言。');
      return;
    }
  }

  const zhDraft = publishLangDrafts.zh || {};
  const fallbackDraft = publishLangDrafts[publishActiveLang] || {};
  const title = (zhDraft.title || fallbackDraft.title || '').trim().slice(0, 100);
  const description = buildYoutubeDescription(zhDraft.description || fallbackDraft.description, zhDraft.tags || fallbackDraft.tags);
  const tags = mergeMultilingualTags(publishLangDrafts, 500);
  const primarySourceLang = document.getElementById('youtubeSourceLanguage')?.value || 'zh-Hans';
  const primaryCaptionLang = document.getElementById('youtubeCaptionLanguage')?.value.trim() || 'zh-Hans';
  const baseLang = primarySourceLang.toLowerCase().split('-')[0];
  const localizations = {};
  for (const code of ['en', 'ja']) {
    if (!selectedLangs.includes(code) || code === baseLang) continue;
    const d = publishLangDrafts[code];
    if (d && String(d.title || '').trim()) {
      localizations[code] = {
        title: String(d.title).trim().slice(0, 100),
        description: buildYoutubeDescription(d.description, d.tags),
      };
    }
  }

  const audience = document.getElementById('youtubeAudience').value;
  const privacy = document.getElementById('youtubePrivacy').value;
  if (youtubeAuthMode === 'oauth') {
    try { await ensureYoutubeToken(false); }
    catch (err) { uploadMessage(err.message); return; }
  }
  if (!youtubeAccessToken) { uploadMessage('请先连接具有上传权限的 YouTube 账号。'); return; }
  if (!title) { uploadMessage('请先填写中文主视频标题。'); return; }
  if (!audience) { uploadMessage('请选择视频是否专为儿童制作。'); return; }
  if (youtubeAssetVideo && youtubeAssetVideo.project === project && !confirm('本工程已有上传记录。继续会创建一个新的视频和新链接，确定继续吗？')) return;
  const locNames = Object.keys(localizations).map((c) => (c === 'en' ? 'English' : '日本語')).join(' + ');
  const confirmMsg = '即将把视频上传到已连接的 YouTube 频道，可见范围为「' + ({ private: '私密', unlisted: '不公开', public: '公开' }[privacy]) + '」' + (locNames ? '，并自动打包上传 ' + locNames + ' 多语言资料与全部已备字幕' : '') + '。确认上传吗？';
  if (!confirm(confirmMsg)) return;
  setUploadBusy(true);
  try {
    uploadMessage('正在准备成片、多语言资料和全部字幕…');
    let file = document.getElementById('youtubeVideoFile').files[0];
    if (!file) {
      let videoUrl = publishResolvedVideo.project === project ? publishResolvedVideo.url : '';
      if (!videoUrl) {
        const lookupResp = await fetch('/api/publish/video?project=' + encodeURIComponent(project), { cache: 'no-store' });
        if (lookupResp.ok) {
          const lookupData = await lookupResp.json();
          if (lookupData?.videoUrl) {
            videoUrl = lookupData.videoUrl;
            publishResolvedVideo = { project, url: videoUrl };
          }
        }
      }
      if (!videoUrl) throw new Error('未找到工程成片，请先渲染或选择视频文件。');
      const response = await fetch(videoUrl);
      if (!response.ok) throw new Error('未找到工程成片，请先渲染或选择视频文件。');
      file = await response.blob();
    }
    if (!file.size) throw new Error('视频文件为空。');
    const cover = await resolvePrimaryYoutubeCover(project);
    const captionTracks = await collectAllYoutubeCaptionTracks(project, primaryCaptionLang, selectedLangs);
    uploadMessage('正在创建 YouTube 上传任务…');
    const response = await youtubeFetchWithRefresh(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      () => ({
        method: 'POST',
        headers: { ...youtubeHeaders(), 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': file.type || 'video/mp4', 'X-Upload-Content-Length': String(file.size) },
        body: JSON.stringify({ snippet: { title, description, tags, categoryId: '27', defaultLanguage: primarySourceLang, defaultAudioLanguage: primarySourceLang }, status: { privacyStatus: privacy, selfDeclaredMadeForKids: audience === 'yes' } }),
      })
    );
    if (!response.ok) throw new Error(await youtubeError(response));
    const location = response.headers.get('Location');
    if (!location || new URL(location).hostname !== 'www.googleapis.com') throw new Error('无法取得可信的 YouTube 上传地址。');
    uploadMessage('开始上传视频…');
    const videoId = await sendYoutubeVideo(location, file);
    const hasLoc = Object.keys(localizations).length > 0;
    youtubeAssetVideo = {
      project,
      videoId,
      cover,
      localizations,
      captionTracks,
      langs: selectedLangs,
      privacyStatus: privacy,
      title,
      titles: {
        zh: selectedLangs.includes('zh') ? (publishLangDrafts.zh?.title || '') : '',
        en: selectedLangs.includes('en') ? (publishLangDrafts.en?.title || '') : '',
        ja: selectedLangs.includes('ja') ? (publishLangDrafts.ja?.title || '') : '',
      },
      coverDone: !cover,
      localizationsDone: !hasLoc,
      captionsDone: !captionTracks.length,
    };
    sessionStorage.setItem('whyvideo_uploaded_' + project, JSON.stringify({
      videoId,
      coverDone: youtubeAssetVideo.coverDone,
      localizationsDone: youtubeAssetVideo.localizationsDone,
      captionsDone: youtubeAssetVideo.captionsDone,
    }));
    void persistYoutubePublishHistory(project, {
      videoId,
      privacyStatus: privacy,
      langs: selectedLangs,
      title,
      titles: youtubeAssetVideo.titles,
      coverDone: youtubeAssetVideo.coverDone,
      localizationsDone: youtubeAssetVideo.localizationsDone,
      captionsDone: youtubeAssetVideo.captionsDone,
      captionLanguages: [],
    });
    showYoutubeVideo(videoId);
    if (activeProjectId !== project) { uploadMessage('视频已上传，工程已切换；请回到原工程继续提交封面、多语言和字幕。'); return; }
    await uploadYoutubeAssets();
  } catch (err) { uploadMessage('上传失败：' + err.message); }
  finally { setUploadBusy(false); }
}
async function uploadYoutubeAssets() {
  const job = youtubeAssetVideo;
  const failures = [];
  if (!job.coverDone && job.cover) {
    try {
      uploadMessage('视频已上传，正在上传主封面…');
      const r = await youtubeFetchWithRefresh(
        'https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=' + encodeURIComponent(job.videoId) + '&uploadType=media',
        () => ({ method: 'POST', headers: { ...youtubeHeaders(), 'Content-Type': job.cover.type || 'image/jpeg' }, body: job.cover })
      );
      if (!r.ok) throw new Error(await youtubeError(r));
      job.coverDone = true;
    } catch (err) { failures.push('封面：' + err.message); }
  }
  if (!job.localizationsDone && job.localizations && Object.keys(job.localizations).length > 0) {
    try {
      uploadMessage('正在写入多语言标题与简介（English / 日本語）…');
      const r = await youtubeFetchWithRefresh(
        'https://www.googleapis.com/youtube/v3/videos?part=localizations',
        () => ({
          method: 'PUT',
          headers: { ...youtubeHeaders(), 'Content-Type': 'application/json; charset=UTF-8' },
          body: JSON.stringify({ id: job.videoId, localizations: job.localizations }),
        })
      );
      if (!r.ok) throw new Error(await youtubeError(r));
      job.localizationsDone = true;
    } catch (err) { failures.push('多语言标题简介：' + err.message); }
  }
  if (!job.captionsDone && Array.isArray(job.captionTracks) && job.captionTracks.length > 0) {
    for (const track of job.captionTracks) {
      if (track.done || !track.text) continue;
      try {
        uploadMessage('正在上传字幕轨：' + track.name + ' (' + track.language + ')…');
        const boundary = 'whyvideo_' + Math.random().toString(36).slice(2);
        const meta = JSON.stringify({ snippet: { videoId: job.videoId, language: track.language, name: track.name, isDraft: false } });
        const body = new Blob(['--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta + '\r\n--' + boundary + '\r\nContent-Type: application/octet-stream\r\n\r\n', track.text, '\r\n--' + boundary + '--\r\n']);
        const r = await youtubeFetchWithRefresh(
          'https://www.googleapis.com/upload/youtube/v3/captions?part=snippet&uploadType=multipart',
          () => ({ method: 'POST', headers: { ...youtubeHeaders(), 'Content-Type': 'multipart/related; boundary=' + boundary }, body })
        );
        if (!r.ok) throw new Error(await youtubeError(r));
        track.done = true;
      } catch (err) {
        failures.push(track.name + '字幕：' + err.message);
      }
    }
    job.captionsDone = job.captionTracks.every((t) => t.done);
  }
  sessionStorage.setItem('whyvideo_uploaded_' + job.project, JSON.stringify({
    videoId: job.videoId,
    coverDone: job.coverDone,
    localizationsDone: job.localizationsDone,
    captionsDone: job.captionsDone,
  }));
  void persistYoutubePublishHistory(job.project, {
    videoId: job.videoId,
    privacyStatus: job.privacyStatus,
    langs: job.langs,
    title: job.title,
    titles: job.titles,
    coverDone: job.coverDone,
    localizationsDone: job.localizationsDone,
    captionsDone: job.captionsDone,
    captionLanguages: (job.captionTracks || []).filter((t) => t.done).map((t) => t.language),
  });
  document.getElementById('youtubeRetryAssets').classList.toggle('hidden', job.coverDone && job.localizationsDone && job.captionsDone);
  if (failures.length) {
    uploadMessage('视频已上传；' + failures.join('；') + '。可点击重试失败项。');
  } else {
    const uploadedCaps = (job.captionTracks || []).filter((t) => t.done).map((t) => t.name).join(' / ');
    const uploadedLocs = Object.keys(job.localizations || {}).map((c) => (c === 'en' ? 'English' : '日本語')).join(' / ');
    uploadMessage('✅ 视频、主封面' + (uploadedLocs ? '、多语言标题简介(' + uploadedLocs + ')' : '') + (uploadedCaps ? '及字幕(' + uploadedCaps + ')' : '') + '已全部上传！如需上传多语言配音音轨或独立封面，请点击下方「前往 YouTube Studio」链接补充。');
  }
}
async function retryYoutubeAssets() {
  if (youtubeUploadBusy || !youtubeAssetVideo || youtubeAssetVideo.project !== activeProjectId) return;
  if (youtubeAuthMode === 'oauth') {
    try { await ensureYoutubeToken(false); }
    catch (err) { uploadMessage(err.message); return; }
  }
  if (!youtubeAccessToken) { uploadMessage('请先连接 YouTube 账号。'); return; }
  try {
    if (!youtubeAssetVideo.coverDone && !youtubeAssetVideo.cover) {
      youtubeAssetVideo.cover = await resolvePrimaryYoutubeCover(activeProjectId);
    }
  } catch (err) {
    uploadMessage('获取封面失败：' + err.message);
    return;
  }
  if (!youtubeAssetVideo.captionsDone && (!youtubeAssetVideo.captionTracks || !youtubeAssetVideo.captionTracks.length)) {
    const primaryCaptionLang = document.getElementById('youtubeCaptionLanguage')?.value.trim() || 'zh-Hans';
    youtubeAssetVideo.captionTracks = await collectAllYoutubeCaptionTracks(activeProjectId, primaryCaptionLang);
  }
  if ((!youtubeAssetVideo.coverDone && !youtubeAssetVideo.cover) && (!youtubeAssetVideo.localizationsDone && !Object.keys(youtubeAssetVideo.localizations || {}).length) && (!youtubeAssetVideo.captionsDone && !(youtubeAssetVideo.captionTracks || []).length)) {
    uploadMessage('没有可重试的封面、多语言资料或字幕。');
    return;
  }
  setUploadBusy(true);
  try { await uploadYoutubeAssets(); } finally { setUploadBusy(false); }
}
