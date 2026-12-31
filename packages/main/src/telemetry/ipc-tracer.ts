import { ErrorCode } from '@app/shared/constants/error-codes';
import type { Result } from '@app/shared/types/result';
import type { SpanContext, TracedIpcPayload } from '@app/shared/types/telemetry';
import type { IpcMainInvokeEvent } from 'electron';
import { BrowserWindow, ipcMain } from 'electron';
import { AppError } from '../errors/app-error';
import { getLogManager, type IScopedLogger } from '../modules/log.module';
import { getWindowName } from '../modules/window/window-registry';
import { getTracer, type Tracer } from './tracer';

export interface SafeParseSchema<TInput> {
  safeParse: (
    input: unknown,
  ) =>
    | { success: true; data: TInput }
    | { success: false; error: { issues: ReadonlyArray<{ message: string }> } };
}

export interface IpcHandlerContext {
  event: IpcMainInvokeEvent;
  windowId?: number;
  windowName?: string;
}

export type IpcHandler<TInput = unknown, R = unknown> = (
  data: TInput,
  ctx: IpcHandlerContext,
) => Promise<R> | R;

export interface HandleTracedDeps {
  register?: (
    channel: string,
    listener: (event: IpcMainInvokeEvent, rawInput: unknown) => Promise<unknown>,
  ) => void;
  resolveWindow?: (event: IpcMainInvokeEvent) => { windowId?: number; windowName?: string };
  tracer?: Tracer;
  logger?: IScopedLogger;
}

export interface HandleTracedOptions<TInput = unknown> {
  /** 可选入参校验 Schema；失败自动以 VALIDATION_ERROR 拦截，不进入业务处理 */
  schema?: SafeParseSchema<TInput>;
  /** 设为 false 时豁免 span 与 IPC 调试日志（仅用于 DIAGNOSTICS_LOG），但仍统一解包、校验与 Result 兜底 */
  trace?: boolean;
  /** 可选测试接缝，默认绑定真实 Electron ipcMain / BrowserWindow / Tracer / LogManager */
  deps?: HandleTracedDeps;
}

/**
 * 判断入参是否符合 TracedIpcPayload 包装规范
 */
export function isTracedIpcPayload<T = unknown>(value: unknown): value is TracedIpcPayload<T> {
  return (
    typeof value === 'object' && value !== null && '__trace_carrier' in value && 'data' in value
  );
}

function defaultResolveWindow(event: IpcMainInvokeEvent): {
  windowId?: number;
  windowName?: string;
} {
  const senderWin = event.sender ? BrowserWindow.fromWebContents(event.sender) : null;
  return {
    windowId: senderWin?.id,
    windowName: senderWin ? getWindowName(senderWin) : undefined,
  };
}

function formatWindowTag(windowName?: string, windowId?: number): string {
  if (windowName) return `[${windowName}] `;
  if (windowId !== undefined) return `[win#${windowId}] `;
  return '';
}

function toFailureResult(err: unknown): { success: false; error: string; code: string } {
  if (err instanceof AppError) {
    return { success: false, error: err.message, code: err.code };
  }
  if (err instanceof Error) {
    return { success: false, error: err.message, code: ErrorCode.INTERNAL_ERROR };
  }
  return { success: false, error: String(err), code: ErrorCode.INTERNAL_ERROR };
}

async function executeValidated<TInput, R>(
  rawData: unknown,
  ctx: IpcHandlerContext,
  schema: SafeParseSchema<TInput> | undefined,
  handler: IpcHandler<TInput, R>,
): Promise<Result<R>> {
  let validatedData: TInput;
  if (schema) {
    const parsed = schema.safeParse(rawData);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid input',
        code: ErrorCode.VALIDATION_ERROR,
      };
    }
    validatedData = parsed.data;
  } else {
    validatedData = rawData as TInput;
  }

  try {
    // 契约：handler 必须以抛异常表达失败，不得直接返回 Result 形状的数据。
    // 这里无条件包成 { success: true, data }——若 handler 返回 Result，会被二次包装成
    // { success: true, data: { success: false, ... } }，错误被静默吞掉
    const data = await handler(validatedData, ctx);
    return { success: true, data };
  } catch (err) {
    return toFailureResult(err);
  }
}

/**
 * 统一注册主进程 IPC 处理器：承载 TracedIpcPayload 解包、可选 W3C 链路追踪、
 * Zod 入参校验与 Result<R> 异常兜底。
 *
 * 规范：所有业务 IPC 通道必须经由本函数注册；
 * 架构豁免：DIAGNOSTICS_LOG 传 `{ trace: false }` 跳过 span 与 IPC 调试日志，避免递归自噪，
 * 但仍统一解包 TracedIpcPayload、执行 Schema 校验并包装 Result。
 */
export function handleTraced<TInput = unknown, R = unknown>(
  channel: string,
  options: HandleTracedOptions<TInput>,
  handler: IpcHandler<TInput, R>,
): void;
export function handleTraced<R = unknown>(channel: string, handler: IpcHandler<unknown, R>): void;
export function handleTraced<TInput = unknown, R = unknown>(
  channel: string,
  optionsOrHandler: HandleTracedOptions<TInput> | IpcHandler<TInput, R>,
  maybeHandler?: IpcHandler<TInput, R>,
): void {
  const options: HandleTracedOptions<TInput> =
    typeof optionsOrHandler === 'function' ? {} : optionsOrHandler;
  const handler: IpcHandler<TInput, R> =
    typeof optionsOrHandler === 'function'
      ? optionsOrHandler
      : (maybeHandler as IpcHandler<TInput, R>);

  const register =
    options.deps?.register ??
    ((ch, listener) => {
      ipcMain.handle(ch, listener);
    });
  const resolveWindow = options.deps?.resolveWindow ?? defaultResolveWindow;
  const shouldTrace = options.trace !== false;

  register(channel, async (event: IpcMainInvokeEvent, rawInput: unknown): Promise<Result<R>> => {
    try {
      let rawData: unknown;
      let traceCarrier: Record<string, string | undefined> | undefined;
      let recordSuccess = true;

      if (isTracedIpcPayload<unknown>(rawInput)) {
        rawData = rawInput.data;
        recordSuccess = rawInput.callOptions?.recordSuccess !== false;
        if (rawInput.__trace_carrier) {
          traceCarrier = rawInput.__trace_carrier as Record<string, string | undefined>;
        }
      } else {
        rawData = rawInput;
      }

      const { windowId, windowName } = resolveWindow(event);
      const ctx: IpcHandlerContext = { event, windowId, windowName };

      if (!shouldTrace) {
        return await executeValidated(rawData, ctx, options.schema, handler);
      }

      const tracer = options.deps?.tracer ?? getTracer();
      const logger = options.deps?.logger ?? getLogManager().scoped('IPC');
      const parentContext: SpanContext | undefined = traceCarrier
        ? tracer.extract(traceCarrier)
        : undefined;

      return await tracer.startActiveSpan(
        `ipc.receive:${channel}`,
        {
          parentContext,
          recordSuccess,
          attributes: {
            'ipc.channel': channel,
            'rpc.system': 'electron-ipc',
            ...(windowId !== undefined ? { 'window.id': windowId } : {}),
            ...(windowName ? { 'window.name': windowName } : {}),
          },
        },
        async (span): Promise<Result<R>> => {
          const winTag = formatWindowTag(windowName, windowId);
          // 成功记录关闭时，跳过轮询的调试行；失败仍由下面的错误日志记录。
          if (recordSuccess) logger.debug(`${winTag}Handling ${channel}`);
          const startedAt = performance.now();

          const result = await executeValidated(rawData, ctx, options.schema, handler);
          const cost = `${(performance.now() - startedAt).toFixed(1)}ms`;
          const enrichedResult: Result<R> = {
            ...result,
            traceId: span.context.traceId,
          };

          span.setAttributes({
            'app.result_success': enrichedResult.success,
            ...(!enrichedResult.success && enrichedResult.code
              ? { 'app.result_code': enrichedResult.code }
              : {}),
          });

          if (!enrichedResult.success) {
            if (enrichedResult.error) {
              span.addEvent('business_error', {
                'error.message': enrichedResult.error,
                ...(enrichedResult.code ? { 'error.code': enrichedResult.code } : {}),
              });
            }
            const isInternalError =
              !enrichedResult.code || enrichedResult.code === ErrorCode.INTERNAL_ERROR;
            const logMsg = `${winTag}${channel} failed (${cost}): ${enrichedResult.error ?? 'Unknown error'}${enrichedResult.code ? ` [code: ${enrichedResult.code}]` : ''}`;
            span.setStatus('ERROR');
            if (isInternalError) {
              logger.error(logMsg);
            } else {
              logger.warn(logMsg);
            }
          }

          return enrichedResult;
        },
      );
    } catch (err) {
      return toFailureResult(err);
    }
  });
}
