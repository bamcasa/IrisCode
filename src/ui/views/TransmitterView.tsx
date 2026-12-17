import { useEffect, useRef, useState } from 'react';
import type { AlgorithmSelection } from '../../pipeline/presets';
import { TxPipeline, type TxSnapshot } from '../../pipeline/txPipeline';

interface Props {
  selection: AlgorithmSelection;
}

export function TransmitterView({ selection }: Props) {
  const [message, setMessage] = useState(
    'IrisCode Independent Optical Stream — 스마트폰 카메라 스캔용 송신 화면입니다.'
  );
  const [fps, setFps] = useState(12);
  const [paused, setPaused] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const txRef = useRef<TxPipeline | null>(null);
  if (!txRef.current) {
    txRef.current = new TxPipeline(selection, message);
  }
  const [snap, setSnap] = useState<TxSnapshot>(() => txRef.current!.getSnapshot());

  useEffect(() => {
    txRef.current!.updateSelection(selection);
    setSnap(txRef.current!.getSnapshot());
  }, [selection]);

  const paramsRef = useRef({ fps, paused });
  paramsRef.current = { fps, paused };

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      const { fps: curFps, paused: isPaused } = paramsRef.current;
      if (isPaused) return;
      const canvas = canvasRef.current;
      const tx = txRef.current;
      if (!canvas || !tx) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const interval = 1000 / curFps;
      const elapsed = now - lastTime;
      const alpha = Math.min(1, elapsed / interval);
      tx.render(ctx, alpha);

      if (elapsed >= interval) {
        tx.render(ctx, 1.0);
        tx.stepFrame();
        setSnap(tx.getSnapshot());
        lastTime = now;
      }
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const profile = txRef.current.getModules().profile;

  return (
    <div className="main-grid">
      <div className="card" style={{ maxWidth: 620, margin: '0 auto', width: '100%' }}>
        <div className="card-header">
          <div className="card-title">📡 독립 송신기 (Standalone Transmitter)</div>
          <span className="badge ok">
            Seed #{snap.seedId} · K={snap.kBlocks}
          </span>
        </div>

        <div className="canvas-wrap" style={{ maxHeight: 500 }}>
          <canvas
            ref={canvasRef}
            width={profile.canvasSize}
            height={profile.canvasSize}
          />
        </div>

        <div className="controls">
          <div className="control-row">
            <label>
              <span>송신 메시지 (UTF-8)</span>
              <span className="val">{snap.payloadBytes} Bytes</span>
            </label>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>

          <div className="btn-row">
            <button
              type="button"
              className="btn primary grow"
              onClick={() => {
                txRef.current!.setMessage(message);
                setSnap(txRef.current!.getSnapshot());
              }}
            >
              ⚡ 메시지 적용 &amp; 재시작
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => setPaused((p) => !p)}
            >
              {paused ? '▶️ 재개' : '⏸ 일시정지'}
            </button>
          </div>

          <div className="control-row">
            <label>
              <span>송출 FPS (실물 카메라 권장: 8~15 FPS)</span>
              <span className="val">{fps} FPS</span>
            </label>
            <input
              type="range"
              min={2}
              max={30}
              value={fps}
              onChange={(e) => setFps(Number(e.target.value))}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
