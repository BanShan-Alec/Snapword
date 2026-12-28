import { ErrorCode } from '@app/shared/constants/error-codes';
import { cardOpenInHomeInputSchema } from '@app/shared/schemas/card';
import { logInputSchema } from '@app/shared/schemas/diagnostics';
import type { SpanContext, SpanRecord, TracedIpcPayload } from '@app/shared/types/telemetry';
import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AppError } from '../../src/errors/app-error';
import {
  type HandleTracedDeps,
  handleTraced,
  isTracedIpcPayload,
} from '../../src/telemetry/ipc-tracer';
import { Tracer } from '../../src/telemetry/tracer';

type RegisteredListener = (event: IpcMainInvokeEvent, rawInput: unknown) => Promise<unknown>;

function createTestHarness() {
  const handlers = new Map<string, RegisteredListener>();
  const tracer = new Tracer();
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
  const deps: HandleTracedDeps = {
    register: (channel, listener) => {
      handlers.set(channel, listener);
    },
    resolveWindow: () => ({ windowId: 7, windowName: 'home' }),
    tracer,
    logger,
  };
  const fakeEvent = { sender: { id: 7 } } as unknown as IpcMainInvokeEvent;

  const invoke = (channel: string, rawInput?: unknown) => {
    const listener = handlers.get(channel);
    if (!listener) throw new Error(`No handler registered for ${channel}`);
    return listener(fakeEvent, rawInput);
  };

  return { deps, tracer, logger, invoke };
}

describe('IPC Dispatch Seam (handleTraced)', () => {
  it('detects TracedIpcPayload envelopes', () => {
    const validPayload: TracedIpcPayload<{ num: number }> = {
      __trace_carrier: {
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      },
      data: { num: 42 },
    };

    expect(isTracedIpcPayload(validPayload)).toBe(true);
    expect(isTracedIpcPayload({ data: 42 })).toBe(false);
    expect(isTracedIpcPayload(null)).toBe(false);
    expect(isTracedIpcPayload('string')).toBe(false);
    expect(isTracedIpcPayload(undefined)).toBe(false);
  });

  it('unwraps TracedIpcPayload, propagates W3C parent context, validates schema, and wraps Result with traceId', async () => {
    const { deps, tracer, invoke } = createTestHarness();
    const parentTraceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const clientSpanId = '00f067aa0ba902b7';
    let activeCtx: SpanContext | undefined;
    let receivedWindow: string | undefined;

    handleTraced(
      'calc:add',
      { schema: z.object({ a: z.number(), b: z.number() }), deps },
      (data, ctx) => {
        activeCtx = tracer.getActiveContext();
        receivedWindow = ctx.windowName;
        return { sum: data.a + data.b };
      },
    );

    const payload: TracedIpcPayload<{ a: number; b: number }> = {
      __trace_carrier: { traceparent: `00-${parentTraceId}-${clientSpanId}-01` },
      data: { a: 2, b: 3 },
    };

    const res = await invoke('calc:add', payload);

    expect(res).toEqual({
      success: true,
      data: { sum: 5 },
      traceId: parentTraceId,
    });
    expect(activeCtx?.traceId).toBe(parentTraceId);
    expect(activeCtx?.parentSpanId).toBe(clientSpanId);
    expect(receivedWindow).toBe('home');
  });

  it('rejects schema validation failures with VALIDATION_ERROR, warns in log, and skips handler execution', async () => {
    const { deps, tracer, logger, invoke } = createTestHarness();
    const handler = vi.fn();
    const endedSpans: SpanRecord[] = [];
    tracer.onSpanEnd((record) => endedSpans.push(record));

    handleTraced(
      'demo:validate',
      { schema: z.object({ count: z.number().min(1, 'count must be >= 1') }), deps },
      handler,
    );

    const res = await invoke('demo:validate', { count: 0 });

    expect(handler).not.toHaveBeenCalled();
    expect(res).toMatchObject({
      success: false,
      error: 'count must be >= 1',
      code: ErrorCode.VALIDATION_ERROR,
    });
    expect(endedSpans[0]?.status).toBe('ERROR');
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('catches AppError and unexpected Error without leaking rejections, logging by severity', async () => {
    const { deps, logger, invoke } = createTestHarness();

    handleTraced('demo:app-error', { deps }, () => {
      throw new AppError('Division by zero', ErrorCode.DIVIDE_BY_ZERO);
    });
    handleTraced('demo:crash', { deps }, () => {
      throw new Error('Unexpected disk failure');
    });

    const appErrRes = await invoke('demo:app-error');
    expect(appErrRes).toMatchObject({
      success: false,
      error: 'Division by zero',
      code: ErrorCode.DIVIDE_BY_ZERO,
    });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();

    const crashRes = await invoke('demo:crash');
    expect(crashRes).toMatchObject({
      success: false,
      error: 'Unexpected disk failure',
      code: ErrorCode.INTERNAL_ERROR,
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('supports trace: false exemption while still unwrapping TracedIpcPayload and validating schema (DIAGNOSTICS_LOG fix)', async () => {
    const { deps, tracer, logger, invoke } = createTestHarness();
    const endedSpans: SpanRecord[] = [];
    tracer.onSpanEnd((record) => endedSpans.push(record));
    const received: unknown[] = [];

    handleTraced('diagnostics:log', { schema: logInputSchema, trace: false, deps }, (data, ctx) => {
      received.push({ data, windowName: ctx.windowName });
      return { success: true };
    });

    // 1. Traced envelope via window.api[IPC_CHANNELS.DIAGNOSTICS_LOG]
    const wrappedRes = await invoke('diagnostics:log', {
      __trace_carrier: {
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      },
      data: { level: 'info', message: 'hello via api' },
    });
    // 2. Raw payload via window.logger.info
    const rawRes = await invoke('diagnostics:log', {
      level: 'warn',
      message: 'hello via logger',
    });

    expect(wrappedRes).toEqual({ success: true, data: { success: true } });
    expect(rawRes).toEqual({ success: true, data: { success: true } });
    expect(received).toHaveLength(2);
    expect(endedSpans).toHaveLength(0);
    expect(logger.debug).not.toHaveBeenCalled();
  });

  it('skips debug logging and span recording when callOptions.recordSuccess is false', async () => {
    const { deps, tracer, logger, invoke } = createTestHarness();
    const endedSpans: SpanRecord[] = [];
    tracer.onSpanEnd((record) => endedSpans.push(record));

    handleTraced('system:poll', { deps }, () => ({ ok: true }));

    const res = await invoke('system:poll', {
      __trace_carrier: {
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      },
      callOptions: { recordSuccess: false },
      data: undefined,
    });

    expect(res).toMatchObject({ success: true, data: { ok: true } });
    expect(logger.debug).not.toHaveBeenCalled();
    expect(endedSpans).toHaveLength(0);
  });

  it('catches errors thrown during window resolution or tracing setup without leaking rejections', async () => {
    const { deps, invoke } = createTestHarness();
    handleTraced(
      'demo:broken-window',
      {
        deps: {
          ...deps,
          resolveWindow: () => {
            throw new Error('WebContents destroyed');
          },
        },
      },
      () => ({ ok: true }),
    );

    const res = await invoke('demo:broken-window');
    expect(res).toEqual({
      success: false,
      error: 'WebContents destroyed',
      code: ErrorCode.INTERNAL_ERROR,
    });
  });

  it('CARD_OPEN_IN_HOME 契约：畸形快照被拒（VALIDATION_ERROR），合法快照透传 handler', async () => {
    const { deps, invoke } = createTestHarness();
    const handler = vi.fn(() => ({ success: true }));

    handleTraced(
      'card:open-in-home',
      {
        schema: cardOpenInHomeInputSchema.optional(),
        deps,
      },
      handler,
    );

    // 合法：无载荷（仅开窗不携带快照）
    await invoke('card:open-in-home', undefined);
    expect(handler).toHaveBeenCalledWith(undefined, expect.anything());

    // 合法：完整卡片快照（spec #93：交接携带在途请求 id 与已输出快照，废弃 aborted 字段）
    const validSnapshot = {
      text: 'hello',
      mode: 'word' as const,
      wordResult: {
        word: 'hello',
        phonetic_us: 'həˈləʊ',
        phonetic_uk: null,
        context_sense: null,
        context_snippet: null,
        senses: [{ pos: 'int.', def: '你好' }],
      },
      requestId: 'req-1',
      inFlight: true,
      streamingText: '你好',
      lookupPhase: 'decided' as const,
      inputSource: 'selection' as const,
    };
    await invoke('card:open-in-home', validSnapshot);
    expect(handler).toHaveBeenLastCalledWith(validSnapshot, expect.anything());

    // 畸形：未知字段（strict）与错误类型均拒，handler 不执行
    handler.mockClear();
    const res = await invoke('card:open-in-home', { text: 123, extra: 'x' });
    expect(handler).not.toHaveBeenCalled();
    expect(res).toMatchObject({
      success: false,
      code: ErrorCode.VALIDATION_ERROR,
    });
  });
});
