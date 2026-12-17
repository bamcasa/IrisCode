import { useEffect, useRef, useState } from 'react';
import { CameraCaptureAdapter } from '../../channel/cameraCapture';
import type { AlgorithmSelection } from '../../pipeline/presets';
import { RxPipeline, type RxSnapshot } from '../../pipeline/rxPipeline';
import { LogConsolePanel } from '../components/LogConsolePanel';
import { TelemetryPanel } from '../components/TelemetryPanel';

interface Props {
  selection: AlgorithmSelection;
}

export function CameraReceiverView({ selection }: Props) {
  const [camActive, setCamActive] = useState(false);
  const [statusMsg, setStatusMsg] = useState('카메라 대기 중');
  const [externalK, setExternalK] = useState(5);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef<CameraCaptureAdapter>(new CameraCaptureAdapter());
  const rxRef = useRef<RxPipeline | null>(null);
  if (!rxRef.current) {
    rxRef.current = new RxPipeline(selection, externalK);
  }
  const [rxSnap, setRxSnap] = useState<RxSnapshot>(() => rxRef.current!.getSnapshot());

  useEffect(() => {
    rxRef.current!.updateSelection(selection);
    if (selection.frameMapperId === 'legacy-baseline') {
      rxRef.current!.setExternalKBlocks(externalK);
    }
    setRxSnap(rxRef.current!.getSnapshot());
  }, [selection, externalK]);

  useEffect(() => {
    return () => {
      camRef.current.stop(videoRef.current);
    };
  }, []);

  useEffect(() => {
    if (!camActive) return;
    let rafId = 0;
    let lastScan = 0;

    const scanLoop = (now: number) => {
      rafId = requestAnimationFrame(scanLoop);
      if (now - lastScan < 40) return; // up to ~25 scans/sec
      lastScan = now;

      const video = videoRef.current;
      const canvas = canvasRef.current;
      const rx = rxRef.current;
      if (!video || !canvas || !rx) return;

      const frame = camRef.current.captureSquareFrame(video, canvas);
      if (!frame) return;

      const trace = rx.processFrame(frame);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const prof = rx.getModules().profile;
        ctx.save();
        ctx.strokeStyle = trace.stage5?.data.integrityOk
          ? 'rgba(0, 230, 118, 0.7)'
          : 'rgba(0, 240, 255, 0.45)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(
          prof.canvasSize / 2,
          prof.canvasSize / 2,
          prof.maxRing * prof.cellRadius * 1.75,
          0,
          Math.PI * 2
        );
        ctx.stroke();
        ctx.restore();
      }
      setRxSnap(rx.getSnapshot());
    };

    rafId = requestAnimationFrame(scanLoop);
    return () => cancelAnimationFrame(rafId);
  }, [camActive]);

  const startCamera = async () => {
    if (!videoRef.current) return;
    try {
      await camRef.current.start(videoRef.current);
      setCamActive(true);
      setStatusMsg('📷 라이브 카메라 스캔 중');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMsg(`카메라 실패: ${msg}`);
    }
  };

  const stopCamera = () => {
    camRef.current.stop(videoRef.current);
    setCamActive(false);
    setStatusMsg('카메라 정지됨');
  };

  const profile = rxRef.current.getModules().profile;

  return (
    <div className="main-grid">
      <div className="card" style={{ maxWidth: 680, margin: '0 auto', width: '100%' }}>
        <div className="card-header">
          <div className="card-title">📷 실물 카메라 수신기 (WebRTC Scanner)</div>
          <span className={`badge ${camActive ? 'ok' : ''}`}>{statusMsg}</span>
        </div>

        <div className="canvas-wrap" style={{ maxHeight: 440 }}>
          <canvas
            ref={canvasRef}
            width={profile.canvasSize}
            height={profile.canvasSize}
          />
          <video ref={videoRef} playsInline muted style={{ display: 'none' }} />
        </div>

        <div className="controls">
          <div className="btn-row">
            <button
              type="button"
              className="btn primary grow"
              onClick={startCamera}
              disabled={camActive}
            >
              📷 카메라 켜기
            </button>
            <button
              type="button"
              className="btn danger"
              onClick={stopCamera}
              disabled={!camActive}
            >
              ⏹ 카메라 끄기
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                rxRef.current!.reset(
                  selection.frameMapperId === 'legacy-baseline' ? externalK : 0
                );
                setRxSnap(rxRef.current!.getSnapshot());
              }}
            >
              🔄 디코더 리셋
            </button>
          </div>

          {selection.frameMapperId === 'legacy-baseline' && (
            <div className="field-group">
              <label>Legacy 모드용 외부 K_BLOCKS 지정</label>
              <input
                type="number"
                min={1}
                max={250}
                value={externalK}
                onChange={(e) => setExternalK(Math.max(1, Number(e.target.value)))}
              />
            </div>
          )}

          <p style={{ fontSize: '0.78rem', color: 'var(--muted)', lineHeight: 1.45 }}>
            ※ 다른 화면에서 &quot;독립 송신기&quot; 탭을 띄워놓고 카메라의 시안 가이드 원에
            격자를 맞춰 비추세요. <code>v1-standard</code> 모드에서는 블록 수(K)가 헤더에
            포함되어 사전 설정 없이 자동 복원됩니다.
          </p>
        </div>

        <TelemetryPanel snapshot={rxSnap} />
      </div>
      {rxRef.current && (
        <div style={{ maxWidth: 680, margin: '0 auto', width: '100%' }}>
          <LogConsolePanel logs={rxSnap.logs} logger={rxRef.current.getLogger()} />
        </div>
      )}
    </div>
  );
}
