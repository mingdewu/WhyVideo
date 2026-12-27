import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { extractJsonFromText } from './ui-server/lib/llm-gateway.mjs';
import { renderProducerPrompt } from './producer-prompts.mjs';
import { findTrackAnalysisInCache, normalizeBgmSegments, resolveBgmTrackDiskPath, trackAnalysisKey } from './bgm-manager.mjs';
import { resolveMediaTool } from './media-tool-path.mjs';

const execFileAsync = promisify(execFile);

async function callModel({baseUrl, apiKey, model, system, text, audio, jsonMode = false}) {
  if (!apiKey) throw new Error('请先在 AI 全流程模型配置中填写 API Key。');
  const base = String(baseUrl || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
  const google = base.includes('generativelanguage.googleapis.com');
  const buildRequest = (useJsonMode) => {
    if (google) {
      const name = model.replace(/^google\//, '');
      if (!/^gemini-[a-zA-Z0-9._-]+$/.test(name)) throw new Error('Google 网关需要选择支持音频输入的 Gemini 模型。');
      const generationConfig = { temperature: 0.25, maxOutputTokens: 16384 };
      if (useJsonMode) generationConfig.responseMimeType = 'application/json';
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${name}:generateContent`,
        headers: {'Content-Type': 'application/json', 'x-goog-api-key': apiKey},
        body: {systemInstruction:{parts:[{text:system}]}, contents:[{role:'user',parts:[{text}, ...(audio ? [{inlineData:{mimeType:'audio/mpeg',data:audio.toString('base64')}}] : [])]}], generationConfig},
      };
    }
    const content = audio ? [{type:'text',text},{type:'input_audio',input_audio:{data:audio.toString('base64'),format:'mp3'}}] : text;
    const body = {model,messages:[{role:'system',content:system},{role:'user',content}],temperature:0.25,max_tokens:16384};
    if (useJsonMode) body.response_format = { type: 'json_object' };
    return {
      url: `${base}/chat/completions`,
      headers: {'Content-Type':'application/json',Authorization:`Bearer ${apiKey}`},
      body,
    };
  };

  let req = buildRequest(jsonMode);
  let resp;
  try { resp = await fetch(req.url,{method:'POST',headers:req.headers,body:JSON.stringify(req.body),signal:AbortSignal.timeout(120000)}); }
  catch (e) { throw new Error(`模型连接失败：${e.name === 'TimeoutError' ? '请求超时' : e.message}`); }
  if (resp.status === 400 && jsonMode) {
    req = buildRequest(false);
    try { resp = await fetch(req.url,{method:'POST',headers:req.headers,body:JSON.stringify(req.body),signal:AbortSignal.timeout(120000)}); }
    catch (e) { throw new Error(`模型连接失败：${e.name === 'TimeoutError' ? '请求超时' : e.message}`); }
  }
  if (!resp.ok) {
    let detail = ''; try { const j = await resp.json(); detail = String(j.error?.message || '').slice(0,240); } catch {}
    throw new Error(`模型请求失败（HTTP ${resp.status}）：${detail}。请切换为支持音频输入的模型（推荐 google/gemini-2.5-flash、google/gemini-2.5-pro 或 openai/gpt-4o-audio-preview；DeepSeek 与普通 gpt-4o 不支持音频输入）。`);
  }
  const result = await resp.json();
  const output = google ? result.candidates?.[0]?.content?.parts?.map(p=>p.text || '').join('') : result.choices?.[0]?.message?.content;
  if (typeof output !== 'string' || !output.trim()) throw new Error('模型未返回可用结果，请检查是否支持音乐音频理解。');
  return output;
}

async function encodeTrackForAudioAi(file, durationMs) {
  const bitrate = Number(durationMs) > 900000 ? '16k' : '24k';
  const args = ['-v', 'error', '-i', file, '-ac', '1', '-ar', '16000', '-codec:a', 'libmp3lame', '-b:a', bitrate, '-f', 'mp3', 'pipe:1'];
  const {stdout} = await execFileAsync(resolveMediaTool('ffmpeg'), args, {encoding: 'buffer', maxBuffer: 12 * 1024 * 1024, timeout: 60000});
  if (stdout.length <= 8 * 1024 * 1024 || bitrate === '16k') return stdout;
  const compactArgs = ['-v', 'error', '-i', file, '-ac', '1', '-ar', '16000', '-codec:a', 'libmp3lame', '-b:a', '16k', '-f', 'mp3', 'pipe:1'];
  const {stdout: compactOut} = await execFileAsync(resolveMediaTool('ffmpeg'), compactArgs, {encoding: 'buffer', maxBuffer: 12 * 1024 * 1024, timeout: 60000});
  return compactOut;
}

export async function generateAiBgmPlan({projectDir, publicDir, config, manifest, model, baseUrl, apiKey, sharedBgmDir = null, onProgress = () => {}}) {
  const tracks = config.tracks.filter(t => t.src && Number(t.duration_ms) > 4000);
  if (!tracks.length) throw new Error('请先上传至少一首可读取时长的音乐。');
  if (!manifest.scenes?.length) throw new Error('请先生成视频镜头和旁白时间轴。');
  const projectCachePath = path.join(projectDir,'data','bgm-audio-analysis.json');
  const cachePath = sharedBgmDir ? path.join(sharedBgmDir,'.bgm-audio-analysis.json') : projectCachePath;
  let cache = {}; try { cache = JSON.parse(fs.readFileSync(cachePath,'utf8')) || {}; } catch {}
  let projectCache = {};
  if (projectCachePath !== cachePath) {
    try { projectCache = JSON.parse(fs.readFileSync(projectCachePath,'utf8')) || {}; } catch {}
  }
  const descriptions = [];
  let cachedCount = 0;
  let analyzedCount = 0;
  for (let i=0; i<tracks.length; i++) {
    const tr=tracks[i];
    const file=resolveBgmTrackDiskPath(publicDir,tr.src,sharedBgmDir) || path.resolve(publicDir,tr.src);
    const stat=fs.statSync(file);
    const fileName=path.basename(file);
    const canonicalKey=trackAnalysisKey(fileName,stat.size);
    const hit=findTrackAnalysisInCache(cache,{fileName,src:tr.src,size:stat.size,mtimeMs:stat.mtimeMs,model,baseUrl})
      || findTrackAnalysisInCache(projectCache,{fileName,src:tr.src,size:stat.size,mtimeMs:stat.mtimeMs,model,baseUrl});
    let analysis;
    if (hit) {
      cachedCount++;
      onProgress(`复用已有标签 ${i+1}/${tracks.length}：${tr.title}`);
      analysis=hit.analysis;
      if (!cache[canonicalKey]) {
        cache[canonicalKey]=analysis;
        fs.mkdirSync(path.dirname(cachePath),{recursive:true}); fs.writeFileSync(cachePath,JSON.stringify(cache,null,2));
      }
    } else {
      analyzedCount++;
      onProgress(`首次听歌标记 ${i+1}/${tracks.length}：${tr.title}`);
      const audio=await encodeTrackForAudioAi(file,tr.duration_ms);
      const result=await callModel({baseUrl,apiKey,model,audio,jsonMode:true,system:'你是纪录片配乐分析师。只依据实际听到的完整音乐作判断，不确定则明确说明。只输出合法 JSON。',text:`音频为完整曲目（总时长约 ${Math.round(Number(tr.duration_ms || 0) / 1000)} 秒）。请分析声音与曲内情绪结构变化，而不是猜文件名。返回 JSON 对象：{"mood":"整体情绪","energy":"low|medium|high","instruments":"主要音色与乐器","rhythm":"节奏和密度","suitable":"适合的叙事场景","cautions":"可能干扰旁白或不确定之处","sections":[{"start_ms":0,"end_ms":30000,"mood":"段落情绪","energy":"low|medium|high"}]}。sections 按时间标注曲内主要段落（如前奏、推进、高潮/振奋段、尾奏），方便后续按需从曲内某一段切入。`});
      const parsedAudio=extractJsonFromText(result);
      if (!parsedAudio || typeof parsedAudio.mood !== 'string' || !['low','medium','high'].includes(parsedAudio.energy)) throw new Error(`音乐《${tr.title}》分析结果无效，请重试或更换音频理解模型。`);
      analysis={...parsedAudio, analyzed_model: model, analyzed_at: new Date().toISOString()};
      cache[canonicalKey]=analysis;
      fs.mkdirSync(path.dirname(cachePath),{recursive:true}); fs.writeFileSync(cachePath,JSON.stringify(cache,null,2));
    }
    descriptions.push({track_id:tr.track_id,title:tr.title,duration_ms:tr.duration_ms,...analysis});
  }
  onProgress('正在根据文案和音乐分析结果编排全片');
  const scenes=manifest.scenes.map(s=>({start_ms:s.start_ms,end_ms:s.end_ms,chapter:s.chapter_ref,narration:String(s.narration_text||'').slice(0,180)}));
  const totalMs=Math.max(Number(manifest.total_duration_ms)||0,Number(scenes.at(-1)?.end_ms)||0);
  const system=renderProducerPrompt(projectDir,'P6_bgm_director',{});
  const prompt=JSON.stringify({title:manifest.title,total_duration_ms:totalMs,scenes,tracks:descriptions});
  let response = await callModel({baseUrl,apiKey,model,system,text:prompt,jsonMode:true});
  let parsed = extractJsonFromText(response);
  if (!parsed || typeof parsed !== 'object') {
    onProgress('模型返回 JSON 存在语法错误，正在交给 AI 自行修复…');
    response = await callModel({
      baseUrl,
      apiKey,
      model,
      system: '你是 JSON 语法修复助手。只输出修复后的合法 JSON 对象，不要增删任何配乐决定，不要代码块。',
      text: '以下内容存在 JSON 语法错误，请修复并只输出合法 JSON：\n' + response,
      jsonMode: true,
    });
    parsed = extractJsonFromText(response);
  }
  const byId=new Map(tracks.map(t=>[t.track_id,t]));
  const byTitle=new Map();
  for (const t of tracks) {
    if (t.title) byTitle.set(String(t.title).trim().toLowerCase(), t.track_id);
    if (t.file_name) byTitle.set(String(t.file_name).trim().toLowerCase(), t.track_id);
  }
  const resolveTrackId = (raw) => {
    const key = String(raw || '').trim();
    if (!key) return '';
    return byId.has(key) ? key : (byTitle.get(key.toLowerCase()) || '');
  };

  const unknownIds=[];
  const segmentTrackIds=[];
  const rawSegments=Array.isArray(parsed?.segments) ? parsed.segments : [];
  const enrichedSegments=rawSegments.map((seg) => {
    const rawSegTrack = typeof seg?.track_id === 'string' ? seg.track_id : seg?.track_id?.track_id;
    if (!rawSegTrack) return seg;
    const resolved = resolveTrackId(rawSegTrack);
    if (!resolved) {
      unknownIds.push(String(rawSegTrack).trim());
      return seg;
    }
    const track = byId.get(resolved);
    const maxOffset = Math.max(0, Number(track?.duration_ms || 0) - 1000);
    const rawOffset = Math.max(0, Math.round(Number(seg?.track_start_ms) || 0));
    const clampedOffset = Math.min(rawOffset, maxOffset);
    const hasFade = Number.isFinite(Number(seg?.fade_ms)) && Number(seg.fade_ms) >= 0;
    if (segmentTrackIds.at(-1) !== resolved) segmentTrackIds.push(resolved);
    return {
      ...seg,
      track_id: resolved,
      track_start_ms: clampedOffset,
      ...(hasFade ? { fade_ms: Math.round(Number(seg.fade_ms)) } : {}),
    };
  });

  const rawOrder=Array.isArray(parsed?.track_order) ? parsed.track_order.map(x=>typeof x==='string'?x:x?.track_id).filter(Boolean) : [];
  const resolvedOrderIds=[];
  for (const rawId of rawOrder) {
    const mapped=resolveTrackId(rawId);
    if (!mapped) unknownIds.push(String(rawId).trim());
    else if (resolvedOrderIds.at(-1) !== mapped) resolvedOrderIds.push(mapped);
  }
  const ids = resolvedOrderIds.length ? resolvedOrderIds : segmentTrackIds;
  if (!ids.length || unknownIds.length) {
    let detail;
    if (unknownIds.length) {
      detail = `未知曲目: ${unknownIds.join(', ')}`;
    } else if (!parsed || typeof parsed !== 'object') {
      const text = String(response).trim();
      detail = `JSON 解析失败(共${text.length}字)，结尾: ${text.slice(-140)}`;
    } else {
      detail = `JSON 缺少有效分段选曲或 track_order，返回字段: [${Object.keys(parsed).join(', ')}]，track_order=${JSON.stringify(parsed.track_order ?? null)}`;
    }
    throw new Error(`AI 返回的选曲顺序无效（${detail}），请重试；原有配乐没有更改。`);
  }
  const segments=normalizeBgmSegments(enrichedSegments,totalMs);
  if (!segments.length) throw new Error('AI 未生成有效的情绪分段，请重试；原有配乐没有更改。');
  return {track_order:ids,segments,summary:String(parsed.summary||''),model,analyzed_at:new Date().toISOString(),track_count:tracks.length,cached_count:cachedCount,analyzed_count:analyzedCount};
}
