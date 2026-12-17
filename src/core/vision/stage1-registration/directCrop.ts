/**
 * Stage 1 [Baseline] — Direct Center-Square Crop & Bullseye Subpixel Shake Compensation
 * Maps canonical hex grid onto the centered square crop and measures the rotational-symmetric
 * bullseye centroid offset (V_shake) to cancel global translational camera/channel shake.
 */

import type {
  CellSamplePoint,
  FrameBuffer,
  HexCell,
  Point2D,
  StageResult,
} from '../../spec/types';
import type {
  RegistrationContext,
  RegistrationOutput,
  RegistrationStage,
} from '../types';

function estimateBullseyeTranslation(
  frame: FrameBuffer,
  expectedCenter: Point2D,
  effectiveCellRadius: number
): Point2D {
  const { width, height, data } = frame;
  // Bullseye outer white ring is 0.68 R_cell; nearest Ring 1 glyph edge is > 0.91 R_cell.
  // A 0.85 R_cell window captures the entire bullseye even under shake while excluding Ring 1.
  const winR = Math.max(3, effectiveCellRadius * 0.85);
  const winRSq = winR * winR;

  const minX = Math.max(0, Math.floor(expectedCenter.x - winR));
  const maxX = Math.min(width - 1, Math.ceil(expectedCenter.x + winR));
  const minY = Math.max(0, Math.floor(expectedCenter.y - winR));
  const maxY = Math.min(height - 1, Math.ceil(expectedCenter.y + winR));

  let sumW = 0;
  let sumDx = 0;
  let sumDy = 0;

  for (let py = minY; py <= maxY; py++) {
    const dy = py - expectedCenter.y;
    for (let px = minX; px <= maxX; px++) {
      const dx = px - expectedCenter.x;
      if (dx * dx + dy * dy > winRSq) continue;

      const idx = (py * width + px) * 4;
      const lum =
        0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      // Emphasize bright white ring & cyan core of bullseye above dark background/glare
      if (lum < 90) continue;
      const w = lum - 80;
      sumW += w;
      sumDx += dx * w;
      sumDy += dy * w;
    }
  }

  if (sumW < 500) {
    return { x: 0, y: 0 };
  }

  const maxShift = effectiveCellRadius * 0.3;
  const rawDx = sumDx / sumW;
  const rawDy = sumDy / sumW;
  return {
    x: Math.max(-maxShift, Math.min(maxShift, rawDx)),
    y: Math.max(-maxShift, Math.min(maxShift, rawDy)),
  };
}

export const directCropRegistration: RegistrationStage = {
  id: 'direct-crop',
  label: '[Baseline] Direct Center Crop + Bullseye Shake Lock',

  run(
    frame: FrameBuffer,
    cells: readonly HexCell[],
    ctx: RegistrationContext
  ): StageResult<RegistrationOutput> {
    const t0 = performance.now();
    const minDim = Math.min(frame.width, frame.height);
    if (minDim <= 0) {
      return {
        ok: false,
        data: {
          samplePoints: [],
          scaleFactor: 1,
          detectedAnchors: [],
          inlierCount: 0,
          homographyMatrix: null,
        },
        fallbackUsed: true,
        fallbackReason: 'Empty frame dimensions',
        metrics: { durationMs: performance.now() - t0 },
      };
    }

    const cropOffsetX = (frame.width - minDim) / 2;
    const cropOffsetY = (frame.height - minDim) / 2;
    const scaleFactor = minDim / ctx.canonicalSize;

    const expectedCenter = {
      x: cropOffsetX + ctx.center.x * scaleFactor,
      y: cropOffsetY + ctx.center.y * scaleFactor,
    };
    const shake = estimateBullseyeTranslation(
      frame,
      expectedCenter,
      ctx.cellRadius * scaleFactor
    );

    const samplePoints: CellSamplePoint[] = cells.map((cell) => {
      const u = cropOffsetX + cell.x * scaleFactor + shake.x;
      const v = cropOffsetY + cell.y * scaleFactor + shake.y;
      const inBounds = u >= 0 && u < frame.width && v >= 0 && v < frame.height;
      return { cell, u, v, inBounds };
    });

    return {
      ok: true,
      data: {
        samplePoints,
        scaleFactor,
        detectedAnchors: [],
        inlierCount: cells.length,
        homographyMatrix: null,
      },
      fallbackUsed: false,
      metrics: {
        durationMs: performance.now() - t0,
        details: {
          scaleFactor,
          cellCount: samplePoints.length,
          shakeX: Number(shake.x.toFixed(2)),
          shakeY: Number(shake.y.toFixed(2)),
        },
      },
    };
  },
};
