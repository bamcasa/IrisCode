/**
 * Stage 4 Helper — Black Level (Veiling Glare Offset) Estimation
 * Samples pure dark background regions outside the hexagonal grid (4 corners & outer margins)
 * using the lower-quartile RGB intensity so glyphs and the bullseye never pollute the estimate.
 */

import type { FrameBuffer, Point2D } from '../../spec/types';

/** Baseline mean RGB of DARK_MATRIX_BG (#050609 => (5 + 6 + 9)/3 = 6.67) */
const DARK_BG_BASELINE = 7.0;

function samplePatchMeanRgb(
  frame: FrameBuffer,
  cx: number,
  cy: number
): number | null {
  const { width, height, data } = frame;
  const rx = Math.round(cx);
  const ry = Math.round(cy);
  if (rx < 1 || rx >= width - 1 || ry < 1 || ry >= height - 1) return null;

  let sum = 0;
  let count = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const idx = ((ry + dy) * width + (rx + dx)) * 4;
      sum += (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
      count++;
    }
  }
  return count > 0 ? sum / count : null;
}

export function estimateBlackLevelOffset(
  frame: FrameBuffer,
  _center?: Point2D,
  _cellRadius?: number
): number {
  const { width, height } = frame;
  if (width < 8 || height < 8) return 0;

  // 8 outer background probe points safely outside the hexagon guide border
  const mx = Math.max(3, Math.round(width * 0.045));
  const my = Math.max(3, Math.round(height * 0.045));
  const qx = Math.max(3, Math.round(width * 0.12));
  const qy = Math.max(3, Math.round(height * 0.12));

  const probes: readonly Point2D[] = [
    { x: mx, y: my },
    { x: width - 1 - mx, y: my },
    { x: mx, y: height - 1 - my },
    { x: width - 1 - mx, y: height - 1 - my },
    { x: qx, y: my },
    { x: width - 1 - qx, y: my },
    { x: mx, y: qy },
    { x: width - 1 - mx, y: height - 1 - qy },
  ];

  const samples: number[] = [];
  for (const pt of probes) {
    const val = samplePatchMeanRgb(frame, pt.x, pt.y);
    if (val !== null) samples.push(val);
  }

  if (samples.length === 0) return 0;
  samples.sort((a, b) => a - b);

  // Use median of outer dark-margin probes: 0 under clean background, accurate center average under linear glare gradient
  const mid = Math.floor(samples.length / 2);
  const darkFloor =
    samples.length % 2 === 0
      ? (samples[mid - 1] + samples[mid]) * 0.5
      : samples[mid];

  const excess = Math.max(0, darkFloor - DARK_BG_BASELINE);
  return Math.min(60, excess * 0.9);
}
