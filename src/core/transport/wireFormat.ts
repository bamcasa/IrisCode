/**
 * IrisCode Data Link & Transport Layer — 3.1 Wire Format
 * Encapsulation: [Length: 16-bit Big-Endian] || [Payload] || [Zero Padding]
 */

import { BYTES_PER_DROPLET } from '../spec/constants';

export function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export function packBytesToBlocks(
  rawBytes: Uint8Array,
  bytesPerDroplet: number = BYTES_PER_DROPLET
): Uint8Array[] {
  if (rawBytes.length > 0xffff) {
    throw new Error(`Payload exceeds 16-bit length limit: ${rawBytes.length}`);
  }

  const totalBuf = new Uint8Array(rawBytes.length + 2);
  totalBuf[0] = (rawBytes.length >> 8) & 0xff;
  totalBuf[1] = rawBytes.length & 0xff;
  totalBuf.set(rawBytes, 2);

  const kBlocks = Math.ceil(totalBuf.length / bytesPerDroplet);
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < kBlocks; i++) {
    const chunk = new Uint8Array(bytesPerDroplet);
    const slice = totalBuf.subarray(
      i * bytesPerDroplet,
      (i + 1) * bytesPerDroplet
    );
    chunk.set(slice);
    chunks.push(chunk);
  }
  return chunks;
}

export function unpackBlocksToBytes(
  blocks: readonly (Uint8Array | null)[],
  bytesPerDroplet: number = BYTES_PER_DROPLET
): Uint8Array {
  const fullBuf = new Uint8Array(blocks.length * bytesPerDroplet);
  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i];
    if (!blk) {
      throw new Error(`Missing block at index ${i}`);
    }
    fullBuf.set(blk, i * bytesPerDroplet);
  }

  const msgLen = (fullBuf[0] << 8) | fullBuf[1];
  const clampedLen = Math.min(msgLen, Math.max(0, fullBuf.length - 2));
  return fullBuf.slice(2, 2 + clampedLen);
}
