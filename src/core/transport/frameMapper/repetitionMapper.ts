/**
 * IrisCode Data Link & Transport Layer — 3.4 Intra-frame Repetition Mapping
 * Provides both [Baseline] (Seed+Chk8) and [v1.0 Standard] (Seed+K+CRC16) mappers,
 * with detailed Stage 5 diagnostics for debugging packet drops.
 */

import {
  decodeNibbleRedundant,
  encodeNibbleRedundant,
} from '../../physical/symbolModulator';
import {
  BYTES_PER_DROPLET,
  MAX_SEED_ID,
  MIN_SEED_ID,
} from '../../spec/constants';
import type {
  CellDecodedOutput,
  CellSymbol,
  DropletPacket,
  HexCell,
} from '../../spec/types';
import { checksum8Codec } from '../integrity/checksum8';
import { crc16CcittCodec } from '../integrity/crc16ccitt';
import type { IntegrityCodec } from '../integrity/types';
import type {
  FrameMapper,
  FrameMapperDecodeResult,
  FrameMapperDiagnostics,
} from './types';

function formatHexTag(val: number, bitWidth: 8 | 16): string {
  const digits = bitWidth === 8 ? 2 : 4;
  return '0x' + (val & (bitWidth === 8 ? 0xff : 0xffff)).toString(16).toUpperCase().padStart(digits, '0');
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

function summarizeVoteMap(votes: Map<number, number>): string {
  if (votes.size === 0) return 'none';
  return Array.from(votes.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([k, w]) => `${k.toString(16).toUpperCase()}(${w.toFixed(1)})`)
    .join('/');
}

function pickMajorityKey(votes: Map<number, number>): number {
  let bestKey = 0;
  let bestScore = -1;
  for (const [k, score] of votes.entries()) {
    if (score > bestScore) {
      bestScore = score;
      bestKey = k;
    }
  }
  return bestKey;
}

function encodePayloadNibblesRedundant(
  payload: Uint8Array,
  payloadCells: readonly HexCell[],
  symbolMap: Map<number, CellSymbol>
): void {
  const bytesCount = payload.length;
  for (let i = 0; i < payloadCells.length; i++) {
    const cell = payloadCells[i];
    const byteIdx = Math.floor(i / 2) % bytesCount;
    const isHigh = i % 2 === 0;
    const byteVal = payload[byteIdx];
    const nibble = isHigh ? (byteVal >> 4) & 0x0f : byteVal & 0x0f;
    symbolMap.set(cell.index, encodeNibbleRedundant(nibble));
  }
}

function decodePayloadNibblesRedundant(
  decodedCells: ReadonlyMap<number, CellDecodedOutput>,
  payloadCells: readonly HexCell[],
  bytesPerDroplet: number
): {
  bytes: Uint8Array;
  validCells: number;
  parityMatches: number;
} {
  const dropletBytes = new Uint8Array(bytesPerDroplet);
  let validCells = 0;
  let parityMatches = 0;

  for (let b = 0; b < bytesPerDroplet; b++) {
    const highVotes = new Map<number, number>();
    const lowVotes = new Map<number, number>();

    for (let i = b * 2; i < payloadCells.length; i += bytesPerDroplet * 2) {
      const cHigh = payloadCells[i];
      if (cHigh) {
        const dH = decodedCells.get(cHigh.index);
        if (dH && dH.confidence > 0) {
          validCells++;
          const { nibble, parityMatch } = decodeNibbleRedundant(dH);
          if (parityMatch) parityMatches++;
          const weight = (parityMatch ? 1.5 : 1.0) * dH.confidence;
          highVotes.set(nibble, (highVotes.get(nibble) ?? 0) + weight);
        }
      }

      const cLow = payloadCells[i + 1];
      if (cLow) {
        const dL = decodedCells.get(cLow.index);
        if (dL && dL.confidence > 0) {
          validCells++;
          const { nibble, parityMatch } = decodeNibbleRedundant(dL);
          if (parityMatch) parityMatches++;
          const weight = (parityMatch ? 1.5 : 1.0) * dL.confidence;
          lowVotes.set(nibble, (lowVotes.get(nibble) ?? 0) + weight);
        }
      }
    }

    const bestHigh = pickMajorityKey(highVotes);
    const bestLow = pickMajorityKey(lowVotes);
    dropletBytes[b] = ((bestHigh & 0x0f) << 4) | (bestLow & 0x0f);
  }

  return { bytes: dropletBytes, validCells, parityMatches };
}

/**
 * [Baseline] Frame Mapper — Compatible with legacy prototype (index.html).
 * Encodes SeedID (8b) and Checksum-8 (8b) in alternating header cells.
 * Note: requires externalKBlocks during decoding since K is not transmitted in-band.
 */
export function createLegacyBaselineMapper(
  integrityCodec: IntegrityCodec = checksum8Codec
): FrameMapper {
  return {
    id: 'legacy-baseline',
    label: '[Baseline] Repetition + Checksum-8 (Legacy Compatible)',
    integrityCodec,

    encodeToCells(packet, headerCells, payloadCells) {
      const symbolMap = new Map<number, CellSymbol>();
      const tag = integrityCodec.compute(packet.seedId, packet.payload) & 0xff;

      for (let i = 0; i < headerCells.length; i++) {
        const val8 = i % 2 === 0 ? packet.seedId & 0xff : tag;
        symbolMap.set(headerCells[i].index, {
          angleBits: (val8 >> 5) & 0x07,
          outerBits: (val8 >> 2) & 0x07,
          innerBits: (val8 & 0x03) << 1,
        });
      }

      encodePayloadNibblesRedundant(packet.payload, payloadCells, symbolMap);
      return symbolMap;
    },

    decodeFromCells(
      decodedCells,
      headerCells,
      payloadCells,
      externalKBlocks = 0
    ): FrameMapperDecodeResult {
      const seedVotes = new Map<number, number>();
      const tagVotes = new Map<number, number>();
      let headerValidCells = 0;

      for (let i = 0; i < headerCells.length; i++) {
        const dec = decodedCells.get(headerCells[i].index);
        if (!dec || dec.confidence <= 0) continue;
        headerValidCells++;
        const val8 =
          ((dec.angleBits & 0x07) << 5) |
          ((dec.outerBits & 0x07) << 2) |
          ((dec.innerBits >> 1) & 0x03);
        const w = dec.confidence;
        if (i % 2 === 0) {
          seedVotes.set(val8, (seedVotes.get(val8) ?? 0) + w);
        } else {
          tagVotes.set(val8, (tagVotes.get(val8) ?? 0) + w);
        }
      }

      const seedId = pickMajorityKey(seedVotes);
      const expectedTag = pickMajorityKey(tagVotes);
      const headerSlotSummary = [
        `seed:${summarizeVoteMap(seedVotes)}`,
        `tag:${summarizeVoteMap(tagVotes)}`,
      ];

      if (seedId < MIN_SEED_ID || seedId > MAX_SEED_ID) {
        const diagnostics: FrameMapperDiagnostics = {
          mapperId: 'legacy-baseline',
          decodedSeedId: seedId,
          decodedKBlocks: externalKBlocks,
          receivedTagHex: formatHexTag(expectedTag, 8),
          computedTagHex: null,
          headerValidCells,
          headerTotalCells: headerCells.length,
          headerParityMatches: 0,
          payloadValidCells: 0,
          payloadTotalCells: payloadCells.length,
          payloadParityMatches: 0,
          payloadHex: null,
          headerSlotSummary,
        };
        return {
          ok: false,
          packet: null,
          integrityOk: false,
          reason: `Invalid SeedID (${seedId})`,
          diagnostics,
        };
      }

      const payloadRes = decodePayloadNibblesRedundant(
        decodedCells,
        payloadCells,
        BYTES_PER_DROPLET
      );
      const payload = payloadRes.bytes;

      const computedTag = integrityCodec.compute(seedId, payload);
      const integrityOk = integrityCodec.verify(seedId, payload, expectedTag);
      const packet: DropletPacket = {
        seedId,
        kBlocks: externalKBlocks,
        payload,
        integrityTag: expectedTag,
      };

      const diagnostics: FrameMapperDiagnostics = {
        mapperId: 'legacy-baseline',
        decodedSeedId: seedId,
        decodedKBlocks: externalKBlocks,
        receivedTagHex: formatHexTag(expectedTag, integrityCodec.bitWidth),
        computedTagHex: formatHexTag(computedTag, integrityCodec.bitWidth),
        headerValidCells,
        headerTotalCells: headerCells.length,
        headerParityMatches: 0,
        payloadValidCells: payloadRes.validCells,
        payloadTotalCells: payloadCells.length,
        payloadParityMatches: payloadRes.parityMatches,
        payloadHex: bytesToHex(payload),
        headerSlotSummary,
      };

      return {
        ok: integrityOk,
        packet,
        integrityOk,
        reason: integrityOk
          ? undefined
          : `Integrity mismatch (rx=${diagnostics.receivedTagHex} vs calc=${diagnostics.computedTagHex})`,
        diagnostics,
      };
    },
  };
}

/**
 * [v1.0 Standard] Frame Mapper — Self-contained cross-device optical transport.
 * Header carries 4 bytes = 8 nibbles: [SeedID (1B), K_BLOCKS (1B), Tag_Hi (1B), Tag_Lo (1B)]
 * encoded via redundant 9-bit nibble modulation across the 18 header cells.
 */
export function createV1StandardMapper(
  integrityCodec: IntegrityCodec = crc16CcittCodec
): FrameMapper {
  return {
    id: 'v1-standard',
    label: '[v1.0 Standard] In-Band K + CRC-16 + Redundant Nibbles',
    integrityCodec,

    encodeToCells(packet, headerCells, payloadCells) {
      const symbolMap = new Map<number, CellSymbol>();
      const tag = integrityCodec.compute(packet.seedId, packet.payload) & 0xffff;
      const kClamped = Math.max(1, Math.min(255, packet.kBlocks));

      // 4 bytes -> 8 nibbles
      const headerBytes = [
        packet.seedId & 0xff,
        kClamped & 0xff,
        (tag >> 8) & 0xff,
        tag & 0xff,
      ];
      const headerNibbles: number[] = [];
      for (const hb of headerBytes) {
        headerNibbles.push((hb >> 4) & 0x0f, hb & 0x0f);
      }

      for (let i = 0; i < headerCells.length; i++) {
        const nibble = headerNibbles[i % headerNibbles.length];
        symbolMap.set(headerCells[i].index, encodeNibbleRedundant(nibble));
      }

      encodePayloadNibblesRedundant(packet.payload, payloadCells, symbolMap);
      return symbolMap;
    },

    decodeFromCells(
      decodedCells,
      headerCells,
      payloadCells
    ): FrameMapperDecodeResult {
      const nibbleVotes: Array<Map<number, number>> = Array.from(
        { length: 8 },
        () => new Map<number, number>()
      );
      let headerValidCells = 0;
      let headerParityMatches = 0;

      for (let i = 0; i < headerCells.length; i++) {
        const dec = decodedCells.get(headerCells[i].index);
        if (!dec || dec.confidence <= 0) continue;
        headerValidCells++;
        const { nibble, parityMatch } = decodeNibbleRedundant(dec);
        if (parityMatch) headerParityMatches++;
        const slot = i % 8;
        const w = (parityMatch ? 1.5 : 1.0) * dec.confidence;
        nibbleVotes[slot].set(nibble, (nibbleVotes[slot].get(nibble) ?? 0) + w);
      }

      const nibs = nibbleVotes.map((m) => pickMajorityKey(m));
      const seedId = ((nibs[0] & 0x0f) << 4) | (nibs[1] & 0x0f);
      const kBlocks = ((nibs[2] & 0x0f) << 4) | (nibs[3] & 0x0f);
      const tagHi = ((nibs[4] & 0x0f) << 4) | (nibs[5] & 0x0f);
      const tagLo = ((nibs[6] & 0x0f) << 4) | (nibs[7] & 0x0f);
      const rawTag = (tagHi << 8) | tagLo;
      const expectedTag =
        integrityCodec.bitWidth === 8 ? rawTag & 0xff : rawTag;

      const slotNames = ['S_hi', 'S_lo', 'K_hi', 'K_lo', 'T0', 'T1', 'T2', 'T3'];
      const headerSlotSummary = nibbleVotes.map(
        (m, idx) => `${slotNames[idx]}:${summarizeVoteMap(m)}`
      );

      if (seedId < MIN_SEED_ID || seedId > MAX_SEED_ID) {
        const diagnostics: FrameMapperDiagnostics = {
          mapperId: 'v1-standard',
          decodedSeedId: seedId,
          decodedKBlocks: kBlocks,
          receivedTagHex: formatHexTag(expectedTag, integrityCodec.bitWidth),
          computedTagHex: null,
          headerValidCells,
          headerTotalCells: headerCells.length,
          headerParityMatches,
          payloadValidCells: 0,
          payloadTotalCells: payloadCells.length,
          payloadParityMatches: 0,
          payloadHex: null,
          headerSlotSummary,
        };
        return {
          ok: false,
          packet: null,
          integrityOk: false,
          reason: `Invalid SeedID (${seedId})`,
          diagnostics,
        };
      }

      if (kBlocks < 1) {
        const diagnostics: FrameMapperDiagnostics = {
          mapperId: 'v1-standard',
          decodedSeedId: seedId,
          decodedKBlocks: kBlocks,
          receivedTagHex: formatHexTag(expectedTag, integrityCodec.bitWidth),
          computedTagHex: null,
          headerValidCells,
          headerTotalCells: headerCells.length,
          headerParityMatches,
          payloadValidCells: 0,
          payloadTotalCells: payloadCells.length,
          payloadParityMatches: 0,
          payloadHex: null,
          headerSlotSummary,
        };
        return {
          ok: false,
          packet: null,
          integrityOk: false,
          reason: `Invalid K_BLOCKS (${kBlocks})`,
          diagnostics,
        };
      }

      const payloadRes = decodePayloadNibblesRedundant(
        decodedCells,
        payloadCells,
        BYTES_PER_DROPLET
      );
      const payload = payloadRes.bytes;

      const computedTag = integrityCodec.compute(seedId, payload);
      const integrityOk = integrityCodec.verify(seedId, payload, expectedTag);
      const packet: DropletPacket = {
        seedId,
        kBlocks,
        payload,
        integrityTag: expectedTag,
      };

      const diagnostics: FrameMapperDiagnostics = {
        mapperId: 'v1-standard',
        decodedSeedId: seedId,
        decodedKBlocks: kBlocks,
        receivedTagHex: formatHexTag(expectedTag, integrityCodec.bitWidth),
        computedTagHex: formatHexTag(computedTag, integrityCodec.bitWidth),
        headerValidCells,
        headerTotalCells: headerCells.length,
        headerParityMatches,
        payloadValidCells: payloadRes.validCells,
        payloadTotalCells: payloadCells.length,
        payloadParityMatches: payloadRes.parityMatches,
        payloadHex: bytesToHex(payload),
        headerSlotSummary,
      };

      return {
        ok: integrityOk,
        packet,
        integrityOk,
        reason: integrityOk
          ? undefined
          : `CRC mismatch (rx=${diagnostics.receivedTagHex} vs calc=${diagnostics.computedTagHex})`,
        diagnostics,
      };
    },
  };
}
