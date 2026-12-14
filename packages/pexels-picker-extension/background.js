const LOCAL_ORIGINS = ['http://localhost:4200', 'http://127.0.0.1:4200'];

async function fetchLocalStudio(pathname, options = {}) {
  for (const origin of LOCAL_ORIGINS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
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
      const res = await fetchLocalStudio('/api/pexels-pick/active', { method: 'GET' });
      if (res.ok && res.data && res.data.active) {
        sendResponse({ active: true, token: res.data.token, rowIdx: res.data.rowIdx });
      } else {
        sendResponse({ active: false });
      }
    })();
    return true;
  }

  if (msg.type === 'SUBMIT_WHYVIDEO_PEXELS_PICK') {
    (async () => {
      const resolvedUrl = await resolvePexelsHdUrl({
        videoId: msg.videoId,
        downloadHref: msg.downloadHref,
        fallbackUrl: msg.fallbackUrl,
      });
      const finalUrl = resolvedUrl || msg.fallbackUrl || msg.pageUrl || '';
      let submitted = false;
      if (msg.token && finalUrl) {
        const subRes = await fetchLocalStudio('/api/pexels-pick/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: msg.token,
            url: finalUrl,
            pageUrl: msg.pageUrl || '',
            durationSec: msg.durationSec ?? null,
            currentTimeSec: msg.currentTimeSec ?? 0,
          }),
        });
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
  const session = (await chrome.storage.session.get(key))[key];
  return session?.expires > Date.now() ? session : null;
}

async function injectPicker(tabId) {
  if (!await sessionForTab(tabId)) return;
  // Navigation can replace the document while the injection is pending.
  await chrome.scripting.executeScript({
    target: {tabId}, files: ['player.js']
  }).catch(() => {});
}

async function inheritPicker(sourceId, tabId) {
  const session = await sessionForTab(sourceId);
  if (!session) return;
  await chrome.storage.session.set({[tabKey(tabId)]:session});
  await injectPicker(tabId);
}

chrome.webNavigation.onCreatedNavigationTarget.addListener(({sourceTabId, tabId}) => {
  inheritPicker(sourceTabId, tabId);
});
chrome.webNavigation.onDOMContentLoaded.addListener(({tabId, frameId}) => {
  if (frameId === 0) injectPicker(tabId);
}, {url:[{schemes:['http','https']}]});
chrome.tabs.onRemoved.addListener(id => chrome.storage.session.remove(tabKey(id)));

// Run inside each frame so embedded players can supply their own playback time.
function visiblePlayback() {
  let best = null;
  for (const video of document.querySelectorAll('video')) {
    if (!video.readyState || !video.checkVisibility({visibilityProperty:true, opacityProperty:true})) continue;
    const rect = video.getBoundingClientRect();
    const width = Math.min(innerWidth, rect.right) - Math.max(0, rect.left);
    const height = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
    if (width <= 0 || height <= 0) continue;
    const score = width * height * (video.paused ? 1 : 2);
    if (!best || score > best.score) best = {score, currentTimeSec:video.currentTime};
  }
  return best;
}

async function sendGooglePick(tab, url, readTime = false) {
  const session = await sessionForTab(tab.id);
  if (!session || !/^https?:\/\//i.test(url || '') || new URL(url).hostname === 'www.google.com') return false;
  let currentTimeSec = null;
  if (readTime) {
    const frames = await chrome.scripting.executeScript({
      target:{tabId:tab.id, allFrames:true}, func:visiblePlayback
    }).catch(() => []);
    const players = frames.map(frame => frame.result).filter(Boolean);
    currentTimeSec = players.sort((a,b) => b.score - a.score)[0]?.currentTimeSec ?? null;
  }
  const res = await fetchLocalStudio('/api/pexels-pick/submit', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({token:session.token, url, pageUrl:url, currentTimeSec})
  });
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
  if (!sender.url?.startsWith('https://www.google.com/search')) return;
  if (msg.type === 'GOOGLE_PICKER_READY') {
    (async () => {
      if (/^[a-f0-9]{32}$/.test(msg.token || '')) {
        const session = {token:msg.token, expires:Date.now() + 600000};
        await chrome.storage.session.set({[tabKey(tab.id)]:session});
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
    await chrome.action.setBadgeText({tabId:tab.id, text:'?'});
    await chrome.action.setTitle({tabId:tab.id, title:'请从分镜重新搜索并打开原视频页面'});
  }
});
