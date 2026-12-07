export interface SpanContext {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceFlags: string;
}

export interface SpanEvent {
  name: string;
  time_ms: number;
  attributes?: Record<string, string | number | boolean>;
}

export interface SpanRecord {
  type: 'span';
  name: string;
  trace_id: string;
  span_id: string;
  parent_id?: string;
  start_time: number; // Unix epoch ms
  duration_ms: number; // 毫秒，高精度浮点
  status: 'OK' | 'ERROR';
  error?: {
    type?: string;
    message: string;
    stack?: string;
  };
  attributes: Record<string, string | number | boolean>;
  events: SpanEvent[];
}

export interface TraceCarrier {
  traceparent?: string;
}

export interface IpcCallOptions {
  recordSuccess?: boolean;
  /**
   * 调用方预生成的 W3C trace_id（32 位 hex、非全 0）：preload 复用而不另造。
   *
   * 存在的理由：调用点需要在**发起前**就把 traceId 拿到（先上屏、失败时对照日志），
   * 而 `Result.traceId` 要等调用返回。一次调用一个 id，不得复用。
   * 非法值由 preload 直接抛错，不静默换成新 id（否则手上那个号永远对不上日志）。
   */
  traceId?: string;
}

export interface TracedIpcPayload<T = unknown> {
  __trace_carrier?: TraceCarrier;
  callOptions?: IpcCallOptions;
  data: T;
}

export interface EnrichedLogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  trace_id?: string;
  span_id?: string;
  attributes?: Record<string, unknown>;
}
