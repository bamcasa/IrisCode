import { describe, expect, it } from 'vitest';
import { buildHexGrid, partitionHexGrid } from '@core/physical/hexGrid';
import {
  decodeNibbleRedundant,
  encodeNibbleRedundant,
  interpolateAngleShortest,
  packSymbol9Bit,
  unpackSymbol9Bit,
  vectorToAngleBits,
} from '@core/physical/symbolModulator';

describe('Physical Layer — Conformance Vector 1 & Symbol Modulation', () => {
  it('Vector 1: maps (q=2, r=-1) on 7-Ring grid at center (220,220) with R=14.5', () => {
    const cells = buildHexGrid(7, 14.5, { x: 220.0, y: 220.0 });
    expect(cells).toHaveLength(169); // 1 + 3*7*8 = 169

    const target = cells.find((c) => c.q === 2 && c.r === -1);
    expect(target).toBeDefined();
    expect(target!.ring).toBe(2);
    expect(target!.role).toBe('header');
    expect(target!.x).toBeCloseTo(257.6721, 4);
    expect(target!.y).toBeCloseTo(198.25, 4);
  });

  it('partitions 7-Ring grid into 1 bullseye, 18 header, 108 payload, 6 anchor, 36 timing', () => {
    const cells = buildHexGrid(7, 14.5, { x: 220, y: 220 });
    const parts = partitionHexGrid(cells);
    expect(parts.bullseye.ring).toBe(0);
    expect(parts.header).toHaveLength(18);
    expect(parts.payload).toHaveLength(108);
    expect(parts.anchor).toHaveLength(6);
    expect(parts.timing).toHaveLength(36);
  });

  it('partitions 25-Ring grid with ECC rings [23, 24]', () => {
    const cells = buildHexGrid(25, 6.2, { x: 320, y: 320 }, [23, 24]);
    const parts = partitionHexGrid(cells);
    expect(cells).toHaveLength(1 + 3 * 25 * 26); // 1951
    expect(parts.header).toHaveLength(18);
    expect(parts.anchor).toHaveLength(6);
    expect(parts.timing).toHaveLength(6 * 24);
    expect(parts.ecc).toHaveLength(6 * 23 + 6 * 24);
    expect(parts.payload).toHaveLength(1500);
  });

  it('packs and unpacks all 9-bit symbols 0..511 losslessly', () => {
    for (let s = 0; s < 512; s++) {
      const sym = unpackSymbol9Bit(s);
      expect(packSymbol9Bit(sym.angleBits, sym.outerBits, sym.innerBits)).toBe(
        s
      );
    }
  });

  it('quantizes 8 directions cleanly via vectorToAngleBits', () => {
    expect(vectorToAngleBits(1, 0)).toBe(0); // 0 deg
    expect(vectorToAngleBits(1, 1)).toBe(1); // 45 deg
    expect(vectorToAngleBits(0, 1)).toBe(2); // 90 deg
    expect(vectorToAngleBits(-1, 1)).toBe(3); // 135 deg
    expect(vectorToAngleBits(-1, 0)).toBe(4); // 180 deg
    expect(vectorToAngleBits(-1, -1)).toBe(5); // 225 deg
    expect(vectorToAngleBits(0, -1)).toBe(6); // 270 deg
    expect(vectorToAngleBits(1, -1)).toBe(7); // 315 deg
  });

  it('interpolates angles across wrap-around via shortest path', () => {
    const a0 = (7 * Math.PI) / 4; // 315 deg
    const a1 = 0; // 0 deg
    const mid = interpolateAngleShortest(a0, a1, 0.5);
    expect(mid).toBeCloseTo((7.5 * Math.PI) / 4, 5);
  });

  it('round-trips all 16 4-bit nibbles via redundant nibble encoding', () => {
    for (let n = 0; n < 16; n++) {
      const sym = encodeNibbleRedundant(n);
      const dec = decodeNibbleRedundant(sym);
      expect(dec.nibble).toBe(n);
      expect(dec.parityMatch).toBe(true);
    }
  });
});
