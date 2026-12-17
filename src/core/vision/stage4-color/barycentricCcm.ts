/**
 * Stage 4 [v1.0 / Draft] — Anchor-based Color Correction Matrix (CCM)
 * Estimates per-channel affine gains & black offsets from the 6 corner anchors (PALETTE_8[0..5])
 * to compensate uneven lighting, display brightness scaling, and color cast.
 */

import { PALETTE_8 } from '../../spec/constants';
import type { CellSamplePoint, FrameBuffer } from '../../spec/types';

export interface ColorCalibrationModel {
  readonly gain: readonly [number, number, number];
  readonly offset: readonly [number, number, number];
  readonly anchorCount: number;
}

export function sampleRgb3x3(
  frame: FrameBuffer,
  u: number,
  v: number
): [number, number, number] {
  const { width, height, data } = frame;
  const cx = Math.max(0, Math.min(width - 1, Math.round(u)));
  const cy = Math.max(0, Math.min(height - 1, Math.round(v)));
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const px = cx + dx;
      const py = cy + dy;
      if (px < 0 || px >= width || py < 0 || py >= height) continue;
      const idx = (py * width + px) * 4;
      r += data[idx];
      g += data[idx + 1];
      b += data[idx + 2];
      n++;
    }
  }

  return n > 0 ? [r / n, g / n, b / n] : [0, 0, 0];
}

export function estimateAnchorColorModel(
  frame: FrameBuffer,
  samplePoints: readonly CellSamplePoint[],
  glareOffset: number
): ColorCalibrationModel | null {
  const anchors = samplePoints.filter(
    (sp) => sp.cell.role === 'anchor' && sp.inBounds && sp.cell.cornerIndex >= 0
  );
  if (anchors.length < 3) return null;

  const ratiosR: number[] = [];
  const ratiosG: number[] = [];
  const ratiosB: number[] = [];
  let validAnchorCount = 0;

  for (const sp of anchors) {
    const obs = sampleRgb3x3(frame, sp.u, sp.v);
    const maxCh = Math.max(obs[0], obs[1], obs[2]);
    // Skip unlit / occluded anchors (e.g. blank frame)
    if (maxCh < glareOffset + 35) continue;

    validAnchorCount++;
    const ref = PALETTE_8[sp.cell.cornerIndex % 6].rgb;
    const rObs = Math.max(1, obs[0] - glareOffset);
    const gObs = Math.max(1, obs[1] - glareOffset);
    const bObs = Math.max(1, obs[2] - glareOffset);

    if (ref[0] >= 180 && rObs >= 40) ratiosR.push(ref[0] / rObs);
    if (ref[1] >= 180 && gObs >= 40) ratiosG.push(ref[1] / gObs);
    if (ref[2] >= 180 && bObs >= 40) ratiosB.push(ref[2] / bObs);
  }

  if (validAnchorCount < 3) return null;

  const avgGain = (arr: number[]) =>
    arr.length > 0
      ? Math.max(0.6, Math.min(2.0, arr.reduce((a, b) => a + b, 0) / arr.length))
      : 1.0;

  return {
    gain: [avgGain(ratiosR), avgGain(ratiosG), avgGain(ratiosB)],
    offset: [glareOffset, glareOffset, glareOffset],
    anchorCount: validAnchorCount,
  };
}

export function applyColorCalibration(
  rgb: readonly [number, number, number],
  model: ColorCalibrationModel
): [number, number, number] {
  const r = Math.max(0, Math.min(255, (rgb[0] - model.offset[0]) * model.gain[0]));
  const g = Math.max(0, Math.min(255, (rgb[1] - model.offset[1]) * model.gain[1]));
  const b = Math.max(0, Math.min(255, (rgb[2] - model.offset[2]) * model.gain[2]));
  return [r, g, b];
}
