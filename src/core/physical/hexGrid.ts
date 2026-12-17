/**
 * IrisCode Physical Layer — 2.1 & 2.2 Deterministic Axial Hex Grid & Zone Partitioning
 */

import { AXIAL_DIRECTIONS } from '../spec/constants';
import type { CellRole, HexCell, Point2D } from '../spec/types';

export interface HexGridPartitions {
  readonly all: readonly HexCell[];
  readonly bullseye: HexCell;
  readonly header: readonly HexCell[];
  readonly payload: readonly HexCell[];
  readonly anchor: readonly HexCell[];
  readonly timing: readonly HexCell[];
  readonly ecc: readonly HexCell[];
}

export function axialToPixel(
  q: number,
  r: number,
  cellRadius: number,
  center: Point2D
): Point2D {
  const x = center.x + cellRadius * Math.sqrt(3) * (q + r / 2);
  const y = center.y + cellRadius * 1.5 * r;
  return { x, y };
}

export function classifyCellRole(
  ring: number,
  step: number,
  maxRing: number,
  eccRings: readonly number[] = []
): CellRole {
  if (ring === 0) return 'bullseye';
  if (ring === 1 || ring === 2) return 'header';
  if (ring === maxRing) {
    return step === 0 ? 'anchor' : 'timing';
  }
  if (eccRings.includes(ring)) return 'ecc';
  return 'payload';
}

export function buildHexGrid(
  maxRing: number,
  cellRadius: number,
  center: Point2D,
  eccRings: readonly number[] = []
): HexCell[] {
  const cells: HexCell[] = [];
  let index = 0;

  cells.push({
    index: index++,
    q: 0,
    r: 0,
    ring: 0,
    x: center.x,
    y: center.y,
    role: 'bullseye',
    cornerIndex: -1,
  });

  for (let ring = 1; ring <= maxRing; ring++) {
    let q = 0;
    let r = -ring;

    for (let side = 0; side < 6; side++) {
      const [dq, dr] = AXIAL_DIRECTIONS[side];
      for (let step = 0; step < ring; step++) {
        const { x, y } = axialToPixel(q, r, cellRadius, center);
        const role = classifyCellRole(ring, step, maxRing, eccRings);
        const cornerIndex = role === 'anchor' ? side : -1;

        cells.push({
          index: index++,
          q,
          r,
          ring,
          x,
          y,
          role,
          cornerIndex,
        });

        q += dq;
        r += dr;
      }
    }
  }

  return cells;
}

export function partitionHexGrid(cells: readonly HexCell[]): HexGridPartitions {
  const bullseye = cells.find((c) => c.role === 'bullseye');
  if (!bullseye) {
    throw new Error('HexGrid is missing bullseye cell at ring 0');
  }

  return {
    all: cells,
    bullseye,
    header: cells.filter((c) => c.role === 'header'),
    payload: cells.filter((c) => c.role === 'payload'),
    anchor: cells.filter((c) => c.role === 'anchor'),
    timing: cells.filter((c) => c.role === 'timing'),
    ecc: cells.filter((c) => c.role === 'ecc'),
  };
}
