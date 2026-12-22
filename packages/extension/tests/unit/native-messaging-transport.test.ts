import { describe, expect, it } from 'vitest';
import { decodeFrames, encodeFrame } from '../../src/bridge/framing';
import type {
  NativeMessagingPortLike,
  NativeMessagingRuntimeLike,
} from '../../src/bridge/native-messaging-transport';
import {
  createNativeMessagingTransport,
  NativeMessagingHostNotFoundError,
} from '../../src/bridge/native-messaging-transport';

class FakePort implements NativeMessagingPortLike {
  readonly posted: unknown[] = [];
  disconnected = false;
  private readonly messageListeners: ((message: unknown) => void)[] = [];
  private readonly disconnectListeners: (() => void)[] = [];

  readonly onMessage = {
    addListener: (listener: (message: unknown) => void): void => {
      this.messageListeners.push(listener);
    },
  };

  readonly onDisconnect = {
    addListener: (listener: () => void): void => {
      this.disconnectListeners.push(listener);
    },
  };

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  disconnect(): void {
    this.disconnected = true;
  }

  emitMessage(message: unknown): void {
    for (const listener of this.messageListeners) listener(message);
  }

  emitDisconnect(): void {
    for (const listener of this.disconnectListeners) listener();
  }
}

function createRuntime(
  port: FakePort,
  lastError?: { message?: string },
): NativeMessagingRuntimeLike {
  return {
    connectNative: () => port,
    get lastError() {
      return lastError;
    },
  };
}

describe('Native Messaging 传输适配器', () => {
  it('出站把帧正文交给 port.postMessage，长度前缀由 Chromium 补齐', () => {
    const port = new FakePort();
    const transport = createNativeMessagingTransport(createRuntime(port), 'com.snapword.bridge');

    transport.write(encodeFrame({ type: 'translate.abort', requestId: 'r1' }));

    expect(port.posted).toEqual([{ type: 'translate.abort', requestId: 'r1' }]);
  });

  it('入站把端口消息重新包成 B-13 帧交给监听者', () => {
    const port = new FakePort();
    const transport = createNativeMessagingTransport(createRuntime(port), 'com.snapword.bridge');
    const received: unknown[] = [];

    transport.onFrames((chunk) => {
      received.push(...decodeFrames(chunk).messages);
    });
    port.emitMessage({ type: 'translate.chunk', requestId: 'r1', seq: 0, delta: '你好' });

    expect(received).toEqual([{ type: 'translate.chunk', requestId: 'r1', seq: 0, delta: '你好' }]);
  });

  it('宿主未注册：connectNative 抛错时以类型化错误上抛', () => {
    const runtime: NativeMessagingRuntimeLike = {
      connectNative: () => {
        throw new Error('Specified native messaging host not found.');
      },
    };

    expect(() => createNativeMessagingTransport(runtime, 'com.snapword.bridge')).toThrowError(
      NativeMessagingHostNotFoundError,
    );
  });

  it('端口断开且 lastError 提示找不到宿主时，断开原因为 host-not-found', () => {
    const port = new FakePort();
    const runtime = createRuntime(port, { message: 'Specified native messaging host not found.' });
    const transport = createNativeMessagingTransport(runtime, 'com.snapword.bridge');
    const reasons: string[] = [];

    transport.onDisconnect((reason) => reasons.push(reason));
    port.emitDisconnect();

    expect(reasons).toEqual(['host-not-found']);
  });

  it('端口正常断开时原因为 closed，close() 主动断开端口', () => {
    const port = new FakePort();
    const transport = createNativeMessagingTransport(createRuntime(port), 'com.snapword.bridge');
    const reasons: string[] = [];

    transport.onDisconnect((reason) => reasons.push(reason));
    port.emitDisconnect();
    transport.close();

    expect(reasons).toEqual(['closed']);
    expect(port.disconnected).toBe(true);
  });
});
