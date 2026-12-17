import { useEffect, useRef, useState } from 'react';
import { VirtualOpticalChannel } from '../../channel/virtualOpticalChannel';
import type { FrameBuffer } from '../../core/spec/types';
import type { AlgorithmSelection } from '../../pipeline/presets';
import { RxPipeline, type RxSnapshot } from '../../pipeline/rxPipeline';
import { TxPipeline, type TxSnapshot } from '../../pipeline/txPipeline';
import { LogConsolePanel } from '../components/LogConsolePanel';
import { TelemetryPanel } from '../components/TelemetryPanel';

interface Props {
  selection: AlgorithmSelection;
  onExportFrameToWorkbench?: (frame: FrameBuffer, tick: number) => void;
}

const DEFAULT_MSG =
  '안녕하세요! IrisCode v1.0 모듈형 광학 카메라 통신 MVP입니다. 물리·전송·비전 Stage 1~5가 독립 모듈로 작동하며 중간 프레임을 놓쳐도 100% 복원됩니다! 🚀✨';

export function LoopbackView({ selection, onExportFrameToWorkbench }: Props) {
  const [message, setMessage] = useState(DEFAULT_MSG);
  const [fps, setFps] = useState(15);
  const [paused, setPaused] = useState(false);
  const [blur, setBlur] = useState(12);
  const [glare, setGlare] = useState(15);
  const [loss, setLoss] = useState(15);
  const [tearMode, setTearMode] = useState<'seam-tear' | 'hard-drop'>('seam-tear');

  const txCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const txRef = useRef<TxPipeline | null>(null);
  const rxRef = useRef<RxPipeline | null>(null);
  const channelRef = useRef<VirtualOpticalChannel>(new VirtualOpticalChannel());
  const lastFrameRef = useRef<{ frame: FrameBuffer; tick: number } | null>(null);

  const [txSnap, setTxSnap] = useState<TxSnapshot | null>(null);
  const [rxSnap, setRxSnap] = useState<RxSnapshot | null>(null);

  // Initialize pipelines once
  if (!txRef.current) {
    txRef.current = new TxPipeline(selection, message);
  }
  if (!rxRef.current) {
    rxRef.current = new RxPipeline(
      selection,
      txRef.current.getSnapshot().kBlocks
    );
  }

  // Hot-swap algorithm selection without losing UI state
  useEffect(() => {
    const tx = txRef.current!;
    const rx = rxRef.current!;
    tx.updateSelection(selection);
    rx.updateSelection(selection);
    rx.setExternalKBlocks(tx.getSnapshot().kBlocks);
    channelRef.current.reset();
    setTxSnap(tx.getSnapshot());
    setRxSnap(rx.getSnapshot());
  }, [selection]);

  const handleReset = () => {
    const tx = txRef.current!;
    const rx = rxRef.current!;
    tx.setMessage(message);
    rx.setExternalKBlocks(tx.getSnapshot().kBlocks);
    rx.reset(selection.frameMapperId === 'legacy-baseline' ? tx.getSnapshot().kBlocks : 0);
    channelRef.current.reset();
    setTxSnap(tx.getSnapshot());
    setRxSnap(rx.getSnapshot());
  };

  // Animation + optical loopback tick
  const paramsRef = useRef({ fps, paused, blur, glare, loss, tearMode });
  paramsRef.current = { fps, paused, blur, glare, loss, tearMode };

  useEffect(() => {
    let rafId = 0;
    let lastPacketTime = performance.now();

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      const { fps: curFps, paused: isPaused, blur: b, glare: g, loss: l, tearMode: tm } =
        paramsRef.current;
      if (isPaused) return;

      const txCanvas = txCanvasRef.current;
      const rxCanvas = rxCanvasRef.current;
      const tx = txRef.current;
      const rx = rxRef.current;
      if (!txCanvas || !rxCanvas || !tx || !rx) return;

      const txCtx = txCanvas.getContext('2d', { willReadFrequently: true });
      if (!txCtx) return;

      const interval = 1000 / curFps;
      const elapsed = now - lastPacketTime;
      const interpAlpha = Math.min(1, elapsed / interval);

      tx.render(txCtx, interpAlpha);

      if (elapsed >= interval) {
        tx.render(txCtx, 1.0);
        const snap = tx.getSnapshot();

        const simRes = channelRef.current.simulate(txCanvas, rxCanvas, {
          blurPercent: b,
          glarePercent: g,
          lossPercent: l,
          tearMode: tm,
        });
        lastFrameRef.current = { frame: simRes.frame, tick: snap.frameTick };

        const trace = rx.processFrame(simRes.frame, snap.frameTick, snap.lastPacket);
        // Draw subtle verification ring overlay on rxCanvas
        const rxCtx = rxCanvas.getContext('2d');
        if (rxCtx) {
          const prof = rx.getModules().profile;
          rxCtx.save();
          rxCtx.strokeStyle = trace.stage5?.data.integrityOk
            ? 'rgba(0, 230, 118, 0.55)'
            : 'rgba(255, 0, 122, 0.55)';
          rxCtx.lineWidth = 2;
          rxCtx.beginPath();
          rxCtx.arc(
            prof.canvasSize / 2,
            prof.canvasSize / 2,
            prof.maxRing * prof.cellRadius * 1.75,
            0,
            Math.PI * 2
          );
          rxCtx.stroke();
          rxCtx.restore();
        }

        tx.stepFrame();
        setTxSnap(tx.getSnapshot());
        setRxSnap(rx.getSnapshot());
        lastPacketTime = now;
      }
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const profile = txRef.current.getModules().profile;
  const payloadCellCount = txSnap?.payloadCellCount ?? 108;
  const rawKbps = ((payloadCellCount * 9 * fps) / 8 / 1024).toFixed(1);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="main-grid">
      {/* Left: Transmitter */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">📡 송신기 (IrisCode Encoder)</div>
          <span className="badge">
            {selection.frameMapperId === 'v1-standard'
              ? 'In-Band K · CRC-16'
              : 'Legacy Header'}
          </span>
        </div>

        <div className="canvas-wrap">
          <canvas
            ref={txCanvasRef}
            width={profile.canvasSize}
            height={profile.canvasSize}
          />
        </div>

        <div className="controls">
          <div className="control-row">
            <label>
              <span>전송할 원본 데이터 (UTF-8)</span>
              <span className="val">{txSnap?.payloadBytes ?? 0} Bytes (K={txSnap?.kBlocks ?? 0})</span>
            </label>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>

          <div className="btn-row">
            <button type="button" className="btn primary grow" onClick={handleReset}>
              ⚡ 재인코딩 &amp; 스트림 리셋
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
              <span>송출 프레임 속도 (FPS)</span>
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

          <div className="stats-grid">
            <div className="stat-box">
              <div className="stat-label">현재 Seed ID</div>
              <div className="stat-val">#{txSnap?.seedId ?? 1}</div>
            </div>
            <div className="stat-box">
              <div className="stat-label">유효 데이터 셀</div>
              <div className="stat-val">{payloadCellCount} 셀</div>
            </div>
            <div className="stat-box">
              <div className="stat-label">이론 대역폭</div>
              <div className="stat-val">{rawKbps} KB/s</div>
            </div>
          </div>
        </div>
      </div>

      {/* Right: Virtual Channel & Receiver */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">🔍 수신기 (Vision Stage 1~5 &amp; Fountain)</div>
          <div className="btn-row">
            {onExportFrameToWorkbench && (
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  if (lastFrameRef.current) {
                    onExportFrameToWorkbench(
                      lastFrameRef.current.frame,
                      lastFrameRef.current.tick
                    );
                  }
                }}
              >
                🧪 현재 프레임 워크벤치로 보내기
              </button>
            )}
          </div>
        </div>

        <div className="canvas-wrap">
          <canvas
            ref={rxCanvasRef}
            width={profile.canvasSize}
            height={profile.canvasSize}
          />
        </div>

        <div className="controls">
          <div className="control-row">
            <label>
              <span>🌀 손떨림 &amp; 모션 블러 강도</span>
              <span className="val">{blur}%</span>
            </label>
            <input
              type="range"
              min={0}
              max={60}
              value={blur}
              onChange={(e) => setBlur(Number(e.target.value))}
            />
          </div>

          <div className="control-row">
            <label>
              <span>💡 조명 그라데이션 &amp; 빛 반사 (Glare)</span>
              <span className="val">{glare}%</span>
            </label>
            <input
              type="range"
              min={0}
              max={70}
              value={glare}
              onChange={(e) => setGlare(Number(e.target.value))}
            />
          </div>

          <div className="control-row">
            <label>
              <span>✂️ 롤링 셔터 / 패킷 손실 확률</span>
              <span className="val">{loss}%</span>
            </label>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                type="range"
                min={0}
                max={70}
                value={loss}
                onChange={(e) => setLoss(Number(e.target.value))}
              />
              <select
                value={tearMode}
                onChange={(e) =>
                  setTearMode(e.target.value as 'seam-tear' | 'hard-drop')
                }
                style={{ width: 155 }}
              >
                <option value="seam-tear">Seam Tear (Stitch 가능)</option>
                <option value="hard-drop">Hard Band Drop</option>
              </select>
            </div>
          </div>
        </div>

        {rxSnap && <TelemetryPanel snapshot={rxSnap} />}
      </div>
    </div>

    {rxSnap && rxRef.current && (
      <LogConsolePanel logs={rxSnap.logs} logger={rxRef.current.getLogger()} />
    )}
    </div>
  );
}
