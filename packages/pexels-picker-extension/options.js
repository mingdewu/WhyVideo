const DEFAULT_ORIGIN = 'https://whyvideo.deonnywu.com';
const CONFIG_KEY = 'whyvideo_studio_origin';

const input = document.getElementById('studioOrigin');
const statusEl = document.getElementById('status');

chrome.storage.local.get(CONFIG_KEY).then((data) => {
  input.value = data?.[CONFIG_KEY] || DEFAULT_ORIGIN;
}).catch(() => {
  input.value = DEFAULT_ORIGIN;
});

document.getElementById('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const parsed = new URL(input.value.trim());
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('invalid');
    await chrome.storage.local.set({ [CONFIG_KEY]: parsed.origin });
    input.value = parsed.origin;
    statusEl.textContent = '✅ 已保存：' + parsed.origin;
  } catch {
    statusEl.textContent = '⚠️ 请输入有效的 http:// 或 https:// 地址';
  }
});
