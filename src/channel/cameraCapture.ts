/**
 * WebRTC Smartphone / Webcam Video Capture Adapter
 */

import type { FrameBuffer } from '../core/spec/types';

export class CameraCaptureAdapter {
  private stream: MediaStream | null = null;

  async start(videoEl: HTMLVideoElement): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('이 브라우저는 카메라 캡처(getUserMedia)를 지원하지 않습니다.');
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 720 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
      },
      audio: false,
    });

    videoEl.srcObject = this.stream;
    await videoEl.play();
  }

  stop(videoEl?: HTMLVideoElement | null): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (videoEl) {
      videoEl.srcObject = null;
    }
  }

  isActive(): boolean {
    return this.stream !== null;
  }

  captureSquareFrame(
    videoEl: HTMLVideoElement,
    canvasEl: HTMLCanvasElement
  ): FrameBuffer | null {
    if (videoEl.readyState < 2 || videoEl.videoWidth === 0) {
      return null;
    }
    const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const minDim = Math.min(vw, vh);
    const sx = (vw - minDim) / 2;
    const sy = (vh - minDim) / 2;

    ctx.drawImage(
      videoEl,
      sx,
      sy,
      minDim,
      minDim,
      0,
      0,
      canvasEl.width,
      canvasEl.height
    );

    const imgData = ctx.getImageData(0, 0, canvasEl.width, canvasEl.height);
    return {
      width: canvasEl.width,
      height: canvasEl.height,
      data: imgData.data,
    };
  }
}
