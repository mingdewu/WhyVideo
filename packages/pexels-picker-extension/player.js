(() => {
  if (globalThis.whyVideoPlayerInstalled || !document.body) return;
  globalThis.whyVideoPlayerInstalled = true;
  const google = location.hostname === 'www.google.com';
  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:fixed!important;right:18px!important;top:72px!important;z-index:2147483647!important';
  const root = host.attachShadow({mode:'open'});
  const button = document.createElement('button');
  button.type = 'button';
  button.style.cssText = 'background:#186b48;color:white;border:1px solid #ffffff66;border-radius:9px;padding:10px 14px;cursor:pointer;font:600 14px/1.4 sans-serif;box-shadow:0 2px 10px #0004';
  root.append(button);
  let busy = false;

  function refresh() {
    if (busy) return;
    const player = document.querySelector('video,iframe[src*="embed"],iframe[src*="player"]');
    if (google && (!globalThis.whyVideoPreviewUrl || !player)) {
      host.remove();
      return;
    }
    const fullscreen = document.fullscreenElement;
    const parent = fullscreen && fullscreen.tagName !== 'VIDEO' ? fullscreen : document.body;
    if (host.parentNode !== parent) parent.append(host);
    button.textContent = player ? '🎯 从当前时间选入分镜' : '🎯 选入分镜';
    button.title = '回填视频链接和可读取的播放时间';
  }

  button.onclick = async event => {
    event.stopPropagation();
    if (busy) return;
    busy = true;
    button.textContent = '正在回填…';
    try {
      const url = google ? globalThis.whyVideoPreviewUrl : location.href;
      if (await chrome.runtime.sendMessage({type:'PICK_PLAYER', url})) return;
    } catch {}
    button.textContent = '回填失败，请从分镜重新打开';
    clearInterval(timer);
    document.removeEventListener('fullscreenchange', refresh);
  };
  const timer = setInterval(refresh, 700);
  document.addEventListener('fullscreenchange', refresh);
  refresh();
})();
