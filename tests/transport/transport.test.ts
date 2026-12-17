import { describe, expect, it } from 'vitest';
import { buildHexGrid, partitionHexGrid } from '@core/physical/hexGrid';
import { encodeDroplet } from '@core/transport/fountainEncoder';
import {
  createLegacyBaselineMapper,
  createV1StandardMapper,
} from '@core/transport/frameMapper/repetitionMapper';
import {
  createDecoderState,
  extractDecodedText,
  insertDroplet,
} from '@core/transport/gaussianDecoder';
import {
  checksum8Codec,
  computeChecksum8,
} from '@core/transport/integrity/checksum8';
import {
  computeCrc16Ccitt,
  crc16CcittCodec,
} from '@core/transport/integrity/crc16ccitt';
import { mulberry32, sampleSeedIndices } from '@core/transport/prng';
import {
  decodeUtf8,
  encodeUtf8,
  packBytesToBlocks,
  unpackBlocksToBytes,
} from '@core/transport/wireFormat';
import type { CellDecodedOutput, CellSymbol } from '@core/spec/types';

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

function symbolMapToDecodedMap(
  cells: ReturnType<typeof buildHexGrid>,
  symMap: Map<number, CellSymbol>
): Map<number, CellDecodedOutput> {
  const out = new Map<number, CellDecodedOutput>();
  for (const [idx, sym] of symMap.entries()) {
    out.set(idx, {
      cell: cells[idx],
      angleBits: sym.angleBits,
      outerBits: sym.outerBits,
      innerBits: sym.innerBits,
      momentConfidence: 1,
      colorConfidence: 1,
      confidence: 1,
      centroidX: 1,
      centroidY: 0,
    });
  }
  return out;
}

describe('Transport Layer — Conformance Vectors 2 & 3 + Fountain E2E', () => {
  it('Vector 2: mulberry32(42 * 7919) PRNG and droplet XOR determinism', () => {
    const chunks: Uint8Array[] = [];
    for (let k = 0; k < 5; k++) {
      const c = new Uint8Array(12);
      for (let b = 0; b < 12; b++) {
        c[b] = k * 12 + b;
      }
      chunks.push(c);
    }

    const sample = sampleSeedIndices(42, 5);
    const droplet = encodeDroplet(chunks, 42, crc16CcittCodec);

    // Snapshot deterministic properties
    expect(sample.firstRandom).toBeCloseTo(mulberry32(42 * 7919)(), 12);
    expect(sample.degree).toBe(sample.indices.length);
    expect(sample.indices.length).toBeGreaterThanOrEqual(1);
    expect(sample.indices.length).toBeLessThanOrEqual(4);

    // Verify exact XOR manually
    const manualXor = new Uint8Array(12);
    for (const idx of sample.indices) {
      for (let b = 0; b < 12; b++) manualXor[b] ^= chunks[idx][b];
    }
    expect(toHex(droplet.payload)).toBe('3C 3D 3E 3F 20 21 22 23 24 25 26 27');
    expect(sample.indices).toEqual([0, 1, 4]);
    expect(sample.degree).toBe(3);
  });

  it('Vector 3: Checksum-8 & CRC-16-CCITT deterministic outputs', () => {
    const payload = new Uint8Array([
      0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb,
    ]);
    const chk8 = computeChecksum8(0x2a, payload);
    const crc16 = computeCrc16Ccitt(0x2a, payload);

    expect(chk8).toBe(0xea);
    expect(crc16).toBe(0xaf3d);
    expect(checksum8Codec.verify(0x2a, payload, chk8)).toBe(true);
    expect(checksum8Codec.verify(0x2a, payload, chk8 ^ 1)).toBe(false);
    expect(crc16CcittCodec.verify(0x2a, payload, crc16)).toBe(true);
    expect(crc16CcittCodec.verify(0x2a, payload, crc16 ^ 1)).toBe(false);
  });

  it('WireFormat + Fountain + Gaussian Elimination recovers UTF-8 text even with 40% packet drop', () => {
    const message =
      '안녕하세요! IrisCode v1.0 모듈형 광학 통신 테스트입니다. 🚀✨ 1234567890';
    const chunks = packBytesToBlocks(encodeUtf8(message));
    const state = createDecoderState(chunks.length);

    let seed = 1;
    let guard = 0;
    while (!state.isDecoded && guard < 500) {
      seed = (seed % 250) + 1;
      guard++;
      const pkt = encodeDroplet(chunks, seed, crc16CcittCodec);
      // Simulate 40% packet drop
      if (guard % 5 === 0 || guard % 5 === 2) continue;
      insertDroplet(state, pkt);
    }

    expect(state.isDecoded).toBe(true);
    expect(extractDecodedText(state)).toBe(message);
  });

  it('WireFormat preserves exact binary bytes including trailing zeros', () => {
    const binary = new Uint8Array([0, 255, 10, 0, 0, 42, 0]);
    const chunks = packBytesToBlocks(binary);
    const recovered = unpackBlocksToBytes(chunks);
    expect(Array.from(recovered)).toEqual(Array.from(binary));
    expect(decodeUtf8(encodeUtf8('abc'))).toBe('abc');
  });

  it('FrameMapper v1-standard and legacy-baseline round-trip packets with corrupted cells', () => {
    const cells = buildHexGrid(7, 14.5, { x: 220, y: 220 });
    const parts = partitionHexGrid(cells);
    const chunks = packBytesToBlocks(encodeUtf8('Cross-device IrisCode Test!'));
    const pkt = encodeDroplet(chunks, 77, crc16CcittCodec);

    const v1Mapper = createV1StandardMapper(crc16CcittCodec);
    const symMap = v1Mapper.encodeToCells(pkt, parts.header, parts.payload);
    const decMap = symbolMapToDecodedMap(cells, symMap);

    // Corrupt 10 payload cells
    for (let i = 0; i < 10; i++) {
      const targetCell = parts.payload[i * 5];
      decMap.set(targetCell.index, {
        cell: targetCell,
        angleBits: 7,
        outerBits: 0,
        innerBits: 0,
        momentConfidence: 0.2,
        colorConfidence: 0.2,
        confidence: 0.2,
        centroidX: 0,
        centroidY: 0,
      });
    }

    const res = v1Mapper.decodeFromCells(decMap, parts.header, parts.payload);
    expect(res.ok).toBe(true);
    expect(res.integrityOk).toBe(true);
    expect(res.packet?.seedId).toBe(77);
    expect(res.packet?.kBlocks).toBe(chunks.length);
    expect(toHex(res.packet!.payload)).toBe(toHex(pkt.payload));

    // Legacy baseline check
    const legacyMapper = createLegacyBaselineMapper(checksum8Codec);
    const legacyPkt = encodeDroplet(chunks, 19, checksum8Codec);
    const legacySym = legacyMapper.encodeToCells(
      legacyPkt,
      parts.header,
      parts.payload
    );
    const legacyDec = legacyMapper.decodeFromCells(
      symbolMapToDecodedMap(cells, legacySym),
      parts.header,
      parts.payload,
      chunks.length
    );
    expect(legacyDec.ok).toBe(true);
    expect(legacyDec.packet?.seedId).toBe(19);
    expect(toHex(legacyDec.packet!.payload)).toBe(toHex(legacyPkt.payload));
  });
});
