import { generateTraceId } from '@app/shared/utils/w3c-trace-context';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn(async (_channel: string, _payload: unknown) => ({ success: true, data: {} }));

vi.mock('electron', () => ({
  ipcRenderer: { invoke: (channel: string, payload: unknown) => invoke(channel, payload) },
}));

interface CapturedPayload {
  __trace_carrier: { traceparent: string };
  callOptions?: unknown;
  data: unknown;
}

function lastPayload(): CapturedPayload {
  const call = invoke.mock.calls.at(-1);
  if (!call) {
    throw new Error('ipcRenderer.invoke 未被调用');
  }
  return call[1] as CapturedPayload;
}

/** traceparent 形如 `00-<32hex>-<16hex>-01`，第二段就是本次链路复用的 trace_id */
function traceIdOf(payload: CapturedPayload): string {
  return payload.__trace_carrier.traceparent.split('-')[1];
}

describe('invokeTraced (Preload trace 载体)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('自生成 traceId 时，traceparent 里是本次新造的 id', async () => {
    const { invokeTraced } = await import('../../src/telemetry/ipc-tracer');

    await invokeTraced('system:ping');

    expect(traceIdOf(lastPayload())).toMatch(/^[0-9a-f]{32}$/);
  });

  it('复用调用方预生成的 traceId，而不是另造一个', async () => {
    const { invokeTraced } = await import('../../src/telemetry/ipc-tracer');
    const preassigned = generateTraceId();

    await invokeTraced('system:ping', undefined, { traceId: preassigned });

    expect(traceIdOf(lastPayload())).toBe(preassigned);
  });

  it('大写输入归一成小写：traceparent 只允许小写 hex', async () => {
    const { invokeTraced } = await import('../../src/telemetry/ipc-tracer');
    const preassigned = '4BF92F3577B34DA6A3CE929D0E0E4736';

    await invokeTraced('system:ping', undefined, { traceId: preassigned });

    expect(traceIdOf(lastPayload())).toBe(preassigned.toLowerCase());
  });

  it('非法 traceId 直接抛错，不静默换成新 id', async () => {
    const { invokeTraced } = await import('../../src/telemetry/ipc-tracer');

    await expect(
      invokeTraced('system:ping', undefined, { traceId: 'not-a-trace-id' }),
    ).rejects.toThrow(
      '[preload] Invalid traceId in callOptions: "not-a-trace-id". Expected 32 hex chars (W3C trace_id, not all zeros).',
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it('全零 traceId 同样被拒（W3C 明确非法）', async () => {
    const { invokeTraced } = await import('../../src/telemetry/ipc-tracer');

    await expect(
      invokeTraced('system:ping', undefined, { traceId: '00000000000000000000000000000000' }),
    ).rejects.toThrow('[preload] Invalid traceId in callOptions');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('其余 callOptions 原样送到主进程（recordSuccess 不变形）', async () => {
    const { invokeTraced } = await import('../../src/telemetry/ipc-tracer');

    await invokeTraced('system:ping', undefined, {
      recordSuccess: false,
      traceId: generateTraceId(),
    });

    expect(lastPayload().callOptions).toEqual(expect.objectContaining({ recordSuccess: false }));
  });
});
