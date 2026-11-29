export const NON_16_9_MISMATCH_THRESHOLD = 1.15;

export type PhotoFitMode = "cover" | "contain";

/**
 * Determine whether a photo should fill the 16:9 canvas ("cover") or render
 * uncropped centered over a blurred backdrop ("contain") based on aspect mismatch.
 */
export function computePhotoMotionFitMode(params: {
  naturalWidth?: number | null;
  naturalHeight?: number | null;
  canvasWidth: number;
  canvasHeight: number;
  fitMode?: "auto" | "cover" | "contain";
}): PhotoFitMode {
  const { naturalWidth, naturalHeight, canvasWidth, canvasHeight, fitMode } = params;
  if (fitMode === "cover" || fitMode === "contain") {
    return fitMode;
  }
  if (
    !naturalWidth ||
    !naturalHeight ||
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    canvasWidth <= 0 ||
    canvasHeight <= 0
  ) {
    return "cover";
  }

  const imgRatio = naturalWidth / naturalHeight;
  const canvasRatio = canvasWidth / canvasHeight;
  const mismatch = Math.max(imgRatio / canvasRatio, canvasRatio / imgRatio);
  return mismatch > NON_16_9_MISMATCH_THRESHOLD ? "contain" : "cover";
}
