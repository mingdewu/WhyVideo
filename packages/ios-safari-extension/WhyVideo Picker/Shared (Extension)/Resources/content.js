(async () => {
  const hashStr = String(window.location.hash || '');
  const hashMatch = hashStr.match(/whyvideo_row=(\d+)/);
  if (hashMatch) {
    try { sessionStorage.setItem('whyvideo_pexels_row', hashMatch[1]); } catch (e) {}
  }

  const hashToken = hashStr.match(/whyvideo_pick=([a-f0-9]{32})/)?.[1];
  if (hashToken) {
    try { sessionStorage.setItem('whyvideo_pick_token', hashToken); } catch (e) {}
  }
  const hashOriginRaw = hashStr.match(/whyvideo_origin=([^&]+)/)?.[1];
  if (hashOriginRaw) {
    try { sessionStorage.setItem('whyvideo_pick_origin', decodeURIComponent(hashOriginRaw)); } catch (e) {}
  }

  const activeToken = hashToken || sessionStorage.getItem('whyvideo_pick_token');
  if (!activeToken) return;
  const studioOrigin = sessionStorage.getItem('whyvideo_pick_origin') || '';
  const rowIdx = Number(sessionStorage.getItem('whyvideo_pexels_row'));
  await chrome.runtime.sendMessage({
    type: 'CHECK_WHYVIDEO_PICK_SESSION',
    token: activeToken,
    studioOrigin,
  }).catch(() => {});

  const extractVideoId = (container) => {
    const link = container.querySelector('a[href*="/video/"]') || (container.matches('a[href*="/video/"]') ? container : null);
    if (link) {
      const m = link.getAttribute('href').match(/\/video\/(?:[^/]*-)?(\d+)\/?/);
      if (m) return { videoId: m[1], pageUrl: new URL(link.getAttribute('href'), window.location.origin).toString() };
    }
    const locMatch = window.location.pathname.match(/\/video\/(?:[^/]*-)?(\d+)\/?/);
    if (locMatch) {
      return { videoId: locMatch[1], pageUrl: window.location.href };
    }
    return { videoId: '', pageUrl: window.location.href };
  };

  const handlePickClick = async (btn, container) => {
    if (btn.dataset.picking === '1') return;
    btn.dataset.picking = '1';
    const origText = btn.textContent;
    btn.textContent = '⏳ 提取 1080p...';
    btn.style.opacity = '0.85';

    const { videoId, pageUrl } = extractVideoId(container);
    const videoEl = container.querySelector('video');
    const sourceEl = videoEl ? (videoEl.querySelector('source') || videoEl) : null;
    const previewSrc = (videoEl && (videoEl.currentSrc || videoEl.src)) || (sourceEl && sourceEl.src) || '';
    const dlLinkEl = container.querySelector('a[href*="/download/"]');
    const downloadHref = dlLinkEl ? dlLinkEl.href : '';
    const durationSec = videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0
      ? Number(videoEl.duration.toFixed(1))
      : null;
    const currentTimeSec = videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0
      ? Number(videoEl.currentTime.toFixed(1))
      : 0;

    let resp = null;
    try {
      resp = await chrome.runtime.sendMessage({
        type: 'SUBMIT_WHYVIDEO_PEXELS_PICK',
        token: activeToken,
        studioOrigin,
        videoId,
        downloadHref,
        fallbackUrl: previewSrc || pageUrl,
        pageUrl,
        durationSec,
        currentTimeSec,
      });
    } catch (e) {}

    const finalUrl = (resp && resp.url) || previewSrc || pageUrl;
    if (window.opener && !window.opener.closed) {
      try {
        window.opener.postMessage({
          type: 'WHYVIDEO_PEXELS_PICK',
          rowIdx: Number.isInteger(rowIdx) ? rowIdx : null,
          url: finalUrl,
          pageUrl,
          durationSec,
          currentTimeSec,
        }, '*');
      } catch (e) {}
    }

    if (resp && resp.ok) {
      btn.textContent = '✅ 已选入！切回 WhyVideo';
      btn.style.background = '#047857';
      btn.style.opacity = '1';
      try { window.close(); } catch (e) {}
      return;
    }

    btn.dataset.picking = '0';
    btn.textContent = origText;
    btn.style.opacity = '1';
  };

  const attachPickButton = (container) => {
    if (!container || container.dataset.whyvideoAttached === '1') return;
    const hasVideoLink = container.querySelector('a[href*="/video/"]') || /\/video\//.test(window.location.pathname);
    if (!hasVideoLink) return;
    container.dataset.whyvideoAttached = '1';

    const computedPos = window.getComputedStyle(container).position;
    if (computedPos === 'static') {
      container.style.position = 'relative';
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '🎯 选入分镜';
    btn.style.cssText = [
      'position:absolute',
      'top:10px',
      'left:10px',
      'z-index:2147483640',
      'background:#059669',
      'color:#ffffff',
      'border:1px solid rgba(255,255,255,0.35)',
      'border-radius:10px',
      'padding:7px 12px',
      'min-height:36px',
      'font-size:13px',
      'font-weight:800',
      'cursor:pointer',
      'touch-action:manipulation',
      'box-shadow:0 4px 12px rgba(0,0,0,0.35)',
    ].join(';');

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handlePickClick(btn, container);
    });

    container.appendChild(btn);
  };

  const scanCards = () => {
    document.querySelectorAll('article').forEach((art) => attachPickButton(art));
    document.querySelectorAll('[data-testid="video-player"], [class*="VideoPlayer"]').forEach((player) => {
      attachPickButton(player);
    });
  };

  scanCards();
  const observer = new MutationObserver(() => scanCards());
  observer.observe(document.body, { childList: true, subtree: true });
})();
