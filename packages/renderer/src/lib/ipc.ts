import { APP_ENV } from '@app/shared/constants/env';
import type {
  ElectronApi,
  EventChannelSubscriber,
  StickyEventSubscriber,
  Unsubscribe,
} from '@app/shared/types/api';
import type { Result } from '@app/shared/types/result';
import type { IpcCallOptions } from '@app/shared/types/telemetry';

/**
 * 提取 ElectronApi 中所有返回 Promise<Result<any>> 的两级 IPC 点分路径
 */
export type IpcApiPath = {
  [K in keyof ElectronApi & string]: {
    [M in keyof ElectronApi[K] & string]: ElectronApi[K][M] extends (
      // 参数逆变位用 never[] 可匹配任意函数签名，替代 any
      ...args: never[]
    ) => Promise<Result<unknown>>
      ? `${K}.${M}`
      : never;
  }[keyof ElectronApi[K] & string];
}[keyof ElectronApi & string];

/**
 * 根据点分路径获取 ElectronApi 中对应的成员类型（请求方法或事件订阅器）
 */
type ElectronApiMember<P extends string> = P extends `${infer Domain}.${infer Method}`
  ? Domain extends keyof ElectronApi
    ? Method extends keyof ElectronApi[Domain]
      ? ElectronApi[Domain][Method]
      : never
    : never
  : never;

export type IpcApiService<P extends IpcApiPath> = ElectronApiMember<P>;

/**
 * 从函数入参中剥离末尾可选的 IpcCallOptions，提取纯业务入参
 */
type DropTrailingIpcOptions<T extends readonly unknown[]> = T extends readonly [
  ...infer Lead,
  (IpcCallOptions | undefined)?,
]
  ? Lead extends readonly [((void | undefined) | undefined)?]
    ? []
    : Lead
  : T;

export type IpcApiParams<P extends IpcApiPath> =
  IpcApiService<P> extends (...args: infer Args) => unknown ? DropTrailingIpcOptions<Args> : [];

export type IpcApiData<P extends IpcApiPath> =
  IpcApiService<P> extends (...args: never[]) => Promise<Result<infer TData>> ? TData : never;

/**
 * 提取 ElectronApi 中所有粘性/事件推送通道的两级点分路径
 */
export type IpcEventPath = {
  [K in keyof ElectronApi & string]: {
    [M in keyof ElectronApi[K] & string]: ElectronApi[K][M] extends
      | StickyEventSubscriber<unknown>
      | EventChannelSubscriber<unknown>
      | EventChannelSubscriber<void>
      ? `${K}.${M}`
      : never;
  }[keyof ElectronApi[K] & string];
}[keyof ElectronApi & string];

export type IpcEventCallback<P extends IpcEventPath> =
  ElectronApiMember<P> extends (cb: infer Cb) => Unsubscribe ? Cb : never;

/**
 * IPC 失败语义化错误：保留主进程 Result 契约中的 code，调用方可按错误码分支（如 DIVIDE_BY_ZERO），
 * 而不是解析错误文案。
 */
export class IpcError extends Error {
  readonly code?: string;
  readonly traceId?: string;

  constructor(message: string, code?: string, traceId?: string) {
    super(message);
    this.name = 'IpcError';
    this.code = code;
    this.traceId = traceId;
  }
}

// 私有常量
const IPC_LOG_PREFIX = '[ipc]';

// 可抽离的逻辑处理函数/组件
/**
 * 日志纪律：只记录 channel / 结果 / 耗时。
 * 成功行仅 dev 走 console（DevTools 观察，不落盘避免每次交互都产生文件行）；
 * 失败行走 logger——dev 附原始错误对象回显 + 落盘，生产一行带错误文案（code 不落盘），
 * 磁盘可查哪个 IPC 为什么失败过。
 * 严禁打印入参 body——config 含本地路径、dialog 含 URL。
 */
function logIpc(
  channel: string,
  ok: boolean,
  durationMs: number,
  error?: unknown,
  traceId?: string,
  recordSuccess = true,
) {
  const isDev = window.__APP_ENV__?.mode === APP_ENV.DEVELOPMENT;
  const cost = `${durationMs.toFixed(1)}ms`;
  if (ok) {
    if (isDev && recordSuccess) {
      console.info(`${IPC_LOG_PREFIX} ${channel} ok ${cost}`);
    }
    return;
  }
  const line = `${IPC_LOG_PREFIX} ${channel} failed ${cost}`;
  const targetLogger =
    traceId && typeof logger.withTrace === 'function' ? logger.withTrace(traceId) : logger;
  const traceMarker = traceId ? { __trace_id: traceId } : undefined;

  if (isDev) {
    if (traceMarker) {
      targetLogger.error(line, error, traceMarker);
    } else {
      targetLogger.error(line, error);
    }
    return;
  }
  const reason = error instanceof Error ? error.message : String(error);
  if (traceMarker) {
    targetLogger.error(`${line}: ${reason}`, traceMarker);
  } else {
    targetLogger.error(`${line}: ${reason}`);
  }
}

function parseDotPath(path: string, caller: string, kind: string): [keyof ElectronApi, string] {
  const parts = path.split('.');
  if (parts.length !== 2) {
    throw new Error(
      `[${caller}] Invalid IPC ${kind} path format: "${path}". Expected "domain.method"`,
    );
  }
  return parts as [keyof ElectronApi, string];
}

function resolveWindowApiMember<T extends (...args: never[]) => unknown>(
  domain: keyof ElectronApi,
  method: string,
  path: string,
  caller: string,
  label: string,
): { domainApi: Record<string, T>; fn: T } {
  const domainApi = window.api?.[domain] as unknown as Record<string, T> | undefined;
  const fn = domainApi?.[method];
  if (typeof fn !== 'function') {
    throw new Error(`[${caller}] Unknown ${label} for path: "${path}"`);
  }
  return { domainApi: domainApi as Record<string, T>, fn };
}

/**
 * 统一的 IPC 调用原语：根据点分路径动态寻址 window.api + Result 解构 + 计时 + 日志。
 * 成功返回解构后的 data，失败抛 IpcError（保留 code 与 traceId）。
 * feature 内禁止手写 window.api.* + if (!res.success)，一律经由本函数或 hooks/useIpc.ts。
 *
 * 参数契约：Preload 统一标准化为 (payload?, options?) 签名。
 * 业务参数固定位于第 0 位（无参方法传入 undefined 占位），options 永远位于第 1 位。
 * 彻底消除形参个数探测与硬编码白名单。
 */
export async function callIpc<P extends IpcApiPath>(
  path: P,
  args?: IpcApiParams<P>,
  options: IpcCallOptions = {},
): Promise<IpcApiData<P>> {
  const [domain, method] = parseDotPath(path, 'callIpc', 'API');
  const { domainApi, fn: service } = resolveWindowApiMember<(...args: unknown[]) => unknown>(
    domain,
    method,
    path,
    'callIpc',
    'IPC API method',
  );

  const startedAt = performance.now();
  let traceId: string | undefined;
  try {
    const payload = args && args.length > 0 ? args[0] : undefined;
    const hasOptions = Object.values(options).some((value) => value !== undefined);
    const res = (await (hasOptions
      ? service.call(domainApi, payload, options)
      : service.call(domainApi, payload))) as Result<IpcApiData<P>>;
    traceId = res.traceId;
    if (!res.success) {
      throw new IpcError(res.error, res.code, res.traceId);
    }
    logIpc(path, true, performance.now() - startedAt, undefined, traceId, options.recordSuccess);
    return res.data;
  } catch (error) {
    const effectiveTraceId = error instanceof IpcError ? (error.traceId ?? traceId) : traceId;
    logIpc(path, false, performance.now() - startedAt, error, effectiveTraceId);
    throw error;
  }
}

/**
 * 统一的 IPC 推送事件订阅原语：根据点分路径寻址 window.api 的粘性/事件通道，返回取消函数。
 * 业务与壳层代码禁止直接手写 `window.api.*.on*`，统一经由本函数收口。
 */
export function subscribeIpc<P extends IpcEventPath>(
  path: P,
  listener: IpcEventCallback<P>,
): Unsubscribe {
  const [domain, method] = parseDotPath(path, 'subscribeIpc', 'event');
  if (!window.api) {
    console.warn(
      `[subscribeIpc] window.api not available, subscription for "${path}" will be a no-op`,
    );
    return () => {};
  }
  const { domainApi, fn: subscriber } = resolveWindowApiMember<
    (cb: IpcEventCallback<P>) => Unsubscribe
  >(domain, method, path, 'subscribeIpc', 'IPC event subscriber');

  return subscriber.call(domainApi, listener);
}
