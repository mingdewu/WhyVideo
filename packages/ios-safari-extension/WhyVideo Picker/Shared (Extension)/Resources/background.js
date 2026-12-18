const DEFAULT_REMOTE_ORIGIN = 'https://whyvideo.deonnywu.com';
const LOCAL_ORIGINS = ['http://localhost:4200', 'http://127.0.0.1:4200'];
const CONFIG_ORIGIN_KEY = 'whyvideo_studio_origin';
const LAST_ORIGIN_KEY = 'whyvideo_last_origin';

function normalizeOrigin(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  try {
    const parsed = new URL(val);
    if (!['http:', 'https:'].includes(parsed.protocol)) return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

function getSessionArea() {
  return chrome.storage?.session || chrome.storage?.local;
}

async function getCandidateOrigins(preferredOrigin) {
  const ordered = [];
  const push = (val) => {
    const norm = normalizeOrigin(val);
    if (norm && !ordered.includes(norm)) ordered.push(norm);
  };
  push(preferredOrigin);
  try {
    const saved = await chrome.storage.local.get([CONFIG_ORIGIN_KEY, LAST_ORIGIN_KEY]);
    push(saved?.[CONFIG_ORIGIN_KEY]);
    push(saved?.[LAST_ORIGIN_KEY]);
  } catch {}
  push(DEFAULT_REMOTE_ORIGIN);
  for (const local of LOCAL_ORIGINS) push(local);
  return ordered;
}

async function rememberOrigin(origin) {
  const norm = normalizeOrigin(origin);
  if (!norm) return;
  try {
    await chrome.storage.local.set({ [LAST_ORIGIN_KEY]: norm });
  } catch {}
}

async function fetchStudio(pathname, options = {}, preferredOrigin = '') {
  const origins = await getCandidateOrigins(preferredOrigin);
  for (const origin of origins) {
    const isLocal = origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), isLocal ? 2500 : 5000);
    try {
      const res = await fetch(`${origin}${pathname}`, {
        ...options,
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        return { ok: true, origin, data: await res.json() };
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return { ok: false, origin: '', data: null };
}

async function resolvePexelsHdUrl({ videoId, downloadHref, fallbackUrl }) {
  const candidates = [];
  if (videoId) {
    candidates.push(`https://www.pexels.com/download/video/${encodeURIComponent(videoId)}/?h=1080&w=1920`);
    candidates.push(`https://www.pexels.com/download/video/${encodeURIComponent(videoId)}/`);
  }
  if (downloadHref && /^https?:\/\//i.test(downloadHref)) {
    candidates.push(downloadHref);
  }

  for (const target of candidates) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(target, {
        method: 'GET',
        credentials: 'include',
        redirect: 'follow',
        signal: ctrl.signal,
      });
      const finalUrl = res.url || '';
      ctrl.abort();
      clearTimeout(timer);
      if (finalUrl && (finalUrl.includes('videos.pexels.com') || /\.(mp4|mov|webm)(\?|$)/i.test(finalUrl))) {
        return finalUrl;
      }
    } catch {
      clearTimeout(timer);
    }
  }

  return fallbackUrl || '';
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === 'CHECK_WHYVIDEO_PICK_SESSION') {
    (async () => {
      if (msg.studioOrigin) await rememberOrigin(msg.studioOrigin);
      const tokenQuery = msg.token ? `?token=${encodeURIComponent(msg.token)}` : '';
      const res = await fetchStudio(`/api/pexels-pick/active${tokenQuery}`, { method: 'GET' }, msg.studioOrigin);
      if (res.ok && res.data && res.data.active) {
        sendResponse({ active: true, token: res.data.token, rowIdx: res.data.rowIdx, origin: res.origin });
      } else {
        sendResponse({ active: false });
      }
    })();
    return true;
  }

  if (msg.type === 'SUBMIT_WHYVIDEO_PEXELS_PICK') {
    (async () => {
      if (msg.studioOrigin) await rememberOrigin(msg.studioOrigin);
      const resolvedUrl = await resolvePexelsHdUrl({
        videoId: msg.videoId,
        downloadHref: msg.downloadHref,
        fallbackUrl: msg.fallbackUrl,
      });
      const finalUrl = resolvedUrl || msg.fallbackUrl || msg.pageUrl || '';
      let submitted = false;
      if (msg.token && finalUrl) {
        const subRes = await fetchStudio('/api/pexels-pick/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: msg.token,
            url: finalUrl,
            pageUrl: msg.pageUrl || '',
            durationSec: msg.durationSec ?? null,
            currentTimeSec: msg.currentTimeSec ?? 0,
          }),
        }, msg.studioOrigin);
        submitted = Boolean(subRes.ok && subRes.data && subRes.data.ok);
      }
      if (submitted && sender?.tab?.id) {
        try {
          await chrome.tabs.remove(sender.tab.id);
        } catch {}
      }
      sendResponse({ ok: submitted, url: finalUrl });
    })();
    return true;
  }

  return false;
});

const tabKey = id => 'googlePicker_' + id;
async function sessionForTab(id) {
  const key = tabKey(id);
  const store = getSessionArea();
  const data = await store.get(key);
  const session = data?.[key];
  if (!session) return null;
  if (session.expires <= Date.now()) {
    await store.remove(key).catch(() => {});
    return null;
  }
  return session;
}

async function saveTabSession(id, session) {
  const store = getSessionArea();
  await store.set({ [tabKey(id)]: session });
}

async function injectPicker(tabId) {
  if (!await sessionForTab(tabId)) return;
  // Navigation can replace the document while the injection is pending.
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['player.js'],
  }).catch(() => {});
}

async function inheritPicker(sourceId, tabId) {
  const session = await sessionForTab(sourceId);
  if (!session) return;
  await saveTabSession(tabId, session);
  await injectPicker(tabId);
}

chrome.webNavigation.onCreatedNavigationTarget.addListener(({ sourceTabId, tabId }) => {
  inheritPicker(sourceTabId, tabId);
});
chrome.webNavigation.onDOMContentLoaded.addListener(({ tabId, frameId }) => {
  if (frameId === 0) injectPicker(tabId);
}, { url: [{ schemes: ['http', 'https'] }] });
chrome.tabs.onRemoved.addListener(id => {
  getSessionArea().remove(tabKey(id)).catch(() => {});
});

// Run inside each frame so embedded players can supply their own playback time.
function visiblePlayback() {
  let best = null;
  for (const video of document.querySelectorAll('video')) {
    if (!video.readyState) continue;
    const isVisible = typeof video.checkVisibility === 'function'
      ? video.checkVisibility({ visibilityProperty: true, opacityProperty: true })
      : (getComputedStyle(video).display !== 'none' && getComputedStyle(video).visibility !== 'hidden' && Number(getComputedStyle(video).opacity) > 0);
    if (!isVisible) continue;
    const rect = video.getBoundingClientRect();
    const width = Math.min(innerWidth, rect.right) - Math.max(0, rect.left);
    const height = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
    if (width <= 0 || height <= 0) continue;
    const score = width * height * (video.paused ? 1 : 2);
    if (!best || score > best.score) best = { score, currentTimeSec: video.currentTime };
  }
  return best;
}

function isGoogleHost(hostname) {
  return hostname === 'www.google.com' || hostname === 'm.google.com';
}

async function sendGooglePick(tab, url, readTime = false) {
  const session = await sessionForTab(tab.id);
  if (!session || !/^https?:\/\//i.test(url || '') || isGoogleHost(new URL(url).hostname)) return false;
  let currentTimeSec = null;
  if (readTime) {
    const frames = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: visiblePlayback,
    }).catch(() => []);
    const players = frames.map(frame => frame.result).filter(Boolean);
    currentTimeSec = players.sort((a, b) => b.score - a.score)[0]?.currentTimeSec ?? null;
  }
  const res = await fetchStudio('/api/pexels-pick/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: session.token, url, pageUrl: url, currentTimeSec }),
  }, session.studioOrigin);
  if (!res.data?.ok) return false;
  await chrome.tabs.remove(tab.id).catch(() => {});
  return true;
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!sender.tab || sender.frameId !== 0) return;
  const tab = sender.tab;
  if (msg.type === 'PICK_PLAYER') {
    sendGooglePick(tab, msg.url, true).then(respond, () => respond(false));
    return true;
  }
  if (!/^https:\/\/(www|m)\.google\.com\/search/.test(sender.url || '')) return;
  if (msg.type === 'GOOGLE_PICKER_READY') {
    (async () => {
      const studioOrigin = normalizeOrigin(msg.studioOrigin);
      if (studioOrigin) await rememberOrigin(studioOrigin);
      if (/^[a-f0-9]{32}$/.test(msg.token || '')) {
        const session = { token: msg.token, studioOrigin, expires: Date.now() + 600000 };
        await saveTabSession(tab.id, session);
      }
      if (!await sessionForTab(tab.id)) return false;
      await injectPicker(tab.id);
      return true;
    })().then(respond, () => respond(false));
  } else if (msg.type === 'GOOGLE_PICK_RESULT') {
    sendGooglePick(tab, msg.url).then(respond, () => respond(false));
  } else return;
  return true;
});

chrome.action.onClicked.addListener(async tab => {
  if (!await sendGooglePick(tab, tab.url, true)) {
    await chrome.action.setBadgeText({ tabId: tab.id, text: '?' }).catch(() => {});
    await chrome.action.setTitle({ tabId: tab.id, title: '请从分镜重新搜索并打开原视频页面' }).catch(() => {});
  }
});
