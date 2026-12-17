/**
 * [Baseline] 8-Bit Weighted Checksum
 * Spec 3.3: chk = (seed + Σ payload[b] * (b + 3)) & 0xFF
 */

import type { IntegrityCodec } from './types';

export function computeChecksum8(seedId: number, payload: Uint8Array): number {
  let chk = seedId & 0xff;
  for (let b = 0; b < payload.length; b++) {
    chk = (chk + payload[b] * (b + 3)) & 0xff;
  }
  return chk;
}

export const checksum8Codec: IntegrityCodec = {
  id: 'checksum8',
  label: '[Baseline] 8-Bit Weighted Checksum',
  bitWidth: 8,
  compute: computeChecksum8,
  verify(seedId: number, payload: Uint8Array, tag: number): boolean {
    return computeChecksum8(seedId, payload) === (tag & 0xff);
  },
};
