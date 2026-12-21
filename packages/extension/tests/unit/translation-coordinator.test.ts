import { describe, expect, it } from 'vitest';
import {
  createTranslationCoordinator,
  type FrameMessage,
  type FrameTarget,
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

function setup() {
  const bridge = new FakeBridge();
  const sent: { target: FrameTarget; message: FrameMessage }[] = [];
  const coordinator = createTranslationCoordinator({
    bridge,
    sendToFrame: (target, message) => {
      sent.push({ target, message });
    },
  });
  return { bridge, sent, coordinator };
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
