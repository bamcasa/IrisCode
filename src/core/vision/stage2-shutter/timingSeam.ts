/**
 * Stage 2 [Draft] — Rolling Shutter Seam Detection & Temporal Stitching
 * Inspects outer timing dots ((q + r + tick) & 1) along Y to detect phase inversion seam.
 */

import type { CellSamplePoint, FrameBuffer, StageResult } from '../../spec/types';
import type { ShutterOutput, ShutterStage } from '../types';

function sampleLuminanceAt(frame: FrameBuffer, u: number, v: number): number {
  const x = Math.max(0, Math.min(frame.width - 1, Math.round(u)));
  const y = Math.max(0, Math.min(frame.height - 1, Math.round(v)));
  const idx = (y * frame.width + x) * 4;
  return (
    0.299 * frame.data[idx] +
    0.587 * frame.data[idx + 1] +
    0.114 * frame.data[idx + 2]
  );
}

/**
 * Determine whether a timing cell sequence shows an internal phase inversion seam
 * by sorting timing dots top-to-bottom and checking parity consistency against tick or tick+1.
 */
function detectPhaseSeam(
  frame: FrameBuffer,
  samplePoints: readonly CellSamplePoint[],
  frameTick?: number
): {
  seamDetected: boolean;
  seamY: number | null;
  mismatchCount: number;
} {
  const timingSamples = samplePoints
    .filter((sp) => sp.cell.role === 'timing' && sp.inBounds)
    .map((sp) => {
      const lum = sampleLuminanceAt(frame, sp.u, sp.v);
      const observedOn = lum >= 115;
      const parityBit = (sp.cell.q + sp.cell.r) & 1;
      return { y: sp.v, observedOn, parityBit };
    })
    .sort((a, b) => a.y - b.y);

  if (timingSamples.length < 6) {
    return { seamDetected: false, seamY: null, mismatchCount: 0 };
  }

  // Evaluate both tick parity hypotheses (even tick vs odd tick)
  const checkTick = (tickParity: number) => {
    const matches = timingSamples.map((s) => {
      const expectedOn = ((s.parityBit + tickParity) & 1) === 0;
      return s.observedOn === expectedOn;
    });
    const mismatches = matches.filter((m) => !m).length;
    return { matches, mismatches };
  };

  let matches: boolean[];
  let mismatchCount: number;

  if (typeof frameTick === 'number') {
    const res = checkTick(frameTick & 1);
    matches = res.matches;
    mismatchCount = res.mismatches;
  } else {
    const evenRes = checkTick(0);
    const oddRes = checkTick(1);
    if (evenRes.mismatches <= oddRes.mismatches) {
      matches = evenRes.matches;
      mismatchCount = evenRes.mismatches;
    } else {
      matches = oddRes.matches;
      mismatchCount = oddRes.mismatches;
    }
  }

  // Look for a split point where upper half matches one parity and lower half matches flipped parity
  const minMismatchThreshold = Math.max(3, Math.floor(timingSamples.length * 0.2));
  if (mismatchCount < minMismatchThreshold) {
    return { seamDetected: false, seamY: null, mismatchCount };
  }

  // Find best Y seam maximizing upper=true / lower=false (or vice versa)
  let bestSeamIdx = -1;
  let bestScore = -1;
  for (let split = 2; split < matches.length - 2; split++) {
    let score = 0;
    for (let i = 0; i < matches.length; i++) {
      if (i < split && matches[i]) score++;
      if (i >= split && !matches[i]) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestSeamIdx = split;
    }
  }

  const seamDetected = bestScore >= timingSamples.length * 0.72;
  const seamY =
    seamDetected && bestSeamIdx >= 0
      ? (timingSamples[bestSeamIdx - 1].y + timingSamples[bestSeamIdx].y) / 2
      : null;

  return { seamDetected, seamY, mismatchCount };
}

function stitchFramesAtY(
  prevFrame: FrameBuffer,
  currFrame: FrameBuffer,
  seamY: number
): FrameBuffer {
  const { width, height } = currFrame;
  const out = new Uint8ClampedArray(currFrame.data.length);
  const splitRow = Math.max(0, Math.min(height, Math.round(seamY)));
  const splitOffset = splitRow * width * 4;

  out.set(prevFrame.data.subarray(0, splitOffset), 0);
  out.set(currFrame.data.subarray(splitOffset), splitOffset);

  return { width, height, data: out };
}

export function createTimingSeamShutter(
  mode: 'drop' | 'stitch' = 'stitch'
): ShutterStage {
  return {
    id: mode === 'drop' ? 'timing-seam-drop' : 'timing-seam-stitch',
    label:
      mode === 'drop'
        ? '[Draft] Timing Seam Detector (Drop)'
        : '[Draft] Timing Seam Detector + Temporal Stitch',

    run(frame, prevFrame, samplePoints, frameTick): StageResult<ShutterOutput> {
      const t0 = performance.now();
      const { seamDetected, seamY, mismatchCount } = detectPhaseSeam(
        frame,
        samplePoints,
        frameTick
      );

      if (!seamDetected || seamY === null) {
        return {
          ok: true,
          data: {
            frame,
            seamDetected: false,
            seamY: null,
            mismatchCount,
            stitched: false,
          },
          fallbackUsed: false,
          metrics: { durationMs: performance.now() - t0 },
        };
      }

      if (mode === 'stitch' && prevFrame && prevFrame.width === frame.width && prevFrame.height === frame.height) {
        const stitchedFrame = stitchFramesAtY(prevFrame, frame, seamY);
        return {
          ok: true,
          data: {
            frame: stitchedFrame,
            seamDetected: true,
            seamY,
            mismatchCount,
            stitched: true,
          },
          fallbackUsed: true,
          fallbackReason: `Temporal stitch applied at y=${seamY.toFixed(1)}`,
          metrics: {
            durationMs: performance.now() - t0,
            details: { seamY, mismatchCount },
          },
        };
      }

      return {
        ok: false,
        data: {
          frame,
          seamDetected: true,
          seamY,
          mismatchCount,
          stitched: false,
        },
        fallbackUsed: true,
        fallbackReason: `Rolling shutter seam detected at y=${seamY.toFixed(1)}; frame dropped`,
        metrics: {
          durationMs: performance.now() - t0,
          details: { seamY, mismatchCount },
        },
      };
    },
  };
}
