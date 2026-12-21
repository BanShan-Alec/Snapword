/**
 * 估算 token（B-04 §9.1 / B-13 §7.6）：`ceil(chars / 4)`，一律标注为估算值。
 *
 * 主进程不发 `stream_options.include_usage`，扩展与桌面端共用同一条估算口径。
 */
export function estimateTokens(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0;
  return Math.ceil(chars / 4);
}
