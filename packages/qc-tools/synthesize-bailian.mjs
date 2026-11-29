import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';

export const BAILIAN_MODEL = 'qwen-audio-3.1-tts-flash';
export const BAILIAN_VOICE = 'qwen-audio-3.1-tts-flash-bailian-840695ef93304c9db72783b9a4776e36';
export const BAILIAN_WS_URL = 'wss://ws-satngk4e8iczdydh.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference';
export const BAILIAN_WS_MODEL = 'qwen-audio-3.0-tts-plus';
export const BAILIAN_WS_VOICE = 'longanlingxin';
export const BAILIAN_BUILTIN_VOICES = [
  {
    voiceId: BAILIAN_WS_VOICE,
    targetModel: BAILIAN_WS_MODEL,
    label: `${BAILIAN_WS_VOICE}（系统预设）`,
    builtin: true,
  },
];

export function bailianBaseUrl(workspaceId = '') {
  const id = String(workspaceId).trim();
  if (id && !/^[a-zA-Z0-9-]+$/.test(id)) throw new Error('百炼业务空间 ID 格式无效');
  return id ? `https://${id}.cn-beijing.maas.aliyuncs.com/api/v1` : 'https://dashscope.aliyuncs.com/api/v1';
}

export function bailianHttpBaseFromWsUrl(wsUrl = BAILIAN_WS_URL, workspaceId = '') {
  const trimmed = String(wsUrl || '').trim();
  if (trimmed) {
    try {
      const parsed = new URL(trimmed);
      if (['ws:', 'wss:'].includes(parsed.protocol) && parsed.host) {
        return `https://${parsed.host}/api/v1`;
      }
    } catch {}
  }
  return bailianBaseUrl(workspaceId);
}

/** Fetch user-cloned custom voices from DashScope voice enrollment customization API. */
export async function listBailianVoices({
  apiKey,
  wsUrl = BAILIAN_WS_URL,
  workspaceId = '',
  pageSize = 50,
  signal,
  fetchImpl = fetch,
} = {}) {
  if (!apiKey) throw new Error('请先配置阿里云百炼 API Key');
  const baseUrl = bailianHttpBaseFromWsUrl(wsUrl, workspaceId);
  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000);
  const response = await fetchImpl(`${baseUrl}/services/audio/tts/customization`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'voice-enrollment',
      input: {
        action: 'list_voice',
        page_index: 0,
        page_size: pageSize,
      },
    }),
    signal: requestSignal,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.code) {
    const code = String(data.code || response.status);
    const hint = [401, 403].includes(response.status) ? '请检查百炼密钥与账号权限' : '请检查百炼服务配置后重试';
    throw new Error(`获取百炼音色列表失败（${code}）：${hint}`);
  }
  const list = Array.isArray(data.output?.voice_list) ? data.output.voice_list : [];
  return list
    .filter((item) => item && typeof item.voice_id === 'string' && item.voice_id.trim())
    .map((item) => ({
      voiceId: item.voice_id.trim(),
      targetModel: typeof item.target_model === 'string' ? item.target_model.trim() : '',
      status: typeof item.status === 'string' ? item.status.trim() : '',
      createdAt: typeof item.gmt_create === 'string' ? item.gmt_create.trim() : '',
      builtin: false,
    }));
}

export function validateBailianVoice(modelId = BAILIAN_MODEL, voiceId = BAILIAN_VOICE) {
  const model = typeof modelId === 'string' ? modelId.trim() : '';
  const voice = typeof voiceId === 'string' ? voiceId.trim() : '';
  if (!/^qwen-audio-[\w.-]+$/.test(model)) throw new Error('请选择有效的千问语音模型');
  if (!voice) throw new Error('请选择有效的百炼音色');
  if (voice.startsWith('qwen-audio-') && !voice.startsWith(`${model}-`)) {
    throw new Error('复刻音色必须与所选模型匹配');
  }
}

// Official synchronous TTS API: input.text/voice/format/sample_rate -> output.audio.url.
export async function synthesizeWithBailian({text, outputPath, apiKey, workspaceId = '', wsUrl = '', modelId = BAILIAN_MODEL, voiceId = BAILIAN_VOICE, signal, fetchImpl = fetch}) {
  if (!apiKey) throw new Error('请先配置北京地域的百炼 API Key（DASHSCOPE_API_KEY）');
  validateBailianVoice(modelId, voiceId);
  if (!String(text || '').trim()) throw new Error('请输入配音文本');
  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000);
  const endpointBase = String(workspaceId || '').trim()
    ? bailianBaseUrl(workspaceId)
    : (String(wsUrl || '').trim() ? bailianHttpBaseFromWsUrl(wsUrl) : bailianBaseUrl(''));
  const response = await fetchImpl(endpointBase + '/services/audio/tts/SpeechSynthesizer', {
    method: 'POST', headers: {'Content-Type':'application/json', Authorization: `Bearer ${apiKey}`},
    body: JSON.stringify({model:modelId, input:{text:String(text), voice:voiceId, format:'wav', sample_rate:24000}}), signal:requestSignal,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.code) {
    const code = String(data.code || response.status);
    const hint = [401,403].includes(response.status) ? '请检查北京地域密钥、账号权限及音色所属账号' : '请检查模型权限、用量及音色配置后重试';
    throw new Error(`百炼合成失败（${code}）：${hint}`);
  }
  const url = data.output?.audio?.url;
  if (!url || !/^https?:\/\//.test(url)) throw new Error('百炼未返回可下载的音频');
  // Download signed result without forwarding the API credential to the storage host.
  const audio = await fetchImpl(url, {signal:requestSignal});
  if (!audio.ok) throw new Error(`下载百炼音频失败（${audio.status}）`);
  const bytes = Buffer.from(await audio.arrayBuffer());
  if (bytes.length < 44 || bytes.toString('ascii',0,4) !== 'RIFF' || bytes.toString('ascii',8,12) !== 'WAVE') throw new Error('百炼返回的音频不是有效 WAV');
  signal?.throwIfAborted();
  await fs.writeFile(outputPath, bytes);
  return {outputPath};
}

/** Synthesize speech via DashScope WebSocket duplex TTS protocol (qwen-audio-3.0-tts-plus, etc.). */
export async function synthesizeWithBailianWs({
  text,
  outputPath,
  apiKey,
  wsUrl = BAILIAN_WS_URL,
  modelId = BAILIAN_WS_MODEL,
  voiceId = BAILIAN_WS_VOICE,
  format = 'mp3',
  sampleRate = 22050,
  signal,
  WebSocketImpl = globalThis.WebSocket,
  timeoutMs = 120000,
}) {
  if (!apiKey) throw new Error('请先配置阿里云百炼 API Key');
  const trimmedUrl = String(wsUrl || BAILIAN_WS_URL).trim();
  let parsedUrl;
  try { parsedUrl = new URL(trimmedUrl); } catch { throw new Error('百炼 WebSocket 地址格式无效'); }
  if (!['ws:', 'wss:'].includes(parsedUrl.protocol)) throw new Error('百炼 WebSocket 地址协议无效');
  if (!String(text || '').trim()) throw new Error('请输入配音文本');
  if (typeof WebSocketImpl !== 'function') throw new Error('当前 Node 运行环境不支持 WebSocket');
  signal?.throwIfAborted();

  const taskId = randomUUID();
  const audioBuffer = await new Promise((resolve, reject) => {
    const chunks = [];
    let settled = false;
    const ws = new WebSocketImpl(trimmedUrl, { headers: { Authorization: `bearer ${apiKey}` } });

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      try { ws.close(); } catch {}
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const onAbort = () => fail(signal.reason || new Error('已取消百炼语音合成'));
    const timer = setTimeout(() => fail(new Error('百炼 WebSocket 合成超时')), timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });

    ws.addEventListener('open', () => {
      try {
        ws.send(JSON.stringify({
          header: { action: 'run-task', task_id: taskId, streaming: 'duplex' },
          payload: {
            task_group: 'audio',
            task: 'tts',
            function: 'SpeechSynthesizer',
            model: String(modelId || BAILIAN_WS_MODEL).trim(),
            input: {},
            parameters: {
              text_type: 'PlainText',
              voice: String(voiceId || BAILIAN_WS_VOICE).trim(),
              format,
              sample_rate: sampleRate,
            },
          },
        }));
      } catch (err) {
        fail(err);
      }
    });

    ws.addEventListener('message', async (ev) => {
      if (settled) return;
      try {
        if (typeof ev.data === 'string') {
          const msg = JSON.parse(ev.data);
          const event = msg?.header?.event;
          if (event === 'task-started') {
            ws.send(JSON.stringify({
              header: { action: 'continue-task', task_id: taskId, streaming: 'duplex' },
              payload: { input: { text: String(text) } },
            }));
            ws.send(JSON.stringify({
              header: { action: 'finish-task', task_id: taskId, streaming: 'duplex' },
              payload: { input: {} },
            }));
          } else if (event === 'task-finished') {
            const combined = Buffer.concat(chunks);
            if (!combined.length) return fail(new Error('百炼未返回音频数据'));
            settled = true;
            cleanup();
            try { ws.close(1000); } catch {}
            resolve(combined);
          } else if (event === 'task-failed') {
            const reason = msg?.header?.error_message || msg?.header?.error_code || '未知错误';
            fail(new Error(`百炼 WebSocket 合成失败：${reason}`));
          }
          return;
        }
        const buf = Buffer.isBuffer(ev.data)
          ? ev.data
          : ev.data instanceof ArrayBuffer
            ? Buffer.from(ev.data)
            : ArrayBuffer.isView(ev.data)
              ? Buffer.from(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength)
              : Buffer.from(await ev.data.arrayBuffer());
        if (buf.length) chunks.push(buf);
      } catch (err) {
        fail(err);
      }
    });

    ws.addEventListener('error', () => fail(new Error('百炼 WebSocket 连接失败，请检查网络、接入地址或 API Key')));
    ws.addEventListener('close', (ev) => {
      if (!settled) fail(new Error(`百炼 WebSocket 提前关闭 (${ev.code}${ev.reason ? `: ${ev.reason}` : ''})`));
    });
  });

  signal?.throwIfAborted();
  await fs.writeFile(outputPath, audioBuffer);
  return { outputPath };
}
