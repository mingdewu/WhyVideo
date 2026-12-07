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
