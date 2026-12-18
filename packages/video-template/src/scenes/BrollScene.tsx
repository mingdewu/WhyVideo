import { mediaFilterStyle } from "../media-filters";
import React from "react";
import {
  AbsoluteFill,
  OffthreadVideo,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { TimelineTrackProp } from "../types";
import { MissingAssetScene } from "./MissingAssetScene";
import { PhotoMotionScene } from "./PhotoMotionScene";

export const BrollScene: React.FC<{ track: TimelineTrackProp }> = ({
  track,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (!track.approved_asset) {
    return <MissingAssetScene track={track} />;
  }

  if (
    track.approved_asset.type === "image" ||
    /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(track.approved_asset.src || "")
  ) {
    return <PhotoMotionScene track={track} />;
  }

  const modifiers = track.media_modifiers;

  // 1. 视频起止裁剪 (非破坏性代码裁剪)
  const trimStartSec = modifiers?.trim_start_sec ?? 0;
  const trimEndSec = modifiers?.trim_end_sec;
  const startFrom = Math.round(trimStartSec * fps);
  const endAt = trimEndSec ? Math.round(trimEndSec * fps) : undefined;

  // 2. 视频滤镜 (亮度、对比度等)
  const filterStr = mediaFilterStyle(modifiers?.filters);

  // 3. 运镜缩放与动力学
  const motion = modifiers?.motion;
  const motionFrames = motion?.duration_sec
    ? Math.round(motion.duration_sec * fps)
    : track.duration_in_frames;

  const scaleFrom = motion?.scale_from ?? 1.0;
  const scaleTo = motion?.scale_to ?? (motion?.motion_type === "zoom_out" ? 1.0 : motion?.motion_type === "zoom_in" ? 1.15 : 1.05);
  const scale = interpolate(
    frame,
    [0, motionFrames],
    [scaleFrom, scaleTo],
    { extrapolateRight: "clamp" }
  );

  const targetTranslateX = motion?.translate_x_px ?? 0;
  const translateX = interpolate(
    frame,
    [0, motionFrames],
    [0, targetTranslateX],
    { extrapolateRight: "clamp" }
  );

  const targetTranslateY = motion?.translate_y_px ?? 0;
  const translateY = interpolate(
    frame,
    [0, motionFrames],
    [0, targetTranslateY],
    { extrapolateRight: "clamp" }
  );

  const shakeOffset = motion?.motion_type === "shake" ? Math.sin(frame * 0.8) * 6 : 0;

  const assetDurSec = Number(track.approved_asset.duration_seconds || 0);
  const playbackRate = Math.max(0.1, Number(modifiers?.playback_rate) || 1.0);
  const effectiveEndSec =
    trimEndSec && trimEndSec > trimStartSec
      ? Math.min(assetDurSec > 0 ? assetDurSec : trimEndSec, trimEndSec)
      : assetDurSec;
  const playableFrames =
    assetDurSec > 0
      ? Math.max(1, Math.round((Math.max(0, effectiveEndSec - trimStartSec) / playbackRate) * fps))
      : track.duration_in_frames;
  const gapFrames = Math.max(0, track.duration_in_frames - playableFrames);

  let leadBlackFrames = 0;
  let videoOpacity = 1;
  if (gapFrames > 0) {
    leadBlackFrames = Math.floor(gapFrames / 2);
    const baseFade = track.transition?.duration_frames ?? 12;
    const maxVideoFade = Math.max(1, Math.floor(playableFrames / 2));
    const fadeEdgeFrames = Math.min(maxVideoFade, baseFade + Math.ceil(gapFrames / 2));
    const localFrame = frame - leadBlackFrames;
    const smoothstep = (t: number) => t * t * (3 - 2 * t);
    if (localFrame < 0 || localFrame >= playableFrames) {
      videoOpacity = 0;
    } else {
      if (localFrame < fadeEdgeFrames) {
        videoOpacity = Math.min(videoOpacity, smoothstep(Math.max(0, localFrame / fadeEdgeFrames)));
      }
      const framesLeft = playableFrames - 1 - localFrame;
      if (framesLeft < fadeEdgeFrames) {
        videoOpacity = Math.min(videoOpacity, smoothstep(Math.max(0, framesLeft / fadeEdgeFrames)));
      }
    }
  }

  const videoEl = (
    <OffthreadVideo
      src={staticFile(track.approved_asset.src)}
      startFrom={startFrom}
      endAt={endAt}
      playbackRate={modifiers?.playback_rate ?? 1.0}
      style={{
        width: "100%",
        height: "100%",
        objectFit: "cover",
        opacity: videoOpacity,
        transform: `scale(${scale}) translate(${translateX + shakeOffset}px, ${translateY}px)`,
        filter: filterStr,
      }}
      muted={!modifiers?.keep_original_audio}
      volume={modifiers?.keep_original_audio ? Math.max(0, Math.min(1, modifiers?.original_audio_volume ?? 0.3)) : 0}
    />
  );

  return (
    <AbsoluteFill style={{ backgroundColor: "#0F1419", overflow: "hidden" }}>
      {gapFrames > 0 ? (
        <Sequence from={leadBlackFrames} durationInFrames={playableFrames}>
          {videoEl}
        </Sequence>
      ) : (
        videoEl
      )}

      {/* 顶层动效艺术字贴层 */}
    </AbsoluteFill>
  );
};

