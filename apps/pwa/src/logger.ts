export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

export interface LogEntry {
  ts: string;
  level: Exclude<LogLevel, 'silent'>;
  scope: string;
  message: string;
  data?: unknown;
}

export interface Logger {
  debug(message: string, data?: unknown): void;
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
}

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

export const LOG_STORAGE_KEY = 'markdown2-log-level';
const MAX_HISTORY = 300;
const REDACTED = '[REDACTED]';

const SECRET_KEY_RE =
  /passphrase|password|secret|token|api[-_]?key|authorization|identity|private[-_]?key|cookie|credential/i;

const SECRET_STRING_PATTERNS: readonly RegExp[] = [
  /AGE-SECRET-KEY-1[0-9A-Z]+/gi,
  /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /Basic\s+[A-Za-z0-9+/]+=*/gi,
];

const history: LogEntry[] = [];
const listeners = new Set<(entry: LogEntry) => void>();

export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && value in LEVEL_RANK;
}

export function detectInitialLevel(explicit?: LogLevel): LogLevel {
  if (explicit && isLogLevel(explicit)) return explicit;
  try {
    if (typeof globalThis.location !== 'undefined') {
      const params = new URLSearchParams(globalThis.location.search);
      const qLevel = params.get('log') ?? (params.has('debug') ? 'debug' : null);
      if (isLogLevel(qLevel)) return qLevel;
    }
  } catch {
    // Ignore URL parsing errors in non-standard environments
  }
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      const saved = globalThis.localStorage.getItem(LOG_STORAGE_KEY);
      if (isLogLevel(saved)) return saved;
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  try {
    const meta = import.meta as { env?: { DEV?: boolean } };
    if (meta.env?.DEV) return 'debug';
  } catch {
    // Ignore
  }
  return 'info';
}

let currentLevel: LogLevel = detectInitialLevel();

export function getLogLevel(): LogLevel {
  return currentLevel;
}

export function setLogLevel(level: LogLevel): void {
  if (!isLogLevel(level)) return;
  currentLevel = level;
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(LOG_STORAGE_KEY, level);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function onLogEntry(listener: (entry: LogEntry) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLogHistory(): readonly LogEntry[] {
  return history;
}

export function clearLogHistory(): void {
  history.length = 0;
}

function redactString(input: string): string {
  let out = input;
  for (const pattern of SECRET_STRING_PATTERNS) {
    out = out.replace(pattern, REDACTED);
  }
  return out;
}

export function formatError(err: unknown): {
  name: string;
  message: string;
  stack?: string;
} {
  if (err instanceof Error) {
    const base: { name: string; message: string; stack?: string } = {
      name: err.name || 'Error',
      message: redactString(err.message || String(err)),
    };
    if (err.stack !== undefined) {
      base.stack = redactString(err.stack);
    }
    return base;
  }
  return {
    name: 'Error',
    message: redactString(typeof err === 'string' ? err : String(err)),
  };
}

export function summarizeValue(val: unknown, depth = 0): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'boolean' || typeof val === 'number') return val;
  if (typeof val === 'string') {
    const clean = redactString(val);
    return clean.length > 160 ? `${clean.slice(0, 120)}… (${clean.length} chars)` : clean;
  }
  if (val instanceof Uint8Array) {
    return `Uint8Array(${val.byteLength} bytes)`;
  }
  if (val instanceof ArrayBuffer) {
    return `ArrayBuffer(${val.byteLength} bytes)`;
  }
  if (val instanceof Error) {
    return formatError(val);
  }
  if (typeof val === 'object') {
    if (depth >= 2) {
      return Array.isArray(val) ? `Array(${val.length})` : '[Object]';
    }
    if (Array.isArray(val)) {
      if (val.length > 8) {
        return [...val.slice(0, 6).map((v) => summarizeValue(v, depth + 1)), `…+${val.length - 6} more`];
      }
      return val.map((v) => summarizeValue(v, depth + 1));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = SECRET_KEY_RE.test(k) ? REDACTED : summarizeValue(v, depth + 1);
    }
    return out;
  }
  return redactString(String(val));
}

function emit(
  level: Exclude<LogLevel, 'silent'>,
  scope: string,
  message: string,
  data?: unknown,
): void {
  const entry: LogEntry = {
    ts: new Date().toISOString(),
    level,
    scope,
    message: redactString(message),
    ...(data !== undefined ? { data: summarizeValue(data) } : {}),
  };

  history.push(entry);
  if (history.length > MAX_HISTORY) {
    history.splice(0, history.length - MAX_HISTORY);
  }

  for (const listener of listeners) {
    try {
      listener(entry);
    } catch {
      // Never let a log listener break execution
    }
  }

  if (LEVEL_RANK[level] < LEVEL_RANK[currentLevel]) return;

  const prefix = `[markdown2:${scope}]`;
  const fn =
    level === 'error'
      ? console.error
      : level === 'warn'
        ? console.warn
        : level === 'info'
          ? console.info
          : console.debug;

  if (entry.data !== undefined) {
    fn(prefix, entry.message, entry.data);
  } else {
    fn(prefix, entry.message);
  }
}

export function createLogger(scope: string): Logger {
  return {
    debug: (message, data) => emit('debug', scope, message, data),
    info: (message, data) => emit('info', scope, message, data),
    warn: (message, data) => emit('warn', scope, message, data),
    error: (message, data) => emit('error', scope, message, data),
  };
}

export function buildDiagnosticsReport(context: Record<string, unknown> = {}): string {
  const report = {
    app: 'Markdown2',
    version: '0.2.0',
    generatedAt: new Date().toISOString(),
    url: typeof window !== 'undefined' ? redactString(window.location.href) : undefined,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
    online: typeof navigator !== 'undefined' ? navigator.onLine : undefined,
    logLevel: currentLevel,
    standalonePwa:
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)').matches
        : undefined,
    context: summarizeValue(context),
    recentLogs: history.slice(-100),
  };
  return JSON.stringify(report, null, 2);
}

export function installGlobalErrorHandlers(scope = 'global'): () => void {
  const log = createLogger(scope);
  const onError = (event: ErrorEvent): void => {
    log.error('Uncaught error', {
      message: event.message,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
      error: event.error ? formatError(event.error) : undefined,
    });
  };
  const onRejection = (event: PromiseRejectionEvent): void => {
    log.error('Unhandled promise rejection', formatError(event.reason));
  };
  globalThis.addEventListener('error', onError);
  globalThis.addEventListener('unhandledrejection', onRejection);
  return () => {
    globalThis.removeEventListener('error', onError);
    globalThis.removeEventListener('unhandledrejection', onRejection);
  };
}
