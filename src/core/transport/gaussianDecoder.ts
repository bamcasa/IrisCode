/**
 * IrisCode Data Link & Transport Layer — 3.5 On-the-Fly Gaussian Elimination Decoder
 * State machine: IDLE -> COLLECTING -> FULL_RANK_SOLVED
 */

import { BYTES_PER_DROPLET } from '../spec/constants';
import type { DecoderState, DropletPacket } from '../spec/types';
import { getIndicesFromSeed } from './prng';
import { decodeUtf8, unpackBlocksToBytes } from './wireFormat';

export interface InsertDropletResult {
  readonly accepted: boolean;
  readonly rankIncreased: boolean;
  readonly solvedNow: boolean;
  readonly solvedCount: number;
  readonly kBlocks: number;
}

export function createDecoderState(
  kBlocks: number,
  bytesPerDroplet: number = BYTES_PER_DROPLET
): DecoderState {
  return {
    kBlocks,
    bytesPerDroplet,
    basisRows: new Array<Uint8Array | null>(kBlocks).fill(null),
    basisPayloads: new Array<Uint8Array | null>(kBlocks).fill(null),
    solvedCount: 0,
    rxSuccessCount: 0,
    rxDropCount: 0,
    phase: kBlocks > 0 ? 'IDLE' : 'FULL_RANK_SOLVED',
    isDecoded: false,
  };
}

export function insertDroplet(
  state: DecoderState,
  packet: DropletPacket
): InsertDropletResult {
  const { kBlocks, bytesPerDroplet } = state;

  if (kBlocks <= 0 || state.isDecoded) {
    return {
      accepted: false,
      rankIncreased: false,
      solvedNow: false,
      solvedCount: state.solvedCount,
      kBlocks,
    };
  }

  if (packet.kBlocks > 0 && packet.kBlocks !== kBlocks) {
    return {
      accepted: false,
      rankIncreased: false,
      solvedNow: false,
      solvedCount: state.solvedCount,
      kBlocks,
    };
  }

  state.rxSuccessCount++;
  if (state.phase === 'IDLE') {
    state.phase = 'COLLECTING';
  }

  const indices = getIndicesFromSeed(packet.seedId, kBlocks);
  const rowVec = new Uint8Array(kBlocks);
  for (const idx of indices) {
    rowVec[idx] = 1;
  }
  const payload = new Uint8Array(packet.payload);

  let rankIncreased = false;

  // Forward Elimination
  for (let i = 0; i < kBlocks; i++) {
    if (rowVec[i] === 1) {
      const existingRow = state.basisRows[i];
      const existingPayload = state.basisPayloads[i];
      if (existingRow !== null && existingPayload !== null) {
        for (let k = i; k < kBlocks; k++) {
          rowVec[k] ^= existingRow[k];
        }
        for (let b = 0; b < bytesPerDroplet; b++) {
          payload[b] ^= existingPayload[b];
        }
      } else {
        state.basisRows[i] = rowVec;
        state.basisPayloads[i] = payload;
        state.solvedCount++;
        rankIncreased = true;
        break;
      }
    }
  }

  let solvedNow = false;

  // Back-Substitution when full rank is achieved
  if (state.solvedCount === kBlocks && !state.isDecoded) {
    for (let i = kBlocks - 1; i >= 0; i--) {
      const rowI = state.basisPayloads[i];
      if (!rowI) continue;
      for (let j = 0; j < i; j++) {
        const rowJ = state.basisRows[j];
        const payloadJ = state.basisPayloads[j];
        if (rowJ && payloadJ && rowJ[i] === 1) {
          rowJ[i] = 0;
          for (let b = 0; b < bytesPerDroplet; b++) {
            payloadJ[b] ^= rowI[b];
          }
        }
      }
    }
    state.isDecoded = true;
    state.phase = 'FULL_RANK_SOLVED';
    solvedNow = true;
  }

  return {
    accepted: true,
    rankIncreased,
    solvedNow,
    solvedCount: state.solvedCount,
    kBlocks,
  };
}

export function extractDecodedBytes(state: DecoderState): Uint8Array | null {
  if (!state.isDecoded) return null;
  return unpackBlocksToBytes(state.basisPayloads, state.bytesPerDroplet);
}

export function extractDecodedText(state: DecoderState): string | null {
  const bytes = extractDecodedBytes(state);
  return bytes ? decodeUtf8(bytes) : null;
}
