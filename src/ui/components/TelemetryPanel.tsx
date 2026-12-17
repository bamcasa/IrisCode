import type { StageResult } from '../../core/spec/types';
import type { RxSnapshot } from '../../pipeline/rxPipeline';

interface Props {
  snapshot: RxSnapshot;
}

function renderStageRow(name: string, res?: StageResult<unknown>) {
  if (!res) {
    return (
      <div className="stage-row" key={name}>
        <span>{name}</span>
        <span className="badge">Skipped</span>
      </div>
    );
  }
  const badgeClass = !res.ok ? 'err' : res.fallbackUsed ? 'warn' : 'ok';
  const statusText = !res.ok
    ? 'Dropped'
    : res.fallbackUsed
      ? 'Fallback'
      : 'OK';

  return (
    <div className="stage-row" key={name} title={res.fallbackReason ?? ''}>
      <span>{name}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="mono">{res.metrics.durationMs.toFixed(2)} ms</span>
        <span className={`badge ${badgeClass}`}>{statusText}</span>
      </span>
    </div>
  );
}

export function TelemetryPanel({ snapshot }: Props) {
  const { decoderState, decodedText, lastTrace } = snapshot;
  const pct =
    decoderState.kBlocks > 0
      ? Math.round((decoderState.solvedCount / decoderState.kBlocks) * 100)
      : 0;

  return (
    <div className="controls">
      <div className="control-row">
        <label>
          <span>파운틴 행렬 복원율 (Gaussian Rank · {decoderState.phase})</span>
          <span className="val">
            {decoderState.solvedCount} / {decoderState.kBlocks} 블록 ({pct}%)
          </span>
        </label>
        <div className="progress-bar-bg">
          <div className="progress-bar-fill" style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="control-row">
        <label>
          <span>소스 블록(K) 실시간 해독 매트릭스</span>
          <span className="val">
            유효 패킷: {decoderState.rxSuccessCount}개 (폐기: {decoderState.rxDropCount})
          </span>
        </label>
        <div className="matrix-grid">
          {decoderState.basisRows.map((row, idx) => (
            <div
              key={idx}
              className={`chunk-cell ${row !== null ? 'solved' : ''}`}
            >
              {idx + 1}
            </div>
          ))}
        </div>
      </div>

      <div className="control-row">
        <label>
          <span>복원된 최종 데이터</span>
        </label>
        <div
          className="decoded-output"
          style={{
            color: decodedText ? 'var(--success)' : 'var(--muted)',
          }}
        >
          {decodedText
            ? `✅ [복원 완료] ${decodedText}`
            : '스트림 패킷 수집 중... (충분한 Rank가 모이면 즉시 복원됩니다)'}
        </div>
      </div>

      {lastTrace && (
        <div className="control-row">
          <label>
            <span>비전 스테이지 텔레메트리 (Stage 1 → 5)</span>
            <span className="val">{lastTrace.totalMs.toFixed(2)} ms</span>
          </label>
          <div className="stage-list">
            {renderStageRow('Stage 1 · 기하 정합', lastTrace.stage1)}
            {renderStageRow('Stage 2 · 롤링 셔터', lastTrace.stage2)}
            {renderStageRow('Stage 3 · 공간 모멘트', lastTrace.stage3)}
            {renderStageRow('Stage 4 · 색상 복원', lastTrace.stage4)}
            {renderStageRow('Stage 5 · 다수결/무결성', lastTrace.stage5)}
          </div>
        </div>
      )}
    </div>
  );
}
