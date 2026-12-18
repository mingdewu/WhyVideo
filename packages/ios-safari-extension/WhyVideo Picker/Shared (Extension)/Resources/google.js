(async () => {
  const hashStr = String(location.hash || '');
  const token = hashStr.match(/whyvideo_pick=([a-f0-9]{32})/)?.[1];
  const originRaw = hashStr.match(/whyvideo_origin=([^&]+)/)?.[1];
  let studioOrigin = '';
  if (originRaw) {
    try { studioOrigin = decodeURIComponent(originRaw); } catch {}
  }
  const active = await chrome.runtime.sendMessage({
    type: 'GOOGLE_PICKER_READY',
    token,
    studioOrigin,
  });
  if (!active) return;

  function destination(link) {
    let url = new URL(link.href);
    if (url.origin === location.origin && url.pathname === '/url') {
      try { url = new URL(url.searchParams.get('url') || url.searchParams.get('q')); }
      catch { return null; }
    }
    return /^https?:$/.test(url.protocol) && url.origin !== location.origin ? url.href : null;
  }

  // Google sometimes opens a video preview without navigating to the publisher.
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href]');
    if (!link) return;
    const url = destination(link);
    if (url) globalThis.whyVideoPreviewUrl = url;
  }, true);

  function decorate() {
    for (const heading of document.querySelectorAll('a[href] h3, a[href] [role="heading"]')) {
      const link = heading.closest('a');
      if (!destination(link) || link.nextElementSibling?.classList.contains('whyvideo-pick')) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'whyvideo-pick';
      button.textContent = '🎯 选入分镜';
      button.style.cssText = 'all:initial;display:inline-flex;align-items:center;min-height:32px;background:#186b48;color:white;border:0;border-radius:8px;padding:5px 10px;margin:4px 0;cursor:pointer;touch-action:manipulation;font:600 13px/1.4 sans-serif;writing-mode:horizontal-tb;direction:ltr;text-orientation:mixed;white-space:nowrap;';
      // Google may flip the result container. Counteract its vertical flip so
      // the injected control reads in the same direction as the search result.
      let verticalDirection = 1;
      for (let parent = link.parentElement; parent; parent = parent.parentElement) {
        const transform = getComputedStyle(parent).transform;
        if (transform !== 'none') {
          try {
            const matrix = new DOMMatrixReadOnly(transform);
            verticalDirection *= matrix.d;
          } catch {}
        }
      }
      if (verticalDirection < 0) button.style.transform = 'scaleY(-1)';
      button.onclick = async event => {
        event.preventDefault();
        event.stopPropagation();
        button.textContent = '正在回填…';
        if (await chrome.runtime.sendMessage({ type: 'GOOGLE_PICK_RESULT', url: destination(link) })) {
          button.textContent = '✅ 已选入！切回 WhyVideo';
        } else {
          button.textContent = '选片已失效，请从分镜重新搜索';
        }
      };
      link.after(button);
    }
  }
  decorate();
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; decorate(); });
  }).observe(document.body, { childList: true, subtree: true });
})();
