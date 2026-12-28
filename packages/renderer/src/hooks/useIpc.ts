import type { IpcCallOptions } from '@app/shared/types/telemetry';
import type { UseManualRequestOptions, UseManualRequestResult } from '@/hooks/useManualRequest';
import { useManualRequest } from '@/hooks/useManualRequest';
import type { IpcApiChannel, IpcApiData, IpcApiParams, IpcApiPayload } from '@/lib/ipc';
import { callIpc } from '@/lib/ipc';

/**
 * hook 层可透传的调用选项：只有 recordSuccess。
 *
 * traceId 被显式排除——hook 的 options 每次渲染只求值一份，塞进来的 id 会被本次渲染内的
 * 每一次 run 复用（同一条链路上多根并列 span，看着像一棵树）。需要指定 traceId 的调用点
 * 直接用 useManualRequest + callIpc，在 service 里每次现造一个。
 */
export type IpcHookCallOptions = Pick<IpcCallOptions, 'recordSuccess'>;

/**
 * 单一 IPC channel 的请求 hook = useManualRequest + callIpc。
 * 第一个参数就是 `IPC_CHANNELS.*` 常量本身，自动推导入参和返回值解包类型，
 * 无需手写 Result 解构与类型断言。
 *
 * 只用于"一次请求对一个 channel"。多 channel 编排（一个动作路由多个接口）改用 useManualRequest，
 * service 内部用 callIpc 拼装。
 *
 * 选项落在本层：调用点不必在实参里排位置，也不该知道 preload 的 options 槽。
 */
export function useIpc<P extends IpcApiChannel>(
  channel: P,
  options?: UseManualRequestOptions<IpcApiData<P>, IpcApiParams<P>> & IpcHookCallOptions,
): UseManualRequestResult<IpcApiData<P>, IpcApiParams<P>> {
  const { recordSuccess, ...requestOptions } = options ?? {};

  return useManualRequest<IpcApiData<P>, IpcApiParams<P>>(
    (...args: IpcApiParams<P>) =>
      callIpc(channel, args[0] as IpcApiPayload<P> | undefined, { recordSuccess }),
    requestOptions,
  );
}
