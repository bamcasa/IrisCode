/**
 * IrisCode Physical Layer — 2.3 Symbol Modulation & Bit Packing
 * Maps between 9-bit integers S ∈ [0, 511] and (AngleBits, OuterIdx, InnerIdx).
 */

import { PALETTE_8 } from '../spec/constants';
import type { CellSymbol } from '../spec/types';

/** High-contrast chromatic inner-core colors (strictly non-white to avoid beacon cancellation) */
export const NIBBLE_MSB0_INNER_IDX = 1; // Neon Green (#00F59B)
export const NIBBLE_MSB1_INNER_IDX = 4; // Magenta (#FF00E5)

export function packSymbol9Bit(
  angleBits: number,
  outerBits: number,
  innerBits: number
): number {
  return (
    ((angleBits & 0x07) << 6) |
    ((outerBits & 0x07) << 3) |
    (innerBits & 0x07)
  );
}

export function unpackSymbol9Bit(symbol: number): CellSymbol {
  return {
    angleBits: (symbol >> 6) & 0x07,
    outerBits: (symbol >> 3) & 0x07,
    innerBits: symbol & 0x07,
  };
}

export function angleBitsToRadians(angleBits: number): number {
  return (angleBits & 0x07) * (Math.PI / 4);
}

/**
 * Quantize vector (cx, cy) into 3-bit angle index (0..7)
 * Spec Section 4 Stage 3: floor(((atan2(Cy, Cx)*180/pi mod 360) + 22.5) / 45) mod 8
 */
export function vectorToAngleBits(cx: number, cy: number): number {
  let deg = (Math.atan2(cy, cx) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  return Math.floor((deg + 22.5) / 45) % 8;
}

/**
 * Shortest-path angular interpolation between a0 and a1 (radians)
 */
export function interpolateAngleShortest(
  a0: number,
  a1: number,
  t: number
): number {
  let diff = a1 - a0;
  while (diff < -Math.PI) diff += Math.PI * 2;
  while (diff > Math.PI) diff -= Math.PI * 2;
  return a0 + diff * t;
}

/**
 * Compute chromatic outer palette index (0..6, strictly excluding 7 = Pure White)
 * for a 4-bit nibble so that:
 * 1) Outer body never merges with the #FFFFFF head beacon (no White-on-White cancellation),
 * 2) Adjacent angle indices (n and n±1) always differ by >= 2 palette slots,
 * 3) n and (n ^ 8) (MSB=0 vs MSB=1) also map to distinct outer colors.
 */
export function computeNibbleOuterParityIndex(nibble: number): number {
  const n = nibble & 0x0f;
  return (n * 2 + (n >> 3)) % 7;
}

/**
 * Encode a 4-bit nibble redundantly into a 9-bit cell symbol:
 * - angleBits = nibble & 0x07 (lower 3 bits)
 * - outerBits = chromatic parity index in 0..6 (never 7=White)
 * - innerBits = 4 (Magenta) if MSB=1 else 1 (Neon Green) (never 7=White)
 */
export function encodeNibbleRedundant(nibble: number): CellSymbol {
  const n = nibble & 0x0f;
  const angleBits = n & 0x07;
  const outerBits = computeNibbleOuterParityIndex(n);
  const innerBits = n & 0x08 ? NIBBLE_MSB1_INNER_IDX : NIBBLE_MSB0_INNER_IDX;
  return { angleBits, outerBits, innerBits };
}

/**
 * Decode a 4-bit nibble from a recovered CellSymbol.
 * Compares recovered innerBits color in RGB space against Neon Green (MSB=0)
 * vs Magenta (MSB=1), and checks outerBits chromatic parity agreement.
 */
export function decodeNibbleRedundant(symbol: CellSymbol): {
  nibble: number;
  parityMatch: boolean;
} {
  const obsRgb = PALETTE_8[symbol.innerBits & 0x07].rgb;
  const rgb0 = PALETTE_8[NIBBLE_MSB0_INNER_IDX].rgb;
  const rgb1 = PALETTE_8[NIBBLE_MSB1_INNER_IDX].rgb;

  const dist0 =
    (obsRgb[0] - rgb0[0]) ** 2 +
    (obsRgb[1] - rgb0[1]) ** 2 +
    (obsRgb[2] - rgb0[2]) ** 2;
  const dist1 =
    (obsRgb[0] - rgb1[0]) ** 2 +
    (obsRgb[1] - rgb1[1]) ** 2 +
    (obsRgb[2] - rgb1[2]) ** 2;

  const msb = dist1 < dist0 ? 8 : 0;
  const nibble = (msb | (symbol.angleBits & 0x07)) & 0x0f;
  const expectedOuter = computeNibbleOuterParityIndex(nibble);

  return {
    nibble,
    parityMatch: symbol.outerBits === expectedOuter,
  };
}
