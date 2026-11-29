import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { getProjectPaths } from './project-paths.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const remotionBin = path.join(rootDir, 'node_modules/.bin/remotion');
const entryPoint = path.join(rootDir, 'packages/video-template/src/index.ts');
const activeChildren = new Set();
process.once('exit', () => {
  for (const child of activeChildren) {
    try {
      if (process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM');
      else child.kill('SIGTERM');
    } catch {}
  }
});

export function resolveBrowserExecutable() {
  const envPath = String(process.env.REMOTION_BROWSER_EXECUTABLE || '').trim();
  if (envPath && fs.existsSync(envPath)) return envPath;
  if (process.platform === 'darwin') {
    const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    if (fs.existsSync(macChrome)) return macChrome;
  }
  return null;
}

const hasHighMemory = os.totalmem() >= 14 * 1024 * 1024 * 1024;
export const DEFAULT_RENDER_CONCURRENCY = hasHighMemory ? 6 : 3;
export const DEFAULT_CHUNK_FRAMES = 3600; // 30fps 下每段 2 分钟（3600 帧）
export const DEFAULT_PARALLEL_CHUNKS = 1; // 单路分段顺序渲染 × 6 并发：只开 1 个 Chrome + 1 个 OffthreadVideo 解码器，独享 1GB 缓存

export function isRetryableRenderDiagnostic(diagnostics) {
  const text = String(diagnostics || '');
  return /Visited .+ but got no response|OpenedStream::get_frame|OffthreadVideoForRendering|std::io::error::Error|Target closed|Session closed|Protocol error|ECONNRESET/i.test(text);
}

export function computeRenderCacheKey(propsPath, { preview = false, chunkFrames = DEFAULT_CHUNK_FRAMES, totalFrames = 0 } = {}) {
  const hash = createHash('sha256');
  if (propsPath && fs.existsSync(propsPath)) {
    hash.update(fs.readFileSync(propsPath));
  }
  hash.update(JSON.stringify({
    preview: Boolean(preview),
    chunkFrames: Number(chunkFrames),
    totalFrames: Number(totalFrames),
  }));
  return hash.digest('hex');
}

export function computeChunkCacheKeys(props, chunks, { preview = false } = {}) {
  const tracks = Array.isArray(props?.timeline_tracks) ? props.timeline_tracks : [];
  const captions = Array.isArray(props?.caption_track?.captions) ? props.caption_track.captions : [];
  const burnCaptions = Boolean(props?.burn_in_captions ?? props?.caption_track?.burn_in_captions);
  const globalSpec = JSON.stringify({
    preview: Boolean(preview),
    video_config: props?.video_config || null,
    audio_track: props?.audio_track || null,
    burn_in_captions: burnCaptions,
  });
  return (chunks || []).map((c) => {
    const start = c.startFrame;
    const end = c.endFrame;
    const overlappingTracks = tracks.filter((t) => {
      const tStart = Number(t.from_frame) || 0;
      const tEnd = tStart + (Number(t.duration_in_frames) || 0);
      return tEnd > start && tStart <= end;
    });
    const overlappingCaptions = burnCaptions
      ? captions.filter((cap) => {
          const cStart = Number(cap.from_frame) || 0;
          const cEnd = cStart + (Number(cap.duration_in_frames) || 0);
          return cEnd > start && cStart <= end;
        })
      : [];
    const h = createHash('sha256');
    h.update(globalSpec);
    h.update(JSON.stringify({ start, end, tracks: overlappingTracks, captions: overlappingCaptions }));
    return h.digest('hex');
  });
}

export function projectRenderPaths(projectId) {
  const paths = getProjectPaths(projectId);
  const { projectDir } = paths;
  if (!fs.statSync(projectDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`工程不存在：${projectId}`);
  }
  return paths;
}

/**
 * 将总帧数切分为连续的帧区间；若末尾尾段过短则并入前一段，避免为极短尾段单独起进程
 */
export function planRenderFrameChunks(totalFrames, chunkFrames = DEFAULT_CHUNK_FRAMES) {
  const total = Math.max(0, Math.floor(Number(totalFrames) || 0));
  const size = Math.floor(Number(chunkFrames) || 0);
  if (total <= 0 || size <= 0 || total <= size) {
    return [{ index: 0, startFrame: 0, endFrame: Math.max(0, total - 1) }];
  }

  const rawRanges = [];
  for (let start = 0; start < total; start += size) {
    const end = Math.min(total - 1, start + size - 1);
    rawRanges.push({ startFrame: start, endFrame: end });
  }

  const minTailFrames = Math.min(450, Math.floor(size * 0.25));
  if (rawRanges.length >= 2) {
    const last = rawRanges[rawRanges.length - 1];
    const lastLen = last.endFrame - last.startFrame + 1;
    if (lastLen < minTailFrames) {
      rawRanges[rawRanges.length - 2].endFrame = last.endFrame;
      rawRanges.pop();
    }
  }

  return rawRanges.map((r, index) => ({
    index,
    startFrame: r.startFrame,
    endFrame: r.endFrame,
  }));
}

export function makeConcatFfmpegArgs(chunkFileNames, outputPath) {
  const listContent = chunkFileNames
    .map((name) => `file '${String(name).replace(/'/g, "'\\''")}'`)
    .join('\n') + '\n';
  return {
    listContent,
    args: [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', 'concat_list.txt',
      '-c', 'copy',
      '-movflags', '+faststart',
      outputPath,
    ],
  };
}

export function makeRenderCommand(projectId, {
  preview = false,
  concurrency = DEFAULT_RENDER_CONCURRENCY,
  outputPath,
  bundleEntryPoint,
  frameRange = null,
  seamlessConcat = false,
  offthreadCacheBytes = 1024 * 1024 * 1024,
} = {}) {
  const paths = projectRenderPaths(projectId);
  if (!fs.existsSync(remotionBin)) throw new Error('未安装 Remotion，请先运行 npm install');
  if (!fs.existsSync(paths.propsPath)) throw new Error(`缺少渲染参数：${paths.propsPath}`);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('并发帧数必须是正整数');
  const props = JSON.parse(fs.readFileSync(paths.propsPath, 'utf8'));
  if (props.project_id !== projectId) throw new Error(`渲染参数属于其他工程：${props.project_id}`);
  const audioSrc = props.audio_track?.src;
  if (!preview && !audioSrc) throw new Error('工程未配置旁白音频；请先将完整旁白保存为 public/audio/narration.wav 或 narration.mp3');
  if (audioSrc && !fs.existsSync(path.join(paths.publicDir, audioSrc))) {
    throw new Error(`工程音频不存在：${audioSrc}`);
  }
  const finalPath = preview ? path.join(paths.outputDir, 'preview.mp4') : paths.videoPath;
  const targetPath = outputPath || finalPath;
  const effectiveEntry = bundleEntryPoint || entryPoint;

  const args = [
    'render',
    effectiveEntry,
    preview ? 'WhyExplainerMVP' : 'WhyExplainerFinal',
    targetPath,
    `--props=${paths.propsPath}`,
    `--public-dir=${paths.publicDir}`,
    `--concurrency=${concurrency}`,
    `--scale=${preview ? 0.5 : 1}`,
    '--image-format=jpeg',
    '--jpeg-quality=80',
    '--hardware-acceleration=if-possible',
    '--gl=angle',
    '--x264-preset=superfast',
    `--offthreadvideo-cache-size-in-bytes=${Math.max(64 * 1024 * 1024, Number(offthreadCacheBytes) || 1024 * 1024 * 1024)}`,
  ];

  const browserExecutable = resolveBrowserExecutable();
  if (browserExecutable) {
    args.push(`--browser-executable=${browserExecutable}`);
  }

  if (frameRange !== null && frameRange !== undefined) {
    const rangeStr = Array.isArray(frameRange)
      ? `${frameRange[0]}-${frameRange[1]}`
      : String(frameRange).trim();
    if (rangeStr) {
      args.push(`--frames=${rangeStr}`);
    }
  }
  if (seamlessConcat) {
    args.push('--for-seamless-aac-concatenation');
  }

  return {
    command: remotionBin,
    args,
    paths,
    finalPath,
    props,
  };
}

function runChildCommand(command, args, { cwd = rootDir, onStart, onOutput, retryOutputPath = null, maxAttempts = 3 } = {}) {
  return (async () => {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      let diagnostics = '';
      try {
        await new Promise((resolve, reject) => {
          const child = spawn(command, args, {
            cwd,
            stdio: ['ignore', 'pipe', 'pipe'],
            detached: process.platform !== 'win32',
          });
          activeChildren.add(child);
          onStart?.(child);
          const onData = (chunk) => {
            const text = chunk.toString();
            diagnostics = (diagnostics + text).slice(-12000);
            onOutput?.(text);
          };
          child.stdout.on('data', onData);
          child.stderr.on('data', onData);
          child.on('error', (error) => {
            activeChildren.delete(child);
            reject(error);
          });
          child.on('close', (code) => {
            activeChildren.delete(child);
            code === 0 ? resolve() : reject(new Error(`Remotion 渲染失败，退出码 ${code}`));
          });
        });
        return;
      } catch (error) {
        if (attempt + 1 >= maxAttempts || !isRetryableRenderDiagnostic(diagnostics)) {
          throw error;
        }
        if (retryOutputPath && fs.existsSync(retryOutputPath)) {
          try { fs.unlinkSync(retryOutputPath); } catch {}
        }
        onOutput?.(`⚠️ 检测到偶发渲染/解码抖动，正在自动重试当前分段（第 ${attempt + 1}/${maxAttempts - 1} 次重试）...\n`);
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
  })();
}

export function formatClockTime(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function extractLatestFrameCount(text, expectedTotalFrames) {
  const total = Math.max(1, Math.floor(Number(expectedTotalFrames) || 0));
  const str = String(text || '');
  const re = new RegExp(`(\\d+)\\/${total}(?!\\d)`, 'g');
  let match;
  let latest = null;
  while ((match = re.exec(str)) !== null) {
    const val = Number(match[1]);
    if (Number.isFinite(val) && val >= 0 && val <= total) {
      latest = val;
    }
  }
  return latest;
}

export async function renderProject(projectId, options = {}) {
  const paths = projectRenderPaths(projectId);
  const preview = Boolean(options.preview);
  const finalPath = preview ? path.join(paths.outputDir, 'preview.mp4') : paths.videoPath;
  fs.mkdirSync(paths.outputDir, { recursive: true });
  const renderLogPath = path.join(paths.outputDir, 'render.log');
  const shouldLogToFile = options.logToFile !== false;
  if (shouldLogToFile) {
    try {
      fs.writeFileSync(
        renderLogPath,
        `[${new Date().toISOString()}] 开始渲染工程 ${projectId} (preview=${preview})\n`,
        'utf8'
      );
    } catch {}
  }
  const emitOutput = (text) => {
    if (shouldLogToFile && text) {
      try { fs.appendFileSync(renderLogPath, String(text), 'utf8'); } catch {}
    }
    options.onOutput?.(text);
  };

  const runId = randomUUID().slice(0, 8);
  const temporaryPath = path.join(paths.outputDir, `.${preview ? 'preview' : projectId}.${runId}.mp4`);

  const totalConcurrency = Number.isInteger(options.concurrency) && options.concurrency >= 1
    ? options.concurrency
    : DEFAULT_RENDER_CONCURRENCY;
  const initialCmd = makeRenderCommand(projectId, {
    ...options,
    preview,
    concurrency: totalConcurrency,
    outputPath: temporaryPath,
  });

  const totalFrames = Number(initialCmd.props?.video_config?.duration_in_frames) || 0;
  const fps = Number(initialCmd.props?.video_config?.fps) || 30;
  const chunkFrames = options.chunkFrames !== undefined ? Number(options.chunkFrames) : DEFAULT_CHUNK_FRAMES;
  const chunks = planRenderFrameChunks(totalFrames, chunkFrames);

  const jobStartedAt = new Date().toISOString();
  let renderPhaseStartedMs = null;
  const chunkStates = chunks.map((c) => ({
    index: c.index,
    number: c.index + 1,
    startFrame: c.startFrame,
    endFrame: c.endFrame,
    totalFrames: Math.max(1, c.endFrame - c.startFrame + 1),
    renderedFrames: 0,
    status: 'pending',
    startedAt: null,
    finishedAt: null,
    durationSec: null,
  }));

  const emitProgress = (phase, phaseLabel, extra = {}) => {
    if (!options.onProgress) return;
    const completedChunks = chunkStates.filter((c) => c.status === 'completed').length;
    const renderedFramesTotal = chunkStates.reduce(
      (sum, c) => sum + (c.status === 'completed' ? c.totalFrames : c.renderedFrames),
      0
    );
    const activeChunk = chunkStates.find((c) => c.status === 'rendering') || null;
    let percent = 0;
    if (phase === 'bundling') {
      percent = 2;
    } else if (phase === 'rendering') {
      const frameRatio = totalFrames > 0 ? Math.min(1, renderedFramesTotal / totalFrames) : 0;
      percent = Math.round((3 + frameRatio * 95) * 10) / 10;
    } else if (phase === 'concatenating') {
      percent = 99;
    } else if (phase === 'completed') {
      percent = 100;
    }

    let etaSeconds = null;
    if (phase === 'rendering' && renderPhaseStartedMs && renderedFramesTotal >= 15 && totalFrames > renderedFramesTotal) {
      const elapsedRenderSec = Math.max(1, (Date.now() - renderPhaseStartedMs) / 1000);
      const fpsRate = renderedFramesTotal / elapsedRenderSec;
      if (fpsRate > 0.05) {
        etaSeconds = Math.max(1, Math.round((totalFrames - renderedFramesTotal) / fpsRate));
      }
    } else if (phase === 'concatenating') {
      etaSeconds = 5;
    } else if (phase === 'completed') {
      etaSeconds = 0;
    }

    options.onProgress({
      phase,
      phaseLabel,
      fps,
      totalFrames,
      renderedFrames: renderedFramesTotal,
      totalChunks: chunkStates.length,
      completedChunks,
      currentChunkNumber: activeChunk ? activeChunk.number : null,
      percent,
      startedAt: jobStartedAt,
      etaSeconds,
      chunks: chunkStates.map((c) => ({ ...c })),
      ...extra,
    });
  };

  if (chunks.length <= 1) {
    try {
      const singleChunk = chunkStates[0];
      singleChunk.status = 'rendering';
      singleChunk.startedAt = new Date().toISOString();
      renderPhaseStartedMs = Date.now();
      emitProgress('rendering', `正在渲染全片（共 ${totalFrames} 帧）…`);
      await runChildCommand(initialCmd.command, initialCmd.args, {
        onStart: options.onStart,
        onOutput: (text) => {
          emitOutput(text);
          const done = extractLatestFrameCount(text, singleChunk.totalFrames);
          if (done !== null && done >= singleChunk.renderedFrames) {
            singleChunk.renderedFrames = done;
            emitProgress('rendering', `正在渲染全片（${done}/${singleChunk.totalFrames} 帧）…`);
          }
        },
        retryOutputPath: temporaryPath,
      });
      singleChunk.renderedFrames = singleChunk.totalFrames;
      singleChunk.status = 'completed';
      singleChunk.finishedAt = new Date().toISOString();
      singleChunk.durationSec = Math.max(1, Math.round((Date.now() - renderPhaseStartedMs) / 1000));
      fs.renameSync(temporaryPath, finalPath);
      emitProgress('completed', '🎉 全片渲染已完成');
      return finalPath;
    } catch (error) {
      if (shouldLogToFile) {
        try { fs.appendFileSync(renderLogPath, `\n❌ [${new Date().toISOString()}] 渲染失败: ${error.stack || error.message}\n`, 'utf8'); } catch {}
      }
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
      throw error;
    }
  }

  // 多分段渲染（支持 output/.render-cache/ 断点续传 + 单段偶发失败自动重试）+ ffmpeg concat 无损拼接
  const parallelChunks = Math.min(
    chunks.length,
    Math.max(1, Number(options.parallelChunks) || DEFAULT_PARALLEL_CHUNKS)
  );
  const perWorkerConcurrency = Math.max(1, Math.floor(totalConcurrency / parallelChunks));
  const perWorkerCacheBytes = Math.floor((1024 * 1024 * 1024) / parallelChunks);

  const bundleDir = path.join(paths.outputDir, `.bundle-${preview ? 'preview' : projectId}-${runId}`);
  const chunkDir = path.join(paths.outputDir, '.render-cache');
  const cacheMetaPath = path.join(chunkDir, 'cache-meta.json');
  const cacheKey = computeRenderCacheKey(paths.propsPath, { preview, chunkFrames, totalFrames });
  const chunkKeys = computeChunkCacheKeys(initialCmd.props, chunks, { preview });

  let existingMeta = null;
  if (fs.existsSync(cacheMetaPath)) {
    try {
      existingMeta = JSON.parse(fs.readFileSync(cacheMetaPath, 'utf8'));
    } catch {}
  }
  const sameShape =
    existingMeta &&
    existingMeta.projectId === projectId &&
    Boolean(existingMeta.preview) === preview &&
    Number(existingMeta.totalFrames) === totalFrames &&
    Number(existingMeta.chunkFrames) === chunkFrames;

  if (!sameShape) {
    if (fs.existsSync(chunkDir)) {
      try { fs.rmSync(chunkDir, { recursive: true, force: true }); } catch {}
    }
    fs.mkdirSync(chunkDir, { recursive: true });
  } else {
    fs.mkdirSync(chunkDir, { recursive: true });
    for (const entry of fs.readdirSync(chunkDir)) {
      if (entry.includes('.part-')) {
        try { fs.unlinkSync(path.join(chunkDir, entry)); } catch {}
      }
    }
    if (Array.isArray(existingMeta.chunkKeys)) {
      for (const c of chunks) {
        if (existingMeta.chunkKeys[c.index] && existingMeta.chunkKeys[c.index] !== chunkKeys[c.index]) {
          const staleChunkName = `chunk_${String(c.index).padStart(3, '0')}_${c.startFrame}-${c.endFrame}.mp4`;
          const staleChunkPath = path.join(chunkDir, staleChunkName);
          if (fs.existsSync(staleChunkPath)) {
            try { fs.unlinkSync(staleChunkPath); } catch {}
          }
        }
      }
    }
  }
  fs.writeFileSync(
    cacheMetaPath,
    JSON.stringify({
      cacheKey,
      chunkKeys,
      projectId,
      preview,
      totalFrames,
      chunkFrames,
      updatedAt: new Date().toISOString(),
    }, null, 2),
    'utf8'
  );

  const chunkChildren = new Set();
  const registerChild = (child) => {
    chunkChildren.add(child);
    child.once('close', () => chunkChildren.delete(child));
    options.onStart?.(child);
  };

  try {
    emitOutput(
      `\n🚀 [${formatClockTime()}] [分段渲染] 全片共 ${totalFrames} 帧，已切分为 ${chunks.length} 段（${parallelChunks} 路分段 × 每路 ${perWorkerConcurrency} 核，JPEG + Apple 硬件加速 + 断点续传）\n`
    );
    emitOutput(`📦 [${formatClockTime()}] [1/3] 正在预打包 Remotion 工程（所有分段共享同一 Bundle，避免重复编译）...\n`);
    emitProgress('bundling', `📦 [1/3] 正在预打包工程 Bundle（共切分 ${chunks.length} 段）…`);
    await runChildCommand(
      remotionBin,
      ['bundle', entryPoint, `--out-dir=${bundleDir}`, `--public-dir=${paths.publicDir}`],
      { onStart: registerChild, onOutput: emitOutput, maxAttempts: 1 }
    );

    emitOutput(`🎬 [${formatClockTime()}] [2/3] 开始渲染 ${chunks.length} 个视频分段...\n`);
    renderPhaseStartedMs = Date.now();
    const chunkFileNames = new Array(chunks.length);
    let nextChunkIdx = 0;
    let completedCount = 0;

    const runWorker = async () => {
      while (nextChunkIdx < chunks.length) {
        const current = chunks[nextChunkIdx++];
        const state = chunkStates[current.index];
        const chunkFileName = `chunk_${String(current.index).padStart(3, '0')}_${current.startFrame}-${current.endFrame}.mp4`;
        const chunkFilePath = path.join(chunkDir, chunkFileName);
        chunkFileNames[current.index] = chunkFileName;

        if (fs.existsSync(chunkFilePath) && fs.statSync(chunkFilePath).size > 0) {
          const nowIso = new Date().toISOString();
          state.startedAt = state.startedAt || nowIso;
          state.finishedAt = nowIso;
          state.renderedFrames = state.totalFrames;
          state.status = 'completed';
          state.durationSec = 0;
          completedCount++;
          emitOutput(
            `♻️ [${formatClockTime()}] [分段 ${current.index + 1}/${chunks.length}] 命中已缓存分段 (${chunkFileName})，直接跳过重渲！（已完成 ${completedCount}/${chunks.length} 段）\n`
          );
          emitProgress(
            'rendering',
            `♻️ 已跳过缓存分段 ${current.index + 1}/${chunks.length}（共完成 ${completedCount}/${chunks.length} 段）`
          );
          continue;
        }

        const tempChunkPath = `${chunkFilePath}.part-${runId}.mp4`;
        const chunkStartMs = Date.now();
        state.status = 'rendering';
        state.startedAt = new Date(chunkStartMs).toISOString();
        state.renderedFrames = 0;

        emitOutput(
          `▶ [${formatClockTime(chunkStartMs)}] [分段 ${current.index + 1}/${chunks.length}] 开始渲染帧 ${current.startFrame}–${current.endFrame}...\n`
        );
        emitProgress(
          'rendering',
          `🎬 [2/3] 正在渲染第 ${current.index + 1}/${chunks.length} 段（帧 ${current.startFrame}–${current.endFrame}）`
        );
        const { command, args } = makeRenderCommand(projectId, {
          ...options,
          preview,
          concurrency: perWorkerConcurrency,
          outputPath: tempChunkPath,
          bundleEntryPoint: bundleDir,
          frameRange: [current.startFrame, current.endFrame],
          seamlessConcat: true,
          offthreadCacheBytes: perWorkerCacheBytes,
        });
        await runChildCommand(command, args, {
          onStart: registerChild,
          onOutput: (text) => {
            emitOutput(text);
            const done = extractLatestFrameCount(text, state.totalFrames);
            if (done !== null && done >= state.renderedFrames) {
              state.renderedFrames = done;
              emitProgress(
                'rendering',
                `🎬 [2/3] 正在渲染第 ${current.index + 1}/${chunks.length} 段（${done}/${state.totalFrames} 帧）`
              );
            }
          },
          retryOutputPath: tempChunkPath,
          maxAttempts: 3,
        });
        fs.renameSync(tempChunkPath, chunkFilePath);
        const chunkEndMs = Date.now();
        state.renderedFrames = state.totalFrames;
        state.status = 'completed';
        state.finishedAt = new Date(chunkEndMs).toISOString();
        state.durationSec = Math.max(1, Math.round((chunkEndMs - chunkStartMs) / 1000));
        completedCount++;
        emitOutput(
          `✅ [${formatClockTime(chunkEndMs)}] [分段 ${current.index + 1}/${chunks.length}] 渲染完成（耗时 ${state.durationSec}s，已完成 ${completedCount}/${chunks.length} 段）\n`
        );
        emitProgress(
          'rendering',
          `✅ 已完成第 ${current.index + 1}/${chunks.length} 段（共完成 ${completedCount}/${chunks.length} 段）`
        );
      }
    };

    const workers = Array.from({ length: parallelChunks }, () => runWorker());
    await Promise.all(workers);

    emitOutput(`🔗 [${formatClockTime()}] [3/3] 正在用 ffmpeg 无损拼接 ${chunks.length} 个分段...\n`);
    emitProgress('concatenating', `🔗 [3/3] 正在用 ffmpeg 无损拼接 ${chunks.length} 个分段…`);
    const { listContent, args: ffArgs } = makeConcatFfmpegArgs(chunkFileNames, temporaryPath);
    fs.writeFileSync(path.join(chunkDir, 'concat_list.txt'), listContent, 'utf8');
    const ff = spawnSync('ffmpeg', ffArgs, { cwd: chunkDir, encoding: 'utf8' });
    if (ff.status !== 0 || !fs.existsSync(temporaryPath)) {
      throw new Error(`ffmpeg 分段无损拼接失败: ${(ff.stderr || '').slice(-400)}`);
    }

    fs.renameSync(temporaryPath, finalPath);
    if (fs.existsSync(chunkDir)) {
      try { fs.rmSync(chunkDir, { recursive: true, force: true }); } catch {}
    }
    emitOutput(`🎉 [${formatClockTime()}] [分段渲染完成] 成片已输出至：${finalPath}\n`);
    emitProgress('completed', `🎉 全片 ${chunks.length} 段渲染与无损拼接全部完成`);
    return finalPath;
  } catch (error) {
    if (shouldLogToFile) {
      try { fs.appendFileSync(renderLogPath, `\n❌ [${new Date().toISOString()}] 渲染失败: ${error.stack || error.message}\n`, 'utf8'); } catch {}
    }
    for (const child of chunkChildren) {
      try {
        if (process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM');
        else child.kill('SIGTERM');
      } catch {}
    }
    if (fs.existsSync(chunkDir)) {
      try {
        for (const entry of fs.readdirSync(chunkDir)) {
          if (entry.includes('.part-')) {
            try { fs.unlinkSync(path.join(chunkDir, entry)); } catch {}
          }
        }
      } catch {}
    }
    if (fs.existsSync(temporaryPath)) {
      try { fs.unlinkSync(temporaryPath); } catch {}
    }
    throw error;
  } finally {
    if (fs.existsSync(bundleDir)) {
      try { fs.rmSync(bundleDir, { recursive: true, force: true }); } catch {}
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const projectArg = process.argv.find((arg) => arg.startsWith('--project='));
  const concurrencyArg = process.argv.find((arg) => arg.startsWith('--concurrency='));
  const chunkFramesArg = process.argv.find((arg) => arg.startsWith('--chunk-frames='));
  const parallelChunksArg = process.argv.find((arg) => arg.startsWith('--parallel-chunks='));
  if (!projectArg) {
    console.error('用法：node packages/qc-tools/render-project.mjs --project=工程ID [--preview] [--concurrency=4] [--chunk-frames=3600] [--parallel-chunks=2]');
    process.exitCode = 2;
  } else {
    const projectId = projectArg.slice('--project='.length);
    const compile = () => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [
        'packages/qc-tools/generate-render-props.mjs', '--project', projectId,
      ], { cwd: rootDir, stdio: 'inherit' });
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`生成渲染参数失败，退出码 ${code}`))));
    });
    Promise.resolve().then(() => projectRenderPaths(projectId)).then(compile).then(() => renderProject(projectId, {
      preview: process.argv.includes('--preview'),
      concurrency: concurrencyArg ? Number(concurrencyArg.slice('--concurrency='.length)) : DEFAULT_RENDER_CONCURRENCY,
      chunkFrames: chunkFramesArg ? Number(chunkFramesArg.slice('--chunk-frames='.length)) : DEFAULT_CHUNK_FRAMES,
      parallelChunks: parallelChunksArg ? Number(parallelChunksArg.slice('--parallel-chunks='.length)) : DEFAULT_PARALLEL_CHUNKS,
      onOutput: (chunk) => process.stdout.write(chunk),
    })).then((output) => console.log(`已完成：${output}`)).catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}
