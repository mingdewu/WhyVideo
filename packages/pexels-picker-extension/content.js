(async () => {
  const hashMatch = String(window.location.hash || '').match(/whyvideo_row=(\d+)/);
  if (hashMatch) {
    try {
      sessionStorage.setItem('whyvideo_pexels_row', hashMatch[1]);
    } catch (e) {}
  }

  let sessionState = null;
  try {
    sessionState = await chrome.runtime.sendMessage({ type: 'CHECK_WHYVIDEO_PICK_SESSION' });
  } catch (e) {}

  let savedRow = null;
  try {
    const raw = sessionStorage.getItem('whyvideo_pexels_row');
    if (raw !== null && /^\d+$/.test(raw)) savedRow = Number(raw);
  } catch (e) {}

  const isWhyVideoPicker =
    Boolean(sessionState && sessionState.active) ||
    window.name === 'whyvideo_pexels_picker' ||
    Boolean(hashMatch) ||
    (savedRow !== null && Boolean(window.opener));

  if (!isWhyVideoPicker) return;

  const activeToken = (sessionState && sessionState.token) || '';
  const rowIdx = Number.isInteger(sessionState?.rowIdx)
    ? sessionState.rowIdx
    : (hashMatch ? Number(hashMatch[1]) : savedRow);

  const ensureBanner = () => {
    if (document.getElementById('whyvideo-pexels-banner')) return;
    const banner = document.createElement('div');
    banner.id = 'whyvideo-pexels-banner';
    banner.style.cssText = [
      'position:fixed',
      'top:12px',
      'left:50%',
      'transform:translateX(-50%)',
      'z-index:2147483647',
      'background:rgba(15,23,42,0.92)',
      'color:#fff',
      'padding:8px 16px',
      'border-radius:9999px',
      'font-size:12px',
      'font-weight:700',
      'box-shadow:0 8px 24px rgba(0,0,0,0.35)',
      'display:flex',
      'align-items:center',
      'gap:10px',
      'backdrop-filter:blur(8px)',
    ].join(';');
    banner.innerHTML = '<span>🎬 WhyVideo 选片模式：点击任意视频卡片上的绿色「🎯 选入分镜」按钮，将自动回填 1080p 链接并关闭小窗</span>';
    document.body.appendChild(banner);
  };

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
      'border-radius:8px',
      'padding:5px 10px',
      'font-size:12px',
      'font-weight:800',
      'cursor:pointer',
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
    ensureBanner();
    document.querySelectorAll('article').forEach((art) => attachPickButton(art));
    document.querySelectorAll('[data-testid="video-player"], [class*="VideoPlayer"]').forEach((player) => {
      attachPickButton(player);
    });
  };

  scanCards();
  const observer = new MutationObserver(() => scanCards());
  observer.observe(document.body, { childList: true, subtree: true });
})();
