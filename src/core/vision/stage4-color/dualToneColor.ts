/**
 * Stage 4 — Photometric & Dual-Tone Color Recovery
 * Samples Outer laterally (±90° perpendicular at 0.34 * R_cell, axial -0.04 * R_cell)
 * and Inner at tail core center (-0.234 * R_cell) using subpixel bilinear interpolation,
 * then matches nearest PALETTE_8 color by Euclidean RGB distance.
 */

import { angleBitsToRadians } from '../../physical/symbolModulator';
import {
  COLOR_DIST_SQ_THRESHOLD,
  INNER_SAMPLE_OFFSET_RATIO,
  OUTER_AXIAL_OFFSET_RATIO,
  OUTER_LATERAL_OFFSET_RATIO,
  PALETTE_8,
} from '../../spec/constants';
import type {
  CellColorResult,
  FrameBuffer,
  StageResult,
} from '../../spec/types';
import type { ColorOutput, ColorStage } from '../types';
import {
  applyColorCalibration,
  estimateAnchorColorModel,
  type ColorCalibrationModel,
} from './barycentricCcm';
import { estimateBlackLevelOffset } from './blackLevel';

export function matchNearestPaletteColor(
  r: number,
  g: number,
  b: number,
  glareOffset: number
): { index: number; distSq: number } {
  const cr = Math.max(0, Math.min(255, r - glareOffset));
  const cg = Math.max(0, Math.min(255, g - glareOffset));
  const cb = Math.max(0, Math.min(255, b - glareOffset));

  let bestIdx = 0;
  let minDist = Infinity;

  for (let i = 0; i < PALETTE_8.length; i++) {
    const [pr, pg, pb] = PALETTE_8[i].rgb;
    const d = (cr - pr) ** 2 + (cg - pg) ** 2 + (cb - pb) ** 2;
    if (d < minDist) {
      minDist = d;
      bestIdx = i;
    }
  }

  return { index: bestIdx, distSq: minDist };
}

export function samplePixelBilinear(
  frame: FrameBuffer,
  x: number,
  y: number
): [number, number, number] {
  const { width, height, data } = frame;
  const cx = Math.max(0, Math.min(width - 1, x));
  const cy = Math.max(0, Math.min(height - 1, y));

  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = cx - x0;
  const ty = cy - y0;

  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  return [
    data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11,
    data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11,
    data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11,
  ];
}

export function createColorStage(useCcm: boolean): ColorStage {
  return {
    id: useCcm ? 'dual-tone-ccm' : 'dual-tone-basic',
    label: useCcm
      ? '[v1.0 / Draft] Black-Level + Anchor CCM + Dual-Tone Color'
      : '[Baseline] Black-Level + Dual-Tone Color',

    run(
      frame,
      samplePoints,
      momentOutput,
      effectiveCellRadius,
      centerPoint
    ): StageResult<ColorOutput> {
      const t0 = performance.now();
      const glareOffset = estimateBlackLevelOffset(
        frame,
        centerPoint,
        effectiveCellRadius
      );

      let ccmModel: ColorCalibrationModel | null = null;
      if (useCcm) {
        ccmModel = estimateAnchorColorModel(frame, samplePoints, glareOffset);
      }

      const colors = new Map<number, CellColorResult>();
      let lowConfidenceCount = 0;

      for (const sp of samplePoints) {
        const mom = momentOutput.moments.get(sp.cell.index);
        if (!mom) continue;

        if (!sp.inBounds) {
          colors.set(sp.cell.index, {
            cellIndex: sp.cell.index,
            outerBits: 0,
            innerBits: 0,
            outerDistSq: Infinity,
            innerDistSq: Infinity,
            confidence: 0,
            lowConfidence: true,
          });
          lowConfidenceCount++;
          continue;
        }

        const rad = angleBitsToRadians(mom.angleBits);
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);

        // Sample Outer body color at lateral flanks (±90° at 0.34R, axial -0.04R)
        // completely clear of both the +0.42r white head beacon and -0.30r tail core dot
        const ax = effectiveCellRadius * OUTER_AXIAL_OFFSET_RATIO;
        const lat = effectiveCellRadius * OUTER_LATERAL_OFFSET_RATIO;
        const baseX = sp.u + cos * ax;
        const baseY = sp.v + sin * ax;

        const outerA = samplePixelBilinear(frame, baseX - sin * lat, baseY + cos * lat);
        const outerB = samplePixelBilinear(frame, baseX + sin * lat, baseY - cos * lat);
        const rawOuter: [number, number, number] = [
          (outerA[0] + outerB[0]) * 0.5,
          (outerA[1] + outerB[1]) * 0.5,
          (outerA[2] + outerB[2]) * 0.5,
        ];

        const innerX = sp.u + cos * (effectiveCellRadius * INNER_SAMPLE_OFFSET_RATIO);
        const innerY = sp.v + sin * (effectiveCellRadius * INNER_SAMPLE_OFFSET_RATIO);
        const rawInner = samplePixelBilinear(frame, innerX, innerY);

        const outerMatch = ccmModel
          ? matchNearestPaletteColor(
              ...applyColorCalibration(rawOuter, ccmModel),
              0
            )
          : matchNearestPaletteColor(rawOuter[0], rawOuter[1], rawOuter[2], glareOffset);

        const innerMatch = ccmModel
          ? matchNearestPaletteColor(
              ...applyColorCalibration(rawInner, ccmModel),
              0
            )
          : matchNearestPaletteColor(rawInner[0], rawInner[1], rawInner[2], glareOffset);

        const maxDist = Math.max(outerMatch.distSq, innerMatch.distSq);
        const lowConf = maxDist > COLOR_DIST_SQ_THRESHOLD;
        if (lowConf) lowConfidenceCount++;

        const confidence = Math.max(
          0.05,
          1 - Math.min(1, maxDist / (COLOR_DIST_SQ_THRESHOLD * 2))
        );

        colors.set(sp.cell.index, {
          cellIndex: sp.cell.index,
          outerBits: outerMatch.index,
          innerBits: innerMatch.index,
          outerDistSq: outerMatch.distSq,
          innerDistSq: innerMatch.distSq,
          confidence,
          lowConfidence: lowConf,
        });
      }

      return {
        ok: true,
        data: {
          colors,
          glareOffset,
          lowConfidenceCount,
          ccmApplied: ccmModel !== null,
        },
        fallbackUsed: lowConfidenceCount > 0,
        fallbackReason:
          lowConfidenceCount > 0
            ? `${lowConfidenceCount} cells exceeded color distance threshold`
            : undefined,
        metrics: {
          durationMs: performance.now() - t0,
          details: {
            glareOffset: Number(glareOffset.toFixed(2)),
            ccmApplied: ccmModel !== null,
            lowConfidenceCount,
          },
        },
      };
    },
  };
}

export const dualToneBasicStage = createColorStage(false);
export const dualToneCcmStage = createColorStage(true);
