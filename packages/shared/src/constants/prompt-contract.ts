/**
 * 提示词契约版本（B-04 §4.2 / §10）。
 *
 * 提示词正文/参数/术语规则任一变更必须在此升版本（sentence-v1 → sentence-v2），
 * 作为 `translation_cache.context_version` 的组成维度之一，使旧译文缓存自动判定未命中。
 */
export const PROMPT_CONTRACT_VERSION = 'sentence-v1' as const;
