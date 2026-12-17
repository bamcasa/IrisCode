import { describe, expect, it } from 'vitest';
import type { FrameBuffer, Point2D } from '@core/spec/types';
import { PRESET_CONFIGS } from '@pipeline/presets';
import { RxPipeline } from '@pipeline/rxPipeline';
import { TxPipeline } from '@pipeline/txPipeline';

/**
 * High-fidelity 2x2 MSAA Cubic-Bezier Canvas2D rasterizer matching browser HTML5 Canvas
 * (evaluates exact bezierCurveTo control points + subpixel anti-aliasing).
 */
function createExactAntialiasedCanvasCtx(width: number, height: number) {
  const SS = 2; // 2x2 subpixel supersampling
  const sw = width * SS;
  const sh = height * SS;
  const hiData = new Uint8Array(sw * sh * 3);

  let fillStyle = '#000000';
  let strokeStyle = '#000000';
  let lineWidth = 1;
  let tx = 0;
  let ty = 0;
  let rot = 0;
  const stack: Array<{ tx: number; ty: number; rot: number }> = [];

  type PathCmd =
    | { type: 'moveTo'; x: number; y: number }
    | { type: 'lineTo'; x: number; y: number }
    | {
        type: 'bezier';
        cp1x: number;
        cp1y: number;
        cp2x: number;
        cp2y: number;
        x: number;
        y: number;
      }
    | { type: 'arc'; x: number; y: number; r: number };

  let cmds: PathCmd[] = [];

  const parseHex = (hex: string): [number, number, number] => {
    const h = hex.replace('#', '');
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  };

  const cubic = (p0: number, p1: number, p2: number, p3: number, t: number) => {
    const u = 1 - t;
    return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
  };

  const toWorld = (lx: number, ly: number): Point2D => {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    return {
      x: tx + lx * c - ly * s,
      y: ty + lx * s + ly * c,
    };
  };

  const fillPolygonHiRes = (polyWorld: Point2D[], rgb: [number, number, number]) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of polyWorld) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    const sx0 = Math.max(0, Math.floor(minX * SS));
    const sx1 = Math.min(sw - 1, Math.ceil(maxX * SS));
    const sy0 = Math.max(0, Math.floor(minY * SS));
    const sy1 = Math.min(sh - 1, Math.ceil(maxY * SS));

    for (let sy = sy0; sy <= sy1; sy++) {
      const wy = (sy + 0.5) / SS;
      for (let sx = sx0; sx <= sx1; sx++) {
        const wx = (sx + 0.5) / SS;
        let inside = false;
        for (let i = 0, j = polyWorld.length - 1; i < polyWorld.length; j = i++) {
          const xi = polyWorld[i].x;
          const yi = polyWorld[i].y;
          const xj = polyWorld[j].x;
          const yj = polyWorld[j].y;
          if (yi > wy !== yj > wy && wx < ((xj - xi) * (wy - yi)) / (yj - yi) + xi) {
            inside = !inside;
          }
        }
        if (inside) {
          const idx = (sy * sw + sx) * 3;
          hiData[idx] = rgb[0];
          hiData[idx + 1] = rgb[1];
          hiData[idx + 2] = rgb[2];
        }
      }
    }
  };

  const fillDiscHiRes = (cx: number, cy: number, r: number, rgb: [number, number, number]) => {
    const r2 = r * r;
    const sx0 = Math.max(0, Math.floor((cx - r) * SS));
    const sx1 = Math.min(sw - 1, Math.ceil((cx + r) * SS));
    const sy0 = Math.max(0, Math.floor((cy - r) * SS));
    const sy1 = Math.min(sh - 1, Math.ceil((cy + r) * SS));

    for (let sy = sy0; sy <= sy1; sy++) {
      const dy = (sy + 0.5) / SS - cy;
      for (let sx = sx0; sx <= sx1; sx++) {
        const dx = (sx + 0.5) / SS - cx;
        if (dx * dx + dy * dy <= r2) {
          const idx = (sy * sw + sx) * 3;
          hiData[idx] = rgb[0];
          hiData[idx + 1] = rgb[1];
          hiData[idx + 2] = rgb[2];
        }
      }
    }
  };

  return {
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(v: string | CanvasGradient | CanvasPattern) {
      if (typeof v === 'string') fillStyle = v;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(v: string | CanvasGradient | CanvasPattern) {
      if (typeof v === 'string') strokeStyle = v;
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(v: number) {
      lineWidth = v;
    },
    save() {
      stack.push({ tx, ty, rot });
    },
    restore() {
      const s = stack.pop();
      if (s) {
        tx = s.tx;
        ty = s.ty;
        rot = s.rot;
      }
    },
    translate(x: number, y: number) {
      tx += x;
      ty += y;
    },
    rotate(angle: number) {
      rot += angle;
    },
    beginPath() {
      cmds = [];
    },
    closePath() {},
    moveTo(x: number, y: number) {
      cmds.push({ type: 'moveTo', x, y });
    },
    lineTo(x: number, y: number) {
      cmds.push({ type: 'lineTo', x, y });
    },
    bezierCurveTo(
      cp1x: number,
      cp1y: number,
      cp2x: number,
      cp2y: number,
      x: number,
      y: number
    ) {
      cmds.push({ type: 'bezier', cp1x, cp1y, cp2x, cp2y, x, y });
    },
    arc(x: number, y: number, r: number) {
      cmds.push({ type: 'arc', x, y, r });
    },
    fill() {
      const rgb = parseHex(fillStyle);
      if (cmds.length === 1 && cmds[0].type === 'arc') {
        const wPt = toWorld(cmds[0].x, cmds[0].y);
        fillDiscHiRes(wPt.x, wPt.y, cmds[0].r, rgb);
        return;
      }

      const poly: Point2D[] = [];
      let curX = 0;
      let curY = 0;
      for (const cmd of cmds) {
        if (cmd.type === 'moveTo' || cmd.type === 'lineTo') {
          curX = cmd.x;
          curY = cmd.y;
          poly.push(toWorld(curX, curY));
        } else if (cmd.type === 'bezier') {
          const STEPS = 24;
          for (let i = 1; i <= STEPS; i++) {
            const t = i / STEPS;
            const bx = cubic(curX, cmd.cp1x, cmd.cp2x, cmd.x, t);
            const by = cubic(curY, cmd.cp1y, cmd.cp2y, cmd.y, t);
            poly.push(toWorld(bx, by));
          }
          curX = cmd.x;
          curY = cmd.y;
        }
      }
      if (poly.length >= 3) {
        fillPolygonHiRes(poly, rgb);
      }
    },
    stroke() {},
    fillRect(x: number, y: number, w: number, h: number) {
      const rgb = parseHex(fillStyle);
      const sx0 = Math.max(0, Math.floor(x * SS));
      const sx1 = Math.min(sw, Math.ceil((x + w) * SS));
      const sy0 = Math.max(0, Math.floor(y * SS));
      const sy1 = Math.min(sh, Math.ceil((y + h) * SS));
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const idx = (sy * sw + sx) * 3;
          hiData[idx] = rgb[0];
          hiData[idx + 1] = rgb[1];
          hiData[idx + 2] = rgb[2];
        }
      }
    },
    getFrameBuffer(
      shake: Point2D = { x: 0, y: 0 },
      glarePercent = 0
    ): FrameBuffer {
      const out = new Uint8ClampedArray(width * height * 4);
      const shiftSX = Math.round(shake.x * SS);
      const shiftSY = Math.round(shake.y * SS);
      const glareAlphaTop = glarePercent * 0.0035;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let rSum = 0;
          let gSum = 0;
          let bSum = 0;
          for (let dy = 0; dy < SS; dy++) {
            for (let dx = 0; dx < SS; dx++) {
              const sy = Math.max(0, Math.min(sh - 1, y * SS + dy - shiftSY));
              const sx = Math.max(0, Math.min(sw - 1, x * SS + dx - shiftSX));
              const idx = (sy * sw + sx) * 3;
              rSum += hiData[idx];
              gSum += hiData[idx + 1];
              bSum += hiData[idx + 2];
            }
          }
          let r = rSum / (SS * SS);
          let g = gSum / (SS * SS);
          let b = bSum / (SS * SS);

          // Diagonal linear glare gradient matching VirtualOpticalChannel
          if (glarePercent > 0) {
            const t = (x + y) / (width + height);
            const alpha = Math.max(0, glareAlphaTop * (1 - t));
            r = r * (1 - alpha) + 255 * alpha;
            g = g * (1 - alpha) + 255 * alpha;
            b = b * (1 - alpha) + 255 * alpha;
          }

          const oIdx = (y * width + x) * 4;
          out[oIdx] = Math.round(r);
          out[oIdx + 1] = Math.round(g);
          out[oIdx + 2] = Math.round(b);
          out[oIdx + 3] = 255;
        }
      }
      return { width, height, data: out };
    },
  };
}

// Exact default message from LoopbackView.tsx (produces K = 18 = 0x12 => K_lo = 2)
const LOOPBACK_DEFAULT_MSG =
  '안녕하세요! IrisCode v1.0 모듈형 광학 카메라 통신 MVP입니다. 물리·전송·비전 Stage 1~5가 독립 모듈로 작동하며 중간 프레임을 놓쳐도 100% 복원됩니다! 🚀✨';

describe('Virtual Loopback Regression — Exact Antialiased Bezier & All Nibbles 0..F', () => {
  it('Criteria 1 (0-Noise): glare<=5, ccm===true, 100% Seed/K/Payload match across problematic seeds (0x73..0xAF) and full Fountain decode', () => {
    const sel = PRESET_CONFIGS['standard-v1'].selection;
    const tx = new TxPipeline(sel, LOOPBACK_DEFAULT_MSG);
    const rx = new RxPipeline(sel);
    const prof = tx.getModules().profile;
    expect(tx.getSnapshot().kBlocks).toBe(18); // 0x12 => K_hi=1, K_lo=2

    const canvasCtx = createExactAntialiasedCanvasCtx(
      prof.canvasSize,
      prof.canvasSize
    );

    // Advance seed to 114 so we sweep 115..175 (0x73..0xAF: covers nibbles 2, 9, A, E in both S_hi and S_lo!)
    while (tx.getSnapshot().seedId < 114) {
      tx.stepFrame();
    }

    let testedFrames = 0;
    let passedFrames = 0;

    for (let i = 0; i < 62; i++) {
      tx.stepFrame();
      tx.render(canvasCtx, 1.0);
      const txSnap = tx.getSnapshot();
      const txPkt = txSnap.lastPacket!;
      const fb = canvasCtx.getFrameBuffer({ x: 0, y: 0 }, 0);

      const trace = rx.processFrame(fb, txSnap.frameTick, txPkt);
      testedFrames++;

      expect(trace.stage4).toBeDefined();
      expect(trace.stage4!.data.glareOffset).toBeLessThanOrEqual(5);
      expect(trace.stage4!.data.ccmApplied).toBe(true);

      expect(trace.stage5).toBeDefined();
      expect(trace.stage5!.ok).toBe(true);
      const rxPkt = trace.stage5!.data.packet!;
      expect(rxPkt.seedId).toBe(txPkt.seedId);
      expect(rxPkt.kBlocks).toBe(18);
      expect(Array.from(rxPkt.payload)).toEqual(Array.from(txPkt.payload));
      passedFrames++;
    }

    expect(passedFrames).toBe(testedFrames);
    expect(rx.getSnapshot().decoderState.isDecoded).toBe(true);
    expect(rx.getSnapshot().decodedText).toBe(LOOPBACK_DEFAULT_MSG);
  });

  it('Criteria 2 (Noisy Loopback: blur=15%, glare=20%, loss=15%): reliably passes Stage 5 and completes full 18/18 Fountain decode', () => {
    const sel = PRESET_CONFIGS['standard-v1'].selection;
    const tx = new TxPipeline(sel, LOOPBACK_DEFAULT_MSG);
    const rx = new RxPipeline(sel);
    const prof = tx.getModules().profile;
    const canvasCtx = createExactAntialiasedCanvasCtx(
      prof.canvasSize,
      prof.canvasSize
    );

    // Deterministic pseudo-random shake & 15% packet drop sequence
    let step = 0;
    let nonDroppedAttempts = 0;
    let stage5Passes = 0;

    while (!rx.getSnapshot().decoderState.isDecoded && step < 120) {
      step++;
      tx.render(canvasCtx, 1.0);
      const txSnap = tx.getSnapshot();

      // Simulate 15% rolling-shutter tear / packet loss
      const isLost = step % 7 === 0;
      if (!isLost) {
        nonDroppedAttempts++;
        const shakeX = Math.sin(step * 1.7) * (15 * 0.04); // +/- 0.6 px shake (blur=15%)
        const shakeY = Math.cos(step * 2.3) * (15 * 0.04);
        const fb = canvasCtx.getFrameBuffer({ x: shakeX, y: shakeY }, 20); // glare=20%
        const trace = rx.processFrame(fb, txSnap.frameTick, txSnap.lastPacket);
        if (trace.stage5?.ok) stage5Passes++;
      }

      tx.stepFrame();
    }

    expect(stage5Passes / nonDroppedAttempts).toBeGreaterThanOrEqual(0.95);
    expect(rx.getSnapshot().decoderState.isDecoded).toBe(true);
    expect(rx.getSnapshot().decodedText).toBe(LOOPBACK_DEFAULT_MSG);
  });
});
