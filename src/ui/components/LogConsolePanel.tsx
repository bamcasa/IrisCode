import { useMemo, useState } from 'react';
import type { LogCategory, LogEntry, LogLevel } from '../../core/diagnostics/logger';
import type { PipelineLogger } from '../../core/diagnostics/logger';

interface Props {
  logs: readonly LogEntry[];
  logger: PipelineLogger;
}

type FilterMode = 'all' | 'stage5' | 'errors' | 'fountain';

const LEVEL_COLOR: Record<LogLevel, string> = {
  debug: '#7a8499',
  info: '#00f0ff',
  warn: '#ffea00',
  error: '#ff4d9e',
};

const CAT_BADGE: Partial<Record<LogCategory, string>> = {
  STAGE5: 'err',
  FOUNTAIN: 'ok',
  STAGE1: 'warn',
  STAGE2: 'warn',
};

export function LogConsolePanel({ logs, logger }: Props) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [freeze, setFreeze] = useState(false);
  const [frozenLogs, setFrozenLogs] = useState<readonly LogEntry[]>([]);
  const [consoleMirror, setConsoleMirror] = useState(() =>
    logger.isConsoleMirrorEnabled()
  );
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);

  const sourceLogs = freeze ? frozenLogs : logs;

  const filtered = useMemo(() => {
    const rev = [...sourceLogs].reverse();
    if (filter === 'stage5') {
      return rev.filter((e) => e.category === 'STAGE5');
    }
    if (filter === 'errors') {
      return rev.filter((e) => e.level === 'error' || e.level === 'warn');
    }
    if (filter === 'fountain') {
      return rev.filter((e) => e.category === 'FOUNTAIN');
    }
    return rev;
  }, [sourceLogs, filter]);

  const stage5ErrCount = useMemo(
    () => sourceLogs.filter((e) => e.category === 'STAGE5' && e.level === 'error').length,
    [sourceLogs]
  );

  const toggleFreeze = () => {
    if (!freeze) {
      setFrozenLogs([...logs]);
    }
    setFreeze((f) => !f);
  };

  const toggleConsoleMirror = () => {
    const next = !consoleMirror;
    setConsoleMirror(next);
    logger.setConsoleMirror(next);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(logger.exportText());
      setCopiedMsg('복사됨!');
      setTimeout(() => setCopiedMsg(null), 1500);
    } catch {
      setCopiedMsg('복사 실패');
      setTimeout(() => setCopiedMsg(null), 1500);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([logger.exportText()], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `iriscode-diagnostics-${Date.now()}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="card" style={{ marginTop: 4 }}>
      <div className="card-header">
        <div className="card-title">
          🪵 실시간 진단 로그 (Stage 1~5 &amp; Fountain)
          <span className="badge">{sourceLogs.length}건</span>
          {stage5ErrCount > 0 && (
            <span className="badge err">Stage 5 오류 {stage5ErrCount}건</span>
          )}
        </div>
        <div className="btn-row">
          <button
            type="button"
            className={`btn small ${freeze ? 'primary' : ''}`}
            onClick={toggleFreeze}
          >
            {freeze ? '▶️ 로그 재개' : '⏸ 로그 고정'}
          </button>
          <button
            type="button"
            className={`btn small ${consoleMirror ? 'primary' : ''}`}
            onClick={toggleConsoleMirror}
            title="브라우저 개발자 도구(F12) Console에도 동시 출력"
          >
            {consoleMirror ? '🖥️ 콘솔 출력 ON' : '🖥️ 콘솔 출력 OFF'}
          </button>
          <button type="button" className="btn small" onClick={handleCopy}>
            📋 {copiedMsg ?? '복사'}
          </button>
          <button type="button" className="btn small" onClick={handleDownload}>
            💾 .log 저장
          </button>
          <button
            type="button"
            className="btn small danger"
            onClick={() => {
              logger.clear();
              setFrozenLogs([]);
            }}
          >
            🗑️ 비우기
          </button>
        </div>
      </div>

      <div className="btn-row">
        {(
          [
            ['all', '전체'],
            ['stage5', 'Stage 5만'],
            ['errors', '경고 + 오류만'],
            ['fountain', 'Fountain만'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`btn small ${filter === id ? 'primary' : ''}`}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="log-console">
        {filtered.length === 0 ? (
          <div style={{ color: 'var(--muted)', padding: '12px 6px' }}>
            표시할 로그가 없습니다.
          </div>
        ) : (
          filtered.map((entry) => {
            const isExpanded = expandedId === entry.id;
            const hasDetails = entry.details && Object.keys(entry.details).length > 0;
            return (
              <div
                key={entry.id}
                className={`log-item ${entry.level}`}
                onClick={() =>
                  hasDetails && setExpandedId(isExpanded ? null : entry.id)
                }
                style={{ cursor: hasDetails ? 'pointer' : 'default' }}
              >
                <div className="log-line">
                  <span className="log-time">{entry.timestamp}</span>
                  <span
                    className={`badge ${
                      entry.level === 'error'
                        ? 'err'
                        : entry.level === 'warn'
                          ? 'warn'
                          : (CAT_BADGE[entry.category] ?? '')
                    }`}
                    style={{ fontSize: '0.66rem', padding: '1px 6px' }}
                  >
                    {entry.category}
                  </span>
                  {entry.frameTick !== undefined && (
                    <span className="log-tick">t={entry.frameTick}</span>
                  )}
                  <span
                    className="log-msg"
                    style={{ color: LEVEL_COLOR[entry.level] }}
                  >
                    {entry.message}
                  </span>
                  {hasDetails && (
                    <span className="log-expand">
                      {isExpanded ? '▲ 상세접기' : '▼ 상세보기'}
                    </span>
                  )}
                </div>
                {hasDetails && (isExpanded || entry.level === 'error') && (
                  <pre className="log-details">
                    {JSON.stringify(entry.details, null, 2)}
                  </pre>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
