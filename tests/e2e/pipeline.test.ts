import { describe, expect, it } from 'vitest';
import { GLYPH_DRAW_SCALE, PALETTE_8 } from '@core/spec/constants';
import type { FrameBuffer, HexCell, Point2D } from '@core/spec/types';
import { PRESET_CONFIGS } from '@pipeline/presets';
import { RxPipeline } from '@pipeline/rxPipeline';
import { TxPipeline } from '@pipeline/txPipeline';

/**
 * Software Canvas2D mock implementing Canvas2DLike directly onto an RGBA FrameBuffer
 * so TxPipeline.render() + RxPipeline.processFrame() can run E2E in Node without DOM.
 */
function createSoftwareCanvasCtx(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  let fillStyle = '#000000';
  let strokeStyle = '#000000';
  let lineWidth = 1;
  let tx = 0;
  let ty = 0;
  let rot = 0;
  const stack: Array<{ tx: number; ty: number; rot: number }> = [];

  type Cmd =
    | { type: 'moveTo'; x: number; y: number }
    | { type: 'lineTo'; x: number; y: number }
    | { type: 'arc'; x: number; y: number; r: number }
    | { type: 'bezier'; cp1x: number; cp1y: number; cp2x: number; cp2y: number; x: number; y: number };
  let cmds: Cmd[] = [];

  const parseHex = (hex: string): [number, number, number] => {
    const h = hex.replace('#', '');
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  };

  const setPx = (x: number, y: number, rgb: [number, number, number]) => {
    const px = Math.round(x);
    const py = Math.round(y);
    if (px < 0 || px >= width || py < 0 || py >= height) return;
    const idx = (py * width + px) * 4;
    data[idx] = rgb[0];
    data[idx + 1] = rgb[1];
    data[idx + 2] = rgb[2];
    data[idx + 3] = 255;
  };

  const drawDisc = (cx: number, cy: number, r: number, rgb: [number, number, number]) => {
    const r2 = r * r;
    for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) {
      for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
        if (dx * dx + dy * dy <= r2) {
          setPx(cx + dx, cy + dy, rgb);
        }
      }
    }
  };

  const ctx = {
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
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const toWorld = (lx: number, ly: number): Point2D => ({
        x: tx + lx * cos - ly * sin,
        y: ty + lx * sin + ly * cos,
      });

      if (cmds.length === 1 && cmds[0].type === 'arc') {
        const wPt = toWorld(cmds[0].x, cmds[0].y);
        drawDisc(wPt.x, wPt.y, cmds[0].r, rgb);
      } else if (cmds.some((c) => c.type === 'bezier')) {
        // Comet body approximation matching drawCometGlyph
        const rApprox = 14.5 * GLYPH_DRAW_SCALE;
        const bound = Math.ceil(rApprox * 1.1);
        for (let dy = -bound; dy <= bound; dy++) {
          for (let dx = -bound; dx <= bound; dx++) {
            const lx = dx * cos + dy * sin;
            const ly = -dx * sin + dy * cos;
            const nx = lx / (rApprox * 0.95);
            const ny = ly / (rApprox * 0.65);
            if (nx * nx + ny * ny <= 1 && lx >= -rApprox * 0.85) {
              setPx(tx + dx, ty + dy, rgb);
            }
          }
        }
      }
    },
    stroke() {},
    fillRect(x: number, y: number, w: number, h: number) {
      const rgb = parseHex(fillStyle);
      for (let py = y; py < y + h; py++) {
        for (let px = x; px < x + w; px++) {
          setPx(px, py, rgb);
        }
      }
    },
    getFrameBuffer(): FrameBuffer {
      return { width, height, data: new Uint8ClampedArray(data) };
    },
  };

  return ctx;
}

describe('E2E Modular Pipelines (TxPipeline -> RxPipeline)', () => {
  const testMessage = 'IrisCode E2E Pipeline Verification 🚀 테스트 2026!';

  it('standard-v1 preset decodes full message with zero external K sharing and 25% frame drops', () => {
    const sel = PRESET_CONFIGS['standard-v1'].selection;
    const tx = new TxPipeline(sel, testMessage);
    const rx = new RxPipeline(sel); // no K passed!
    const prof = tx.getModules().profile;
    const swCtx = createSoftwareCanvasCtx(prof.canvasSize, prof.canvasSize);

    let step = 0;
    while (!rx.getSnapshot().decoderState.isDecoded && step < 250) {
      step++;
      tx.render(swCtx, 1.0);
      const tick = tx.getSnapshot().frameTick;
      const fb = swCtx.getFrameBuffer();

      // Drop every 4th frame
      if (step % 4 !== 0) {
        rx.processFrame(fb, tick);
      }
      tx.stepFrame();
    }

    expect(rx.getSnapshot().decoderState.isDecoded).toBe(true);
    expect(rx.getSnapshot().decodedText).toBe(testMessage);
  });

  it('baseline-legacy preset decodes full message using Checksum-8 & legacy header', () => {
    const sel = PRESET_CONFIGS['baseline-legacy'].selection;
    const tx = new TxPipeline(sel, testMessage);
    const rx = new RxPipeline(sel, tx.getSnapshot().kBlocks);
    const prof = tx.getModules().profile;
    const swCtx = createSoftwareCanvasCtx(prof.canvasSize, prof.canvasSize);

    let step = 0;
    while (!rx.getSnapshot().decoderState.isDecoded && step < 250) {
      step++;
      tx.render(swCtx, 1.0);
      const tick = tx.getSnapshot().frameTick;
      rx.processFrame(swCtx.getFrameBuffer(), tick);
      tx.stepFrame();
    }

    expect(rx.getSnapshot().decoderState.isDecoded).toBe(true);
    expect(rx.getSnapshot().decodedText).toBe(testMessage);
  });

  it('draft-robust preset (Homography + Seam Stitch + CCM) stitches torn frames and decodes', () => {
    const sel = PRESET_CONFIGS['draft-robust'].selection;
    const tx = new TxPipeline(sel, testMessage);
    const rx = new RxPipeline(sel);
    const prof = tx.getModules().profile;
    const swCtx = createSoftwareCanvasCtx(prof.canvasSize, prof.canvasSize);

    let prevFb: FrameBuffer | null = null;
    let step = 0;
    while (!rx.getSnapshot().decoderState.isDecoded && step < 250) {
      step++;
      tx.render(swCtx, 1.0);
      const tick = tx.getSnapshot().frameTick;
      let fb = swCtx.getFrameBuffer();

      // Inject rolling shutter tear on every 3rd frame after frame 1
      if (prevFb && step % 3 === 0) {
        const torn = new Uint8ClampedArray(fb.data.length);
        const splitOffset = Math.floor(prof.canvasSize / 2) * prof.canvasSize * 4;
        torn.set(prevFb.data.subarray(0, splitOffset), 0);
        torn.set(fb.data.subarray(splitOffset), splitOffset);
        fb = { width: fb.width, height: fb.height, data: torn };
      }

      rx.processFrame(fb, tick);
      prevFb = swCtx.getFrameBuffer();
      tx.stepFrame();
    }

    expect(rx.getSnapshot().decoderState.isDecoded).toBe(true);
    expect(rx.getSnapshot().decodedText).toBe(testMessage);
  });
});

// Keep imports referenced cleanly
void (null as unknown as HexCell);
void PALETTE_8;
