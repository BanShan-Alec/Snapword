/**
 * 卡片翻译「已停止意图」状态机（spec #93 §3）。
 *
 * `IPC_CHANNELS.TRANSLATION_TRANSLATE` 是异步 IPC：用户可能在「请求已发出、`requestId` 还没回来」的窗口期
 * 点下「停止」。此时既没有 id 可 abort，也不能当无事发生——随后的 FINISH / chunk 会把完整结果
 * 盖到已停止态上。这里把该窗口期的裁决收敛成纯函数，hook 只持有一个 ref：
 *
 * 1. `resolveStopCommand`：点「停止」时决定立即中止还是挂起意图；
 * 2. `allowsResultEvent`：挂起意图一旦置位，一律拒绝再改写结果态；
 * 3. `resolveRequestIdBinding`：id 到手时补发中止，且不把已停止的 id 绑回在途引用。
 */

export interface CardStopIntent {
  /** 用户已点「停止」：此后不再允许任何事件改写结果态 */
  stopped: boolean;
  /** 中止指令尚未发出（requestId 未到手），待 id 返回时补发 */
  pendingAbort: boolean;
}

/** 无停止意图：每次真正发起新请求前复位到此值 */
export const NO_STOP_INTENT: CardStopIntent = { stopped: false, pendingAbort: false };

/** 是否仍允许把 chunk / finish / error 写入结果态 */
export function allowsResultEvent(intent: CardStopIntent): boolean {
  return !intent.stopped;
}

export interface StopCommand {
  intent: CardStopIntent;
  /** 已知 requestId 时立即中止它；null = 等 id 返回再补发 */
  abortRequestId: string | null;
}

/** 点击「停止」：id 已知立即中止（一停全停）；未知则挂起意图，id 一到就补发 */
export function resolveStopCommand(requestId: string | null): StopCommand {
  if (!requestId) {
    return { intent: { stopped: true, pendingAbort: true }, abortRequestId: null };
  }
  return {
    intent: { stopped: true, pendingAbort: false },
    abortRequestId: requestId,
  };
}

export interface RequestIdBinding {
  intent: CardStopIntent;
  /** 可写回在途引用的 requestId；null = 已停止，不得绑定 */
  bindRequestId: string | null;
  /** 需要补发中止的 requestId */
  abortRequestId: string | null;
}

/** `IPC_CHANNELS.TRANSLATION_TRANSLATE` 返回 requestId 时：带挂起意图就补发中止，且不绑回在途引用 */
export function resolveRequestIdBinding(
  intent: CardStopIntent,
  requestId: string,
): RequestIdBinding {
  if (intent.pendingAbort) {
    return {
      intent: { stopped: true, pendingAbort: false },
      bindRequestId: null,
      abortRequestId: requestId,
    };
  }
  return {
    intent,
    bindRequestId: intent.stopped ? null : requestId,
    abortRequestId: null,
  };
}
