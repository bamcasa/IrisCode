import { describe, expect, it } from 'vitest';
import { buildHexGrid, partitionHexGrid } from '@core/physical/hexGrid';
import { encodeDroplet } from '@core/transport/fountainEncoder';
import { createV1StandardMapper } from '@core/transport/frameMapper/repetitionMapper';
import { crc16CcittCodec } from '@core/transport/integrity/crc16ccitt';
import { encodeUtf8, packBytesToBlocks } from '@core/transport/wireFormat';
import {
  GLYPH_DRAW_SCALE,
  PALETTE_8,
  PROFILES,
} from '@core/spec/constants';
import type {
  CellSymbol,
  FrameBuffer,
  HexCell,
  Point2D,
} from '@core/spec/types';
import { directCropRegistration } from '@core/vision/stage1-registration/directCrop';
import { createHomographyRansacRegistration } from '@core/vision/stage1-registration/homographyRansac';
import { passthroughShutter } from '@core/vision/stage2-shutter/passthrough';
import { createTimingSeamShutter } from '@core/vision/stage2-shutter/timingSeam';
import {
  extractCellMoment,
  spatialMomentStage,
} from '@core/vision/stage3-moment/spatialMoment';
import { estimateBlackLevelOffset } from '@core/vision/stage4-color/blackLevel';
import {
  dualToneBasicStage,
  dualToneCcmStage,
} from '@core/vision/stage4-color/dualToneColor';
import { majorityAssemblyStage } from '@core/vision/stage5-assembly/majorityAssembler';

function createBlankFrame(width: number, height: number, bg = 5): FrameBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = bg;
    data[i + 1] = bg + 1;
    data[i + 2] = bg + 4;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

function drawCircle(
  frame: FrameBuffer,
  cx: number,
  cy: number,
  radius: number,
  rgb: readonly [number, number, number]
): void {
  const r2 = radius * radius;
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(frame.width - 1, Math.ceil(cx + radius));
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(frame.height - 1, Math.ceil(cy + radius));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) {
        const idx = (y * frame.width + x) * 4;
        frame.data[idx] = rgb[0];
        frame.data[idx + 1] = rgb[1];
        frame.data[idx + 2] = rgb[2];
      }
    }
  }
}

/**
 * Software rasterizer of a Comet glyph into FrameBuffer (matches Canvas drawCometGlyph geometry)
 */
function drawSyntheticComet(
  frame: FrameBuffer,
  cx: number,
  cy: number,
  cellRadius: number,
  angleBits: number,
  outerIdx: number,
  innerIdx: number
): void {
  const r = cellRadius * GLYPH_DRAW_SCALE;
  const rad = (angleBits * Math.PI) / 4;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Outer body ellipse skewed along +X
  const rInt = Math.ceil(r * 1.1);
  for (let dy = -rInt; dy <= rInt; dy++) {
    for (let dx = -rInt; dx <= rInt; dx++) {
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      // Approximate wide-flank teardrop mask matching drawCometGlyph
      const normX = lx / (r * 0.95);
      const normY = ly / (r * 0.72);
      if (normX * normX + normY * normY <= 1 && lx >= -r * 0.85) {
        const px = Math.round(cx + dx);
        const py = Math.round(cy + dy);
        if (px >= 0 && px < frame.width && py >= 0 && py < frame.height) {
          const idx = (py * frame.width + px) * 4;
          frame.data[idx] = PALETTE_8[outerIdx].rgb[0];
          frame.data[idx + 1] = PALETTE_8[outerIdx].rgb[1];
          frame.data[idx + 2] = PALETTE_8[outerIdx].rgb[2];
        }
      }
    }
  }

  // Head white beacon at +0.42*r (radius 0.30*r)
  drawCircle(
    frame,
    cx + cos * (r * 0.42),
    cy + sin * (r * 0.42),
    r * 0.3,
    [255, 255, 255]
  );

  // Tail inner core dot at -0.30*r (radius 0.25*r)
  drawCircle(
    frame,
    cx - cos * (r * 0.3),
    cy - sin * (r * 0.3),
    r * 0.25,
    PALETTE_8[innerIdx].rgb
  );
}

function renderSyntheticIrisFrame(
  cells: readonly HexCell[],
  symbols: Map<number, CellSymbol>,
  size: number,
  cellRadius: number,
  tick: number,
  shift: Point2D = { x: 0, y: 0 },
  glareAdd = 0
): FrameBuffer {
  const frame = createBlankFrame(size, size);
  for (const cell of cells) {
    const cx = cell.x + shift.x;
    const cy = cell.y + shift.y;
    if (cell.role === 'bullseye') {
      drawCircle(frame, cx, cy, cellRadius * 0.68, [255, 255, 255]);
      drawCircle(frame, cx, cy, cellRadius * 0.44, [0, 0, 0]);
      drawCircle(frame, cx, cy, cellRadius * 0.22, [0, 240, 255]);
    } else if (cell.role === 'anchor') {
      drawCircle(
        frame,
        cx,
        cy,
        cellRadius * 0.85,
        PALETTE_8[cell.cornerIndex % 6].rgb
      );
    } else if (cell.role === 'timing') {
      const on = ((cell.q + cell.r + tick) & 1) === 0;
      drawCircle(
        frame,
        cx,
        cy,
        cellRadius * 0.42,
        on ? [255, 255, 255] : [30, 38, 56]
      );
    } else {
      const sym = symbols.get(cell.index) ?? {
        angleBits: 0,
        outerBits: 3,
        innerBits: 7,
      };
      drawSyntheticComet(
        frame,
        cx,
        cy,
        cellRadius,
        sym.angleBits,
        sym.outerBits,
        sym.innerBits
      );
    }
  }

  if (glareAdd > 0) {
    for (let i = 0; i < frame.data.length; i += 4) {
      frame.data[i] = Math.min(255, frame.data[i] + glareAdd);
      frame.data[i + 1] = Math.min(255, frame.data[i + 1] + glareAdd);
      frame.data[i + 2] = Math.min(255, frame.data[i + 2] + glareAdd);
    }
  }
  return frame;
}

describe('Vision Pipeline — Independent Unit Tests for Stages 1..5', () => {
  const profile = PROFILES['standard-7'];
  const center = { x: profile.canvasSize / 2, y: profile.canvasSize / 2 };
  const cells = buildHexGrid(profile.maxRing, profile.cellRadius, center);

  it('Stage 1 (direct-crop & homography-ransac): maps grid and compensates translational shift', () => {
    const frame = renderSyntheticIrisFrame(
      cells,
      new Map(),
      profile.canvasSize,
      profile.cellRadius,
      0,
      { x: 5, y: -4 }
    );

    const direct = directCropRegistration.run(frame, cells, {
      canonicalSize: profile.canvasSize,
      cellRadius: profile.cellRadius,
      center,
    });
    expect(direct.ok).toBe(true);
    expect(direct.data.samplePoints).toHaveLength(169);

    const homography = createHomographyRansacRegistration().run(frame, cells, {
      canonicalSize: profile.canvasSize,
      cellRadius: profile.cellRadius,
      center,
    });
    expect(homography.ok).toBe(true);
    expect(homography.data.inlierCount).toBeGreaterThanOrEqual(6);

    const bullseyePt = homography.data.samplePoints[0];
    expect(bullseyePt.u).toBeCloseTo(center.x + 5, 0);
    expect(bullseyePt.v).toBeCloseTo(center.y - 4, 0);
  });

  it('Stage 1 Fallback: rejects blank frame with fewer than 4 anchors', () => {
    const blank = createBlankFrame(440, 440);
    const res = createHomographyRansacRegistration().run(blank, cells, {
      canonicalSize: 440,
      cellRadius: 14.5,
      center,
    });
    expect(res.ok).toBe(false);
    expect(res.fallbackUsed).toBe(true);
  });

  it('Stage 2 (timing-seam): detects rolling shutter seam and stitches from prevFrame', () => {
    const f0 = renderSyntheticIrisFrame(
      cells,
      new Map(),
      profile.canvasSize,
      profile.cellRadius,
      0
    );
    const f1 = renderSyntheticIrisFrame(
      cells,
      new Map(),
      profile.canvasSize,
      profile.cellRadius,
      1
    );

    // Create torn frame: top half from f0 (tick=0), bottom half from f1 (tick=1)
    const torn = createBlankFrame(profile.canvasSize, profile.canvasSize);
    const splitRow = 220;
    const offset = splitRow * profile.canvasSize * 4;
    torn.data.set(f0.data.subarray(0, offset), 0);
    torn.data.set(f1.data.subarray(offset), offset);

    const reg = directCropRegistration.run(torn, cells, {
      canonicalSize: profile.canvasSize,
      cellRadius: profile.cellRadius,
      center,
    });

    const pass = passthroughShutter.run(torn, f0, reg.data.samplePoints, 0);
    expect(pass.ok).toBe(true);
    expect(pass.data.seamDetected).toBe(false);

    const stitcher = createTimingSeamShutter('stitch');
    const stitched = stitcher.run(torn, f0, reg.data.samplePoints, 0);
    expect(stitched.ok).toBe(true);
    expect(stitched.data.seamDetected).toBe(true);
    expect(stitched.data.stitched).toBe(true);
    expect(stitched.data.seamY).not.toBeNull();
  });

  it('Stage 3 (spatial-moment): recovers all 8 quantized directions independently', () => {
    for (let angleBits = 0; angleBits < 8; angleBits++) {
      const frame = createBlankFrame(80, 80);
      drawSyntheticComet(frame, 40, 40, 14.5, angleBits, 2, 5);
      const mom = extractCellMoment(frame, 40, 40, 14.5, 0, 0);
      expect(mom.angleBits).toBe(angleBits);
      expect(mom.confidence).toBeGreaterThan(0.25);
    }

    // Fallback check on uniform black patch
    const blank = createBlankFrame(80, 80, 0);
    const emptyMom = extractCellMoment(blank, 40, 40, 14.5, 0, 0);
    expect(emptyMom.confidence).toBe(0);
  });

  it('Stage 4 (dual-tone-color & CCM): recovers Outer/Inner palette indices under veiling glare', () => {
    const syms = new Map<number, CellSymbol>();
    for (const c of cells) {
      if (c.role === 'payload' || c.role === 'header') {
        syms.set(c.index, {
          angleBits: c.index % 8,
          outerBits: (c.index * 3) % 7,
          innerBits: c.index % 2 === 0 ? 4 : 1,
        });
      }
    }

    const frame = renderSyntheticIrisFrame(
      cells,
      syms,
      profile.canvasSize,
      profile.cellRadius,
      0,
      { x: 0, y: 0 },
      35 // Add veiling glare
    );

    const glareOffset = estimateBlackLevelOffset(
      frame,
      center,
      profile.cellRadius
    );
    expect(glareOffset).toBeGreaterThan(15);

    const reg = directCropRegistration.run(frame, cells, {
      canonicalSize: profile.canvasSize,
      cellRadius: profile.cellRadius,
      center,
    });
    const mom = spatialMomentStage.run(
      frame,
      reg.data.samplePoints,
      profile.cellRadius,
      glareOffset
    );
    const colBasic = dualToneBasicStage.run(
      frame,
      reg.data.samplePoints,
      mom.data,
      profile.cellRadius,
      center
    );
    const colCcm = dualToneCcmStage.run(
      frame,
      reg.data.samplePoints,
      mom.data,
      profile.cellRadius,
      center
    );

    expect(colCcm.data.ccmApplied).toBe(true);
    let exactMatches = 0;
    for (const c of cells) {
      const expected = syms.get(c.index);
      const actual = colBasic.data.colors.get(c.index);
      if (
        expected &&
        actual &&
        actual.outerBits === expected.outerBits &&
        actual.innerBits === expected.innerBits
      ) {
        exactMatches++;
      }
    }
    expect(exactMatches).toBe(syms.size);
  });

  it('Stage 1 -> Stage 5 full synthetic vision decode recovers exact DropletPacket', () => {
    const parts = partitionHexGrid(cells);
    const mapper = createV1StandardMapper(crc16CcittCodec);
    const chunks = packBytesToBlocks(encodeUtf8('Stage 1-5 E2E Vision Test!'));
    const txPkt = encodeDroplet(chunks, 123, crc16CcittCodec);
    const symMap = mapper.encodeToCells(txPkt, parts.header, parts.payload);

    const frame = renderSyntheticIrisFrame(
      cells,
      symMap,
      profile.canvasSize,
      profile.cellRadius,
      0,
      { x: 0, y: 0 },
      20
    );

    const s1 = directCropRegistration.run(frame, cells, {
      canonicalSize: profile.canvasSize,
      cellRadius: profile.cellRadius,
      center,
    });
    const s2 = passthroughShutter.run(frame, null, s1.data.samplePoints, 0);
    const glare = estimateBlackLevelOffset(
      s2.data.frame,
      center,
      profile.cellRadius
    );
    const s3 = spatialMomentStage.run(
      s2.data.frame,
      s1.data.samplePoints,
      profile.cellRadius * s1.data.scaleFactor,
      glare
    );
    const s4 = dualToneBasicStage.run(
      s2.data.frame,
      s1.data.samplePoints,
      s3.data,
      profile.cellRadius * s1.data.scaleFactor,
      center
    );
    const s5 = majorityAssemblyStage.run(cells, s3.data, s4.data, mapper);

    expect(s5.ok).toBe(true);
    expect(s5.data.integrityOk).toBe(true);
    expect(s5.data.packet?.seedId).toBe(123);
    expect(s5.data.packet?.kBlocks).toBe(chunks.length);
    expect(Array.from(s5.data.packet!.payload)).toEqual(
      Array.from(txPkt.payload)
    );
  });
});
