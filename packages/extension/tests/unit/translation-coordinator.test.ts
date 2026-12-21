import { describe, expect, it } from 'vitest';
import {
  createTranslationCoordinator,
  type FrameMessage,
  type FrameTarget,
  type SegmentOutcome,
  type TranslationCoordinatorOptions,
} from '../../src/background/translation-coordinator';
import type { BridgeSegmentRequest } from '../../src/bridge/bridge-client';

class FakeBridge {
  readonly submitted: { requestId: string; text: string }[] = [];
  readonly aborted: string[] = [];
  private readonly handlers = new Map<string, BridgeSegmentRequest>();

  translateSegment(request: BridgeSegmentRequest): void {
    this.submitted.push({ requestId: request.requestId, text: request.text });
    this.handlers.set(request.requestId, request);
  }

  abort(requestId: string): void {
    this.aborted.push(requestId);
  }

  emitChunk(requestId: string, delta: string): void {
    this.handlers.get(requestId)?.onChunk(delta);
  }

  emitDone(requestId: string, text: string, fromCache = false): void {
    const handler = this.handlers.get(requestId);
    this.handlers.delete(requestId);
    handler?.onDone({ text, fromCache });
  }

  emitError(requestId: string, code: string, message: string, retryable: boolean): void {
    const handler = this.handlers.get(requestId);
    this.handlers.delete(requestId);
    handler?.onError({ code, message, retryable, userMessage: `${code} 文案` });
  }
}

/** 手动推进的退避定时器：只有显式 runAll 才触发回调，取消的任务不再执行。 */
class FakeScheduler {
  readonly tasks: { callback: () => void; delayMs: number; cancelled: boolean }[] = [];

  readonly schedule = (callback: () => void, delayMs: number): (() => void) => {
    const task = { callback, delayMs, cancelled: false };
    this.tasks.push(task);
    return () => {
      task.cancelled = true;
    };
  };

  runAll(): void {
    for (const task of this.tasks.splice(0)) {
      if (!task.cancelled) task.callback();
    }
  }
}

function setup(options: Partial<TranslationCoordinatorOptions> = {}) {
  const bridge = new FakeBridge();
  const scheduler = new FakeScheduler();
  const sent: { target: FrameTarget; message: FrameMessage }[] = [];
  const dispatched: string[] = [];
  const settled: { requestId: string; outcome: SegmentOutcome }[] = [];
  const idleTabs: number[] = [];
  const coordinator = createTranslationCoordinator({
    bridge,
    sendToFrame: (target, message) => {
      sent.push({ target, message });
    },
    schedule: scheduler.schedule,
    observer: {
      onDispatched: (job) => dispatched.push(job.requestId),
      onSettled: (job, outcome) => settled.push({ requestId: job.requestId, outcome }),
      onIdle: (tabId) => idleTabs.push(tabId),
    },
    ...options,
  });
  return { bridge, scheduler, sent, dispatched, settled, idleTabs, coordinator };
}

const TAB_A: FrameTarget = { tabId: 1, frameId: 0 };
const TAB_B: FrameTarget = { tabId: 2, frameId: 0 };

describe('翻译编排：并发上限与按帧回传', () => {
  it('并发上限内的请求立即发出，结果按 requestId 回到发起它的 frame', () => {
    const { bridge, sent, coordinator } = setup();

    coordinator.submit({ target: TAB_A, requestId: 'r1', text: 'first' });
    coordinator.submit({ target: TAB_B, requestId: 'r2', text: 'second' });

    expect(bridge.submitted).toEqual([
      { requestId: 'r1', text: 'first' },
      { requestId: 'r2', text: 'second' },
    ]);

    bridge.emitChunk('r1', '第一');
    bridge.emitDone('r1', '第一段');

    expect(sent).toEqual([
      { target: TAB_A, message: { type: 'sw:chunk', requestId: 'r1', delta: '第一' } },
      {
        target: TAB_A,
        message: { type: 'sw:done', requestId: 'r1', text: '第一段', fromCache: false },
      },
    ]);
  });

  it('超过并发上限的请求排队，前序完成后自动补位', () => {
    const { bridge, coordinator } = setup();

    for (let index = 1; index <= 5; index += 1) {
      coordinator.submit({ target: TAB_A, requestId: `r${index}`, text: `text ${index}` });
    }

    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['r1', 'r2', 'r3']);

    bridge.emitDone('r1', 'done 1');
    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['r1', 'r2', 'r3', 'r4']);

    bridge.emitError('r2', 'TRANSLATION_TIMEOUT', '超时', true);
    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
  });

  it('并发上限默认取 B-13 §9 契约常量（3）', () => {
    const { bridge, coordinator } = setup();

    for (let index = 1; index <= 4; index += 1) {
      coordinator.submit({ target: TAB_A, requestId: `r${index}`, text: `text ${index}` });
    }

    expect(coordinator.stats).toEqual({ inFlight: 3, queued: 1, retrying: 0 });
    expect(bridge.submitted).toHaveLength(3);
  });

  it('单段失败按 requestId 回传原始 code 与用户文案', () => {
    const { bridge, sent, coordinator } = setup();

    coordinator.submit({ target: TAB_A, requestId: 'r1', text: 'first' });
    bridge.emitError('r1', 'TRANSLATION_RATE_LIMITED', '上游限流', true);

    expect(sent).toEqual([
      {
        target: TAB_A,
        message: {
          type: 'sw:error',
          requestId: 'r1',
          code: 'TRANSLATION_RATE_LIMITED',
          userMessage: 'TRANSLATION_RATE_LIMITED 文案',
          retryable: true,
        },
      },
    ]);
  });

  it('入队、结算与标签页排空通过观察者回调通知会话层', () => {
    const { bridge, dispatched, settled, idleTabs, coordinator } = setup();

    coordinator.submit({ target: TAB_A, requestId: 'r1', text: 'first' });
    coordinator.submit({ target: TAB_B, requestId: 'r2', text: 'second' });

    expect(dispatched).toEqual(['r1', 'r2']);
    expect(idleTabs).toEqual([]);

    bridge.emitDone('r1', 'done', true);
    expect(settled).toEqual([{ requestId: 'r1', outcome: { status: 'done', fromCache: true } }]);
    expect(idleTabs).toEqual([1]);

    bridge.emitError('r2', 'TRANSLATION_TIMEOUT', '超时', true);
    expect(settled[1]).toEqual({
      requestId: 'r2',
      outcome: { status: 'error', code: 'TRANSLATION_TIMEOUT', retryable: true },
    });
    expect(idleTabs).toEqual([1, 2]);
  });
});

describe('翻译编排：BRIDGE_BUSY 退避重试', () => {
  it('退避 500 ms 后以新的桥接 requestId 重发，期间不回传失败给页面', () => {
    const { bridge, scheduler, sent, coordinator } = setup();

    coordinator.submit({ target: TAB_A, requestId: 'r1', text: 'first' });
    bridge.emitError('r1', 'BRIDGE_BUSY', '桥接繁忙', true);

    expect(sent).toEqual([]);
    expect(scheduler.tasks.map((task) => task.delayMs)).toEqual([500]);
    expect(coordinator.stats).toEqual({ inFlight: 0, queued: 0, retrying: 1 });

    scheduler.runAll();

    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['r1', 'r1#2']);

    bridge.emitDone('r1#2', '第一段');
    expect(sent).toEqual([
      {
        target: TAB_A,
        message: { type: 'sw:done', requestId: 'r1', text: '第一段', fromCache: false },
      },
    ]);
  });

  it('退避期间让出并发名额，队列中的请求先补位', () => {
    const { bridge, scheduler, coordinator } = setup();

    for (let index = 1; index <= 4; index += 1) {
      coordinator.submit({ target: TAB_A, requestId: `r${index}`, text: `text ${index}` });
    }
    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['r1', 'r2', 'r3']);

    bridge.emitError('r1', 'BRIDGE_BUSY', '桥接繁忙', true);

    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(coordinator.stats).toEqual({ inFlight: 3, queued: 0, retrying: 1 });

    scheduler.runAll();
    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(coordinator.stats).toEqual({ inFlight: 3, queued: 1, retrying: 0 });
  });

  it('重试上限 3 次，超过后按 retryable 失败回传页面', () => {
    const { bridge, scheduler, sent, coordinator } = setup();

    coordinator.submit({ target: TAB_A, requestId: 'r1', text: 'first' });

    for (const attempt of ['r1', 'r1#2', 'r1#3', 'r1#4']) {
      bridge.emitError(attempt, 'BRIDGE_BUSY', '桥接繁忙', true);
      scheduler.runAll();
    }

    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['r1', 'r1#2', 'r1#3', 'r1#4']);
    expect(coordinator.stats).toEqual({ inFlight: 0, queued: 0, retrying: 0 });
    expect(sent).toEqual([
      {
        target: TAB_A,
        message: {
          type: 'sw:error',
          requestId: 'r1',
          code: 'BRIDGE_BUSY',
          userMessage: 'BRIDGE_BUSY 文案',
          retryable: true,
        },
      },
    ]);
  });

  it('退避重发不重复触发入队记账：同一分段只记一次', () => {
    const { bridge, scheduler, dispatched, coordinator } = setup();

    coordinator.submit({ target: TAB_A, requestId: 'r1', text: 'first' });
    bridge.emitError('r1', 'BRIDGE_BUSY', '桥接繁忙', true);
    scheduler.runAll();
    bridge.emitDone('r1#2', '第一段');

    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['r1', 'r1#2']);
    expect(dispatched).toEqual(['r1']);
  });

  it('其他错误码不触发扩展侧自动重试', () => {
    const { bridge, scheduler, sent, coordinator } = setup();

    coordinator.submit({ target: TAB_A, requestId: 'r1', text: 'first' });
    bridge.emitError('r1', 'TRANSLATION_RATE_LIMITED', '上游限流', true);

    expect(scheduler.tasks).toEqual([]);
    expect(sent).toHaveLength(1);
  });
});

describe('翻译编排：停止与关闭', () => {
  it('停止时先 abort 在途请求，再丢弃未发队列并告知 frame', () => {
    const { bridge, sent, coordinator } = setup();

    for (let index = 1; index <= 4; index += 1) {
      coordinator.submit({ target: TAB_A, requestId: `r${index}`, text: `text ${index}` });
    }
    // r1 r2 r3 在途，r4 排队未发

    coordinator.stopTab(1);

    expect(bridge.aborted).toEqual(['r1', 'r2', 'r3']);
    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['r1', 'r2', 'r3']);
    expect(sent).toEqual([
      {
        target: TAB_A,
        message: {
          type: 'sw:error',
          requestId: 'r4',
          code: 'TRANSLATION_ABORTED',
          userMessage: '翻译已取消。',
          retryable: false,
        },
      },
    ]);
  });

  it('停止会取消退避中的重试，重试不再发出', () => {
    const { bridge, scheduler, sent, coordinator } = setup();

    coordinator.submit({ target: TAB_A, requestId: 'r1', text: 'first' });
    bridge.emitError('r1', 'BRIDGE_BUSY', '桥接繁忙', true);

    coordinator.stopTab(1);
    scheduler.runAll();

    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['r1']);
    expect(sent).toEqual([
      {
        target: TAB_A,
        message: {
          type: 'sw:error',
          requestId: 'r1',
          code: 'TRANSLATION_ABORTED',
          userMessage: '翻译已取消。',
          retryable: false,
        },
      },
    ]);
  });

  it('停止只影响目标标签页，其他标签页的在途与队列不受牵连', () => {
    const { bridge, coordinator } = setup();

    coordinator.submit({ target: TAB_A, requestId: 'a1', text: 'a1' });
    coordinator.submit({ target: TAB_B, requestId: 'b1', text: 'b1' });
    coordinator.submit({ target: TAB_A, requestId: 'a2', text: 'a2' });
    coordinator.submit({ target: TAB_B, requestId: 'b2', text: 'b2' });
    // a1 / b1 / a2 在途，b2 排队

    coordinator.stopTab(1);

    expect(bridge.aborted).toEqual(['a1', 'a2']);
    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['a1', 'b1', 'a2']);

    bridge.emitDone('b1', 'b1 done');

    expect(bridge.submitted.map((item) => item.requestId)).toEqual(['a1', 'b1', 'a2', 'b2']);
  });
});
