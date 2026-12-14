/**
 * 在途请求引用的统一释放（spec #93 §3 / §5）。
 *
 * 卡片（`features/card`）与主窗口（`features/translation`）两个 hook 各自维护
 * `activeRequestIdRef` / `inFlightRef`，历史上「拿到终态就把两个引用清掉」这件事在两个文件里
 * 抄了十来遍；任一处漏写，后到的完成事件就会认领到一条已经死掉的 requestId。
 *
 * 纯函数零 IPC、零 React，只做引用清理，不改变任何状态机语义——中止请求、异常上报与
 * 已停止意图仍由各自 hook 决定。
 */

/** 可读写的 ref 形状（`useRef` 的 .current 读写面） */
interface MutableRef<T> {
  current: T;
}

/**
 * 释放在途请求的两个引用，返回被释放的 requestId（无在途请求时为 null）。
 *
 * 调用方若需要中止对应请求，用返回值继续发起 `translation.abort`——
 * 本函数不猜测中止原因，也不吞不写历史。
 */
export function releaseActiveRequest(
  activeRequestIdRef: MutableRef<string | null>,
  inFlightRef: MutableRef<boolean>,
): string | null {
  const released = activeRequestIdRef.current;
  activeRequestIdRef.current = null;
  inFlightRef.current = false;
  return released;
}
