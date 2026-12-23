import type { BloodFractionStratum, SaturationInput } from '../triveni/engine/types';

/**
 * Deterministic v1 pad-photo optics.
 *
 * This is the missing capture layer between a phone photo and the TRIVENI
 * AmountEngine's PadObs. It deliberately does less than the full design
 * (no ArUco homography, no flash-pair spectroscopy yet):
 *
 * - The nurse frames the pad to fill the on-screen guide, so stain coverage
 *   fraction maps to area through a fixed pad reference area.
 * - Blood pixels are red-dominant pixels (fresh red through dark maroon).
 * - Capture-quality gates (brightness, blur proxy, coverage bounds) reject
 *   the capture as GREY instead of guessing, per the AuraPPH design rule:
 *   "if the capture fails, the capture is rejected (GREY), never guessed."
 *
 * Every output is a prototype feature estimate. The AmountEngine still
 * decides ASSESSED / FLOOR / GREY and owns all interval math.
 */

/** Absorbent reference area for the maternity pad archetype, in cm^2. */
export const PAD_REFERENCE_AREA_CM2 = 240;
/** Stain area cap: full pad coverage in the website pad model. */
export const MAX_STAIN_AREA_CM2 = 228;

export interface PixelFrame {
  readonly data: Uint8ClampedArray | readonly number[];
  readonly width: number;
  readonly height: number;
}

export interface OpticsResult {
  /** Rectified stain area estimate in cm^2. Null when the capture failed. */
  readonly areaCm2: number | null;
  /** Per-capture log-area uncertainty. Null when the capture failed. */
  readonly sigmaLogArea: number | null;
  readonly fStratum: BloodFractionStratum;
  readonly opticsSaturated: SaturationInput;
  readonly captureFailed: boolean;
  /** Machine-readable gate failures, e.g. TOO_DARK, BLURRY, NO_STAIN. */
  readonly gateFailures: readonly string[];
  readonly stainFraction: number;
  readonly brightness: number;
  readonly blurScore: number;
  readonly meanRedRatio: number;
  /** Blood-Signal Index: green-minus-red absorbance vs the pad's clean margin. */
  readonly bsiMean: number;
  /** Clipped-highlight fraction: specular pooling (free fluid) signal. */
  readonly specularFraction: number;
}

/** Fail-closed result for a capture that must be rejected as GREY, never guessed. */
function failedOptics(gate: string): OpticsResult {
  return {
    areaCm2: null,
    sigmaLogArea: null,
    fStratum: 'HIGH',
    opticsSaturated: false,
    captureFailed: true,
    gateFailures: [gate],
    stainFraction: 0,
    brightness: 0,
    blurScore: 0,
    meanRedRatio: 0,
    bsiMean: 0,
    specularFraction: 0,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isBloodPixel(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 35) return false;
  const saturation = max === 0 ? 0 : (max - min) / max;
  const redDominant = r > g + 18 && r > b + 18;
  const darkMaroon = r > g + 10 && r > b + 8 && max < 110;
  return (redDominant && saturation > 0.16 && max < 240) || darkMaroon;
}

export function analysePadPixels(frame: PixelFrame): OpticsResult {
  const { data, width, height } = frame;
  const pixelCount = width * height;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    !data ||
    data.length < pixelCount * 4
  ) {
    return failedOptics('EMPTY_FRAME');
  }

  // Plain-array frames can carry NaN / out-of-range channels (a
  // Uint8ClampedArray cannot). NaN brightness/blur comparisons are all
  // false, so without this check a corrupt frame slips past every gate
  // and invents an area. Reject it as GREY instead.
  for (let i = 0; i < pixelCount * 4; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    // Alpha must be (near-)opaque: a transparent frame's RGB channels are
    // not a photographed pad, yet a fully transparent red frame used to
    // pass every gate and invent a stain area.
    if (
      !(r >= 0 && r <= 255) ||
      !(g >= 0 && g <= 255) ||
      !(b >= 0 && b <= 255) ||
      !(a >= 250 && a <= 255)
    ) {
      return failedOptics('INVALID_PIXEL_DATA');
    }
  }

  // Clean-margin reference (TRIVENI BSI): median border colour of the pad's
  // own unstained margin. BSI = A_green - A_red = ln(R/Rclean) - ln(G/Gclean);
  // haemoglobin absorbs ~170x more green (542 nm) than red (660 nm).
  const borderRs: number[] = [];
  const borderGs: number[] = [];
  const border = Math.max(1, Math.min(4, Math.floor(width / 4)));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < border || y < border || x >= width - border || y >= height - border) {
        const i = (y * width + x) * 4;
        borderRs.push(data[i]);
        borderGs.push(data[i + 1]);
      }
    }
  }
  const medianOf = (values: number[]) => {
    if (values.length === 0) return 255;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const cleanR = Math.max(1, medianOf(borderRs));
  const cleanG = Math.max(1, medianOf(borderGs));

  let brightnessSum = 0;
  let stainPixels = 0;
  let darkPoolPixels = 0;
  let specularPixels = 0;
  let bsiSum = 0;
  let redRatioSum = 0;
  let gradientSum = 0;
  let gradientCount = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      brightnessSum += (r + g + b) / 3;
      if (r > 245 && g > 245 && b > 245) specularPixels++;

      const bsi = Math.log(Math.max(1, r) / cleanR) - Math.log(Math.max(1, g) / cleanG);
      if (isBloodPixel(r, g, b) || (bsi > 0.45 && r > g && r > 50)) {
        stainPixels++;
        bsiSum += bsi;
        redRatioSum += r / (g + b + 1);
        if (r < 95 && r > g + 12) darkPoolPixels++;
      }

      if (x + 1 < width) {
        const j = i + 4;
        gradientSum +=
          Math.abs(r - data[j]) + Math.abs(g - data[j + 1]) + Math.abs(b - data[j + 2]);
        gradientCount++;
      }
    }
  }

  const brightness = brightnessSum / pixelCount;
  const stainFraction = stainPixels / pixelCount;
  const darkPoolFraction = darkPoolPixels / pixelCount;
  const specularFraction = specularPixels / pixelCount;
  const bsiMean = stainPixels > 0 ? bsiSum / stainPixels : 0;
  const meanRedRatio = stainPixels > 0 ? redRatioSum / stainPixels : 0;
  const blurScore = gradientCount > 0 ? gradientSum / gradientCount : 0;

  const gateFailures: string[] = [];
  if (brightness < 45) gateFailures.push('TOO_DARK');
  if (brightness > 238) gateFailures.push('OVEREXPOSED');
  if (blurScore < 4) gateFailures.push('BLURRY');
  if (stainFraction < 0.004) gateFailures.push('NO_STAIN_FOUND');
  if (stainFraction > 0.94) gateFailures.push('FRAMING_FAILED');

  const captureFailed = gateFailures.length > 0;

  const fStratum: BloodFractionStratum =
    bsiMean >= 0.85 ? 'HIGH' : bsiMean >= 0.45 ? 'MID' : 'LOW';

  const opticsSaturated: SaturationInput =
    stainFraction >= 0.78 || darkPoolFraction >= 0.35 || specularFraction >= 0.35
      ? 'AMBIGUOUS'
      : false;

  let sigmaLogArea = 0.04;
  if (brightness < 90 || brightness > 215) sigmaLogArea += 0.03;
  if (blurScore < 12) sigmaLogArea += 0.03;
  if (stainFraction > 0.7) sigmaLogArea += 0.02;
  sigmaLogArea = clamp(sigmaLogArea, 0.03, 0.12);

  const areaCm2 = captureFailed
    ? null
    : clamp(Math.round(stainFraction * PAD_REFERENCE_AREA_CM2 * 10) / 10, 5, MAX_STAIN_AREA_CM2);

  return {
    areaCm2,
    sigmaLogArea: captureFailed ? null : sigmaLogArea,
    fStratum,
    opticsSaturated,
    captureFailed,
    gateFailures,
    stainFraction,
    brightness: Math.round(brightness),
    blurScore: Math.round(blurScore * 10) / 10,
    meanRedRatio: Math.round(meanRedRatio * 100) / 100,
    bsiMean: Math.round(bsiMean * 100) / 100,
    specularFraction: Math.round(specularFraction * 1000) / 1000,
  };
}

/**
 * Penetration class from underside/top stain areas (TRIVENI Stream 1).
 * PE-backed pads return null (UNKNOWN) — never zero penetration.
 */
export function penetrationClassFromAreas(
  topAreaCm2: number,
  undersideAreaCm2: number,
  peBacked: boolean,
): 'SHALLOW' | 'PARTIAL' | 'THROUGH' | null {
  if (
    peBacked ||
    !Number.isFinite(topAreaCm2) ||
    !Number.isFinite(undersideAreaCm2) ||
    topAreaCm2 <= 0 ||
    undersideAreaCm2 < 0
  ) {
    return null;
  }
  const ratio = undersideAreaCm2 / topAreaCm2;
  if (ratio < 0.15) return 'SHALLOW';
  if (ratio < 0.55) return 'PARTIAL';
  return 'THROUGH';
}

/** Draws an image source to a bounded canvas and analyses it. Browser-only. */
export function analysePadImageSource(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
): OpticsResult {
  // Degenerate source dimensions (e.g. an image that failed to decode,
  // naturalWidth 0) must fail closed, not throw inside canvas sizing.
  if (
    !source ||
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    return failedOptics('EMPTY_FRAME');
  }
  const maxSide = 640;
  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  // drawImage throws on a broken/undecoded source and getImageData throws
  // on a tainted canvas; both must fail closed as GREY, not crash capture.
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return failedOptics('CANVAS_UNAVAILABLE');
    }
    ctx.drawImage(source, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    return analysePadPixels({ data: imageData.data, width, height });
  } catch {
    return failedOptics('CANVAS_UNAVAILABLE');
  }
}

export function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not read that photo. Try again.'));
    img.src = dataUrl;
  });
}

/**
 * Builds a synthetic demo pad frame (white pad, red stain ellipse) so the
 * full optics -> engine pipeline can be demonstrated without a real pad.
 */
export function makeDemoPadFrame(stainFraction: number, seed = 7): PixelFrame {
  const width = 320;
  const height = 240;
  const data = new Uint8ClampedArray(width * height * 4);
  const cx = width / 2;
  const cy = height / 2;
  const target = clamp(Number.isFinite(stainFraction) ? stainFraction : 0.02, 0.02, 0.9);
  const rx = Math.sqrt((target * width * height) / Math.PI) * 1.35;
  const ry = Math.sqrt((target * width * height) / Math.PI) / 1.35;
  let rngState = Number.isFinite(seed) ? seed : 7;
  const rand = () => {
    rngState = (rngState * 1103515245 + 12345) % 2147483648;
    return rngState / 2147483648;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const noise = Math.round((rand() - 0.5) * 14);
      let r = 238 + noise;
      let g = 236 + noise;
      let b = 228 + noise;
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const d = dx * dx + dy * dy;
      if (d < 1) {
        const depth = 1 - d;
        r = Math.round(150 - depth * 70 + noise);
        g = Math.round(45 - depth * 25 + noise);
        b = Math.round(50 - depth * 22 + noise);
      } else if (d < 1.25) {
        r = Math.round(215 + noise);
        g = Math.round(150 + noise);
        b = Math.round(150 + noise);
      }
      data[i] = clamp(r, 0, 255);
      data[i + 1] = clamp(g, 0, 255);
      data[i + 2] = clamp(b, 0, 255);
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

export function demoFrameToDataUrl(frame: PixelFrame): string {
  // createImageData throws on zero/fractional dimensions and .set throws
  // on a short buffer; a degenerate frame yields no image, not a crash.
  if (
    !frame ||
    !Number.isInteger(frame.width) ||
    !Number.isInteger(frame.height) ||
    frame.width <= 0 ||
    frame.height <= 0 ||
    !frame.data ||
    frame.data.length < frame.width * frame.height * 4
  ) {
    return '';
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = frame.width;
    canvas.height = frame.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const imageData = ctx.createImageData(frame.width, frame.height);
    imageData.data.set(frame.data as Uint8ClampedArray);
    ctx.putImageData(imageData, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}
