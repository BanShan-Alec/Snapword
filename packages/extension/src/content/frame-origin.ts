/**
 * 同源 frame 判定（规格 US 7 / #123 验收只承诺「同源 iframe」）。
 *
 * `all_frames` 下每个 frame 各跑一份 content script；跨源 frame 读不到顶层 `location`，
 * 若照常扫描会把广告 / 嵌入播放器等跨源内容也算进单次触发额度。因此这里给出一个与
 * 浏览器 API 无关的纯判据，读取顶层 origin 的 try/catch 留在 content script 接线层。
 */

/**
 * 当前 frame 是否与顶层 frame 同源。
 *
 * @param ownOrigin 自身 origin（`window.location.origin`）
 * @param topOrigin 顶层 origin；读不到（跨源访问被拒绝 / 没有顶层 frame）时传 `null`
 */
export function isSameOriginFrame(ownOrigin: string, topOrigin: string | null): boolean {
  // 读不到即视为跨源：保守跳过，宁可少翻也不误翻跨源内容
  if (!ownOrigin || !topOrigin) return false;
  return ownOrigin === topOrigin;
}
