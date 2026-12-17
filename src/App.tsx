import { useState } from 'react';
import type { FrameBuffer } from './core/spec/types';
import { PRESET_CONFIGS, type AlgorithmSelection } from './pipeline/presets';
import { AlgorithmSelectorBar } from './ui/components/AlgorithmSelectorBar';
import { CameraReceiverView } from './ui/views/CameraReceiverView';
import { LoopbackView } from './ui/views/LoopbackView';
import { TransmitterView } from './ui/views/TransmitterView';
import { WorkbenchView } from './ui/views/WorkbenchView';

type AppTab = 'loopback' | 'transmitter' | 'camera' | 'workbench';

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('loopback');
  const [selection, setSelection] = useState<AlgorithmSelection>(
    PRESET_CONFIGS['standard-v1'].selection
  );
  const [importedFrame, setImportedFrame] = useState<{
    frame: FrameBuffer;
    tick: number;
  } | null>(null);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <div className="brand-badge" />
          <div>
            <h1>IrisCode v1.0 · Modular Optical Communication MVP</h1>
            <div className="brand-sub">
              Physical (Hex/Comet) · Transport (LT Fountain/CRC-16) · Vision (Stage 1~5)
            </div>
          </div>
        </div>

        <div className="mode-tabs">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'loopback' ? 'active' : ''}`}
            onClick={() => setActiveTab('loopback')}
          >
            🔄 가상 루프백
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'transmitter' ? 'active' : ''}`}
            onClick={() => setActiveTab('transmitter')}
          >
            📡 독립 송신기
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'camera' ? 'active' : ''}`}
            onClick={() => setActiveTab('camera')}
          >
            📷 실물 카메라 수신
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'workbench' ? 'active' : ''}`}
            onClick={() => setActiveTab('workbench')}
          >
            🧪 알고리즘 워크벤치
          </button>
        </div>
      </header>

      <AlgorithmSelectorBar selection={selection} onChange={setSelection} />

      {activeTab === 'loopback' && (
        <LoopbackView
          selection={selection}
          onExportFrameToWorkbench={(frame, tick) => {
            setImportedFrame({ frame, tick });
            setActiveTab('workbench');
          }}
        />
      )}
      {activeTab === 'transmitter' && <TransmitterView selection={selection} />}
      {activeTab === 'camera' && <CameraReceiverView selection={selection} />}
      {activeTab === 'workbench' && (
        <WorkbenchView selection={selection} importedFrame={importedFrame} />
      )}
    </div>
  );
}
