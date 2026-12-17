import { PRESET_CONFIGS, type AlgorithmSelection } from '../../pipeline/presets';

interface Props {
  selection: AlgorithmSelection;
  onChange: (next: AlgorithmSelection) => void;
}

export function AlgorithmSelectorBar({ selection, onChange }: Props) {
  const applyPreset = (key: keyof typeof PRESET_CONFIGS) => {
    onChange({ ...PRESET_CONFIGS[key].selection });
  };

  return (
    <div className="algo-bar">
      <div className="algo-bar-top">
        <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--accent)' }}>
          ⚙️ 모듈별 알고리즘 구성 (Hot-Swappable Pipeline)
        </span>
        <div className="btn-row">
          {(Object.keys(PRESET_CONFIGS) as Array<keyof typeof PRESET_CONFIGS>).map(
            (key) => (
              <button
                key={key}
                type="button"
                className="btn small"
                onClick={() => applyPreset(key)}
              >
                {PRESET_CONFIGS[key].label}
              </button>
            )
          )}
        </div>
      </div>

      <div className="algo-grid">
        <div className="field-group">
          <label>물리 프로파일 (Grid Profile)</label>
          <select
            value={selection.profileId}
            onChange={(e) =>
              onChange({
                ...selection,
                profileId: e.target.value as AlgorithmSelection['profileId'],
              })
            }
          >
            <option value="standard-7">Standard (7-Ring · 169셀)</option>
            <option value="high-density-25">High-Density (25-Ring · 1951셀)</option>
          </select>
        </div>

        <div className="field-group">
          <label>프레임 매퍼 (3.4 Header/Payload)</label>
          <select
            value={selection.frameMapperId}
            onChange={(e) =>
              onChange({
                ...selection,
                frameMapperId: e.target.value as AlgorithmSelection['frameMapperId'],
              })
            }
          >
            <option value="v1-standard">[v1.0] In-Band K + Redundant Nibble</option>
            <option value="legacy-baseline">[Baseline] Legacy Header (External K)</option>
          </select>
        </div>

        <div className="field-group">
          <label>무결성 검증 (3.3 Integrity)</label>
          <select
            value={selection.integrityId}
            onChange={(e) =>
              onChange({
                ...selection,
                integrityId: e.target.value as AlgorithmSelection['integrityId'],
              })
            }
          >
            <option value="crc16">[v1.0] CRC-16-CCITT (0x1021)</option>
            <option value="checksum8">[Baseline] 8-Bit Weighted Checksum</option>
          </select>
        </div>

        <div className="field-group">
          <label>비전 Stage 1 (기하 정합)</label>
          <select
            value={selection.registrationId}
            onChange={(e) =>
              onChange({
                ...selection,
                registrationId: e.target.value as AlgorithmSelection['registrationId'],
              })
            }
          >
            <option value="direct-crop">[Baseline] Direct Center Crop</option>
            <option value="homography-ransac">[Draft] 7-Point Homography RANSAC</option>
          </select>
        </div>

        <div className="field-group">
          <label>비전 Stage 2 (롤링 셔터)</label>
          <select
            value={selection.shutterId}
            onChange={(e) =>
              onChange({
                ...selection,
                shutterId: e.target.value as AlgorithmSelection['shutterId'],
              })
            }
          >
            <option value="passthrough">[Baseline] Passthrough (CRC 위임)</option>
            <option value="timing-seam-drop">[Draft] Timing Seam Drop</option>
            <option value="timing-seam-stitch">[Draft] Timing Seam + Stitch</option>
          </select>
        </div>

        <div className="field-group">
          <label>비전 Stage 4 (색상 보정)</label>
          <select
            value={selection.colorId}
            onChange={(e) =>
              onChange({
                ...selection,
                colorId: e.target.value as AlgorithmSelection['colorId'],
              })
            }
          >
            <option value="dual-tone-basic">[Baseline] Black-Level + Dual-Tone</option>
            <option value="dual-tone-ccm">[Draft] Anchor CCM + Dual-Tone</option>
          </select>
        </div>
      </div>
    </div>
  );
}
