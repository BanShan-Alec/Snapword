import {
  EXTENSION_BRIDGE_PAGE_MAX_CHARS,
  EXTENSION_BRIDGE_PAGE_MAX_SEGMENTS,
} from '@app/shared/schemas/extension-bridge';

/**
 * 单次触发的额度计数（B-04 §9.2 / ADR-0014 §6）。
 *
 * 数值真源是 `@app/shared/schemas/extension-bridge` 的契约常量：单次触发最多
 * `EXTENSION_BRIDGE_PAGE_MAX_CHARS` 字符 / `EXTENSION_BRIDGE_PAGE_MAX_SEGMENTS` 段。
 * 每次触发新建一个计数器，因此再次触发天然获得全新额度。
 */

export interface TriggerQuotaSnapshot {
  /** 本次触发已入队的字符数。 */
  chars: number;
  /** 本次触发已入队的请求分段数。 */
  segments: number;
  maxChars: number;
  maxSegments: number;
}

export interface TriggerQuota {
  /**
   * 尝试入队一个分段；触顶时整段拒绝且不改变已累计值。
   *
   * 整段拒绝而不是截断：请求分段是原文的完整语义单元，截断会译出半句话。
   * 调用方一旦收到拒绝即视为本次触发触顶，必须停止后续入队。
   */
  tryConsume(chars: number): boolean;
  readonly snapshot: TriggerQuotaSnapshot;
}

export interface TriggerQuotaOptions {
  maxChars?: number;
  maxSegments?: number;
}

export function createTriggerQuota(options: TriggerQuotaOptions = {}): TriggerQuota {
  const maxChars = options.maxChars ?? EXTENSION_BRIDGE_PAGE_MAX_CHARS;
  const maxSegments = options.maxSegments ?? EXTENSION_BRIDGE_PAGE_MAX_SEGMENTS;

  let chars = 0;
  let segments = 0;

  return {
    tryConsume(nextChars: number): boolean {
      if (segments + 1 > maxSegments || chars + nextChars > maxChars) return false;
      chars += nextChars;
      segments += 1;
      return true;
    },

    get snapshot(): TriggerQuotaSnapshot {
      return { chars, segments, maxChars, maxSegments };
    },
  };
}
