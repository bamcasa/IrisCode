/**
 * IrisCode Data Link & Transport Layer — 3.2 PRNG & Degree Distribution
 * Deterministic mulberry32(seed * 7919) with explicit uint32 semantics.
 */

import { PRNG_SEED_MULTIPLIER } from '../spec/constants';

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return function next(): number {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t = (t ^ (t + Math.imul(t ^ (t >>> 7), t | 61))) | 0;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SeedSampleResult {
  readonly seed: number;
  readonly kBlocks: number;
  readonly firstRandom: number;
  readonly degree: number;
  readonly indices: number[];
}

/**
 * Sample block indices for a given Seed ID and K_BLOCKS using the spec degree distribution:
 * - r < 0.38 => degree = 1
 * - r < 0.82 => degree = 2
 * - else     => degree in {3, 4}
 */
export function sampleSeedIndices(
  seed: number,
  kBlocks: number
): SeedSampleResult {
  if (kBlocks <= 0) {
    return { seed, kBlocks, firstRandom: 0, degree: 0, indices: [] };
  }

  const rng = mulberry32((seed * PRNG_SEED_MULTIPLIER) >>> 0);
  const firstRandom = rng();

  let degree = 1;
  if (kBlocks > 1) {
    if (firstRandom < 0.38) {
      degree = 1;
    } else if (firstRandom < 0.82) {
      degree = Math.min(kBlocks, 2);
    } else {
      degree = Math.min(kBlocks, 3 + Math.floor(rng() * 2));
    }
  }

  const selected = new Set<number>();
  while (selected.size < degree) {
    selected.add(Math.floor(rng() * kBlocks));
  }

  return {
    seed,
    kBlocks,
    firstRandom,
    degree,
    indices: Array.from(selected).sort((a, b) => a - b),
  };
}

export function getIndicesFromSeed(seed: number, kBlocks: number): number[] {
  return sampleSeedIndices(seed, kBlocks).indices;
}
