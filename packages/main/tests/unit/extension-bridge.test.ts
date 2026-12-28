import { EventEmitter } from 'node:events';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { EXTENSION_BRIDGE_PROTOCOL_VERSION } from '@app/shared/schemas/extension-bridge';
import type { TranslationInput } from '@app/shared/schemas/translate';
import type { TranslationResult } from '@app/shared/types/translate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDefaultMigrationsFolder, initDatabase } from '../../src/db/client';
import { PageTranslationHistoryRepository } from '../../src/db/repository';
import { AppError } from '../../src/errors/app-error';
import { BridgeFrameDecoder, encodeBridgeFrame } from '../../src/services/extension-bridge-framing';
import {
  type BridgeConnectionLike,
  type BridgeHistoryRecordInput,
  type BridgePersona,
  ExtensionBridgeHandler,
  type ExtensionBridgeHandlerDeps,
} from '../../src/services/extension-bridge-handler';
import {
  ExtensionBridgeServer,
  parseWhoamiSidCsv,
  resolveExtensionBridgePipePath,
} from '../../src/services/extension-bridge-server';
import { PageTranslationHistoryService } from '../../src/services/page-translation-history.service';
import type { StreamCallbacks } from '../../src/services/translation.service';

class MemoryEndpoint extends EventEmitter {
  peer!: MemoryEndpoint;
  closed = false;
  backpressured = false;

  write(chunk: Uint8Array): boolean {
    if (this.closed || this.peer.closed) return false;
    const data = Buffer.from(chunk);
    const peer = this.peer;
    queueMicrotask(() => {
      if (!peer.closed) peer.emit('data', data);
    });
    return !this.backpressured;
  }

  end(): void {
    this.finishSelf();
    const peer = this.peer;
    queueMicrotask(() => peer.finishSelf());
  }

  destroy(): void {
    this.end();
  }

  private finishSelf(): void {
    if (this.closed) return;
    this.closed = true;
    this.emit('end');
    this.emit('close');
  }
}

interface FrameClient {
  endpoint: MemoryEndpoint;
  frames: unknown[];
  closed: boolean;
  send(message: unknown): void;
  sendRaw(payload: Buffer): void;
  nextFrame(timeoutMs?: number): Promise<unknown>;
}

function createMemoryPair(): { client: FrameClient; server: MemoryEndpoint } {
  const clientEndpoint = new MemoryEndpoint();
  const serverEndpoint = new MemoryEndpoint();
  clientEndpoint.peer = serverEndpoint;
  serverEndpoint.peer = clientEndpoint;

  const decoder = new BridgeFrameDecoder();
  const frames: unknown[] = [];
  const waiters: Array<() => void> = [];
  const notify = () => {
    while (waiters.length > 0) {
      waiters.shift()?.();
    }
  };
  clientEndpoint.on('data', (chunk: Buffer) => {
    for (const payload of decoder.push(chunk)) {
      frames.push(JSON.parse(payload.toString('utf8')) as unknown);
    }
    notify();
  });
  clientEndpoint.on('close', notify);

  const client: FrameClient = {
    endpoint: clientEndpoint,
    frames,
    get closed() {
      return clientEndpoint.closed;
    },
    send(message: unknown) {
      clientEndpoint.write(encodeBridgeFrame(message));
    },
    sendRaw(payload: Buffer) {
      clientEndpoint.write(encodeBridgeFrame(payload.toString('utf8')));
    },
    async nextFrame(timeoutMs = 1000): Promise<unknown> {
      if (frames.length > 0) return frames.shift();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('等待桥接出站帧超时')), timeoutMs);
        const waiter = () => {
          clearTimeout(timer);
          resolve();
        };
        waiters.push(waiter);
        if (frames.length > 0) {
          clearTimeout(timer);
          waiter();
        }
      });
      if (frames.length === 0) {
        throw new Error('连接已关闭，未收到期望的桥接出站帧');
      }
      return frames.shift();
    },
  };
  return { client, server: serverEndpoint };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

interface DeferredTranslateCall {
  input: TranslationInput;
  callbacks: StreamCallbacks;
  resolve: (result: TranslationResult) => void;
  reject: (err: unknown) => void;
}

function createHarness(overrides: Partial<ExtensionBridgeHandlerDeps> = {}) {
  const calls: DeferredTranslateCall[] = [];
  const translate = vi.fn(
    (input: TranslationInput, callbacks: StreamCallbacks = {}) =>
      new Promise<TranslationResult>((resolve, reject) => {
        calls.push({ input, callbacks, resolve, reject });
      }),
  );
  const cacheLookup = vi.fn(() => null as string | null);
  const cacheStore = vi.fn();
  const recordHistory = vi.fn();
  const persona: BridgePersona = { id: 'sys-default', name: '通用技术', prompt: '技术专家' };
  const deps: ExtensionBridgeHandlerDeps = {
    translate,
    resolvePersona: () => persona,
    resolveModel: () => 'model-a',
    contextVersion: () => 'ctx-v1',
    cacheLookup,
    cacheStore,
    recordHistory,
    appVersion: '1.2.3',
    ...overrides,
  };
  const { client, server } = createMemoryPair();
  const handler = new ExtensionBridgeHandler(server as unknown as BridgeConnectionLike, deps, {
    appVersion: '1.2.3',
  });
  handler.start();
  return {
    client,
    server,
    handler,
    deps,
    calls,
    translate,
    cacheLookup,
    cacheStore,
    recordHistory,
  };
}

async function handshake(client: FrameClient): Promise<Record<string, unknown>> {
  client.send({ type: 'bridge.hello', protocol: '1.0', extensionVersion: '0.1.0' });
  return (await client.nextFrame()) as Record<string, unknown>;
}

describe('B-13 主进程桥接处理器（缝 B）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('握手顺序：未 hello 拒绝业务消息，主版本不兼容回 compatible:false 并关闭，次版本兼容', async () => {
    const harness = createHarness();
    harness.client.send({ type: 'translate.abort', requestId: 'r1' });
    const preHello = (await harness.client.nextFrame()) as Record<string, unknown>;
    expect(preHello).toMatchObject({
      type: 'translate.error',
      requestId: 'r1',
      code: ErrorCode.INVALID_PROTOCOL,
    });
    expect(harness.client.closed).toBe(false);

    const welcome = await handshake(harness.client);
    expect(welcome).toMatchObject({
      type: 'bridge.welcome',
      protocol: EXTENSION_BRIDGE_PROTOCOL_VERSION,
      appVersion: '1.2.3',
      compatible: true,
    });
    expect(welcome.capabilities).toEqual(['translate', 'history']);

    const incompatible = createHarness();
    incompatible.client.send({
      type: 'bridge.hello',
      protocol: '2.0',
      extensionVersion: '0.1.0',
    });
    const badWelcome = (await incompatible.client.nextFrame()) as Record<string, unknown>;
    expect(badWelcome).toMatchObject({ type: 'bridge.welcome', compatible: false });
    await flushMicrotasks();
    expect(incompatible.client.closed).toBe(true);

    const minor = createHarness();
    minor.client.send({
      type: 'bridge.hello',
      protocol: '1.7',
      extensionVersion: '0.1.0',
    });
    const minorWelcome = (await minor.client.nextFrame()) as Record<string, unknown>;
    expect(minorWelcome).toMatchObject({ type: 'bridge.welcome', compatible: true });
  });

  it('非法消息返回 VALIDATION_ERROR 且保持连接可用', async () => {
    const harness = createHarness();
    await handshake(harness.client);

    harness.client.send({ type: 'translate.segment', requestId: 'bad', text: '' });
    const invalidSegment = (await harness.client.nextFrame()) as Record<string, unknown>;
    expect(invalidSegment).toMatchObject({
      type: 'translate.error',
      requestId: 'bad',
      code: ErrorCode.VALIDATION_ERROR,
      retryable: false,
    });

    harness.client.sendRaw(Buffer.from('not-json', 'utf8'));
    const invalidJson = (await harness.client.nextFrame()) as Record<string, unknown>;
    expect(invalidJson).toMatchObject({
      type: 'translate.error',
      requestId: 'invalid',
      code: ErrorCode.VALIDATION_ERROR,
    });

    harness.client.send({ type: 'unknown.message' });
    const unknownType = (await harness.client.nextFrame()) as Record<string, unknown>;
    expect(unknownType).toMatchObject({
      type: 'translate.error',
      code: ErrorCode.VALIDATION_ERROR,
    });
    expect(harness.client.closed).toBe(false);

    harness.client.send({ type: 'translate.segment', requestId: 'ok', text: 'Hello' });
    await flushMicrotasks();
    expect(harness.calls).toHaveLength(1);
    harness.calls[0].callbacks.onChunk?.('你好');
    harness.calls[0].resolve({ mode: 'sentence', data: { text: '你好' } });
    const chunk = (await harness.client.nextFrame()) as Record<string, unknown>;
    const done = (await harness.client.nextFrame()) as Record<string, unknown>;
    expect(chunk).toMatchObject({
      type: 'translate.chunk',
      requestId: 'ok',
      seq: 0,
      delta: '你好',
    });
    expect(done).toMatchObject({ type: 'translate.done', requestId: 'ok', text: '你好' });
  });

  it('并发流式翻译按 requestId 隔离、seq 单调递增、完整 done 回传估算用量', async () => {
    let contextVersion = 'ctx-v1';
    const harness = createHarness({ contextVersion: () => contextVersion });
    await handshake(harness.client);

    harness.client.send({ type: 'translate.segment', requestId: 'req-a', text: 'Alpha text' });
    harness.client.send({ type: 'translate.segment', requestId: 'req-b', text: 'Beta text' });
    await flushMicrotasks();
    expect(harness.calls).toHaveLength(2);

    const callA = harness.calls.find((call) => call.input.requestId === 'req-a');
    const callB = harness.calls.find((call) => call.input.requestId === 'req-b');
    expect(callA).toBeDefined();
    expect(callB).toBeDefined();
    if (!callA || !callB) return;

    expect(callA.input).toMatchObject({
      mode: 'sentence',
      text: 'Alpha text',
      context: '',
      personaId: 'sys-default',
      persona: '技术专家',
    });
    expect(callA.callbacks.signal).toBeInstanceOf(AbortSignal);

    contextVersion = 'ctx-v2';
    callA.callbacks.onChunk?.('甲');
    callB.callbacks.onChunk?.('乙');
    callA.callbacks.onChunk?.('丙');
    callB.resolve({ mode: 'sentence', data: { text: '乙译文' } });
    callA.resolve({ mode: 'sentence', data: { text: '甲丙译文' } });

    const frames: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 5; i += 1) {
      frames.push((await harness.client.nextFrame()) as Record<string, unknown>);
    }
    const chunksA = frames.filter((f) => f.type === 'translate.chunk' && f.requestId === 'req-a');
    const chunksB = frames.filter((f) => f.type === 'translate.chunk' && f.requestId === 'req-b');
    expect(chunksA.map((f) => f.seq)).toEqual([0, 1]);
    expect(chunksA.map((f) => f.delta)).toEqual(['甲', '丙']);
    expect(chunksB.map((f) => f.seq)).toEqual([0]);
    expect(chunksB.map((f) => f.delta)).toEqual(['乙']);

    const doneA = frames.find((f) => f.type === 'translate.done' && f.requestId === 'req-a');
    const doneB = frames.find((f) => f.type === 'translate.done' && f.requestId === 'req-b');
    expect(doneA).toMatchObject({
      text: '甲丙译文',
      fromCache: false,
      usage: { estimated: true, promptChars: 'Alpha text'.length, outputChars: '甲丙译文'.length },
    });
    expect(doneB).toMatchObject({
      text: '乙译文',
      fromCache: false,
      usage: { estimated: true, promptChars: 'Beta text'.length, outputChars: '乙译文'.length },
    });
    expect(harness.cacheStore).toHaveBeenCalledTimes(2);
    expect(harness.cacheStore).toHaveBeenCalledWith({
      sourceText: 'Alpha text',
      model: 'model-a',
      contextVersion: 'ctx-v1',
      resultText: '甲丙译文',
    });
  });

  it('单连接在途超 8 时立即返回 BRIDGE_BUSY 且不调用上游', async () => {
    const harness = createHarness();
    await handshake(harness.client);

    for (let index = 0; index < 8; index += 1) {
      harness.client.send({
        type: 'translate.segment',
        requestId: `req-${index}`,
        text: `text-${index}`,
      });
    }
    await flushMicrotasks();
    expect(harness.calls).toHaveLength(8);

    harness.client.send({ type: 'translate.segment', requestId: 'req-busy', text: 'busy text' });
    const busy = (await harness.client.nextFrame()) as Record<string, unknown>;
    expect(busy).toMatchObject({
      type: 'translate.error',
      requestId: 'req-busy',
      code: ErrorCode.BRIDGE_BUSY,
      retryable: true,
    });
    expect(harness.translate).toHaveBeenCalledTimes(8);
  });

  it('缓存命中直接返回 translate.done(fromCache:true) 且不调用上游、不写缓存', async () => {
    const harness = createHarness({
      cacheLookup: vi.fn(() => '缓存译文'),
    });
    await handshake(harness.client);
    harness.client.send({ type: 'translate.segment', requestId: 'hit', text: 'Cached source' });

    const done = (await harness.client.nextFrame()) as Record<string, unknown>;
    expect(done).toMatchObject({
      type: 'translate.done',
      requestId: 'hit',
      text: '缓存译文',
      fromCache: true,
      usage: {
        estimated: true,
        promptChars: 'Cached source'.length,
        outputChars: '缓存译文'.length,
      },
    });
    expect(harness.translate).not.toHaveBeenCalled();
    expect(harness.cacheStore).not.toHaveBeenCalled();
  });

  it('上游失败与中断绝不写缓存，失败按既有错误码映射 retryable', async () => {
    const harness = createHarness();
    await handshake(harness.client);

    harness.client.send({ type: 'translate.segment', requestId: 'fail', text: 'Fail text' });
    await flushMicrotasks();
    expect(harness.calls).toHaveLength(1);
    harness.calls[0].reject(new AppError('上游限流', ErrorCode.TRANSLATION_RATE_LIMITED));
    const failure = (await harness.client.nextFrame()) as Record<string, unknown>;
    expect(failure).toMatchObject({
      type: 'translate.error',
      requestId: 'fail',
      code: ErrorCode.TRANSLATION_RATE_LIMITED,
      retryable: true,
    });
    expect(harness.cacheStore).not.toHaveBeenCalled();

    harness.client.send({ type: 'translate.segment', requestId: 'abort-me', text: 'Abort text' });
    await flushMicrotasks();
    expect(harness.calls).toHaveLength(2);
    const abortCall = harness.calls[1];
    harness.client.send({ type: 'translate.abort', requestId: 'abort-me' });
    const aborted = (await harness.client.nextFrame()) as Record<string, unknown>;
    expect(aborted).toMatchObject({
      type: 'translate.error',
      requestId: 'abort-me',
      code: ErrorCode.TRANSLATION_ABORTED,
      retryable: false,
    });
    expect(abortCall.callbacks.signal?.aborted).toBe(true);
    abortCall.callbacks.onChunk?.('半句');
    abortCall.resolve({ mode: 'sentence', data: { text: '半句共' } });
    await flushMicrotasks();
    expect(harness.cacheStore).not.toHaveBeenCalled();
    // 未知 requestId 的 abort 静默忽略，不产生额外帧
    harness.client.send({ type: 'translate.abort', requestId: 'does-not-exist' });
    await flushMicrotasks();
    expect(harness.client.frames).toHaveLength(0);
  });

  it('慢速消费者 write 返回 false 时排队出站帧，drain 后按序补发', async () => {
    const harness = createHarness();
    await handshake(harness.client);
    harness.client.send({ type: 'translate.segment', requestId: 'bp-1', text: 'Backpressure' });
    await flushMicrotasks();
    expect(harness.calls).toHaveLength(1);
    const call = harness.calls[0];

    // 首个 chunk 写入返回 false 触发背压，后续两帧进入队列
    harness.server.backpressured = true;
    call.callbacks.onChunk?.('一');
    call.callbacks.onChunk?.('二');
    call.callbacks.onChunk?.('三');
    await flushMicrotasks();
    expect(harness.client.frames).toHaveLength(1);

    harness.server.backpressured = false;
    harness.server.emit('drain');
    const flushedFrames: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 3; i += 1) {
      flushedFrames.push((await harness.client.nextFrame()) as Record<string, unknown>);
    }
    expect(flushedFrames.map((frame) => frame.delta)).toEqual(['一', '二', '三']);
    expect(flushedFrames.map((frame) => frame.seq)).toEqual([0, 1, 2]);

    call.resolve({ mode: 'sentence', data: { text: '一二三' } });
    const done = (await harness.client.nextFrame()) as Record<string, unknown>;
    expect(done).toMatchObject({ type: 'translate.done', requestId: 'bp-1' });
  });

  it('出站消息不可序列化时抛出 BridgeFrameError 且不破坏连接', async () => {
    const harness = createHarness();
    await handshake(harness.client);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => encodeBridgeFrame(circular)).toThrowError();

    harness.client.send({ type: 'translate.abort', requestId: 'unknown' });
    await flushMicrotasks();
    expect(harness.client.closed).toBe(false);
  });

  it('连接断开立即中止该连接全部在途请求且不写缓存', async () => {
    const harness = createHarness();
    await handshake(harness.client);
    harness.client.send({ type: 'translate.segment', requestId: 'c1', text: 'one' });
    harness.client.send({ type: 'translate.segment', requestId: 'c2', text: 'two' });
    await flushMicrotasks();
    expect(harness.calls).toHaveLength(2);

    harness.client.endpoint.destroy();
    await flushMicrotasks();
    expect(harness.calls.every((call) => call.callbacks.signal?.aborted === true)).toBe(true);
    for (const call of harness.calls) {
      call.resolve({ mode: 'sentence', data: { text: '不应落库' } });
    }
    await flushMicrotasks();
    expect(harness.cacheStore).not.toHaveBeenCalled();
  });

  it('history.record 经真实 SQLite 仓储完成两步 upsert 落库', async () => {
    const { db } = initDatabase({
      dbPath: ':memory:',
      migrationsFolder: getDefaultMigrationsFolder(),
    });
    try {
      const historyRepo = new PageTranslationHistoryRepository(db);
      const historyService = new PageTranslationHistoryService({ repository: historyRepo });
      const recorded: BridgeHistoryRecordInput[] = [];
      const harness = createHarness({
        recordHistory: (input) => {
          recorded.push(input);
          historyService.upsertRecord(input);
        },
      });
      await handshake(harness.client);

      harness.client.send({
        type: 'history.record',
        recordId: 'rec-1',
        url: 'https://example.com/article',
        title: 'Article',
        chars: 1200,
        segments: 2,
        estimatedTokens: 300,
        cacheHits: 0,
        status: 'running',
        triggerCount: 1,
      });
      harness.client.send({
        type: 'history.record',
        recordId: 'rec-1',
        url: 'https://example.com/article',
        title: 'Article Final',
        chars: 1800,
        segments: 3,
        estimatedTokens: 450,
        cacheHits: 1,
        status: 'ok',
        triggerCount: 1,
      });
      await flushMicrotasks();

      expect(recorded).toHaveLength(2);
      const listed = historyService.listRecords();
      expect(listed.total).toBe(1);
      expect(listed.items[0]).toMatchObject({
        recordId: 'rec-1',
        title: 'Article Final',
        chars: 1800,
        segments: 3,
        estimatedTokens: 450,
        cacheHits: 1,
        status: 'ok',
        triggerCount: 1,
      });

      harness.client.send({
        type: 'history.record',
        recordId: 'rec-bad',
        url: 'https://example.com/article',
        title: 'Bad',
        chars: 1,
        segments: 1,
        estimatedTokens: 1,
        cacheHits: 0,
        status: 'unknown',
        triggerCount: 1,
      });
      const bad = (await harness.client.nextFrame()) as Record<string, unknown>;
      expect(bad).toMatchObject({
        type: 'translate.error',
        requestId: 'rec-bad',
        code: ErrorCode.VALIDATION_ERROR,
      });
    } finally {
      closeDatabase();
    }
  });
});

describe('B-13 命名管道服务端回环（缝 B）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('解析 SID CSV 与固定管道路径', () => {
    expect(parseWhoamiSidCsv('"DESKTOP\\Alice","S-1-5-21-1-2-3-1001"\r\n')).toBe(
      'S-1-5-21-1-2-3-1001',
    );
    expect(parseWhoamiSidCsv('garbage')).toBeNull();

    const previous = process.env.SNAPWORD_BRIDGE_ENDPOINT;
    delete process.env.SNAPWORD_BRIDGE_ENDPOINT;
    try {
      expect(resolveExtensionBridgePipePath({ platform: 'win32', userId: 'S-1-2-3' })).toBe(
        '\\\\.\\pipe\\snapword-ext-S-1-2-3',
      );
      expect(resolveExtensionBridgePipePath({ platform: 'darwin', userId: '501' })).toBe(
        '/tmp/snapword-ext-501.sock',
      );
    } finally {
      if (previous !== undefined) {
        process.env.SNAPWORD_BRIDGE_ENDPOINT = previous;
      }
    }
  });

  it('真实本机管道回环：握手、流式 chunk 与 done 往返后有序停止', async () => {
    const suffix = `${process.pid}-${Date.now()}`;
    const pipePath =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\snapword-test-${suffix}`
        : path.join(os.tmpdir(), `snapword-test-${suffix}.sock`);

    let onChunkRef: ((delta: string) => void) | undefined;
    const server = new ExtensionBridgeServer({
      pipePath,
      appVersion: '9.9.9',
      createHandlerDeps: () => ({
        translate: (_input, callbacks) => {
          onChunkRef = callbacks.onChunk;
          return new Promise<TranslationResult>((resolve) => {
            callbacks.onChunk?.('流式');
            callbacks.onChunk?.('译文');
            resolve({ mode: 'sentence', data: { text: '流式译文' } });
          });
        },
        resolvePersona: () => ({ id: 'sys-default', name: '通用技术', prompt: '技术专家' }),
        resolveModel: () => 'model-loopback',
        contextVersion: () => 'ctx-loopback',
        cacheLookup: () => null,
        cacheStore: () => {},
        recordHistory: () => {},
      }),
    });

    await server.start();
    expect(server.isListening()).toBe(true);

    const decoder = new BridgeFrameDecoder();
    const received: Array<Record<string, unknown>> = [];
    const waiters: Array<() => void> = [];
    const notify = () => {
      while (waiters.length > 0) waiters.shift()?.();
    };
    const socket = net.createConnection(pipePath);
    socket.on('data', (chunk: Buffer) => {
      for (const payload of decoder.push(chunk)) {
        received.push(JSON.parse(payload.toString('utf8')) as Record<string, unknown>);
      }
      notify();
    });
    const nextFrame = async (timeoutMs = 2000): Promise<Record<string, unknown>> => {
      if (received.length > 0) return received.shift() as Record<string, unknown>;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('等待管道回环帧超时')), timeoutMs);
        waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
        if (received.length > 0) {
          clearTimeout(timer);
          resolve();
        }
      });
      const frame = received.shift();
      if (!frame) throw new Error('连接关闭，未收到期望帧');
      return frame;
    };

    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('error', reject);
      });
      socket.write(
        encodeBridgeFrame({ type: 'bridge.hello', protocol: '1.0', extensionVersion: '0.1.0' }),
      );
      const welcome = await nextFrame();
      expect(welcome).toMatchObject({
        type: 'bridge.welcome',
        protocol: EXTENSION_BRIDGE_PROTOCOL_VERSION,
        appVersion: '9.9.9',
        compatible: true,
      });

      socket.write(
        encodeBridgeFrame({ type: 'translate.segment', requestId: 'loop-1', text: 'Hello' }),
      );
      const chunk0 = await nextFrame();
      const chunk1 = await nextFrame();
      const done = await nextFrame();
      expect(chunk0).toMatchObject({ type: 'translate.chunk', requestId: 'loop-1', seq: 0 });
      expect(chunk1).toMatchObject({ type: 'translate.chunk', requestId: 'loop-1', seq: 1 });
      expect(done).toMatchObject({
        type: 'translate.done',
        requestId: 'loop-1',
        text: '流式译文',
        fromCache: false,
      });
      expect(onChunkRef).toBeDefined();
      socket.end();
    } finally {
      socket.destroy();
      await server.stop();
    }
    expect(server.isListening()).toBe(false);
  });
});
