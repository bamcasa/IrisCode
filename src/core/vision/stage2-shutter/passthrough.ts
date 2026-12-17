/**
 * Stage 2 [Baseline] — Passthrough Shutter Stage
 * Delegates torn-frame rejection to Stage 5 integrity check (Checksum-8 / CRC-16).
 */

import type { StageResult } from '../../spec/types';
import type { ShutterOutput, ShutterStage } from '../types';

export const passthroughShutter: ShutterStage = {
  id: 'passthrough',
  label: '[Baseline] Passthrough (CRC-delegated)',

  run(frame): StageResult<ShutterOutput> {
    const t0 = performance.now();
    return {
      ok: true,
      data: {
        frame,
        seamDetected: false,
        seamY: null,
        mismatchCount: 0,
        stitched: false,
      },
      fallbackUsed: false,
      metrics: { durationMs: performance.now() - t0 },
    };
  },
};
