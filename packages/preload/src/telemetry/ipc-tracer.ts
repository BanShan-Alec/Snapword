import type { IpcCallOptions, TracedIpcPayload } from '@app/shared/types/telemetry';
import {
  generateSpanId,
  generateTraceId,
  isValidTraceId,
  normalizeTraceId,
  serializeTraceParent,
} from '@app/shared/utils/w3c-trace-context';
import { ipcRenderer } from 'electron';

/**
 * 确定本次 IPC 链路的 trace_id：调用方预生成则复用，否则现造。
 *
 * 预生成的 id 是调用方的诊断锚点（发起前就要上屏/上报），所以非法时必须当场抛错：
 * 一旦静默换成新 id，主进程开始的就是另一条链路，而调用方手上那个号永远对不上日志。
 */
function resolveTraceId(callOptions?: IpcCallOptions): string {
  const preassigned = callOptions?.traceId;
  if (preassigned === undefined) {
    return generateTraceId();
  }
  if (!isValidTraceId(preassigned)) {
    throw new Error(
      `[preload] Invalid traceId in callOptions: "${preassigned}". Expected 32 hex chars (W3C trace_id, not all zeros).`,
    );
  }
  return normalizeTraceId(preassigned);
}

/**
 * 包装 ipcRenderer.invoke，生成 W3C TraceContext 并通过 TracedIpcPayload 跨进程传播
 */
export async function invokeTraced<R = unknown, T = unknown>(
  channel: string,
  data?: T,
  callOptions?: IpcCallOptions,
): Promise<R> {
  const traceId = resolveTraceId(callOptions);
  const spanId = generateSpanId();
  const traceparent = serializeTraceParent({
    traceId,
    spanId,
    traceFlags: '01',
  });

  const payload: TracedIpcPayload<T | undefined> = {
    __trace_carrier: {
      traceparent,
    },
    callOptions,
    data,
  };

  return ipcRenderer.invoke(channel, payload);
}
