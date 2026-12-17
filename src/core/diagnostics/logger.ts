/**
 * IrisCode Diagnostic Logger — Environment-agnostic ring-buffer logger
 * Works in Browser, Web Worker, and Node.js (Vitest).
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogCategory =
  | 'TX'
  | 'STAGE1'
  | 'STAGE2'
  | 'STAGE3'
  | 'STAGE4'
  | 'STAGE5'
  | 'FOUNTAIN'
  | 'SYSTEM';

export interface LogEntry {
  readonly id: number;
  readonly timestamp: string;
  readonly elapsedMs: number;
  readonly frameTick?: number;
  readonly level: LogLevel;
  readonly category: LogCategory;
  readonly message: string;
  readonly details?: Record<string, unknown>;
}

export interface LoggerOptions {
  maxEntries?: number;
  consoleMirror?: boolean;
}

export class PipelineLogger {
  private entries: LogEntry[] = [];
  private nextId = 1;
  private readonly startTime = performance.now();
  private maxEntries: number;
  private consoleMirror: boolean;
  private listeners = new Set<() => void>();

  constructor(options?: LoggerOptions) {
    this.maxEntries = options?.maxEntries ?? 300;
    this.consoleMirror = options?.consoleMirror ?? false;
  }

  setConsoleMirror(enabled: boolean): void {
    this.consoleMirror = enabled;
  }

  isConsoleMirrorEnabled(): boolean {
    return this.consoleMirror;
  }

  log(
    level: LogLevel,
    category: LogCategory,
    message: string,
    details?: Record<string, unknown>,
    frameTick?: number
  ): LogEntry {
    const now = new Date();
    const timestamp =
      now.toTimeString().slice(0, 8) +
      '.' +
      String(now.getMilliseconds()).padStart(3, '0');

    const entry: LogEntry = {
      id: this.nextId++,
      timestamp,
      elapsedMs: Number((performance.now() - this.startTime).toFixed(1)),
      frameTick,
      level,
      category,
      message,
      details,
    };

    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }

    if (this.consoleMirror) {
      const prefix = `[IrisCode][${timestamp}][${category}]`;
      if (level === 'error') {
        console.error(prefix, message, details ?? '');
      } else if (level === 'warn') {
        console.warn(prefix, message, details ?? '');
      } else if (level === 'debug') {
        console.debug(prefix, message, details ?? '');
      } else {
        console.info(prefix, message, details ?? '');
      }
    }

    for (const listener of this.listeners) {
      listener();
    }
    return entry;
  }

  getEntries(): readonly LogEntry[] {
    return this.entries;
  }

  clear(): void {
    this.entries = [];
    for (const listener of this.listeners) {
      listener();
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  exportText(): string {
    return this.entries
      .map((e) => {
        const tickStr = e.frameTick !== undefined ? ` #tick=${e.frameTick}` : '';
        const detailStr = e.details ? ` | ${JSON.stringify(e.details)}` : '';
        return `[${e.timestamp}] [${e.level.toUpperCase()}] [${e.category}]${tickStr} ${e.message}${detailStr}`;
      })
      .join('\n');
  }

  exportJson(): string {
    return JSON.stringify(this.entries, null, 2);
  }
}
