/**
 * Virtual Optical Channel Simulator
 * Applies Gaussian shake/blur, veiling glare gradient, and rolling shutter seam/frame drops
 * between TxCanvas and RxCanvas in single-screen loopback mode.
 */

import type { FrameBuffer } from '../core/spec/types';

export interface VirtualChannelParams {
  /** 0..60 */
  blurPercent: number;
  /** 0..70 */
  glarePercent: number;
  /** 0..70 */
  lossPercent: number;
  /** 'seam-tear' mixes prev & curr frames around a random seamY (testable by Stage 2 stitch) */
  tearMode: 'seam-tear' | 'hard-drop';
}

export interface VirtualChannelResult {
  readonly frame: FrameBuffer;
  readonly seamSimulated: boolean;
  readonly seamY: number | null;
  readonly shakeOffset: { x: number; y: number };
}

export class VirtualOpticalChannel {
  private prevCanvas: HTMLCanvasElement | null = null;

  reset(): void {
    this.prevCanvas = null;
  }

  simulate(
    txCanvas: HTMLCanvasElement,
    rxCanvas: HTMLCanvasElement,
    params: VirtualChannelParams
  ): VirtualChannelResult {
    const w = rxCanvas.width;
    const h = rxCanvas.height;
    const rxCtx = rxCanvas.getContext('2d', { willReadFrequently: true });
    if (!rxCtx) {
      throw new Error('Could not acquire 2D context for rxCanvas');
    }

    rxCtx.clearRect(0, 0, w, h);

    // 1. Gaussian Shake & Motion Blur
    const shakeX = (Math.random() - 0.5) * (params.blurPercent * 0.08);
    const shakeY = (Math.random() - 0.5) * (params.blurPercent * 0.08);

    rxCtx.save();
    if (params.blurPercent > 20) {
      rxCtx.filter = `blur(${(params.blurPercent - 15) * 0.03}px)`;
    }
    rxCtx.drawImage(txCanvas, shakeX, shakeY, w, h);
    rxCtx.restore();

    // 2. Illumination Gradient & Veiling Glare
    if (params.glarePercent > 0) {
      const grad = rxCtx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(
        0,
        `rgba(255, 255, 255, ${params.glarePercent * 0.0035})`
      );
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      rxCtx.fillStyle = grad;
      rxCtx.fillRect(0, 0, w, h);
    }

    // 3. Rolling Shutter Seam / Packet Loss
    let seamSimulated = false;
    let seamY: number | null = null;
    const isTorn = Math.random() * 100 < params.lossPercent;

    if (isTorn) {
      seamSimulated = true;
      seamY = Math.floor(h * 0.2 + Math.random() * (h * 0.6));

      if (params.tearMode === 'seam-tear' && this.prevCanvas) {
        // Upper portion comes from previous frame, lower portion from current frame
        rxCtx.save();
        rxCtx.beginPath();
        rxCtx.rect(0, 0, w, seamY);
        rxCtx.clip();
        rxCtx.drawImage(this.prevCanvas, 0, 0, w, h);
        rxCtx.restore();
      } else {
        // Hard-drop: corrupt band across seamY so integrity check drops it
        rxCtx.fillStyle = 'rgba(255, 0, 122, 0.45)';
        rxCtx.fillRect(0, seamY - 12, w, 24);
      }
    }

    // Save clean copy of current tx frame for next seam simulation
    if (!this.prevCanvas) {
      this.prevCanvas = document.createElement('canvas');
    }
    if (this.prevCanvas.width !== w || this.prevCanvas.height !== h) {
      this.prevCanvas.width = w;
      this.prevCanvas.height = h;
    }
    const prevCtx = this.prevCanvas.getContext('2d');
    if (prevCtx) {
      prevCtx.clearRect(0, 0, w, h);
      prevCtx.drawImage(txCanvas, 0, 0, w, h);
    }

    const imageData = rxCtx.getImageData(0, 0, w, h);

    // Draw visual seam indicator AFTER extracting ImageData so it serves as UI overlay only
    if (seamSimulated && seamY !== null) {
      rxCtx.save();
      rxCtx.strokeStyle = '#ff007a';
      rxCtx.lineWidth = 1.5;
      rxCtx.beginPath();
      rxCtx.moveTo(0, seamY);
      rxCtx.lineTo(w, seamY);
      rxCtx.stroke();
      rxCtx.restore();
    }

    return {
      frame: { width: w, height: h, data: imageData.data },
      seamSimulated,
      seamY,
      shakeOffset: { x: shakeX, y: shakeY },
    };
  }
}
