/**
 * 卡片 Esc 按键裁决（spec #93 §4）。
 *
 * 卡片窗口获焦时按 Esc 隐藏卡片；但底栏「重译气泡」已展开时，Esc 必须先收起气泡
 * （气泡内还有角色/模型下拉，逐层退出）。
 *
 * 判据不用 `event.defaultPrevented`：气泡与 CardFeature 都把监听挂在 `document` 上，
 * 同一目标上的监听按注册顺序执行，而两者都在挂载 effect 里注册、顺序不稳定，
 * `defaultPrevented` 会随注册顺序时真时假。改为看「气泡此刻是否在 DOM 中」，
 * 由气泡自身消费掉这一跳；下一次 Esc 气泡已卸载，才轮到卡片关窗。
 */

export type CardEscapeAction = 'ignore' | 'hide-card';

export interface CardEscapeInput {
  /** `KeyboardEvent.key` */
  key: string;
  /** 重译气泡是否已展开（DOM 中存在即视为展开） */
  bubbleOpen: boolean;
}

export function resolveCardEscapeAction(input: CardEscapeInput): CardEscapeAction {
  if (input.key !== 'Escape') return 'ignore';
  if (input.bubbleOpen) return 'ignore';
  return 'hide-card';
}
