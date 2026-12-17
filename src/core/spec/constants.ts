/**
 * IrisCode Technical Specification v1.0 — System Constants
 * Section 1.3: Geometry, Timing, Color & Transport Constants
 */

import type { PaletteColor, ProfileId, SystemProfile } from './types';

export const PALETTE_8: readonly PaletteColor[] = [
  { index: 0, name: 'Neon Red', hex: '#FF2A54', rgb: [255, 42, 84] },
  { index: 1, name: 'Neon Green', hex: '#00F59B', rgb: [0, 245, 155] },
  { index: 2, name: 'Electric Blue', hex: '#2979FF', rgb: [41, 121, 255] },
  { index: 3, name: 'Cyan', hex: '#00F0FF', rgb: [0, 240, 255] },
  { index: 4, name: 'Magenta', hex: '#FF00E5', rgb: [255, 0, 229] },
  { index: 5, name: 'Yellow', hex: '#FFEA00', rgb: [255, 234, 0] },
  { index: 6, name: 'Vivid Orange', hex: '#FF8A00', rgb: [255, 138, 0] },
  { index: 7, name: 'Pure White', hex: '#FFFFFF', rgb: [255, 255, 255] },
] as const;

export const DARK_MATRIX_BG = '#050609';
export const GUIDE_BORDER_COLOR = '#1B2234';

/** Geometric constants */
export const GUARD_BAND_RATIO = 0.22; // 22% black guard band margin
export const GLYPH_DRAW_SCALE = 1 - GUARD_BAND_RATIO; // 0.78
export const SAMPLE_RADIUS_RATIO = 0.72; // r_int = 0.72 * R_cell
/** Lateral body sweet-spot (±90° perpendicular at 0.33 * R_cell ≈ 0.42r): clear of beacon, core, and outer edge */
export const OUTER_LATERAL_OFFSET_RATIO = 0.33;
/** Slight axial shift toward widest mid-body (-0.04 * R_cell ≈ -0.05r) */
export const OUTER_AXIAL_OFFSET_RATIO = -0.04;
/** Tail core center: -0.30 * 0.78 * R_cell = -0.234 * R_cell */
export const INNER_SAMPLE_OFFSET_RATIO = -0.234;

/** Moment & Photometric thresholds */
export const MOMENT_HIGHLIGHT_LUM = 180;
export const MOMENT_HIGHLIGHT_WEIGHT = 2.2;
export const MOMENT_BASE_WEIGHT = 0.5;
export const MOMENT_MIN_MAGNITUDE = 0.2; // Below this -> low confidence
export const COLOR_DIST_SQ_THRESHOLD = 28000; // Squared Euclidean RGB distance threshold

/** Transport constants */
export const BYTES_PER_DROPLET = 12;
export const MAX_SEED_ID = 250;
export const MIN_SEED_ID = 1;
export const PRNG_SEED_MULTIPLIER = 7919;

/** Timing constants */
export const DEFAULT_PAYLOAD_FPS = 15;
export const MIN_PAYLOAD_FPS = 2;
export const MAX_PAYLOAD_FPS = 60;

/** Profiles */
export const PROFILES: Record<ProfileId, SystemProfile> = {
  'standard-7': {
    id: 'standard-7',
    label: 'Standard Profile (7-Ring · Stability)',
    maxRing: 7,
    cellRadius: 14.5,
    canvasSize: 440,
    eccRings: [],
  },
  'high-density-25': {
    id: 'high-density-25',
    label: 'High-Density Profile (25-Ring · Bandwidth)',
    maxRing: 25,
    cellRadius: 6.2,
    canvasSize: 640,
    eccRings: [23, 24], // Outer rings before ring 25 anchor/timing
  },
};

export const AXIAL_DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
] as const;
