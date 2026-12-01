import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { synthesizeWithBailian, synthesizeWithBailianWs, listBailianVoices, validateBailianVoice, BAILIAN_MODEL, BAILIAN_VOICE, BAILIAN_WS_URL, BAILIAN_WS_MODEL, BAILIAN_WS_VOICE, bailianBaseUrl, bailianHttpBaseFromWsUrl } from '../packages/qc-tools/synthesize-bailian.mjs';
import { runBailianJob } from '../packages/qc-tools/ui-server/lib/jobs-service.mjs';
import { getPaths, voiceJobControllers } from '../packages/qc-tools/ui-server/lib/config.mjs';
import { injectSharedServiceCredentials } from '../packages/qc-tools/ui-server/lib/request-guard.mjs';

function wav() {
  const b=Buffer.alloc(4844); b.write('RIFF'); b.writeUInt32LE(b.length-8,4); b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(1,22); b.writeUInt32LE(24000,24);
  b.writeUInt32LE(48000,28); b.writeUInt16LE(2,32); b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(4800,40); return b;
}
const response = () => new Response(JSON.stringify({output:{audio:{url:'https://audio.example/result.wav'}}}), {headers:{'Content-Type':'application/json'}});

test('Bailian uses the matched cloned voice, Beijing endpoint and downloads without credentials', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bailian-test-')); const calls=[];
  try {
    await synthesizeWithBailian({text:'你好',apiKey:'fixture-secret',workspaceId:'workspace-test',outputPath:path.join(dir,'sample.wav'),fetchImpl:async (url,options)=>{calls.push({url,options});return calls.length===1 ? response() : new Response(wav());}});
    assert.equal(calls[0].url,'https://workspace-test.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer');
    assert.deepEqual(JSON.parse(calls[0].options.body),{model:BAILIAN_MODEL,input:{text:'你好',voice:BAILIAN_VOICE,format:'wav',sample_rate:24000}});
    assert.equal(calls[1].options.headers,undefined);
    assert.deepEqual(fs.readFileSync(path.join(dir,'sample.wav')),wav());
    assert.throws(()=>bailianBaseUrl('bad/id'));
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('invalid model and service errors fail without writing invalid audio or exposing secrets', async () => {
  validateBailianVoice('qwen-audio-3.1-tts-flash', 'qwen-audio-3.1-tts-flash-bailian-fd636f140e51491baf2ea850a7b8bb7c');
  validateBailianVoice('qwen-audio-3.0-tts-plus', 'qwen-audio-3.0-tts-plus-bailian-c0b737d2919445ecaa8b37dc41e08484');
  validateBailianVoice('qwen-audio-3.0-tts-plus', 'longanlingxin');
  assert.throws(() => validateBailianVoice('qwen-audio-3.1-tts-flash', 'qwen-audio-3.0-tts-plus-bailian-c0b737d2919445ecaa8b37dc41e08484'), /匹配/);
  await assert.rejects(synthesizeWithBailian({text:'你好',apiKey:'x',modelId:'wrong'}),/模型/);
  await assert.rejects(synthesizeWithBailian({text:'你好',apiKey:'secret',fetchImpl:async()=>new Response(JSON.stringify({code:'InvalidApiKey',message:'secret'}),{status:401})}),err=>err.message.includes('InvalidApiKey')&&!err.message.includes('secret'));
  let calls=0;
  await assert.rejects(synthesizeWithBailian({text:'你好',apiKey:'x',fetchImpl:async()=>++calls===1 ? response() : new Response('not audio')}),/有效 WAV/);
});

test('authenticated users receive Bailian credentials rather than ElevenLabs credentials', () => {
  const body={provider:'bailian',apiKey:'untrusted',workspaceId:'other'};
  injectSharedServiceCredentials({user:{role:'member'},method:'POST'},new URL('http://localhost/api/synthesize-voice'),'/api/synthesize-voice',body,{bailianApiKey:'bailian-secret',elevenlabsApiKey:'eleven-secret',bailianWorkspaceId:'workspace'},{creating:false,oauthAdmin:false});
  assert.equal(body.apiKey,'bailian-secret'); assert.equal(body.workspaceId,'workspace');
});

test('long Bailian preview segments and stitches audio, reports progress and clears controller', async () => {
  const projectId='why_bailian_test_'+Date.now(); const paths=getPaths(projectId); const originalFetch=globalThis.fetch;
  let segments=0;
  globalThis.fetch=async(url,options)=>{if(String(url).includes('SpeechSynthesizer')) {assert.ok(JSON.parse(options.body).input.text.length<=500);segments++;return response();}return new Response(wav());};
  try {
    const job={projectId,provider:'bailian',useAsNarration:false};
    await runBailianJob(job,{fullText:'这是长篇旁白测试。'.repeat(100),apiKey:'fixture'});
    assert.equal(job.status,'completed',job.error);assert.ok(segments>1);assert.equal(job.completedChunks,segments);assert.equal(job.percent,100);
    assert.ok(job.audioUrl.includes('cloud_'));assert.equal(voiceJobControllers.has(projectId),false);
    assert.equal(fs.existsSync(path.join(paths.audioDir,'narration.wav')),false);
    assert.ok(job.duration>0);
  } finally {globalThis.fetch=originalFetch;fs.rmSync(paths.projectDir,{recursive:true,force:true});}
});

test('cancellation stops cloud synthesis and cleans temporary segments', async () => {
  const projectId='why_bailian_cancel_'+Date.now(); const paths=getPaths(projectId); const originalFetch=globalThis.fetch;
  globalThis.fetch=async()=>{voiceJobControllers.get(projectId).abort();throw new Error('abort');};
  try {
    const job={projectId,provider:'bailian'};
    await runBailianJob(job,{fullText:'测试',apiKey:'fixture'});
    assert.equal(job.status,'cancelled');assert.equal(voiceJobControllers.has(projectId),false);
    assert.deepEqual(fs.readdirSync(paths.audioDir),[]);
  } finally {globalThis.fetch=originalFetch;fs.rmSync(paths.projectDir,{recursive:true,force:true});}
});

test('Bailian config is server-only, survives blank saves, and rejects member writes', async () => {
  const {handleAudioRenderRoutes}=await import('../packages/qc-tools/ui-server/routes/audio-render-routes.mjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bailian-config-'));const previous=process.env.WHYVIDEO_AUTH_DIR;process.env.WHYVIDEO_AUTH_DIR=dir;
  const call=async(method,bodyJson,user)=>{let status,result;await handleAudioRenderRoutes({method,bodyJson,user},{writeHead(code){status=code;},end(data){result=JSON.parse(data);}},{pathname:'/api/bailian/config'});return {status,result};};
  try {
    let r=await call('POST',{apiKey:'fixture-private-key',workspaceId:'workspace-test'},{role:'superuser'});
    assert.equal(r.status,200);assert.equal(r.result.apiKeyConfigured,true);assert.ok(!JSON.stringify(r.result).includes('fixture-private-key'));
    r=await call('POST',{apiKey:'',workspaceId:'workspace-test'},{role:'superuser'});assert.equal(r.result.apiKeyConfigured,true);
    r=await call('POST',{apiKey:'other-key'},{role:'member'});assert.equal(r.status,403);
    r=await call('GET',{}, {role:'member'});assert.equal(r.result.canManage,false);assert.ok(!JSON.stringify(r.result).includes('fixture-private-key'));
  } finally {if(previous===undefined)delete process.env.WHYVIDEO_AUTH_DIR;else process.env.WHYVIDEO_AUTH_DIR=previous;fs.rmSync(dir,{recursive:true,force:true});}
});

test('synthesizeWithBailianWs follows DashScope duplex protocol and writes audio', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bailian-ws-'));
  const sent = [];
  let capturedUrl = '';
  let capturedOpts = null;
  class FakeWebSocket {
    constructor(url, opts) {
      capturedUrl = url;
      capturedOpts = opts;
      this.listeners = new Map();
      queueMicrotask(() => this.emit('open', {}));
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.set(type, (this.listeners.get(type) || []).filter((f) => f !== fn));
    }
    emit(type, ev) {
      for (const fn of this.listeners.get(type) || []) fn(ev);
    }
    send(raw) {
      const msg = JSON.parse(raw);
      sent.push(msg);
      if (msg.header.action === 'run-task') {
        queueMicrotask(() => this.emit('message', { data: JSON.stringify({ header: { event: 'task-started', task_id: msg.header.task_id } }) }));
      } else if (msg.header.action === 'finish-task') {
        queueMicrotask(() => {
          this.emit('message', { data: Buffer.from('ID3fake-mp3-1') });
          this.emit('message', { data: Buffer.from('fake-mp3-2') });
          this.emit('message', { data: JSON.stringify({ header: { event: 'task-finished', task_id: msg.header.task_id } }) });
        });
      }
    }
    close() {}
  }
  try {
    const out = path.join(dir, 'ws.mp3');
    await synthesizeWithBailianWs({
      text: 'How is the weather today?',
      outputPath: out,
      apiKey: 'sk-ws-test',
      WebSocketImpl: FakeWebSocket,
    });
    assert.equal(capturedUrl, BAILIAN_WS_URL);
    assert.equal(capturedOpts.headers.Authorization, 'bearer sk-ws-test');
    assert.equal(sent.map((m) => m.header.action).join(','), 'run-task,continue-task,finish-task');
    assert.equal(sent[0].payload.model, BAILIAN_WS_MODEL);
    assert.equal(sent[0].payload.parameters.voice, BAILIAN_WS_VOICE);
    assert.deepEqual(sent[2].payload, { input: {} });
    assert.equal(fs.readFileSync(out, 'utf8'), 'ID3fake-mp3-1fake-mp3-2');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('foreign dub bailian engine receives bailianForeignDub credentials and preserves explicit member model/voice', async () => {
  const { injectSharedServiceCredentials } = await import('../packages/qc-tools/ui-server/lib/request-guard.mjs');
  const shared = {
    bailianForeignDubApiKey: 'ws-secret',
    bailianForeignDubWsUrl: 'wss://example.com/ws',
    bailianForeignDubModel: 'qwen-audio-3.0-tts-plus',
    bailianForeignDubVoice: 'longanlingxin',
    elevenlabsApiKey: 'eleven-secret',
  };
  const fallbackBody = { engine: 'bailian', apiKey: 'untrusted' };
  injectSharedServiceCredentials(
    { user: { role: 'member' }, method: 'POST' },
    new URL('http://localhost/api/publish/english-dub/generate'),
    '/api/publish/english-dub/generate',
    fallbackBody,
    shared,
    { creating: false, oauthAdmin: false },
  );
  assert.equal(fallbackBody.apiKey, 'ws-secret');
  assert.equal(fallbackBody.wsUrl, 'wss://example.com/ws');
  assert.equal(fallbackBody.modelId, 'qwen-audio-3.0-tts-plus');
  assert.equal(fallbackBody.voiceId, 'longanlingxin');

  const explicitBody = {
    engine: 'bailian',
    apiKey: 'untrusted',
    wsUrl: 'wss://evil.example/ws',
    modelId: 'qwen-audio-3.1-tts-flash',
    voiceId: 'qwen-audio-3.1-tts-flash-bailian-custom',
  };
  injectSharedServiceCredentials(
    { user: { role: 'member' }, method: 'POST' },
    new URL('http://localhost/api/publish/english-dub/generate'),
    '/api/publish/english-dub/generate',
    explicitBody,
    shared,
    { creating: false, oauthAdmin: false },
  );
  assert.equal(explicitBody.apiKey, 'ws-secret');
  assert.equal(explicitBody.wsUrl, 'wss://example.com/ws');
  assert.equal(explicitBody.modelId, 'qwen-audio-3.1-tts-flash');
  assert.equal(explicitBody.voiceId, 'qwen-audio-3.1-tts-flash-bailian-custom');
});

test('listBailianVoices derives HTTP base from wsUrl and normalizes voice enrollment items', async () => {
  assert.equal(
    bailianHttpBaseFromWsUrl('wss://ws-satngk4e8iczdydh.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference'),
    'https://ws-satngk4e8iczdydh.cn-beijing.maas.aliyuncs.com/api/v1',
  );
  const calls = [];
  const voices = await listBailianVoices({
    apiKey: 'sk-ws-fixture',
    wsUrl: 'wss://ws-custom.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference',
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      return new Response(JSON.stringify({
        output: {
          voice_list: [
            {
              voice_id: 'qwen-audio-3.1-tts-flash-bailian-abc',
              target_model: 'qwen-audio-3.1-tts-flash',
              status: 'OK',
              gmt_create: '2026-11-29 18:04:39',
            },
          ],
        },
      }), { headers: { 'Content-Type': 'application/json' } });
    },
  });
  assert.equal(calls[0].url, 'https://ws-custom.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/tts/customization');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer sk-ws-fixture');
  assert.deepEqual(JSON.parse(calls[0].opts.body), {
    model: 'voice-enrollment',
    input: { action: 'list_voice', page_index: 0, page_size: 50 },
  });
  assert.deepEqual(voices, [
    {
      voiceId: 'qwen-audio-3.1-tts-flash-bailian-abc',
      targetModel: 'qwen-audio-3.1-tts-flash',
      status: 'OK',
      createdAt: '2026-11-29 18:04:39',
      builtin: false,
    },
  ]);
});

test('GET /api/bailian/voices returns models, custom voices, and builtin fallback without leaking keys', async () => {
  const { handleAudioRenderRoutes } = await import('../packages/qc-tools/ui-server/routes/audio-render-routes.mjs');
  const { saveSharedServices } = await import('../packages/qc-tools/ui-server/lib/shared-services.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bailian-voices-route-'));
  const previous = process.env.WHYVIDEO_AUTH_DIR;
  const originalFetch = globalThis.fetch;
  process.env.WHYVIDEO_AUTH_DIR = dir;
  globalThis.fetch = async () => new Response(JSON.stringify({
    output: {
      voice_list: [
        {
          voice_id: 'qwen-audio-3.1-tts-flash-bailian-en1',
          target_model: 'qwen-audio-3.1-tts-flash',
          status: 'OK',
          gmt_create: '2026-11-29 18:04:39',
        },
      ],
    },
  }), { headers: { 'Content-Type': 'application/json' } });
  try {
    saveSharedServices({
      bailianForeignDubApiKey: 'sk-ws-secret-hidden',
      bailianForeignDubWsUrl: BAILIAN_WS_URL,
      bailianForeignDubModel: BAILIAN_WS_MODEL,
      bailianForeignDubVoice: BAILIAN_WS_VOICE,
    });
    let status, result;
    await handleAudioRenderRoutes(
      { method: 'GET', user: { role: 'member' } },
      { writeHead(code) { status = code; }, end(data) { result = JSON.parse(data); } },
      { pathname: '/api/bailian/voices' },
    );
    assert.equal(status, 200);
    assert.equal(result.ok, true);
    assert.ok(result.models.includes('qwen-audio-3.1-tts-flash'));
    assert.ok(result.models.includes('qwen-audio-3.0-tts-plus'));
    assert.equal(result.voices.some((v) => v.voiceId === 'qwen-audio-3.1-tts-flash-bailian-en1' && !v.builtin), true);
    assert.equal(result.voices.some((v) => v.voiceId === BAILIAN_WS_VOICE && v.builtin), true);
    assert.ok(!JSON.stringify(result).includes('sk-ws-secret-hidden'));
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.WHYVIDEO_AUTH_DIR;
    else process.env.WHYVIDEO_AUTH_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('POST /api/bailian/config persists modelId and voiceId in shared-services.json', async () => {
  const { handleAudioRenderRoutes } = await import('../packages/qc-tools/ui-server/routes/audio-render-routes.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bailian-model-persist-'));
  const previous = process.env.WHYVIDEO_AUTH_DIR;
  process.env.WHYVIDEO_AUTH_DIR = dir;
  const call = async (method, body = {}) => {
    let status, result;
    await handleAudioRenderRoutes(
      { method, user: { role: 'superuser' }, bodyJson: body },
      { writeHead(code) { status = code; }, end(data) { result = JSON.parse(data); } },
      { pathname: '/api/bailian/config' },
    );
    return { status, result };
  };
  try {
    const saved = await call('POST', {
      apiKey: 'sk-persist-test',
      workspaceId: 'ws-persist',
      modelId: 'qwen-audio-3.0-tts-plus',
      voiceId: 'qwen-audio-3.0-tts-plus-bailian-custom',
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.result.apiKeyConfigured, true);
    assert.equal(saved.result.workspaceId, 'ws-persist');
    assert.equal(saved.result.modelId, 'qwen-audio-3.0-tts-plus');
    assert.equal(saved.result.voiceId, 'qwen-audio-3.0-tts-plus-bailian-custom');

    const loaded = await call('GET');
    assert.equal(loaded.status, 200);
    assert.equal(loaded.result.apiKeyConfigured, true);
    assert.equal(loaded.result.workspaceId, 'ws-persist');
    assert.equal(loaded.result.modelId, 'qwen-audio-3.0-tts-plus');
    assert.equal(loaded.result.voiceId, 'qwen-audio-3.0-tts-plus-bailian-custom');
  } finally {
    if (previous === undefined) delete process.env.WHYVIDEO_AUTH_DIR;
    else process.env.WHYVIDEO_AUTH_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
