import { describe, expect, it } from 'vitest';
import { shouldHandleTranslationEvent } from '@/lib/translation-event';

/**
 * spec #93（工单 #100 / B1）：翻译流式事件归属判据。
 *
 * 主进程有两处「推送早于 `translation.translate` 返回 requestId」的时序：
 * ① 缓存命中先 `queueMicrotask` 推 `FINISH`；② Single-Flight 在途合并先回放进度快照。
 * 卡片与主窗口必须共用同一判据（`@/lib/translation-event`），否则纯身份匹配会永久卡 Loading。
 */

describe('shouldHandleTranslationEvent：身份匹配优先', () => {
  it('id 与当前在途请求一致时认领', () => {
    expect(
      shouldHandleTranslationEvent({
        eventRequestId: 'req-1',
        activeRequestId: 'req-1',
        awaitingRequestId: false,
      }),
    ).toBe(true);
  });

  it('已有在途 id 时，即使仍在等待期也不认领陌生 id', () => {
    expect(
      shouldHandleTranslationEvent({
        eventRequestId: 'req-other',
        activeRequestId: 'req-1',
        awaitingRequestId: true,
      }),
    ).toBe(false);
  });
});

describe('shouldHandleTranslationEvent：等待期未知 id 的认领边界', () => {
  it('等待期且尚无在途 id 时认领（缓存命中 / 合并回放早于 requestId 返回）', () => {
    expect(
      shouldHandleTranslationEvent({
        eventRequestId: 'req-cache-hit',
        activeRequestId: null,
        awaitingRequestId: true,
      }),
    ).toBe(true);
  });

  it('非等待期的陌生 id 一律忽略（旧任务迟到事件不得污染当前结果）', () => {
    expect(
      shouldHandleTranslationEvent({
        eventRequestId: 'req-stale',
        activeRequestId: null,
        awaitingRequestId: false,
      }),
    ).toBe(false);
  });
});

/**
 * 用「判据 + 钩子层实际接线」复算一次缓存命中的完整时序：
 * 断言终态 `loading === false`，即用户不会卡在骨架屏 / Loading。
 *
 * 状态迁移与 `useTranslation` / `useCardTranslation` 的订阅分支一一对应
 * （`translation-home-handoff.test.ts` 的源码契约测试守住二者不漂移）。
 */
describe('缓存命中时序：translate 未返回 requestId 就收到 FINISH 不得卡 Loading', () => {
  interface HookLifecycleState {
    activeRequestId: string | null;
    awaitingRequestId: boolean;
    inFlight: boolean;
    loading: boolean;
    renderedRequestId: string | null;
  }

  /** 复算 onFinish 分支：认领 → 清在途 → 停止 Loading */
  function applyFinish(state: HookLifecycleState, eventRequestId: string) {
    const owned = shouldHandleTranslationEvent({
      eventRequestId,
      activeRequestId: state.activeRequestId,
      awaitingRequestId: state.awaitingRequestId,
    });
    if (!owned) return { ...state, renderedRequestId: null };
    return {
      ...state,
      activeRequestId: null,
      inFlight: false,
      loading: false,
      renderedRequestId: eventRequestId,
    };
  }

  it('缓存命中：FINISH 先落地、随后 requestId 才返回，状态收敛为已渲染且不 Loading', () => {
    // 点击「翻译」：进入等待期
    let state: HookLifecycleState = {
      activeRequestId: null,
      awaitingRequestId: true,
      inFlight: true,
      loading: true,
      renderedRequestId: null,
    };

    // 主进程缓存命中：先推 FINISH（此时 activeRequestId 仍是 null）
    state = applyFinish(state, 'req-cache-hit');
    expect(state.loading).toBe(false);
    expect(state.renderedRequestId).toBe('req-cache-hit');

    // 紧接着 invoke 返回同一个 requestId，钩子层因 inFlight=false 不得回写死 id
    const returned = 'req-cache-hit';
    const writtenBack = state.inFlight ? returned : state.activeRequestId;
    expect(writtenBack).toBeNull();
    expect(state.loading).toBe(false);
  });

  it('迟到事件（非本次请求）不改变 Loading：等待期已有在途 id 时忽略陌生 id', () => {
    const state: HookLifecycleState = {
      activeRequestId: 'req-mine',
      awaitingRequestId: true,
      inFlight: true,
      loading: true,
      renderedRequestId: null,
    };
    const next = applyFinish(state, 'req-someone-else');
    expect(next.loading).toBe(true);
    expect(next.renderedRequestId).toBeNull();
    expect(next.activeRequestId).toBe('req-mine');
  });
});
