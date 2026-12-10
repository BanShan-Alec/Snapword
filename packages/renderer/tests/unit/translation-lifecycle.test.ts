import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import { describe, expect, it } from 'vitest';
import {
  decideHandoffBackfill,
  resolveHandoffRequestId,
  resolveHistoryReplayFlags,
} from '@/features/translation/lib/translation-lifecycle';

/**
 * spec #93（工单 #99）：主窗口承接划词卡片在途请求的判定逻辑。
 *
 * 渲染层没有 RTL，hook 无法直接挂载；把「是否续接」「交接竞态是否该用历史回填」
 * 与「历史点开是否带终止原因」这几条容易写错的判据收敛为纯函数，在纯函数接缝上测。
 */

const abortedItem: TranslationHistoryItem = {
  id: 'req-1',
  timestamp: 1_700_000_000_000,
  source: 'card',
  mode: 'sentence',
  text: 'An interrupted sentence.',
  status: 'aborted',
  abortReason: 'superseded',
  result: { mode: 'sentence', data: { text: '被中断的部分译文' } },
};

const completedItem: TranslationHistoryItem = {
  id: 'req-1',
  timestamp: 1_700_000_000_000,
  source: 'card',
  mode: 'sentence',
  text: 'A finished sentence.',
  status: 'completed',
  result: { mode: 'sentence', data: { text: '完整译文' } },
};

const otherItem: TranslationHistoryItem = { ...completedItem, id: 'req-other' };

describe('resolveHandoffRequestId：只承接「在途且带 id」的交接', () => {
  it('inFlight 且携带 requestId 时返回该 id（续接流式事件）', () => {
    expect(resolveHandoffRequestId({ inFlight: true, requestId: 'req-1' })).toBe('req-1');
  });

  it('已完成交接（inFlight 缺省/false）不绑定 id，避免误挂旧请求', () => {
    expect(resolveHandoffRequestId({ requestId: 'req-1' })).toBeNull();
    expect(resolveHandoffRequestId({ inFlight: false, requestId: 'req-1' })).toBeNull();
  });

  it('inFlight 但缺 requestId（旧版卡片）视为无在途请求', () => {
    expect(resolveHandoffRequestId({ inFlight: true, streamingText: '半句' })).toBeNull();
  });

  it('空载荷返回 null', () => {
    expect(resolveHandoffRequestId({})).toBeNull();
  });
});

describe('decideHandoffBackfill：交接竞态的历史幂等回填', () => {
  it('命中记录且仍绑定该 requestId 时回填（主进程已落库，事件已错过）', () => {
    const outcome = decideHandoffBackfill({
      items: [completedItem],
      requestId: 'req-1',
      activeRequestId: 'req-1',
    });

    expect(outcome).toEqual({
      kind: 'applied',
      status: 'completed',
      result: { mode: 'sentence', data: { text: '完整译文' } },
    });
  });

  it('命中已终止记录时同样回填，并带出 aborted 状态', () => {
    const outcome = decideHandoffBackfill({
      items: [abortedItem],
      requestId: 'req-1',
      activeRequestId: 'req-1',
    });

    expect(outcome.kind).toBe('applied');
    if (outcome.kind !== 'applied') return;
    expect(outcome.status).toBe('aborted');
  });

  it('返回空数组是正常路径（缓存命中不写历史），保持 Loading 不判错', () => {
    expect(
      decideHandoffBackfill({ items: [], requestId: 'req-1', activeRequestId: 'req-1' }),
    ).toEqual({ kind: 'ignore' });
  });

  it('结果集里没有该 requestId 时忽略', () => {
    expect(
      decideHandoffBackfill({ items: [otherItem], requestId: 'req-1', activeRequestId: 'req-1' }),
    ).toEqual({ kind: 'ignore' });
  });

  it('主窗口已被后续流式事件推进（id 已清空/换新）时不覆盖最新状态', () => {
    expect(
      decideHandoffBackfill({ items: [completedItem], requestId: 'req-1', activeRequestId: null }),
    ).toEqual({ kind: 'ignore' });
    expect(
      decideHandoffBackfill({
        items: [completedItem],
        requestId: 'req-1',
        activeRequestId: 'req-2',
      }),
    ).toEqual({ kind: 'ignore' });
  });

  it('接口异常或未取回结果（undefined）时静默忽略', () => {
    expect(
      decideHandoffBackfill({ items: undefined, requestId: 'req-1', activeRequestId: 'req-1' }),
    ).toEqual({ kind: 'ignore' });
  });
});

describe('resolveHistoryReplayFlags：点开历史时的终止原因归一', () => {
  it('aborted 记录带出终止原因，供结果区渲染原因提示条', () => {
    expect(resolveHistoryReplayFlags(abortedItem)).toEqual({ abortReason: 'superseded' });
  });

  it('aborted 但缺 abortReason（旧数据）按用户手动停止解释', () => {
    const legacy: TranslationHistoryItem = { ...abortedItem, abortReason: null };
    expect(resolveHistoryReplayFlags(legacy)).toEqual({ abortReason: 'user_stopped' });
  });

  it('完成记录不带终止原因（回填即正常结果，不弹原因条）', () => {
    expect(resolveHistoryReplayFlags(completedItem)).toEqual({ abortReason: null });
  });

  it('旧数据缺 status 字段时按完成记录处理', () => {
    const legacy: TranslationHistoryItem = { ...completedItem };
    delete legacy.status;
    expect(resolveHistoryReplayFlags(legacy)).toEqual({ abortReason: null });
  });
});
