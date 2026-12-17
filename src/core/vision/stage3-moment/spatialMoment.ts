/**
 * Stage 3 — 1st-Order Spatial Moment Angle Extraction
 * Computes subpixel-accurate intensity centroid vector (Cx, Cy) within r = 0.72 * R_cell
 * using continuous achromatic beacon weighting (eliminating threshold step artifacts
 * and subpixel grid origin bias), then quantizes into 3-bit AngleBits (0..7).
 */

import { vectorToAngleBits } from '../../physical/symbolModulator';
import {
  MOMENT_MIN_MAGNITUDE,
  SAMPLE_RADIUS_RATIO,
} from '../../spec/constants';
import type {
  CellMomentResult,
  CellSamplePoint,
  FrameBuffer,
  StageResult,
} from '../../spec/types';
import type { MomentOutput, MomentStage } from '../types';

/** Dark matrix background floor (#050609 => lum ~6, minCh = 5) subtracted before moment */
const MOMENT_DARK_FLOOR = 10;

export function extractCellMoment(
  frame: FrameBuffer,
  cx: number,
  cy: number,
  cellRadius: number,
  glareOffset: number,
  cellIndex: number,
  shakeOffset: { x: number; y: number } = { x: 0, y: 0 }
): CellMomentResult {
  const { width, height, data } = frame;
  const radius = Math.max(2, cellRadius * SAMPLE_RADIUS_RATIO);
  const rSq = radius * radius;

  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(width - 1, Math.ceil(cx + radius));
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(height - 1, Math.ceil(cy + radius));

  const floorOffset = glareOffset + MOMENT_DARK_FLOOR;

  let sumWeight = 0;
  let sumX = 0;
  let sumY = 0;

  for (let py = minY; py <= maxY; py++) {
    const relY = py - cy;
    for (let px = minX; px <= maxX; px++) {
      const relX = px - cx;
      const distSq = relX * relX + relY * relY;
      if (distSq > rSq) continue;

      const idx = (py * width + px) * 4;
      const r = Math.max(0, data[idx] - floorOffset);
      const g = Math.max(0, data[idx + 1] - floorOffset);
      const b = Math.max(0, data[idx + 2] - floorOffset);

      if (r === 0 && g === 0 && b === 0) continue;

      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      // Continuous achromatic highlight response: strongly emphasizes the #FFFFFF head beacon
      // over bright chromatic bodies (e.g. Yellow #FFEA00 where min(R,G,B)=0) with zero step discontinuity.
      const whiteness = Math.min(r, g, b);
      const weight = lum * 0.35 + whiteness * 2.5;

      sumWeight += weight;
      sumX += relX * weight;
      sumY += relY * weight;
    }
  }

  const centroidX = sumWeight > 0 ? sumX / sumWeight - shakeOffset.x : 0;
  const centroidY = sumWeight > 0 ? sumY / sumWeight - shakeOffset.y : 0;
  const magnitude = Math.hypot(centroidX, centroidY);
  const angleBits = vectorToAngleBits(centroidX, centroidY);
  const confidence =
    magnitude < MOMENT_MIN_MAGNITUDE
      ? 0
      : Math.min(1, magnitude / Math.max(1, cellRadius * 0.14));

  return {
    cellIndex,
    angleBits,
    centroidX,
    centroidY,
    magnitude,
    confidence,
  };
}

export const spatialMomentStage: MomentStage = {
  id: 'spatial-moment-1st',
  label: '[v1.0 Standard] 1st-Order Spatial Moment (Intensity Centroid)',

  run(
    frame: FrameBuffer,
    samplePoints: readonly CellSamplePoint[],
    effectiveCellRadius: number,
    glareOffset: number
  ): StageResult<MomentOutput> {
    const t0 = performance.now();
    const moments = new Map<number, CellMomentResult>();
    let lowConfidenceCount = 0;
    let magSum = 0;
    let dataCellCount = 0;

    for (const sp of samplePoints) {
      if (
        sp.cell.role === 'bullseye' ||
        sp.cell.role === 'anchor' ||
        sp.cell.role === 'timing'
      ) {
        continue;
      }

      if (!sp.inBounds) {
        moments.set(sp.cell.index, {
          cellIndex: sp.cell.index,
          angleBits: 0,
          centroidX: 0,
          centroidY: 0,
          magnitude: 0,
          confidence: 0,
        });
        lowConfidenceCount++;
        dataCellCount++;
        continue;
      }

      const res = extractCellMoment(
        frame,
        sp.u,
        sp.v,
        effectiveCellRadius,
        glareOffset,
        sp.cell.index
      );
      moments.set(sp.cell.index, res);
      if (res.confidence === 0) lowConfidenceCount++;
      magSum += res.magnitude;
      dataCellCount++;
    }

    const meanMagnitude = dataCellCount > 0 ? magSum / dataCellCount : 0;
    const allZero = dataCellCount > 0 && lowConfidenceCount === dataCellCount;

    return {
      ok: !allZero,
      data: {
        moments,
        lowConfidenceCount,
        meanMagnitude,
      },
      fallbackUsed: lowConfidenceCount > 0,
      fallbackReason:
        lowConfidenceCount > 0
          ? `${lowConfidenceCount} cells below moment magnitude threshold`
          : undefined,
      metrics: {
        durationMs: performance.now() - t0,
        details: {
          cellsProcessed: dataCellCount,
          lowConfidenceCount,
          meanMagnitude: Number(meanMagnitude.toFixed(3)),
        },
      },
    };
  },
};
