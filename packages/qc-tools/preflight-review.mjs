import fs from 'node:fs';
import path from 'node:path';
import { getProjectPaths, getSharedBgmDirectory } from './project-paths.mjs';
import {
  loadTiming,
  buildTimeLookup,
  scenesText,
  buildCaptionsFromTiming,
  probeDurationMs,
} from './narration-timing.mjs';
import {
  loadBgmConfig,
  resolveBgmTrackDiskPath,
  buildBgmAudit,
} from './bgm-manager.mjs';
import {
  planRenderFrameChunks,
  DEFAULT_CHUNK_FRAMES,
} from './render-project.mjs';

export const ALLOWED_RENDER_LICENSES = new Set(['approved', 'internal_placeholder']);
export const PROCEDURAL_VISUAL_TYPES = new Set([
  'kinetic_text',
  'timeline',
  'versus_dual',
  'data_card',
  'document_highlight',
]);
export const ASSET_REUSE_COOLDOWN_MS = 60000;

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return { exists: false, data: null, error: null };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    return { exists: true, data: JSON.parse(raw), error: null };
  } catch (err) {
    return { exists: true, data: null, error: err?.message || 'JSON 解析失败' };
  }
}

function isNonEmptyFile(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

function resolveInsideDir(baseDir, relPath) {
  if (!baseDir || !relPath || typeof relPath !== 'string') return null;
  const base = path.resolve(baseDir);
  const resolved = path.resolve(base, relPath);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

function parseSrtTimeToMs(timeStr) {
  const parts = String(timeStr || '').trim().split(',');
  if (parts.length !== 2) return NaN;
  const hms = parts[0].split(':').map(Number);
  if (hms.length !== 3 || hms.some((n) => !Number.isFinite(n))) return NaN;
  const ms = Number(parts[1]);
  if (!Number.isFinite(ms)) return NaN;
  return hms[0] * 3600000 + hms[1] * 60000 + hms[2] * 1000 + ms;
}

function parseSrtCaptions(srtText) {
  if (!srtText || !srtText.trim()) return [];
  const blocks = srtText.trim().split(/\r?\n\s*\r?\n/);
  const list = [];
  for (const block of blocks) {
    const lines = block.trim().split(/\r?\n/);
    if (lines.length < 3) continue;
    const [startStr, endStr] = String(lines[1] || '').split('-->');
    if (!startStr || !endStr) continue;
    const start_ms = parseSrtTimeToMs(startStr);
    const end_ms = parseSrtTimeToMs(endStr);
    const text = lines.slice(2).join('\n').trim();
    if (!Number.isFinite(start_ms) || !Number.isFinite(end_ms) || !text) continue;
    list.push({ start_ms, end_ms, text });
  }
  return list;
}

function resolveNarrationAudio(manifest, publicDir) {
  const candidates = [];
  if (manifest?.audio_file && typeof manifest.audio_file === 'string') {
    candidates.push(manifest.audio_file);
  }
  for (const fallback of ['audio/narration.wav', 'audio/narration.mp3']) {
    if (!candidates.includes(fallback)) candidates.push(fallback);
  }
  for (const rel of candidates) {
    const abs = resolveInsideDir(publicDir, rel);
    if (abs && isNonEmptyFile(abs)) {
      return { relPath: rel, diskPath: abs, exists: true };
    }
  }
  return {
    relPath: manifest?.audio_file || 'audio/narration.wav',
    diskPath: null,
    exists: false,
  };
}

function extractTrimBounds(scene) {
  const mods = scene?.media_modifiers || {};
  const rawStart = mods.trim_start_sec !== undefined ? mods.trim_start_sec : scene?.trim_start_sec;
  const rawEnd = mods.trim_end_sec !== undefined ? mods.trim_end_sec : scene?.trim_end_sec;
  const hasStart = rawStart !== undefined && rawStart !== null && rawStart !== '';
  const hasEnd = rawEnd !== undefined && rawEnd !== null && rawEnd !== '';
  const startSec = hasStart ? Number(rawStart) : null;
  const endSec = hasEnd ? Number(rawEnd) : null;
  const playbackRateRaw = mods.playback_rate !== undefined ? Number(mods.playback_rate) : 1;
  const playbackRate = Number.isFinite(playbackRateRaw) && playbackRateRaw > 0 ? playbackRateRaw : 1;
  return { hasStart, hasEnd, startSec, endSec, playbackRate };
}

function makeIssue(severity, code, category, title, detail, extra = {}) {
  return {
    code,
    category,
    severity,
    title,
    detail,
    ...(extra.sceneId ? { sceneId: extra.sceneId } : {}),
    ...(Number.isInteger(extra.sceneIndex) ? { sceneIndex: extra.sceneIndex } : {}),
    ...(extra.suggestion ? { suggestion: extra.suggestion } : {}),
  };
}

/**
 * Pure, read-only pre-flight inspection before starting final Remotion render.
 */
export function runRenderPreflight(projectId, options = {}) {
  const burnCaptions = options.burnCaptions !== undefined ? Boolean(options.burnCaptions) : true;
  const paths = options.pathsOverride || getProjectPaths(projectId);
  const sharedBgmDir = options.sharedBgmDir !== undefined ? options.sharedBgmDir : getSharedBgmDirectory();

  const blockers = [];
  const warnings = [];
  const passed = [];

  // 1. Conflicting background jobs
  if (options.activeVoiceJob?.useAsNarration && ['queued', 'generating'].includes(options.activeVoiceJob.status)) {
    blockers.push(makeIssue(
      'blocker',
      'CONFLICT_VOICE_JOB',
      'task',
      '旁白音频正在生成中',
      '当前工程有全片配音任务尚未完成，渲染会读取未更新的音频与时间轴。',
      { suggestion: '请等待配音任务完成后再重新检查并渲染。' }
    ));
  }
  if (options.activeRenderJob && ['preparing', 'rendering'].includes(options.activeRenderJob.status)) {
    blockers.push(makeIssue(
      'blocker',
      'CONFLICT_RENDER_JOB',
      'task',
      '当前工程已有渲染任务在运行',
      '同一工程不能同时启动两个渲染任务，请等待当前渲染结束。'
    ));
  } else if (options.anyOtherRenderRunning) {
    blockers.push(makeIssue(
      'blocker',
      'CONFLICT_RENDER_JOB',
      'task',
      '服务器正在渲染其他工程',
      '当前有另一个工程正在占用 Remotion 渲染队列。',
      { suggestion: '请等待其他工程渲染结束后重试。' }
    ));
  }

  // 2. Load manifest & config & asset index (strictly read-only)
  const manifestRes = readJsonSafe(paths.manifestPath);
  if (!manifestRes.exists || manifestRes.error || !manifestRes.data || !Array.isArray(manifestRes.data.scenes) || manifestRes.data.scenes.length === 0) {
    const reason = !manifestRes.exists
      ? '缺少 scene-manifest.json，请先导入文案或生成分镜清单。'
      : manifestRes.error
        ? `scene-manifest.json 解析失败：${manifestRes.error}`
        : '分镜列表为空（0 个镜头），无法渲染。';
    blockers.push(makeIssue('blocker', 'MISSING_MANIFEST', 'manifest', '工程缺少有效分镜清单', reason));
    return {
      projectId,
      checkedAt: new Date().toISOString(),
      canRender: false,
      summary: {
        totalScenes: 0,
        boundMediaScenes: 0,
        proceduralScenes: 0,
        missingAssetScenes: 0,
        totalDurationMs: 0,
        audioDurationMs: 0,
        estimatedFrames: 0,
        estimatedChunks: 0,
        hasRenderCache: false,
        burnCaptions,
        bgmEnabled: false,
        timingMethod: null,
        blockerCount: blockers.length,
        warningCount: warnings.length,
        passedCount: passed.length,
      },
      blockers,
      warnings,
      passed,
    };
  }

  const manifest = manifestRes.data;
  const scenes = manifest.scenes;
  const projectConfigRes = readJsonSafe(path.join(paths.dataDir, 'project-config.json'));
  const projectConfig = projectConfigRes.data || {};
  const assetIndexRes = readJsonSafe(paths.assetIndexPath);
  const assetsList = Array.isArray(assetIndexRes.data?.assets) ? assetIndexRes.data.assets : [];
  const assetMap = new Map(assetsList.map((a) => [a.asset_id, a]));

  const fps = Number(projectConfig.video_spec?.fps) || 30;
  const maxCharsPerLine = Number(projectConfig.video_spec?.max_chars_per_line) || 22;

  // 3. Narration audio existence
  const audioInfo = resolveNarrationAudio(manifest, paths.publicDir);
  if (!audioInfo.exists) {
    blockers.push(makeIssue(
      'blocker',
      'MISSING_NARRATION_AUDIO',
      'audio',
      '缺少全片旁白音频',
      `未找到有效的旁白音频文件（期望位置：${audioInfo.relPath}，或 audio/narration.wav / narration.mp3）。`,
      { suggestion: '请先在工作台点击「🎙️ 生成音频」生成旁白，或上传完整旁白音频。' }
    ));
  } else {
    passed.push(makeIssue(
      'passed',
      'NARRATION_AUDIO_READY',
      'audio',
      '旁白音频文件就绪',
      `已检测到主旁白音频：${audioInfo.relPath}。`
    ));
  }

  // 4. Resolve per-scene asset inheritance, blockers, and visual groups
  const resolvedScenes = [];
  const visualGroups = [];
  let missingIndexOrFileCount = 0;
  let disallowedLicenseCount = 0;
  let invalidDurationCount = 0;
  let invalidTrimCount = 0;
  let timelineGapOrOverlapCount = 0;
  let boundMediaScenes = 0;
  let proceduralScenes = 0;
  let missingAssetScenes = 0;

  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const sceneId = scene.scene_id || `Shot-${String(i + 1).padStart(3, '0')}`;
    const startMs = Number(scene.start_ms);
    const endMs = Number(scene.end_ms);
    const durMs = endMs - startMs;

    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      invalidDurationCount++;
      blockers.push(makeIssue(
        'blocker',
        'INVALID_SCENE_DURATION',
        'timeline',
        `${sceneId} 时长或起止时间无效`,
        `镜头时间范围异常（start_ms=${scene.start_ms}, end_ms=${scene.end_ms}），渲染或帧切片会出错。`,
        { sceneId, sceneIndex: i, suggestion: '请检查并重新计算镜头时间轴。' }
      ));
    }

    if (i > 0) {
      const prevEnd = Number(scenes[i - 1].end_ms);
      if (Number.isFinite(startMs) && Number.isFinite(prevEnd) && startMs !== prevEnd) {
        timelineGapOrOverlapCount++;
        warnings.push(makeIssue(
          'warning',
          'TIMELINE_GAP_OR_OVERLAP',
          'timeline',
          `${sceneId} 与上一镜存在时间缝隙或重叠`,
          `上一镜结束于 ${prevEnd}ms，当前镜头开始于 ${startMs}ms（差值 ${startMs - prevEnd}ms）。`,
          { sceneId, sceneIndex: i, suggestion: '点击确认渲染前会自动重算连续时间轴，建议核对相邻切点。' }
        ));
      }
    }

    const prevResolved = i > 0 ? resolvedScenes[i - 1] : null;
    const isInherited = Boolean(scene.shared_asset_with_prev) &&
      Boolean(prevResolved?.effectiveAssetId) &&
      (!scene.final_asset_id || scene.final_asset_id === prevResolved.effectiveAssetId);

    const visualType = scene.visual_type || scene.scene_type || '';
    const isProcedural = PROCEDURAL_VISUAL_TYPES.has(visualType);

    let effectiveAssetId = null;
    let effectiveAsset = null;
    let assetDiskPath = null;

    if (isInherited) {
      effectiveAssetId = prevResolved.effectiveAssetId;
      effectiveAsset = prevResolved.effectiveAsset;
      assetDiskPath = prevResolved.assetDiskPath;
      boundMediaScenes++;
    } else if (scene.final_asset_id) {
      effectiveAssetId = scene.final_asset_id;
      const entry = assetMap.get(effectiveAssetId);
      if (!entry) {
        missingIndexOrFileCount++;
        blockers.push(makeIssue(
          'blocker',
          'MISSING_ASSET_INDEX_ENTRY',
          'asset',
          `${sceneId} 引用的素材不存在于索引`,
          `镜头引用了 asset_id="${effectiveAssetId}"，但在 asset-index.json 中找不到对应记录。`,
          { sceneId, sceneIndex: i, suggestion: '请重新为该镜头选择或上传素材。' }
        ));
      } else {
        effectiveAsset = entry;
        if (!ALLOWED_RENDER_LICENSES.has(entry.license_status)) {
          disallowedLicenseCount++;
          blockers.push(makeIssue(
            'blocker',
            'DISALLOWED_LICENSE',
            'license',
            `${sceneId} 使用了未授权素材`,
            `素材 ${effectiveAssetId} 的授权状态为 "${entry.license_status || 'unknown'}"，不在允许渲染范围内。`,
            { sceneId, sceneIndex: i, suggestion: '请替换为已授权素材或更新授权状态。' }
          ));
        }
        const disk = resolveInsideDir(paths.publicDir, entry.path);
        if (!disk || !isNonEmptyFile(disk)) {
          missingIndexOrFileCount++;
          blockers.push(makeIssue(
            'blocker',
            'MISSING_ASSET_FILE',
            'asset',
            `${sceneId} 磁盘素材文件缺失`,
            `素材 ${effectiveAssetId} 指向的文件 "${entry.path}" 不存在或为空文件，Remotion 渲染将会中断。`,
            { sceneId, sceneIndex: i, suggestion: '请重新下载或上传该镜头素材。' }
          ));
        } else {
          assetDiskPath = disk;
          boundMediaScenes++;
        }
      }
    } else if (scene.status === 'NEEDS_HUMAN_ASSET' || scene.asset_status === 'NEEDS_HUMAN_ASSET') {
      missingAssetScenes++;
      warnings.push(makeIssue(
        'warning',
        'MISSING_SCENE_ASSET',
        'asset',
        `${sceneId} 缺少素材（将渲染为占位图）`,
        scene.review_reason
          ? `标记为待人工补全素材：${scene.review_reason}`
          : '该镜头标记为 NEEDS_HUMAN_ASSET，成片中此处将显示黄色占位提醒画面。',
        { sceneId, sceneIndex: i, suggestion: '定位到该镜头上传/下载素材，或切换为程序化卡片。' }
      ));
    } else if (isProcedural) {
      proceduralScenes++;
    } else {
      missingAssetScenes++;
      warnings.push(makeIssue(
        'warning',
        'MISSING_SCENE_ASSET',
        'asset',
        `${sceneId} 尚未绑定画面素材`,
        `该镜头为 "${visualType || 'broll_video'}" 类型但未绑定素材，渲染时将退化为默认文字卡片或空白占位。`,
        { sceneId, sceneIndex: i, suggestion: '定位到该镜头上传图片/视频，或调整为程序化图形模式。' }
      ));
    }

    // Trim bounds check on non-inherited scenes or scenes with explicit modifiers
    const trim = extractTrimBounds(scene);
    const isVideo = effectiveAsset?.type === 'video' || /\.(mp4|mov|webm|mkv|m4v|avi)$/i.test(effectiveAsset?.path || '');
    if (trim.hasStart || trim.hasEnd) {
      const invalidNum = (trim.hasStart && !Number.isFinite(trim.startSec)) || (trim.hasEnd && !Number.isFinite(trim.endSec));
      const negative = (trim.hasStart && trim.startSec < 0) || (trim.hasEnd && trim.endSec < 0);
      const inverted = trim.hasStart && trim.hasEnd && trim.endSec <= trim.startSec;
      const beyondVideo = isVideo && Number(effectiveAsset?.duration_seconds) > 0 && trim.hasStart && trim.startSec >= Number(effectiveAsset.duration_seconds);
      if (invalidNum || negative || inverted || beyondVideo) {
        invalidTrimCount++;
        const detail = beyondVideo
          ? `裁剪起点 ${trim.startSec}s 已超出原视频时长（${effectiveAsset.duration_seconds}s）。`
          : inverted
            ? `裁剪结束时间（${trim.endSec}s）必须大于起始时间（${trim.startSec}s）。`
            : `裁剪参数无效（start=${trim.startSec}, end=${trim.endSec}）。`;
        blockers.push(makeIssue(
          'blocker',
          'INVALID_TRIM_RANGE',
          'media',
          `${sceneId} 视频裁剪区间非法`,
          detail,
          { sceneId, sceneIndex: i, suggestion: '请修改该镜头的裁剪起止秒数。' }
        ));
      }
    }

    if (scene.confidence_score > 0 && scene.confidence_score < 0.7) {
      warnings.push(makeIssue(
        'warning',
        'LOW_CONFIDENCE_ASSET',
        'asset',
        `${sceneId} 素材语义匹配置信度偏低 (${Number(scene.confidence_score).toFixed(2)})`,
        scene.review_reason || `素材 ${effectiveAssetId || ''} 匹配分低于 0.70，建议确认画面是否贴合台词。`,
        { sceneId, sceneIndex: i }
      ));
    }

    if (scene.human_review_required && scene.review_status !== 'approved') {
      warnings.push(makeIssue(
        'warning',
        'HUMAN_REVIEW_PENDING',
        'review',
        `${sceneId} 标记为待人工核对`,
        scene.review_reason || '该镜头包含待复核内容或历史/数据细节。',
        { sceneId, sceneIndex: i }
      ));
    }

    const resolvedInfo = {
      index: i,
      scene,
      sceneId,
      startMs,
      endMs,
      durMs,
      isInherited,
      isProcedural,
      effectiveAssetId,
      effectiveAsset,
      assetDiskPath,
      trim,
      isVideo,
    };
    resolvedScenes.push(resolvedInfo);

    if (isInherited && visualGroups.length > 0) {
      const grp = visualGroups[visualGroups.length - 1];
      grp.endMs = Number.isFinite(endMs) ? endMs : grp.endMs;
      grp.lastIndex = i;
      grp.lastSceneId = sceneId;
      grp.scenes.push(resolvedInfo);
    } else {
      visualGroups.push({
        firstIndex: i,
        lastIndex: i,
        firstSceneId: sceneId,
        lastSceneId: sceneId,
        startMs,
        endMs,
        effectiveAssetId,
        effectiveAsset,
        isVideo,
        trim,
        cropMode: scene.crop_and_usage?.crop_mode,
        usagePurpose: scene.crop_and_usage?.usage_purpose,
        scenes: [resolvedInfo],
      });
    }
  }

  if (invalidDurationCount === 0) {
    passed.push(makeIssue('passed', 'SCENE_TIMESTAMPS_VALID', 'timeline', '镜头时间戳格式合法', `共 ${scenes.length} 个镜头均具备有效的起止时间。`));
  }
  if (missingIndexOrFileCount === 0 && boundMediaScenes > 0) {
    passed.push(makeIssue('passed', 'REFERENCED_ASSETS_ON_DISK', 'asset', '已绑定素材磁盘文件完整', `共 ${boundMediaScenes} 个媒体镜头对应的本地文件均存在且非空。`));
  }
  if (disallowedLicenseCount === 0 && boundMediaScenes > 0) {
    passed.push(makeIssue('passed', 'ASSET_LICENSES_VALID', 'license', '素材授权状态合规', '所有已绑定素材均为 approved 或 internal_placeholder。'));
  }
  if (invalidTrimCount === 0) {
    passed.push(makeIssue('passed', 'TRIM_RANGES_VALID', 'media', '视频裁剪参数正常', '未发现倒置或越界的视频裁剪区间。'));
  }
  if (timelineGapOrOverlapCount === 0) {
    passed.push(makeIssue('passed', 'TIMELINE_CONTINUOUS', 'timeline', '镜头时间轴首尾连续', '相邻镜头之间无时间重叠或断层。'));
  }

  // 5. Visual group pacing, video duration vs scene duration, and 60s asset reuse checks
  const lastAssetUseById = new Map();
  let pacingWarnCount = 0;
  let reuseWarnCount = 0;
  let shortVideoWarnCount = 0;

  for (const grp of visualGroups) {
    const groupDurMs = grp.endMs - grp.startMs;
    const spanLabel = grp.firstIndex === grp.lastIndex
      ? grp.firstSceneId
      : `${grp.firstSceneId} ~ ${grp.lastSceneId}（连用 ${grp.scenes.length} 镜）`;

    if (Number.isFinite(groupDurMs) && groupDurMs > 10000) {
      pacingWarnCount++;
      warnings.push(makeIssue(
        'warning',
        'VISUAL_PACING_TOO_LONG',
        'pacing',
        `${spanLabel} 单画面持续 ${(groupDurMs / 1000).toFixed(1)}s (>10s)`,
        `连续静态/单镜头画面超过 10 秒容易影响观众留存，建议拆分或插入切点。`,
        { sceneId: grp.firstSceneId, sceneIndex: grp.firstIndex, suggestion: '定位到该镜头使用「⚡ 按关键词/停顿智能排切点」或手动「✂️」。' }
      ));
    } else if (Number.isFinite(groupDurMs) && groupDurMs > 0 && groupDurMs < 1500) {
      pacingWarnCount++;
      warnings.push(makeIssue(
        'warning',
        'VISUAL_PACING_TOO_SHORT',
        'pacing',
        `${spanLabel} 画面过短 (${(groupDurMs / 1000).toFixed(1)}s < 1.5s)`,
        '画面停留不足 1.5 秒，叠加 12 帧淡入淡出转场后几乎一闪而过。',
        { sceneId: grp.firstSceneId, sceneIndex: grp.firstIndex }
      ));
    }

    if (grp.isVideo && Number(grp.effectiveAsset?.duration_seconds) > 0 && Number.isFinite(groupDurMs)) {
      const rawDur = Number(grp.effectiveAsset.duration_seconds);
      const trimStart = grp.trim.hasStart && Number.isFinite(grp.trim.startSec) ? grp.trim.startSec : 0;
      const trimEnd = grp.trim.hasEnd && Number.isFinite(grp.trim.endSec) ? Math.min(rawDur, grp.trim.endSec) : rawDur;
      const availSec = Math.max(0, trimEnd - trimStart) / grp.trim.playbackRate;
      const needSec = groupDurMs / 1000;
      if (availSec + 0.5 < needSec) {
        shortVideoWarnCount++;
        warnings.push(makeIssue(
          'warning',
          'VIDEO_ASSET_SHORTER_THAN_SCENE',
          'media',
          `${spanLabel} 视频素材短于镜头时长`,
          `可用视频片段仅 ${availSec.toFixed(1)}s，但画面需要 ${needSec.toFixed(1)}s，成片末尾会出现定格或循环。`,
          { sceneId: grp.firstSceneId, sceneIndex: grp.firstIndex }
        ));
      }
    }

    if (grp.effectiveAssetId) {
      const prevUse = lastAssetUseById.get(grp.effectiveAssetId);
      if (prevUse) {
        const gapMs = grp.startMs - prevUse.endMs;
        const differentCropAndPurpose =
          grp.cropMode && prevUse.cropMode &&
          grp.cropMode !== prevUse.cropMode &&
          grp.usagePurpose && prevUse.usagePurpose &&
          grp.usagePurpose !== prevUse.usagePurpose;
        if (gapMs < ASSET_REUSE_COOLDOWN_MS && !differentCropAndPurpose) {
          reuseWarnCount++;
          warnings.push(makeIssue(
            'warning',
            'ASSET_REUSE_COOLDOWN',
            'asset',
            `${grp.firstSceneId} 与 ${prevUse.sceneId} 间隔 ${(Math.max(0, gapMs) / 1000).toFixed(1)}s 复用同一素材`,
            `素材 ${grp.effectiveAssetId} 在 60 秒冷却窗口内重复出现（连用镜头除外），可能造成视觉重复。`,
            { sceneId: grp.firstSceneId, sceneIndex: grp.firstIndex }
          ));
        }
      }
      lastAssetUseById.set(grp.effectiveAssetId, {
        sceneId: grp.lastSceneId,
        endMs: grp.endMs,
        cropMode: grp.cropMode,
        usagePurpose: grp.usagePurpose,
      });
    }
  }

  if (pacingWarnCount === 0) {
    passed.push(makeIssue('passed', 'VISUAL_PACING_OK', 'pacing', '镜头节奏在合理区间', '所有连续视觉画面时长均在 1.5s ~ 10s 区间内。'));
  }
  if (reuseWarnCount === 0 && boundMediaScenes > 0) {
    passed.push(makeIssue('passed', 'ASSET_REUSE_OK', 'asset', '无 60 秒内素材重复使用', '非连用镜头的素材复均满足冷却间隔。'));
  }
  if (shortVideoWarnCount === 0 && boundMediaScenes > 0) {
    passed.push(makeIssue('passed', 'VIDEO_DURATIONS_SUFFICIENT', 'media', '视频素材时长充足', '已绑定视频片段的可用时长足以覆盖对应镜头。'));
  }

  // 6. Timing alignment & audio duration comparison
  const timing = loadTiming(paths.dataDir);
  const fullScriptText = scenesText(scenes);
  let timingLookup = null;
  let timingOk = false;
  let timingMethod = timing?.method || null;

  if (!timing) {
    warnings.push(makeIssue(
      'warning',
      'TIMING_UNALIGNED',
      'timing',
      '尚未完成配音逐字时间轴对齐',
      '未检测到 narration-timing.json，当前镜头切换时间仍为按字数估算，极易出现音画不同步。',
      { suggestion: '请点击「🎙️ 生成音频」或重新对齐旁白时间轴。' }
    ));
  } else {
    timingLookup = buildTimeLookup(timing, fullScriptText);
    if (timingLookup.invalidDuration) {
      warnings.push(makeIssue(
        'warning',
        'TIMING_INVALID_DURATION',
        'timing',
        '旁白音频时长与文案字数严重不匹配',
        `音频长度与全片字数相比异常（平均 ${timingLookup.msPerChar}ms/字），可能误用了短试听音频覆盖全片旁白。`,
        { suggestion: '请重新生成完整全片旁白音频。' }
      ));
    } else if (timingLookup.stale || !timingLookup.count) {
      const pct = Number.isFinite(timingLookup.matchRate)
        ? `（当前匹配率 ${Math.round(timingLookup.matchRate * 100)}%）`
        : '';
      warnings.push(makeIssue(
        'warning',
        'TIMING_STALE',
        'timing',
        '文案改动后尚未重新配音对齐',
        `当前分镜旁白与已对齐音频的文本不一致${pct}，渲染前自动重算时间轴将退回粗略估算。`,
        { suggestion: '请先重新生成全片旁白音频以刷新逐字时间轴。' }
      ));
    } else {
      const estimatedScenes = scenes.filter((s) => !s.timing_source || s.timing_source === 'estimated');
      if (estimatedScenes.length > 0) {
        const firstEst = estimatedScenes[0];
        const firstIdx = scenes.indexOf(firstEst);
        warnings.push(makeIssue(
          'warning',
          'TIMING_PARTIAL_ESTIMATED',
          'timing',
          `有 ${estimatedScenes.length} 个镜头仍标记为估算时间`,
          `首个未对齐镜头为 ${firstEst.scene_id || `Shot-${firstIdx + 1}`}，建议确认时间轴同步状态。`,
          { sceneId: firstEst.scene_id || `Shot-${String(firstIdx + 1).padStart(3, '0')}`, sceneIndex: firstIdx }
        ));
      } else {
        timingOk = true;
        passed.push(makeIssue(
          'passed',
          'TIMING_ALIGNED',
          'timing',
          `旁白时间轴已对齐 (${timing.method || 'aligned'})`,
          timingLookup.exact ? '文案与配音逐字时间轴完全一致。' : '文案与配音时间轴处于有效对齐状态。'
        ));
      }
    }
  }

  const manifestTotalMs = Number(manifest.total_duration_ms) ||
    scenes.reduce((sum, s) => sum + Math.max(0, (Number(s.end_ms) || 0) - (Number(s.start_ms) || 0)), 0);
  let audioDurationMs = Number(timing?.audio_duration_ms) || 0;
  if (audioDurationMs <= 0 && audioInfo.diskPath) {
    audioDurationMs = probeDurationMs(audioInfo.diskPath);
  }
  if (audioDurationMs > 0 && manifestTotalMs > 0) {
    const diffMs = Math.abs(manifestTotalMs - audioDurationMs);
    if (diffMs > 500) {
      warnings.push(makeIssue(
        'warning',
        'DURATION_AUDIO_MISMATCH',
        'timing',
        `分镜总时长与音频时长相差 ${(diffMs / 1000).toFixed(1)}s`,
        `分镜清单总时长为 ${(manifestTotalMs / 1000).toFixed(1)}s，实际旁白音频为 ${(audioDurationMs / 1000).toFixed(1)}s。`,
        { suggestion: '渲染前会尝试用时间轴重算，建议先确认音频是否完整。' }
      ));
    } else {
      passed.push(makeIssue(
        'passed',
        'DURATION_MATCHES_AUDIO',
        'timing',
        '成片与音频总时长一致',
        `分镜总时长 ${(manifestTotalMs / 1000).toFixed(1)}s，音频时长 ${(audioDurationMs / 1000).toFixed(1)}s。`
      ));
    }
  }

  // 7. Captions check (only relevant when burnCaptions is enabled)
  if (burnCaptions) {
    let effectiveCaptions = [];
    if (timing && timingLookup?.count > 0) {
      effectiveCaptions = buildCaptionsFromTiming(manifest, timing);
    }
    if (effectiveCaptions.length === 0) {
      const srtRel = manifest.captions_file || 'captions/captions.srt';
      const srtDisk = resolveInsideDir(paths.publicDir, srtRel);
      const srtRaw = srtDisk && fs.existsSync(srtDisk) ? fs.readFileSync(srtDisk, 'utf8') : '';
      effectiveCaptions = parseSrtCaptions(srtRaw);
    }
    if (effectiveCaptions.length === 0) {
      effectiveCaptions = scenes
        .filter((s) => String(s.narration_text || '').trim())
        .map((s) => ({ start_ms: s.start_ms, end_ms: s.end_ms, text: String(s.narration_text).trim() }));
    }

    if (effectiveCaptions.length === 0) {
      warnings.push(makeIssue(
        'warning',
        'CAPTIONS_EMPTY',
        'captions',
        '已勾选烧录字幕但字幕内容为空',
        '未检测到可用的字幕条目，成片画面底部将不会出现文字。'
      ));
    } else {
      const overflowing = effectiveCaptions.filter((c) => {
        const lines = String(c.text || '').split('\n');
        return lines.some((line) => line.length > maxCharsPerLine);
      });
      if (overflowing.length > 0) {
        const sample = overflowing.slice(0, 3).map((c) => `「${String(c.text).slice(0, 26)}」(${c.text.length}字)`).join('、');
        warnings.push(makeIssue(
          'warning',
          'CAPTIONS_OVERFLOW',
          'captions',
          `有 ${overflowing.length} 条字幕超过单行建议长度 (${maxCharsPerLine} 字)`,
          `超长字幕会在画面底部自动折行（示例：${sample}），可按需微调断句。`
        ));
      } else {
        passed.push(makeIssue(
          'passed',
          'CAPTIONS_READY',
          'captions',
          `中文字幕检查通过 (${effectiveCaptions.length} 条)`,
          `所有待烧录字幕均在单行 ${maxCharsPerLine} 字安全宽度内。`
        ));
      }
    }
  } else {
    passed.push(makeIssue(
      'passed',
      'CAPTIONS_SKIPPED',
      'captions',
      '已选择不烧录中文字幕',
      '本次将输出无硬字幕纯净画面。'
    ));
  }

  // 8. BGM check (read-only)
  const rawBgmRes = readJsonSafe(path.join(paths.dataDir, 'bgm-config.json'));
  const rawBgmEnabled = Boolean(rawBgmRes.data?.enabled);
  const bgmConfig = loadBgmConfig(paths.projectDir, paths.publicDir, { sharedBgmDir });
  if (rawBgmEnabled && !bgmConfig.enabled) {
    warnings.push(makeIssue(
      'warning',
      'BGM_TRACK_MISSING',
      'bgm',
      'BGM 已开启但选中的音频文件缺失',
      'bgm-config.json 开启了背景音乐，但磁盘上已找不到任何可用音轨文件，成片将无背景音乐。',
      { suggestion: '请打开「🎵 AI 自适应 BGM」重新上传或选择音轨。' }
    ));
  } else if (bgmConfig.enabled) {
    const selectedTrack = (bgmConfig.tracks || []).find((t) => t.track_id === bgmConfig.selected_track_id);
    const selectedDisk = selectedTrack
      ? resolveBgmTrackDiskPath(paths.publicDir, selectedTrack.src, sharedBgmDir)
      : null;

    if (!selectedTrack || !selectedDisk) {
      warnings.push(makeIssue(
        'warning',
        'BGM_TRACK_MISSING',
        'bgm',
        'BGM 已开启但选中的音频文件缺失',
        'bgm-config.json 开启了背景音乐，但未能定位到有效的本地音轨文件，成片可能无配乐。',
        { suggestion: '请打开「🎵 AI 自适应 BGM」确认音轨文件。' }
      ));
    } else {
      const bgmAudit = buildBgmAudit(bgmConfig, manifest, {
        modelUsed: bgmConfig.audit?.model_used || 'deterministic',
      });
      if (bgmAudit.warnings.length > 0) {
        warnings.push(makeIssue(
          'warning',
          'BGM_AUDIT_WARNINGS',
          'bgm',
          `BGM 混音有 ${bgmAudit.warnings.length} 条提醒`,
          bgmAudit.warnings.join('；')
        ));
      } else {
        passed.push(makeIssue(
          'passed',
          'BGM_READY',
          'bgm',
          `BGM 配乐已就绪 (${selectedTrack.title || '已选音轨'})`,
          bgmAudit.summary
        ));
      }
    }
  } else {
    passed.push(makeIssue(
      'passed',
      'BGM_DISABLED',
      'bgm',
      '未开启 BGM（纯旁白渲染）',
      '如需背景音乐，可在顶部打开「🎵 AI 自适应 BGM」进行配置。'
    ));
  }

  const effectiveTotalMs = Math.max(manifestTotalMs, audioDurationMs);
  const estimatedFrames = Math.max(0, Math.round((effectiveTotalMs / 1000) * fps));
  const estimatedChunks = estimatedFrames > 0
    ? planRenderFrameChunks(estimatedFrames, DEFAULT_CHUNK_FRAMES).length
    : 0;
  const cacheMetaPath = path.join(paths.outputDir, '.render-cache', 'cache-meta.json');
  const hasRenderCache = fs.existsSync(cacheMetaPath);

  return {
    projectId,
    checkedAt: new Date().toISOString(),
    canRender: blockers.length === 0,
    summary: {
      totalScenes: scenes.length,
      boundMediaScenes,
      proceduralScenes,
      missingAssetScenes,
      totalDurationMs: manifestTotalMs,
      audioDurationMs,
      estimatedFrames,
      estimatedChunks,
      hasRenderCache,
      burnCaptions,
      bgmEnabled: Boolean(bgmConfig.enabled),
      timingMethod,
      timingAligned: timingOk,
      blockerCount: blockers.length,
      warningCount: warnings.length,
      passedCount: passed.length,
    },
    blockers,
    warnings,
    passed,
  };
}
