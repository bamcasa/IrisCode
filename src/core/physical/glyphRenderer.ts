/**
 * IrisCode Physical Layer — Blueprint Glyph Renderer
 * Renders asymmetric Comet glyphs, dark guard bands, bullseye, anchors, and timing dots.
 * Accepts any 2D CanvasRenderingContext2D-compatible object (DOM Canvas or OffscreenCanvas).
 */

import {
  DARK_MATRIX_BG,
  GLYPH_DRAW_SCALE,
  GUIDE_BORDER_COLOR,
  PALETTE_8,
} from '../spec/constants';
import type { AnimatedCellState, HexCell, Point2D } from '../spec/types';
import { interpolateAngleShortest } from './symbolModulator';

export interface Canvas2DLike {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number
  ): void;
  arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number
  ): void;
  fill(): void;
  stroke(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
}

export function drawCometGlyph(
  ctx: Canvas2DLike,
  x: number,
  y: number,
  cellRadius: number,
  angleRad: number,
  outerHex: string,
  innerHex: string
): void {
  const r = cellRadius * GLYPH_DRAW_SCALE; // 22% black guard band margin
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);

  // Asymmetric comet body: wide lateral flanks so ±90° outer sampling has generous margin
  ctx.beginPath();
  ctx.moveTo(r * 1.05, 0);
  ctx.bezierCurveTo(r * 0.35, r * 0.88, -r * 0.85, r * 0.68, -r * 0.85, 0);
  ctx.bezierCurveTo(-r * 0.85, -r * 0.68, r * 0.35, -r * 0.88, r * 1.05, 0);
  ctx.closePath();
  ctx.fillStyle = outerHex;
  ctx.fill();

  // High-luminance head beacon at +0.42r (radius 0.30r) biasing 1st-order spatial moment toward +X
  ctx.beginPath();
  ctx.arc(r * 0.42, 0, r * 0.3, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();

  // Tail dual-tone core dot at -0.30r (radius 0.25r)
  ctx.beginPath();
  ctx.arc(-r * 0.3, 0, r * 0.25, 0, Math.PI * 2);
  ctx.fillStyle = innerHex;
  ctx.fill();

  ctx.restore();
}

export function drawBullseye(
  ctx: Canvas2DLike,
  x: number,
  y: number,
  cellRadius: number
): void {
  // Outer radius kept <= 0.68 R_cell to preserve dark guard band before Ring 1 cells
  ctx.beginPath();
  ctx.arc(x, y, cellRadius * 0.68, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(x, y, cellRadius * 0.44, 0, Math.PI * 2);
  ctx.fillStyle = '#000000';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(x, y, cellRadius * 0.22, 0, Math.PI * 2);
  ctx.fillStyle = '#00F0FF';
  ctx.fill();
}

export function drawAnchorCell(
  ctx: Canvas2DLike,
  x: number,
  y: number,
  cellRadius: number,
  cornerIndex: number
): void {
  const refColor = PALETTE_8[cornerIndex % 6].hex;
  ctx.beginPath();
  ctx.arc(x, y, cellRadius * 0.85, 0, Math.PI * 2);
  ctx.fillStyle = refColor;
  ctx.fill();

  // 12 o'clock master anchor double ring
  if (cornerIndex === 0) {
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(1.5, cellRadius * 0.17);
    ctx.beginPath();
    ctx.arc(x, y, cellRadius * 1.05, 0, Math.PI * 2);
    ctx.stroke();
  }
}

export function drawTimingDot(
  ctx: Canvas2DLike,
  cell: HexCell,
  cellRadius: number,
  frameTick: number
): void {
  const phaseOn = ((cell.q + cell.r + frameTick) & 1) === 0;
  ctx.beginPath();
  ctx.arc(cell.x, cell.y, cellRadius * 0.42, 0, Math.PI * 2);
  ctx.fillStyle = phaseOn ? '#FFFFFF' : '#1E2638';
  ctx.fill();
}

export interface RenderFrameOptions {
  readonly canvasSize: number;
  readonly center: Point2D;
  readonly maxRing: number;
  readonly cellRadius: number;
  readonly cells: readonly HexCell[];
  readonly cellStates: ReadonlyMap<number, AnimatedCellState>;
  readonly interpAlpha: number;
  readonly frameTick: number;
}

export function renderIrisFrame(
  ctx: Canvas2DLike,
  opts: RenderFrameOptions
): void {
  const {
    canvasSize,
    center,
    maxRing,
    cellRadius,
    cells,
    cellStates,
    interpAlpha,
    frameTick,
  } = opts;

  ctx.fillStyle = DARK_MATRIX_BG;
  ctx.fillRect(0, 0, canvasSize, canvasSize);

  // Outer hexagonal guide border
  ctx.strokeStyle = GUIDE_BORDER_COLOR;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const ang = ((i * 60 - 30) * Math.PI) / 180;
    const vx =
      center.x + (maxRing + 1.1) * cellRadius * Math.sqrt(3) * Math.cos(ang);
    const vy =
      center.y + (maxRing + 1.1) * cellRadius * Math.sqrt(3) * Math.sin(ang);
    if (i === 0) ctx.moveTo(vx, vy);
    else ctx.lineTo(vx, vy);
  }
  ctx.closePath();
  ctx.stroke();

  for (const cell of cells) {
    if (cell.role === 'bullseye') {
      drawBullseye(ctx, cell.x, cell.y, cellRadius);
    } else if (cell.role === 'anchor') {
      drawAnchorCell(ctx, cell.x, cell.y, cellRadius, cell.cornerIndex);
    } else if (cell.role === 'timing') {
      drawTimingDot(ctx, cell, cellRadius, frameTick);
    } else {
      const state = cellStates.get(cell.index);
      const curAngle = state
        ? interpolateAngleShortest(state.prevAngle, state.targetAngle, interpAlpha)
        : 0;
      const outerHex = PALETTE_8[state?.outerBits ?? 3].hex;
      const innerHex = PALETTE_8[state?.innerBits ?? 7].hex;
      drawCometGlyph(
        ctx,
        cell.x,
        cell.y,
        cellRadius,
        curAngle,
        outerHex,
        innerHex
      );
    }
  }
}
