import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {generateAiBgmPlan} from '../packages/qc-tools/bgm-ai.mjs';
import {buildBgmPlaylist, loadBgmConfig} from '../packages/qc-tools/bgm-manager.mjs';
import {resolveMediaTool} from '../packages/qc-tools/media-tool-path.mjs';
import {saveProjectProducerPromptPreset, renderProducerPrompt} from '../packages/qc-tools/producer-prompts.mjs';

test('AI BGM reads and analyzes a shared track when desktop PATH omits ffmpeg tools', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bgm-desktop-path-'));
  const original = { path: process.env.PATH, home: process.env.HOME, fetch: globalThis.fetch };
  const ffmpeg = resolveMediaTool('ffmpeg');
  const ffprobe = resolveMediaTool('ffprobe');
  try {
    const shared = path.join(root, 'shared');
    const pub = path.join(root, 'project', 'public');
    const bin = path.join(root, 'home', '.local', 'bin');
    fs.mkdirSync(shared, { recursive: true });
    fs.mkdirSync(pub, { recursive: true });
    fs.mkdirSync(bin, { recursive: true });
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-y', path.join(shared, 'one.mp3')]);
    fs.symlinkSync(ffmpeg, path.join(bin, 'ffmpeg'));
    fs.symlinkSync(ffprobe, path.join(bin, 'ffprobe'));
    process.env.HOME = path.join(root, 'home');
    process.env.PATH = '/usr/bin:/bin';
    const config = loadBgmConfig(path.join(root, 'project'), pub, { sharedBgmDir: shared });
    assert.equal(config.tracks.length, 1);
    assert.ok(config.tracks[0].duration_ms > 4000);
    globalThis.fetch = async (_url, options) => {
      const request = JSON.parse(options.body);
      const audio = Array.isArray(request.messages[1].content);
      const result = audio ? { mood: '平静', energy: 'low' } : { track_order: [config.tracks[0].track_id], segments: [{ start_ms: 0, end_ms: 5000, target_db: -18 }] };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }), { status: 200 });
    };
    const plan = await generateAiBgmPlan({ projectDir: path.join(root, 'project'), publicDir: pub, sharedBgmDir: shared, config, manifest: { total_duration_ms: 5000, scenes: [{ start_ms: 0, end_ms: 5000 }] }, model: 'test', baseUrl: 'https://example.test', apiKey: 'test' });
    assert.equal(plan.analyzed_count, 1);
  } finally {
    process.env.PATH = original.path;
    if (original.home === undefined) delete process.env.HOME; else process.env.HOME = original.home;
    globalThis.fetch = original.fetch;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('AI listens to music, uses saved instructions, and its order covers the timeline', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bgm-test-'));
  const previousFetch=globalThis.fetch;
  try {
    const pub=path.join(dir,'public'); fs.mkdirSync(pub);
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=5','-y',path.join(pub,'one.mp3')]);
    fs.copyFileSync(path.join(pub,'one.mp3'),path.join(pub,'two.mp3'));
    const tracks=['one','two'].map(id=>({track_id:id,title:id,src:id+'.mp3',duration_ms:5000}));
    const saved=saveProjectProducerPromptPreset(dir,'test',{templates:{P6_bgm_director:{raw_template:'自定义的配乐系统提示词必须返回 JSON，请按要求精确选择音乐。'}}});
    assert.equal(saved.ok,true); assert.match(renderProducerPrompt(dir,'P6_bgm_director'),/自定义/);
    let calls=0; let audioCalls=0;
    globalThis.fetch=async (_url,options)=>{
      const request=JSON.parse(options.body); calls++;
      const audio=Array.isArray(request.messages[1].content);
      if(audio){audioCalls++;assert.equal(request.messages[1].content[1].type,'input_audio');assert.ok(request.messages[1].content[1].input_audio.data.length>100);}
      else assert.match(request.messages[0].content,/自定义/);
      const result=audio?{mood:'克制',energy:'low'}:{track_order:['two','one'],segments:[{start_ms:0,end_ms:12000,target_db:-18}],summary:'方案'};
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}]}),{status:200,headers:{'Content-Type':'application/json'}});
    };
    const args={projectDir:dir,publicDir:pub,config:{tracks},manifest:{title:'测试',total_duration_ms:12000,scenes:[{start_ms:0,end_ms:12000,narration_text:'旁白'}]},model:'mock-audio',baseUrl:'https://example.test',apiKey:'test'};
    const plan=await generateAiBgmPlan(args);
    assert.equal(audioCalls,2); assert.equal(calls,3); assert.deepEqual(plan.track_order,['two','one']);
    const clips=buildBgmPlaylist(tracks,plan.segments,12000,30,plan.track_order);
    assert.deepEqual(clips.map(c=>c.track_id),['two','one','two','one']);
    assert.equal(clips[0].start_frame,0);assert.equal(clips.at(-1).end_frame,360);
    for(let i=1;i<clips.length;i++) assert.ok(clips[i].start_frame<clips[i-1].end_frame);
    await generateAiBgmPlan(args); assert.equal(audioCalls,2,'unchanged tracks should reuse audio analysis');
  } finally {globalThis.fetch=previousFetch;fs.rmSync(dir,{recursive:true,force:true});}
});

test('segment-driven AI BGM switches tracks by narrative segment and starts at track_start_ms', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bgm-seg-test-'));
  const previousFetch = globalThis.fetch;
  try {
    const pub = path.join(dir, 'public');
    fs.mkdirSync(pub);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-y', path.join(pub, 'one.mp3')]);
    fs.copyFileSync(path.join(pub, 'one.mp3'), path.join(pub, 'two.mp3'));
    const tracks = ['one', 'two'].map(id => ({ track_id: id, title: id, src: id + '.mp3', duration_ms: 5000 }));
    globalThis.fetch = async (_url, options) => {
      const request = JSON.parse(options.body);
      const audio = Array.isArray(request.messages[1].content);
      const result = audio
        ? { mood: '克制', energy: 'low' }
        : {
            summary: '分段切歌方案',
            segments: [
              { label: '开篇引入', start_ms: 0, end_ms: 10000, mood: '沉思', energy: 'low', target_db: -19, track_id: 'one', track_start_ms: 0 },
              { label: '高潮振奋', start_ms: 10000, end_ms: 20000, mood: '振奋', energy: 'high', target_db: -14, track_id: 'two', track_start_ms: 2000 },
              { label: '结尾回落', start_ms: 20000, end_ms: 30000, mood: '沉淀', energy: 'low', target_db: -18, track_id: 'one', track_start_ms: 1000 },
            ],
          };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const plan = await generateAiBgmPlan({
      projectDir: dir,
      publicDir: pub,
      config: { tracks },
      manifest: { title: '分段测试', total_duration_ms: 30000, scenes: [{ start_ms: 0, end_ms: 30000, narration_text: '旁白' }] },
      model: 'mock-audio',
      baseUrl: 'https://example.test',
      apiKey: 'test',
    });
    assert.deepEqual(plan.track_order, ['one', 'two', 'one']);
    assert.equal(plan.segments[1].track_id, 'two');
    assert.equal(plan.segments[1].track_start_ms, 2000);

    const clips = buildBgmPlaylist(tracks, plan.segments, 30000, 30, plan.track_order);
    assert.equal(clips.length, 3);
    assert.deepEqual(clips.map(c => c.track_id), ['one', 'two', 'one']);
    assert.equal(clips[0].start_frame, 0);
    assert.equal(clips[0].trim_start_frame, 0);
    assert.equal(clips[1].trim_start_frame, 60);
    assert.equal(clips[2].trim_start_frame, 30);
    assert.equal(clips[2].end_frame, 900);
    assert.ok(clips[1].start_frame < 300 && clips[1].start_frame > 240, 'crossfade overlap before segment boundary');
  } finally {
    globalThis.fetch = previousFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('generateAiBgmPlan respects AI-specified fade_ms and asks AI to repair malformed JSON', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bgm-ai-repair-'));
  const previousFetch = globalThis.fetch;
  try {
    const pub = path.join(dir, 'public');
    fs.mkdirSync(pub);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-y', path.join(pub, 'one.mp3')]);
    const tracks = [{ track_id: 'one', title: 'one', src: 'one.mp3', duration_ms: 5000 }];
    let planCalls = 0;
    const seenResponseFormats = [];
    globalThis.fetch = async (_url, options) => {
      const request = JSON.parse(options.body);
      seenResponseFormats.push(request.response_format);
      const audio = Array.isArray(request.messages[1].content);
      if (audio) {
        return new Response(JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ mood: '克制', energy: 'low', sections: [{ start_ms: 0, end_ms: 5000, mood: '平静', energy: 'low' }] }) } }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      planCalls += 1;
      const content = planCalls === 1
        ? '{"summary":"测试","segments":[{"label":"开篇","start_ms":0,"end_ms":10000,"mood":"沉思","energy":"low","target_db":-18,"track_id":"one","track_start_ms":0,"fade_ms":600,"reason":"收尾。"} databases"}'
        : JSON.stringify({
            summary: 'AI自修复成功',
            segments: [
              { label: '开篇', start_ms: 0, end_ms: 10000, mood: '沉思', energy: 'low', target_db: -18, track_id: 'one', track_start_ms: 0, fade_ms: 600 },
              { label: '高潮', start_ms: 10000, end_ms: 20000, mood: '振奋', energy: 'high', target_db: -14, track_id: 'one', track_start_ms: 2000, fade_ms: 600 },
            ],
          });
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const plan = await generateAiBgmPlan({
      projectDir: dir,
      publicDir: pub,
      config: { tracks },
      manifest: { title: 'AI自修复测试', total_duration_ms: 20000, scenes: [{ start_ms: 0, end_ms: 20000, narration_text: '旁白' }] },
      model: 'mock-audio',
      baseUrl: 'https://example.test',
      apiKey: 'test',
    });
    assert.equal(planCalls, 2);
    assert.ok(seenResponseFormats.every(f => f?.type === 'json_object'));
    assert.equal(plan.summary, 'AI自修复成功');
    assert.equal(plan.segments[1].fade_ms, 600);

    const clips = buildBgmPlaylist(tracks, plan.segments, 20000, 30, plan.track_order);
    assert.equal(clips.length, 2);
    assert.equal(clips[1].fade_frames, 18);
    assert.equal(clips[1].trim_start_frame, 60);
  } finally {
    globalThis.fetch = previousFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
