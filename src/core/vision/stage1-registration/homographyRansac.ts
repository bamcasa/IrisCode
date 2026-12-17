/**
 * Stage 1 [Draft] — Anchor-based Homography & Inverse Projection
 * Detects bullseye + 6 outer color anchors (with 12 o'clock double-ring master anchor),
 * estimates 3x3 homography via 7-point RANSAC / DLT, and back-projects canonical grid.
 * Falls back cleanly to drop (if <4 anchors) or directCrop if disabled.
 */

import { PALETTE_8 } from '../../spec/constants';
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
import { directCropRegistration } from './directCrop';

function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, idx) => [...row, b[idx]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxVal = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(M[row][col]);
      if (v > maxVal) {
        maxVal = v;
        pivot = row;
      }
    }
    if (maxVal < 1e-9) return null;
    if (pivot !== col) {
      [M[col], M[pivot]] = [M[pivot], M[col]];
    }

    const div = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= div;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      for (let j = col; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Compute 3x3 homography H mapping canonical (x, y) -> observed (u, v) from >= 4 point pairs.
 */
export function computeHomographyDLT(
  srcPts: readonly Point2D[],
  dstPts: readonly Point2D[]
): number[] | null {
  if (srcPts.length < 4 || srcPts.length !== dstPts.length) return null;

  // Normal equations A^T A h = A^T b for 8 unknowns (h8 = 1)
  const ata = Array.from({ length: 8 }, () => new Array<number>(8).fill(0));
  const atb = new Array<number>(8).fill(0);

  for (let i = 0; i < srcPts.length; i++) {
    const { x, y } = srcPts[i];
    const { x: u, y: v } = dstPts[i];

    const r1 = [x, y, 1, 0, 0, 0, -u * x, -u * y];
    const r2 = [0, 0, 0, x, y, 1, -v * x, -v * y];

    for (let r = 0; r < 8; r++) {
      atb[r] += r1[r] * u + r2[r] * v;
      for (let c = 0; c < 8; c++) {
        ata[r][c] += r1[r] * r1[c] + r2[r] * r2[c];
      }
    }
  }

  const h = solveLinearSystem(ata, atb);
  if (!h) return null;
  return [...h, 1];
}

export function applyHomography(H: readonly number[], p: Point2D): Point2D {
  const denom = H[6] * p.x + H[7] * p.y + H[8];
  if (Math.abs(denom) < 1e-9) return { x: p.x, y: p.y };
  return {
    x: (H[0] * p.x + H[1] * p.y + H[2]) / denom,
    y: (H[3] * p.x + H[4] * p.y + H[5]) / denom,
  };
}

function searchPeakNearPoint(
  frame: FrameBuffer,
  cx: number,
  cy: number,
  searchRadius: number,
  cellRadiusPx: number,
  targetRgb: readonly [number, number, number]
): { point: Point2D; distSq: number } {
  const { width, height, data } = frame;
  const rInt = Math.max(2, Math.round(searchRadius));
  let bestDist = Infinity;
  let peakX = cx;
  let peakY = cy;

  const minY = Math.max(0, Math.floor(cy - rInt));
  const maxY = Math.min(height - 1, Math.ceil(cy + rInt));
  const minX = Math.max(0, Math.floor(cx - rInt));
  const maxX = Math.min(width - 1, Math.ceil(cx + rInt));

  // Pass 1: locate best matching pixel closest to expected (cx, cy)
  let bestScore = Infinity;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const idx = (y * width + x) * 4;
      const dr = data[idx] - targetRgb[0];
      const dg = data[idx + 1] - targetRgb[1];
      const db = data[idx + 2] - targetRgb[2];
      const d = dr * dr + dg * dg + db * db;
      const spatialPenalty = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      const score = d + spatialPenalty * 2;
      if (d < bestDist) bestDist = d;
      if (score < bestScore) {
        bestScore = score;
        peakX = x;
        peakY = y;
      }
    }
  }

  // Pass 2: iteratively refine centroid around peak within disc radius
  const localR = Math.max(2, Math.round(cellRadiusPx * 1.15));
  let curX = peakX;
  let curY = peakY;
  const tol = bestDist + 2500;

  for (let iter = 0; iter < 2; iter++) {
    const lMinY = Math.max(0, Math.floor(curY - localR));
    const lMaxY = Math.min(height - 1, Math.ceil(curY + localR));
    const lMinX = Math.max(0, Math.floor(curX - localR));
    const lMaxX = Math.min(width - 1, Math.ceil(curX + localR));

    let sumX = 0;
    let sumY = 0;
    let count = 0;
    for (let y = lMinY; y <= lMaxY; y++) {
      for (let x = lMinX; x <= lMaxX; x++) {
        const idx = (y * width + x) * 4;
        const dr = data[idx] - targetRgb[0];
        const dg = data[idx + 1] - targetRgb[1];
        const db = data[idx + 2] - targetRgb[2];
        const d = dr * dr + dg * dg + db * db;
        if (d <= tol) {
          sumX += x;
          sumY += y;
          count++;
        }
      }
    }
    if (count > 0) {
      curX = sumX / count;
      curY = sumY / count;
    }
  }

  return { point: { x: curX, y: curY }, distSq: bestDist };
}

export function createHomographyRansacRegistration(options?: {
  fallbackToDirectCrop?: boolean;
  maxAnchorColorDistSq?: number;
}): RegistrationStage {
  const fallbackToDirectCrop = options?.fallbackToDirectCrop ?? false;
  const maxDistSq = options?.maxAnchorColorDistSq ?? 35000;

  return {
    id: 'homography-ransac',
    label: '[Draft] Bullseye + 6-Anchor Homography RANSAC',

    run(
      frame: FrameBuffer,
      cells: readonly HexCell[],
      ctx: RegistrationContext
    ): StageResult<RegistrationOutput> {
      const t0 = performance.now();
      const baseRes = directCropRegistration.run(frame, cells, ctx);
      if (!baseRes.ok) return baseRes;

      const scale = baseRes.data.scaleFactor;
      const cropOffsetX = (frame.width - Math.min(frame.width, frame.height)) / 2;
      const cropOffsetY = (frame.height - Math.min(frame.width, frame.height)) / 2;
      const cellPx = ctx.cellRadius * scale;
      const searchR = cellPx * 1.4;

      const srcPts: Point2D[] = [];
      const dstPts: Point2D[] = [];

      // 1. Bullseye center (cyan core [0, 240, 255])
      const bullseye = cells.find((c) => c.role === 'bullseye');
      if (bullseye) {
        const expectedU = cropOffsetX + bullseye.x * scale;
        const expectedV = cropOffsetY + bullseye.y * scale;
        const found = searchPeakNearPoint(
          frame,
          expectedU,
          expectedV,
          searchR,
          cellPx * 0.45,
          PALETTE_8[3].rgb
        );
        if (found.distSq < maxDistSq) {
          srcPts.push({ x: bullseye.x, y: bullseye.y });
          dstPts.push(found.point);
        }
      }

      // 2. 6 corner anchors
      const anchors = cells.filter((c) => c.role === 'anchor');
      for (const anchor of anchors) {
        const expectedU = cropOffsetX + anchor.x * scale;
        const expectedV = cropOffsetY + anchor.y * scale;
        const targetRgb = PALETTE_8[anchor.cornerIndex % 6].rgb;
        const found = searchPeakNearPoint(
          frame,
          expectedU,
          expectedV,
          searchR,
          cellPx,
          targetRgb
        );
        if (found.distSq < maxDistSq) {
          srcPts.push({ x: anchor.x, y: anchor.y });
          dstPts.push(found.point);
        }
      }

      // Fallback when fewer than 4 valid anchors
      if (srcPts.length < 4) {
        if (fallbackToDirectCrop) {
          return {
            ...baseRes,
            fallbackUsed: true,
            fallbackReason: `Insufficient anchors (${srcPts.length} < 4), fell back to direct-crop`,
          };
        }
        return {
          ok: false,
          data: {
            samplePoints: [],
            scaleFactor: scale,
            detectedAnchors: dstPts,
            inlierCount: srcPts.length,
            homographyMatrix: null,
          },
          fallbackUsed: true,
          fallbackReason: `Dropped frame: fewer than 4 valid anchor points (${srcPts.length})`,
          metrics: { durationMs: performance.now() - t0 },
        };
      }

      // Simple RANSAC over 4-point subsets if >4 points, else direct DLT
      let bestH = computeHomographyDLT(srcPts, dstPts);
      let bestInliers = srcPts.length;
      const inlierThresh = Math.max(3, ctx.cellRadius * scale * 0.45);

      if (srcPts.length > 4) {
        const subsetIdx: number[] = [];
        for (let i = 0; i < srcPts.length; i++) subsetIdx.push(i);
        // Evaluate leave-one-out subsets + full set to reject single outlier
        const candidates: number[][] = [subsetIdx];
        for (let drop = 0; drop < srcPts.length; drop++) {
          candidates.push(subsetIdx.filter((idx) => idx !== drop));
        }

        let bestErr = Infinity;
        for (const cand of candidates) {
          const sSub = cand.map((i) => srcPts[i]);
          const dSub = cand.map((i) => dstPts[i]);
          const H = computeHomographyDLT(sSub, dSub);
          if (!H) continue;

          let inliers = 0;
          let errSum = 0;
          for (let i = 0; i < srcPts.length; i++) {
            const proj = applyHomography(H, srcPts[i]);
            const dist = Math.hypot(proj.x - dstPts[i].x, proj.y - dstPts[i].y);
            if (dist <= inlierThresh) {
              inliers++;
              errSum += dist;
            }
          }
          if (
            inliers > bestInliers ||
            (inliers === bestInliers && errSum < bestErr)
          ) {
            bestInliers = inliers;
            bestErr = errSum;
            bestH = H;
          }
        }
      }

      if (!bestH || bestInliers < 4) {
        return {
          ok: false,
          data: {
            samplePoints: [],
            scaleFactor: scale,
            detectedAnchors: dstPts,
            inlierCount: bestInliers,
            homographyMatrix: null,
          },
          fallbackUsed: true,
          fallbackReason: `Homography failed (${bestInliers} inliers)`,
          metrics: { durationMs: performance.now() - t0 },
        };
      }

      const samplePoints: CellSamplePoint[] = cells.map((cell) => {
        const mapped = applyHomography(bestH!, { x: cell.x, y: cell.y });
        const inBounds =
          mapped.x >= 0 &&
          mapped.x < frame.width &&
          mapped.y >= 0 &&
          mapped.y < frame.height;
        return { cell, u: mapped.x, v: mapped.y, inBounds };
      });

      return {
        ok: true,
        data: {
          samplePoints,
          scaleFactor: scale,
          detectedAnchors: dstPts,
          inlierCount: bestInliers,
          homographyMatrix: bestH,
        },
        fallbackUsed: false,
        metrics: {
          durationMs: performance.now() - t0,
          details: { inliers: bestInliers, totalPoints: srcPts.length },
        },
      };
    },
  };
}
