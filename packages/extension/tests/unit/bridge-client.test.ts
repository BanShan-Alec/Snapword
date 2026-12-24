import { EXTENSION_BRIDGE_PROTOCOL_VERSION } from '@app/shared/schemas/extension-bridge';
import { describe, expect, it, vi } from 'vitest';
import type { BridgeDisconnectReason, BridgeFrameTransport } from '../../src/bridge/bridge-client';
import { createBridgeClient } from '../../src/bridge/bridge-client';
import { decodeFrames, encodeFrame } from '../../src/bridge/framing';

/**
 * 假宿主传输：按 B-13 §4 的真实线格式（4 字节小端长度前缀 + UTF-8 JSON）收发，
 * 与 snapword-bridge 薄二进制的行为同源，避免 mock 漂移。
 */
class FakeFrameTransport implements BridgeFrameTransport {
  readonly written: Uint8Array[] = [];
  closed = false;
  private readonly frameListeners = new Set<(chunk: Uint8Array) => void>();
  private readonly disconnectListeners = new Set<(reason: BridgeDisconnectReason) => void>();

  write(frame: Uint8Array): void {
    this.written.push(frame);
  }

  onFrames(listener: (chunk: Uint8Array) => void): void {
    this.frameListeners.add(listener);
  }

  onDisconnect(listener: (reason: BridgeDisconnectReason) => void): void {
    this.disconnectListeners.add(listener);
  }

  close(): void {
    this.closed = true;
  }

  /** 模拟宿主回写一条消息（走真实封帧）。 */
  emit(message: unknown): void {
    const frame = encodeFrame(message);
    for (const listener of this.frameListeners) listener(frame);
  }

  /** 模拟宿主回写原始字节（用于构造协议失步的非法帧）。 */
  emitRaw(bytes: Uint8Array): void {
    for (const listener of this.frameListeners) listener(bytes);
  }

  /** 模拟连接被关闭（宿主退出 / 管道断开）。 */
  emitDisconnect(reason: BridgeDisconnectReason = 'closed'): void {
    for (const listener of this.disconnectListeners) listener(reason);
  }

  /** 扩展侧已发出的消息（按真实封帧解出）。 */
  sentMessages(): unknown[] {
    return this.written.flatMap((frame) => decodeFrames(frame).messages);
  }
}

function createClient(
  transport = new FakeFrameTransport(),
  options: { handshakeTimeoutMs?: number } = {},
) {
  return {
    transport,
    client: createBridgeClient({ transport, extensionVersion: '0.1.0', ...options }),
  };
}

async function connectedClient() {
  const { transport, client } = createClient();
  const pending = client.connect();
  transport.emit({
    type: 'bridge.welcome',
    protocol: EXTENSION_BRIDGE_PROTOCOL_VERSION,
    appVersion: '1.2.3',
    capabilities: ['translate', 'history'],
  });
  await pending;
  return { transport, client };
}

interface RecordedSegment {
  chunks: string[];
  done: { text: string; fromCache: boolean } | null;
  error: { code: string; retryable: boolean; userMessage: string } | null;
}

function recordSegment(
  client: ReturnType<typeof createClient>['client'],
  requestId: string,
  text: string,
): RecordedSegment {
  const record: RecordedSegment = { chunks: [], done: null, error: null };
  client.translateSegment({
    requestId,
    text,
    onChunk: (delta) => record.chunks.push(delta),
    onDone: (result) => {
      record.done = result;
    },
    onError: (error) => {
      record.error = error;
    },
  });
  return record;
}

describe('B-13 握手：bridge.hello / bridge.welcome', () => {
  it('连接后首条消息是 bridge.hello，协议版本取自 @app/shared 契约常量', () => {
    const { transport, client } = createClient();

    void client.connect();

    expect(transport.sentMessages()).toEqual([
      {
        type: 'bridge.hello',
        protocol: EXTENSION_BRIDGE_PROTOCOL_VERSION,
        extensionVersion: '0.1.0',
      },
    ]);
  });

  it('收到兼容的 welcome 后进入已连接状态并保留能力清单与应用版本', async () => {
    const { transport, client } = createClient();

    const pending = client.connect();
    transport.emit({
      type: 'bridge.welcome',
      protocol: EXTENSION_BRIDGE_PROTOCOL_VERSION,
      appVersion: '1.2.3',
      capabilities: ['translate', 'history'],
    });

    await expect(pending).resolves.toMatchObject({
      state: 'connected',
      code: null,
      appVersion: '1.2.3',
      capabilities: ['translate', 'history'],
    });
  });

  it('协议主版本不兼容时停用并提示更新，不重试', async () => {
    const { transport, client } = createClient();

    const pending = client.connect();
    transport.emit({
      type: 'bridge.welcome',
      protocol: '2.0',
      appVersion: '9.9.9',
      capabilities: ['translate'],
      compatible: false,
    });

    await expect(pending).resolves.toMatchObject({
      state: 'protocol-mismatch',
      code: 'BRIDGE_PROTOCOL_MISMATCH',
      userMessage: '扩展与 Snapword 版本不兼容，请更新扩展或桌面端。',
    });
    expect(transport.closed).toBe(true);
    expect(transport.sentMessages()).toHaveLength(1);
  });

  it('握手前收到桌面端未运行的错误帧时给出启动引导，code 原样保留', async () => {
    const { transport, client } = createClient();

    const pending = client.connect();
    transport.emit({
      type: 'translate.error',
      requestId: 'bridge',
      code: 'BRIDGE_APP_NOT_RUNNING',
      message: 'Snapword desktop app is not running',
      retryable: false,
    });

    await expect(pending).resolves.toMatchObject({
      state: 'app-not-running',
      code: 'BRIDGE_APP_NOT_RUNNING',
      userMessage:
        '未检测到 Snapword 桌面端正在运行，请在扩展弹窗中点击「启动 Snapword」，或手动启动桌面端后重试。',
    });
  });

  it('能力清单缺 translate 时降级为功能关闭说明，而不是报错', async () => {
    const { transport, client } = createClient();

    const pending = client.connect();
    transport.emit({
      type: 'bridge.welcome',
      protocol: EXTENSION_BRIDGE_PROTOCOL_VERSION,
      appVersion: '0.9.0',
      capabilities: ['history'],
    });

    await expect(pending).resolves.toMatchObject({
      state: 'capability-missing',
      userMessage: '当前 Snapword 版本不支持网页翻译能力，请更新桌面端。',
    });
  });
});

describe('B-13 握手计时：连接握手允许扩展侧计时', () => {
  it('宿主已注册但桌面端无响应时，10 秒后转为明确失败快照并关闭连接', async () => {
    vi.useFakeTimers();
    try {
      const { transport, client } = createClient();
      const pending = client.connect();

      await vi.advanceTimersByTimeAsync(10_000);

      await expect(pending).resolves.toMatchObject({
        state: 'app-not-running',
        code: 'BRIDGE_APP_NOT_RUNNING',
        userMessage:
          '未检测到 Snapword 桌面端正在运行，请在扩展弹窗中点击「启动 Snapword」，或手动启动桌面端后重试。',
      });
      expect(transport.closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('握手在超时前完成时不受影响，超时定时器被清除', async () => {
    vi.useFakeTimers();
    try {
      const { transport, client } = createClient();
      const pending = client.connect();
      transport.emit({
        type: 'bridge.welcome',
        protocol: EXTENSION_BRIDGE_PROTOCOL_VERSION,
        appVersion: '1.2.3',
        capabilities: ['translate', 'history'],
      });

      await expect(pending).resolves.toMatchObject({ state: 'connected' });

      await vi.advanceTimersByTimeAsync(30_000);
      expect(client.snapshot.state).toBe('connected');
      expect(transport.closed).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('握手阶段断开时不再被超时定时器二次改写', async () => {
    vi.useFakeTimers();
    try {
      const { transport, client } = createClient();
      const pending = client.connect();
      transport.emitDisconnect('host-not-found');

      await expect(pending).resolves.toMatchObject({ state: 'host-not-registered' });

      await vi.advanceTimersByTimeAsync(30_000);
      expect(client.snapshot.state).toBe('host-not-registered');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('B-13 流式分发：按 requestId 路由 chunk / done / error', () => {
  it('并发请求各自收到自己的增量与完成消息，done 之后该 requestId 作废', async () => {
    const { transport, client } = await connectedClient();
    const a = recordSegment(client, 'req-a', 'first paragraph');
    const b = recordSegment(client, 'req-b', 'second paragraph');

    expect(transport.sentMessages()).toEqual([
      {
        type: 'bridge.hello',
        protocol: EXTENSION_BRIDGE_PROTOCOL_VERSION,
        extensionVersion: '0.1.0',
      },
      { type: 'translate.segment', requestId: 'req-a', text: 'first paragraph' },
      { type: 'translate.segment', requestId: 'req-b', text: 'second paragraph' },
    ]);

    transport.emit({ type: 'translate.chunk', requestId: 'req-a', seq: 0, delta: '第一' });
    transport.emit({ type: 'translate.chunk', requestId: 'req-b', seq: 0, delta: '第二' });
    transport.emit({ type: 'translate.chunk', requestId: 'req-a', seq: 1, delta: '段' });
    transport.emit({
      type: 'translate.done',
      requestId: 'req-a',
      text: '第一段',
      fromCache: false,
      usage: { estimated: true, promptChars: 15, outputChars: 3 },
    });
    transport.emit({
      type: 'translate.done',
      requestId: 'req-b',
      text: '第二段',
      fromCache: true,
      usage: { estimated: true, promptChars: 16, outputChars: 3 },
    });
    // done 之后该 requestId 已作废：后续消息不得再回调
    transport.emit({ type: 'translate.chunk', requestId: 'req-a', seq: 2, delta: '多余' });

    expect(a.chunks).toEqual(['第一', '段']);
    expect(a.done).toEqual({ text: '第一段', fromCache: false });
    expect(b.chunks).toEqual(['第二']);
    expect(b.done).toEqual({ text: '第二段', fromCache: true });
    expect(a.error).toBeNull();
    expect(b.error).toBeNull();
  });

  it('单段失败按 requestId 投递且原样保留 code，不牵连其他段', async () => {
    const { transport, client } = await connectedClient();
    const a = recordSegment(client, 'req-a', 'first paragraph');
    const b = recordSegment(client, 'req-b', 'second paragraph');

    transport.emit({
      type: 'translate.error',
      requestId: 'req-a',
      code: 'TRANSLATION_RATE_LIMITED',
      message: '上游限流',
      retryable: true,
    });
    transport.emit({
      type: 'translate.done',
      requestId: 'req-b',
      text: '第二段',
      fromCache: false,
      usage: { estimated: true, promptChars: 16, outputChars: 3 },
    });

    expect(a.error).toEqual({
      code: 'TRANSLATION_RATE_LIMITED',
      message: '上游限流',
      retryable: true,
      userMessage: '上游限流，请稍后重试。',
    });
    expect(a.done).toBeNull();
    expect(b.done).toEqual({ text: '第二段', fromCache: false });
    expect(b.error).toBeNull();
  });

  it('chunk 乱序或跳号视为协议错误：中止该段且不影响其他段', async () => {
    const { transport, client } = await connectedClient();
    const a = recordSegment(client, 'req-a', 'first paragraph');
    const b = recordSegment(client, 'req-b', 'second paragraph');

    transport.emit({ type: 'translate.chunk', requestId: 'req-a', seq: 0, delta: '第一' });
    transport.emit({ type: 'translate.chunk', requestId: 'req-a', seq: 2, delta: '跳号' });
    transport.emit({ type: 'translate.chunk', requestId: 'req-b', seq: 0, delta: '第二' });

    expect(a.error).toMatchObject({
      code: 'INVALID_PROTOCOL',
      retryable: false,
      userMessage: '桥接协议顺序错误。',
    });
    expect(transport.sentMessages()).toContainEqual({
      type: 'translate.abort',
      requestId: 'req-a',
    });
    expect(b.chunks).toEqual(['第二']);
    expect(b.error).toBeNull();
  });

  it('未知 requestId 的消息与不符合契约的载荷被静默忽略', async () => {
    const { transport, client } = await connectedClient();
    const a = recordSegment(client, 'req-a', 'first paragraph');

    transport.emit({ type: 'translate.chunk', requestId: 'unknown', seq: 0, delta: '噪声' });
    transport.emit({ type: 'translate.chunk', requestId: 'req-a', seq: -1, delta: '非法' });
    transport.emit({ type: 'translate.chunk', requestId: 'req-a', seq: 0, delta: '第一' });

    expect(a.chunks).toEqual(['第一']);
    expect(a.error).toBeNull();
  });
});

describe('B-13 封帧失步：BridgeFrameError 处置', () => {
  it('入站帧失步时丢弃缓冲、关闭连接，并按断开兜底中止全部在途', async () => {
    const { transport, client } = await connectedClient();
    const a = recordSegment(client, 'req-a', 'first paragraph');
    const b = recordSegment(client, 'req-b', 'second paragraph');

    // 长度前缀为 0 的非法帧：decodeFrames 抛 BridgeFrameError（协议失步）
    transport.emitRaw(new Uint8Array([0, 0, 0, 0]));

    expect(transport.closed).toBe(true);
    expect(client.snapshot.state).toBe('disconnected');
    expect(a.error).toMatchObject({ code: 'TRANSLATION_ABORTED', retryable: false });
    expect(b.error).toMatchObject({ code: 'TRANSLATION_ABORTED', retryable: false });
  });

  it('发送侧编码失败时同样关闭连接并中止在途', async () => {
    const { transport, client } = await connectedClient();
    const a = recordSegment(client, 'req-a', 'first paragraph');

    // 超过单帧上限（1 MiB）的载荷：encodeFrame 抛 BridgeFrameError
    const oversize = recordSegment(client, 'req-b', 'x'.repeat(1024 * 1024 + 1));

    expect(transport.closed).toBe(true);
    expect(client.snapshot.state).toBe('disconnected');
    expect(a.error).toMatchObject({ code: 'TRANSLATION_ABORTED', retryable: false });
    expect(oversize.error).toMatchObject({ code: 'TRANSLATION_ABORTED', retryable: false });
  });
});

describe('B-13 历史记账：history.record', () => {
  const record = {
    type: 'history.record',
    recordId: 'rec-1',
    url: 'https://example.com/article',
    title: 'Example Article',
    chars: 8342,
    segments: 6,
    estimatedTokens: 2086,
    cacheHits: 2,
    status: 'running',
    triggerCount: 1,
  } as const;

  it('两步记账按原样发给主进程，同一 recordId 可重复提交（upsert）', async () => {
    const { transport, client } = await connectedClient();

    client.recordHistory(record);
    client.recordHistory({ ...record, status: 'partial' });

    expect(transport.sentMessages().slice(-2)).toEqual([record, { ...record, status: 'partial' }]);
  });

  it('未完成握手或已断开时不发送历史记录', async () => {
    const { transport, client } = createClient();

    void client.connect();
    client.recordHistory(record);

    expect(transport.sentMessages()).toHaveLength(1);
  });
});

describe('B-13 取消：translate.abort 与连接断开', () => {
  it('abort 发出 translate.abort，主进程回的 TRANSLATION_ABORTED 仍回调给调用方', async () => {
    const { transport, client } = await connectedClient();
    const a = recordSegment(client, 'req-a', 'first paragraph');

    client.abort('req-a');

    expect(transport.sentMessages()).toContainEqual({
      type: 'translate.abort',
      requestId: 'req-a',
    });
    transport.emit({
      type: 'translate.error',
      requestId: 'req-a',
      code: 'TRANSLATION_ABORTED',
      message: '翻译请求已取消',
      retryable: false,
    });

    expect(a.error).toMatchObject({
      code: 'TRANSLATION_ABORTED',
      userMessage: '翻译已取消。',
    });
  });

  it('abortAll 覆盖全部在途请求，未知 requestId 不发 abort', async () => {
    const { transport, client } = await connectedClient();
    recordSegment(client, 'req-a', 'first paragraph');
    recordSegment(client, 'req-b', 'second paragraph');

    client.abort('never-sent');
    client.abortAll();

    expect(transport.sentMessages().slice(-2)).toEqual([
      { type: 'translate.abort', requestId: 'req-a' },
      { type: 'translate.abort', requestId: 'req-b' },
    ]);
    expect(transport.sentMessages()).not.toContainEqual({
      type: 'translate.abort',
      requestId: 'never-sent',
    });
  });

  it('连接断开等价于全部 abort：在途请求以 TRANSLATION_ABORTED 收尾', async () => {
    const { transport, client } = await connectedClient();
    const a = recordSegment(client, 'req-a', 'first paragraph');
    const b = recordSegment(client, 'req-b', 'second paragraph');

    transport.emitDisconnect();

    expect(a.error).toMatchObject({ code: 'TRANSLATION_ABORTED', retryable: false });
    expect(b.error).toMatchObject({ code: 'TRANSLATION_ABORTED', retryable: false });
    expect(client.snapshot.state).toBe('disconnected');
  });

  it('握手阶段因宿主未注册而断开时，给出安装并启动的引导文案', async () => {
    const { transport, client } = createClient();

    const pending = client.connect();
    transport.emitDisconnect('host-not-found');

    await expect(pending).resolves.toMatchObject({
      state: 'host-not-registered',
      userMessage:
        '未检测到 Snapword 桥接宿主，请在扩展弹窗中点击「启动 Snapword」，或手动安装并启动桌面端完成注册后重试。',
    });
  });

  it('dispose() 幂等：清除握手定时器、仅关闭一次传输、置 disconnected、安全 settle 未决 connect 且不误报段错误', async () => {
    vi.useFakeTimers();
    try {
      const { transport, client } = createClient();
      const closeSpy = vi.spyOn(transport, 'close');
      const pending = client.connect();

      client.dispose();
      client.dispose();

      await expect(pending).resolves.toMatchObject({
        state: 'disconnected',
        code: null,
        userMessage: null,
      });
      expect(client.snapshot.state).toBe('disconnected');
      expect(closeSpy).toHaveBeenCalledTimes(1);

      // 推进超过 10s 握手超时，确认定时器已清除、状态不被覆写
      await vi.advanceTimersByTimeAsync(15_000);
      expect(client.snapshot.state).toBe('disconnected');
      expect(closeSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('已连接态调用 dispose() 不向在途翻译段触发错误回写', async () => {
    const { transport, client } = await connectedClient();
    const closeSpy = vi.spyOn(transport, 'close');
    const seg = recordSegment(client, 'req-dispose', 'hello world');

    client.dispose();
    // 即使传输层在关闭后回调 disconnect，也不得再向在途段报错
    transport.emitDisconnect('closed');

    expect(client.snapshot.state).toBe('disconnected');
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(seg.error).toBeNull();
    expect(seg.done).toBeNull();
  });
});
