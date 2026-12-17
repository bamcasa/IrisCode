/**
 * IrisCode Data Link & Transport Layer — LT Fountain Droplet Encoder
 */

import { BYTES_PER_DROPLET } from '../spec/constants';
import type { DropletPacket } from '../spec/types';
import type { IntegrityCodec } from './integrity/types';
import { getIndicesFromSeed } from './prng';

export function encodeDroplet(
  chunks: readonly Uint8Array[],
  seedId: number,
  integrityCodec: IntegrityCodec,
  bytesPerDroplet: number = BYTES_PER_DROPLET
): DropletPacket {
  const kBlocks = chunks.length;
  const indices = getIndicesFromSeed(seedId, kBlocks);
  const payload = new Uint8Array(bytesPerDroplet);

  for (const idx of indices) {
    const chunk = chunks[idx];
    for (let b = 0; b < bytesPerDroplet; b++) {
      payload[b] ^= chunk[b];
    }
  }

  const integrityTag = integrityCodec.compute(seedId, payload);

  return {
    seedId,
    kBlocks,
    payload,
    integrityTag,
  };
}
