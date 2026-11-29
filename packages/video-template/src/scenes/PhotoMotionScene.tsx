import { mediaFilterStyle } from "../media-filters";
import React, { useEffect, useState } from "react";
import {
  AbsoluteFill,
  Img,
  continueRender,
  delayRender,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { TimelineTrackProp } from "../types";
import { MissingAssetScene } from "./MissingAssetScene";
import { computePhotoMotionFitMode } from "./photo-motion-layout";

export const PhotoMotionScene: React.FC<{ track: TimelineTrackProp }> = ({
  track,
}) => {
  const frame = useCurrentFrame();
  const { fps, width: canvasWidth, height: canvasHeight } = useVideoConfig();

  const asset = track.approved_asset;
  const src = asset ? staticFile(asset.src) : "";
  const presetWidth = asset?.natural_width;
  const presetHeight = asset?.natural_height;
  const hasPresetDims = Boolean(
    presetWidth && presetHeight && presetWidth > 0 && presetHeight > 0
  );
  const [measuredDims, setMeasuredDims] = useState<{
    src: string;
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    if (!src || hasPresetDims) {
      return;
    }

    const handle = delayRender(`Measure photo dimensions: ${src}`);
    let settled = false;
    const settle = () => {
      if (!settled) {
        settled = true;
        continueRender(handle);
      }
    };

    const img = new window.Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        setMeasuredDims({
          src,
          width: img.naturalWidth,
          height: img.naturalHeight,
        });
      }
      settle();
    };
    img.onerror = () => {
      settle();
    };
    img.src = src;

    return () => {
      img.onload = null;
      img.onerror = null;
      settle();
    };
  }, [src, hasPresetDims]);

  if (!asset) {
    return <MissingAssetScene track={track} />;
  }

  const modifiers = track.media_modifiers;
  const effectiveDims = hasPresetDims
    ? { width: presetWidth!, height: presetHeight! }
    : measuredDims?.src === src
    ? { width: measuredDims.width, height: measuredDims.height }
    : null;

  const resolvedFitMode = computePhotoMotionFitMode({
    naturalWidth: effectiveDims?.width,
    naturalHeight: effectiveDims?.height,
    canvasWidth,
    canvasHeight,
    fitMode: modifiers?.fit_mode,
  });

  // 1. 动态运镜配置计算 (默认或 AI 指定的动效)
  const motion = modifiers?.motion;
  const motionFrames = Math.max(
    1,
    motion?.duration_sec
      ? Math.round(motion.duration_sec * fps)
      : track.duration_in_frames
  );

  const scaleFrom = motion?.scale_from ?? 1.0;
  const scaleTo =
    motion?.scale_to ?? (resolvedFitMode === "contain" ? 1.06 : 1.15);
  const scale = interpolate(frame, [0, motionFrames], [scaleFrom, scaleTo], {
    extrapolateRight: "clamp",
  });

  const targetTranslateX =
    motion?.translate_x_px ?? (resolvedFitMode === "contain" ? 0 : -28);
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

  // 2. 滤镜
  const filterStr = mediaFilterStyle(modifiers?.filters);

  if (resolvedFitMode === "contain") {
    return (
      <AbsoluteFill style={{ backgroundColor: "#0F1419", overflow: "hidden" }}>
        <Img
          src={src}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            transform: "scale(1.18)",
            filter: "blur(36px) brightness(0.75) saturate(1.15)",
          }}
        />
        <AbsoluteFill
          style={{
            background:
              "radial-gradient(circle at center, rgba(15, 20, 25, 0.14) 0%, rgba(15, 20, 25, 0.36) 100%)",
          }}
        />
        <AbsoluteFill
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "48px 56px",
          }}
        >
          <Img
            src={src}
            style={{
              maxWidth: "100%",
              maxHeight: "100%",
              width: "auto",
              height: "auto",
              objectFit: "contain",
              borderRadius: 12,
              border: "1px solid rgba(255, 255, 255, 0.22)",
              boxShadow: "0 24px 64px rgba(0, 0, 0, 0.42)",
              transform: `scale(${scale}) translate(${translateX}px, ${translateY}px)`,
              filter: filterStr,
            }}
          />
        </AbsoluteFill>
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill style={{ backgroundColor: "#0F1419", overflow: "hidden" }}>
      <Img
        src={src}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          transform: `scale(${scale}) translate(${translateX}px, ${translateY}px)`,
          filter: filterStr,
        }}
      />

      {/* 顶层动效艺术字贴层 */}
    </AbsoluteFill>
  );
};
