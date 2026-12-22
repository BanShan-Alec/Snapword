import type { HistoryRecord } from '@app/shared/schemas/extension-bridge';
import { describe, expect, it } from 'vitest';
import type {
  FrameMessage,
  FrameTarget,
  SegmentJob,
} from '../../src/background/translation-coordinator';
import {
  createTranslationSessionManager,
  type PageInfo,
} from '../../src/background/translation-session';
import type { BridgeSegmentRequest } from '../../src/bridge/bridge-client';

const TAB: FrameTarget = { tabId: 1, frameId: 0 };
const PAGE: PageInfo = { url: 'https://example.com/article', title: 'Example Article' };

class FakeBridge {
  private readonly handlers = new Map<string, BridgeSegmentRequest>();

  constructor(private readonly events: string[]) {}

  translateSegment(request: BridgeSegmentRequest): void {
    this.events.push(`send:${request.requestId}`);
    this.handlers.set(request.requestId, request);
  }

  abort(requestId: string): void {
    this.events.push(`abort:${requestId}`);
  }

  emitDone(requestId: string, text: string, fromCache = false): void {
    const handler = this.handlers.get(requestId);
    this.handlers.delete(requestId);
    handler?.onDone({ text, fromCache });
  }

  emitError(requestId: string, code: string, retryable: boolean): void {
    const handler = this.handlers.get(requestId);
    this.handlers.delete(requestId);
    handler?.onError({ code, message: code, retryable, userMessage: `${code} 文案` });
  }
}

function setup(options: { maxChars?: number; maxSegments?: number; manualBackoff?: boolean } = {}) {
  const events: string[] = [];
  const bridge = new FakeBridge(events);
  const history: HistoryRecord[] = [];
  const limitNotices: number[] = [];
  const sent: FrameMessage[] = [];
  let recordCounter = 0;

  // 手动推进的退避定时器：只有显式 runBackoff 才触发回调（与编排层用例同源）
  const backoffTasks: { callback: () => void; cancelled: boolean }[] = [];
  const runBackoff = (): void => {
    for (const task of backoffTasks.splice(0)) {
      if (!task.cancelled) task.callback();
    }
  };

  const sessions = createTranslationSessionManager({
    bridge,
    sendToFrame: (target: FrameTarget, message: FrameMessage) => {
      events.push(`frame:${target.tabId}:${message.type}:${message.requestId}`);
      sent.push(message);
    },
    sendHistory: (record) => history.push(record),
    notifyLimitReached: (tabId) => limitNotices.push(tabId),
    createRecordId: () => {
      recordCounter += 1;
      return `record-${recordCounter}`;
    },
    schedule: options.manualBackoff
      ? (callback) => {
          const task = { callback, cancelled: false };
          backoffTasks.push(task);
          return () => {
            task.cancelled = true;
          };
        }
      : () => () => {},
    quota: options,
  });

  return { bridge, events, history, limitNotices, runBackoff, sent, sessions };
}

function job(requestId: string, text: string): SegmentJob {
  return { target: TAB, requestId, text };
}

describe('翻译会话：两步历史记账', () => {
  it('触发先发 running，分段实际发出后累计，排空时按同一 recordId 发 ok', () => {
    const { bridge, history, sessions } = setup();

    sessions.startTrigger(1, PAGE);
    expect(history).toEqual([
      {
        type: 'history.record',
        recordId: 'record-1',
        url: 'https://example.com/article',
        title: 'Example Article',
        chars: 0,
        segments: 0,
        estimatedTokens: 0,
        cacheHits: 0,
        status: 'running',
        triggerCount: 1,
      },
    ]);

    sessions.submit(job('r1', 'first paragraph'));
    sessions.submit(job('r2', 'second paragraph'));
    bridge.emitDone('r1', '第一段');
    bridge.emitDone('r2', '第二段');

    expect(history.at(-1)).toMatchObject({
      recordId: 'record-1',
      status: 'ok',
      chars: 'first paragraph'.length + 'second paragraph'.length,
      segments: 2,
      cacheHits: 0,
    });
  });

  it('fromCache 命中的分段逐段累计到 cacheHits', () => {
    const { bridge, history, sessions } = setup();

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first'));
    sessions.submit(job('r2', 'second'));
    bridge.emitDone('r1', '第一段', true);
    bridge.emitDone('r2', '第二段', false);

    expect(history.at(-1)).toMatchObject({ status: 'ok', segments: 2, cacheHits: 1 });
  });

  it('有分段失败时收尾状态为 partial', () => {
    const { bridge, history, sessions } = setup();

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first'));
    sessions.submit(job('r2', 'second'));
    bridge.emitDone('r1', '第一段');
    bridge.emitError('r2', 'TRANSLATION_TIMEOUT', true);

    expect(history.at(-1)).toMatchObject({ status: 'partial', segments: 2 });
  });

  it('视口懒加载再次入队沿用同一 recordId 与同一额度，先回 running 再收尾', () => {
    const { bridge, history, sessions } = setup({ maxChars: 100, maxSegments: 5 });

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first'));
    bridge.emitDone('r1', '第一段');
    expect(history.at(-1)).toMatchObject({ status: 'ok', segments: 1 });

    sessions.submit(job('r2', 'second'));

    expect(history.at(-1)).toMatchObject({ recordId: 'record-1', status: 'running', segments: 1 });

    bridge.emitDone('r2', '第二段');
    expect(history.at(-1)).toMatchObject({
      recordId: 'record-1',
      status: 'ok',
      segments: 2,
      chars: 'first'.length + 'second'.length,
    });
  });
});

describe('翻译会话：BRIDGE_BUSY 退避重发的记账口径', () => {
  it('退避重发后历史只记 1 段，不重复计入 chars / segments / 估算 token', () => {
    const { bridge, history, runBackoff, sessions } = setup({ manualBackoff: true });

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first paragraph'));
    bridge.emitError('r1', 'BRIDGE_BUSY', true);
    runBackoff();
    bridge.emitDone('r1#2', '第一段');

    expect(history.at(-1)).toMatchObject({
      recordId: 'record-1',
      status: 'ok',
      chars: 15,
      segments: 1,
      // 契约口径 ceil(chars / 4)
      estimatedTokens: 4,
      cacheHits: 0,
    });
  });
});

describe('翻译会话：单次触发硬护栏', () => {
  it('触顶时停止入队、先 abort 在途再清未发队列，并上报 limit-reached', () => {
    const { events, history, limitNotices, sessions } = setup({
      maxChars: 1000,
      maxSegments: 4,
    });

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first'));
    sessions.submit(job('r2', 'second'));
    sessions.submit(job('r3', 'third'));
    sessions.submit(job('r4', 'fourth'));
    // r1 r2 r3 在途，r4 排队未发；r5 将触顶

    sessions.submit(job('r5', 'fifth'));

    expect(limitNotices).toEqual([1]);
    expect(history.at(-1)).toMatchObject({ status: 'limit-reached', segments: 3 });
    expect(events.filter((event) => event.startsWith('abort:'))).toEqual([
      'abort:r1',
      'abort:r2',
      'abort:r3',
    ]);
    // 先 abort 在途，再丢弃未发队列
    expect(events.indexOf('abort:r3')).toBeLessThan(events.indexOf('frame:1:sw:error:r4'));

    // 触顶后不再入队
    sessions.submit(job('r6', 'sixth'));
    expect(events.filter((event) => event.startsWith('send:'))).toEqual([
      'send:r1',
      'send:r2',
      'send:r3',
    ]);
  });

  it('再次触发获得全新额度与新 recordId', () => {
    const { events, history, sessions } = setup({ maxChars: 1000, maxSegments: 1 });

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first'));
    sessions.submit(job('r2', 'second'));
    expect(history.at(-1)).toMatchObject({ status: 'limit-reached', recordId: 'record-1' });

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r3', 'third'));

    expect(history.at(-1)).toMatchObject({ recordId: 'record-2', status: 'running' });
    expect(events.filter((event) => event.startsWith('send:'))).toEqual(['send:r1', 'send:r3']);
  });

  it('重新触发会先中止上一轮在途请求', () => {
    const { events, history, sessions } = setup();

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first'));

    sessions.startTrigger(1, PAGE);

    expect(events).toContain('abort:r1');
    expect(history).toContainEqual(
      expect.objectContaining({ recordId: 'record-1', status: 'aborted' }),
    );
    expect(history.at(-1)).toMatchObject({ recordId: 'record-2', status: 'running' });
  });
});

describe('翻译会话：终态不被改写', () => {
  it('会话已收尾后停止，不再把终态改写成 aborted', () => {
    const { bridge, history, sessions } = setup();

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first'));
    bridge.emitDone('r1', '第一段');
    expect(history.at(-1)).toMatchObject({ recordId: 'record-1', status: 'ok' });

    sessions.stop(1);

    expect(history.map((record) => record.status)).toEqual(['running', 'ok']);
    expect(sessions.hasSession(1)).toBe(false);
  });

  it('会话以 partial 收尾后关闭标签页，终态保持 partial', () => {
    const { bridge, history, sessions } = setup();

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first'));
    bridge.emitError('r1', 'TRANSLATION_TIMEOUT', true);
    expect(history.at(-1)).toMatchObject({ recordId: 'record-1', status: 'partial' });

    sessions.stop(1);

    expect(history.map((record) => record.status)).toEqual(['running', 'partial']);
  });

  it('会话已收尾后再次触发，上一轮终态不被改写成 aborted', () => {
    const { bridge, history, sessions } = setup();

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first'));
    bridge.emitDone('r1', '第一段');

    sessions.startTrigger(1, PAGE);

    expect(history.map((record) => record.status)).toEqual(['running', 'ok', 'running']);
    expect(history.at(-1)).toMatchObject({ recordId: 'record-2', status: 'running' });
  });
});

describe('翻译会话：收尾顺序（终态先于排空回调）', () => {
  it('停止时先定终态：stopTab 触发的排空回调不得先补发一条 ok', () => {
    const { bridge, history, sessions } = setup({ manualBackoff: true });

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first'));
    // 进入退避重试：会话仍未收尾，停止时 stopTab 会清掉这条重试并触发排空回调
    bridge.emitError('r1', 'BRIDGE_BUSY', true);

    sessions.stop(1);

    expect(history.map((record) => record.status)).toEqual(['running', 'aborted']);
  });

  it('触顶时先定终态：清队列触发的排空回调不得先补发一条 ok', () => {
    const { bridge, history, limitNotices, sessions } = setup({
      maxChars: 1000,
      maxSegments: 1,
      manualBackoff: true,
    });

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first'));
    bridge.emitError('r1', 'BRIDGE_BUSY', true);

    sessions.submit(job('r2', 'second'));

    expect(limitNotices).toEqual([1]);
    expect(history.map((record) => record.status)).toEqual(['running', 'limit-reached']);
  });
});

describe('翻译会话：全路径取消', () => {
  it('停止时先 abort 在途再清队列，并按同一 recordId 上报 aborted', () => {
    const { events, history, sessions } = setup();

    sessions.startTrigger(1, PAGE);
    sessions.submit(job('r1', 'first'));
    sessions.submit(job('r2', 'second'));
    sessions.submit(job('r3', 'third'));
    sessions.submit(job('r4', 'fourth'));

    sessions.stop(1);

    expect(events.filter((event) => event.startsWith('abort:'))).toEqual([
      'abort:r1',
      'abort:r2',
      'abort:r3',
    ]);
    expect(events.indexOf('abort:r3')).toBeLessThan(events.indexOf('frame:1:sw:error:r4'));
    expect(history.at(-1)).toMatchObject({ recordId: 'record-1', status: 'aborted', segments: 3 });
  });

  it('停止后的分段不再入队，并回传错误让页面占位不至于空等', () => {
    const { events, sent, sessions } = setup();

    sessions.startTrigger(1, PAGE);
    sessions.stop(1);
    sessions.submit(job('r1', 'first'));

    expect(events.filter((event) => !event.startsWith('frame:'))).toEqual([]);
    expect(sent).toEqual([
      {
        type: 'sw:error',
        requestId: 'r1',
        code: 'TRANSLATION_ABORTED',
        userMessage: '当前页面没有进行中的翻译，请重新触发。',
        retryable: false,
      },
    ]);
  });

  it('没有进行中的触发时收到的分段直接拒绝', () => {
    const { events, sent, sessions } = setup();

    sessions.submit(job('r1', 'first'));

    expect(events.filter((event) => !event.startsWith('frame:'))).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'sw:error', requestId: 'r1', retryable: false });
  });
});
