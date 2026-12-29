import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type ILocalLlmBackend,
  LOCAL_LLM_PROTOCOL_VERSION,
  LocalLlmBackendError,
  type LocalLlmGenerateInput,
  type LocalLlmMainMessage,
  LocalLlmService,
  type LocalLlmServiceMessage,
  type MessagePortLike,
  MockLocalLlmBackend,
  runLocalLlmService,
} from '../src/index.ts';

class InMemoryPort extends EventEmitter implements MessagePortLike {
  public readonly sent: LocalLlmServiceMessage[] = [];

  public postMessage(message: unknown): void {
    this.sent.push(message as LocalLlmServiceMessage);
  }

  public deliverFromMain(message: LocalLlmMainMessage, wrapElectronEvent = false): void {
    this.emit('message', wrapElectronEvent ? { data: message } : message);
  }
}

function envelope() {
  return {
    protocolVersion: LOCAL_LLM_PROTOCOL_VERSION,
    sentAt: new Date().toISOString(),
  };
}

async function waitForMessage<T extends LocalLlmServiceMessage['type']>(
  port: InMemoryPort,
  type: T,
  predicate?: (msg: Extract<LocalLlmServiceMessage, { type: T }>) => boolean,
): Promise<Extract<LocalLlmServiceMessage, { type: T }>> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const found = port.sent.find(
      (msg): msg is Extract<LocalLlmServiceMessage, { type: T }> =>
        msg.type === type &&
        (!predicate || predicate(msg as Extract<LocalLlmServiceMessage, { type: T }>)),
    );
    if (found) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(
    `Timed out waiting for message type "${type}". Received: ${port.sent.map((m) => m.type).join(', ')}`,
  );
}

describe('@app/local-llm-service · LocalLlmService utilityProcess protocol seam', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('completes hello -> hello_ack -> ready handshake and responds to status', async () => {
    const port = new InMemoryPort();
    const service = new LocalLlmService({
      port,
      exitOnShutdown: false,
      forceMock: true,
    });

    service.start();
    const hello = await waitForMessage(port, 'hello');
    expect(hello.protocolVersion).toBe(LOCAL_LLM_PROTOCOL_VERSION);
    expect(hello.isMock).toBe(true);
    expect(service.getState()).toBe('starting');

    port.deliverFromMain({ ...envelope(), type: 'hello_ack' }, true);
    const ready = await waitForMessage(port, 'ready');
    expect(ready.isMock).toBe(true);
    expect(ready.activeModelId).toBeNull();
    expect(service.getState()).toBe('ready');

    port.deliverFromMain({
      ...envelope(),
      type: 'status',
      requestId: 'status-1',
    });
    const status = await waitForMessage(port, 'status_result');
    expect(status.requestId).toBe('status-1');
    expect(status.state).toBe('ready');
    expect(status.isMock).toBe(true);

    await service.stop();
  });

  it('routes load_model, streaming generate chunks, JSON schema passthrough, unload_model, and shutdown', async () => {
    const port = new InMemoryPort();
    const receivedInputs: LocalLlmGenerateInput[] = [];
    const mockBackend = new MockLocalLlmBackend({
      chunkSize: 4,
      chunkDelayMs: 2,
      responder: (input) => {
        receivedInputs.push(input);
        if (input.jsonSchema) {
          return JSON.stringify({
            selectedIndex: 1,
            contextualMeaning: '执行',
          });
        }
        return '端侧流式译文输出';
      },
    });

    const service = new LocalLlmService({
      port,
      backend: mockBackend,
      exitOnShutdown: false,
    });
    service.start();
    port.deliverFromMain({ ...envelope(), type: 'hello_ack' });
    await waitForMessage(port, 'ready');

    // 1. 加载模型
    port.deliverFromMain({
      ...envelope(),
      type: 'load_model',
      requestId: 'load-1',
      modelId: 'qwen3.5-2b',
      modelPath: '/models/qwen3.5-2b.gguf',
      gpuPreference: 'auto',
    });
    const loaded = await waitForMessage(port, 'model_loaded');
    expect(loaded.requestId).toBe('load-1');
    expect(loaded.modelId).toBe('qwen3.5-2b');
    expect(loaded.accelerator).toBe('mock');

    // 2. 流式生成分片
    port.deliverFromMain({
      ...envelope(),
      type: 'generate',
      requestId: 'gen-stream',
      systemPrompt: 'You are a translator.',
      userPrompt: 'Run the test',
      temperature: 0,
      disableThinking: true,
      stream: true,
    });
    const streamDone = await waitForMessage(port, 'done', (m) => m.requestId === 'gen-stream');
    const chunks = port.sent.filter(
      (m): m is Extract<LocalLlmServiceMessage, { type: 'chunk' }> =>
        m.type === 'chunk' && m.requestId === 'gen-stream',
    );
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((c) => c.seq)).toEqual(chunks.map((_, idx) => idx));
    expect(chunks.map((c) => c.delta).join('')).toBe('端侧流式译文输出');
    expect(streamDone.text).toBe('端侧流式译文输出');

    // 3. JSON Schema 透传
    const schema = {
      type: 'object',
      properties: {
        selectedIndex: { type: 'integer' },
        contextualMeaning: { type: 'string' },
      },
      required: ['selectedIndex', 'contextualMeaning'],
    };
    port.deliverFromMain({
      ...envelope(),
      type: 'generate',
      requestId: 'gen-schema',
      userPrompt: 'Pick sense',
      jsonSchema: schema,
      stream: false,
    });
    const schemaDone = await waitForMessage(port, 'done', (m) => m.requestId === 'gen-schema');
    expect(JSON.parse(schemaDone.text)).toEqual({
      selectedIndex: 1,
      contextualMeaning: '执行',
    });
    expect(receivedInputs[1].jsonSchema).toEqual(schema);

    // 4. 卸载模型
    port.deliverFromMain({
      ...envelope(),
      type: 'unload_model',
      requestId: 'unload-1',
    });
    const unloaded = await waitForMessage(port, 'model_unloaded');
    expect(unloaded.previousModelId).toBe('qwen3.5-2b');

    // 5. 优雅退出
    port.deliverFromMain({
      ...envelope(),
      type: 'shutdown',
      requestId: 'shut-1',
    });
    const shutdownAck = await waitForMessage(port, 'shutdown_ack');
    expect(shutdownAck.requestId).toBe('shut-1');
  });

  it('aborts an in-flight generation when receiving abort message and emits aborted', async () => {
    const port = new InMemoryPort();
    const mockBackend = new MockLocalLlmBackend({
      chunkSize: 2,
      chunkDelayMs: 30,
      responder: () => '这是一段很长的端侧流式输出用于测试中途取消信号',
    });

    const service = new LocalLlmService({
      port,
      backend: mockBackend,
      exitOnShutdown: false,
    });
    service.start();
    port.deliverFromMain({ ...envelope(), type: 'hello_ack' });
    await waitForMessage(port, 'ready');

    port.deliverFromMain({
      ...envelope(),
      type: 'load_model',
      requestId: 'load-abort',
      modelId: 'qwen3.5-2b',
      modelPath: '/models/qwen3.5-2b.gguf',
    });
    await waitForMessage(port, 'model_loaded');

    port.deliverFromMain({
      ...envelope(),
      type: 'generate',
      requestId: 'gen-abort',
      userPrompt: 'Long sentence',
      stream: true,
    });

    // 等首个分片发出后发送中止信号
    await waitForMessage(port, 'chunk', (m) => m.requestId === 'gen-abort');
    port.deliverFromMain({
      ...envelope(),
      type: 'abort',
      requestId: 'gen-abort',
      reason: 'user_stopped',
    });

    const aborted = await waitForMessage(port, 'aborted', (m) => m.requestId === 'gen-abort');
    expect(aborted.reason).toBe('user_stopped');
    expect(service.getState()).toBe('ready');

    await service.stop();
  });

  it('propagates GPU_INIT_FAILED with fallbackToCpuSuggested and supports runLocalLlmService helper', async () => {
    const port = new InMemoryPort();
    const failingBackend: ILocalLlmBackend = {
      isMock: false,
      getInfo: () => ({
        isMock: false,
        accelerator: null,
        activeModelId: null,
      }),
      loadModel: async () => {
        throw new LocalLlmBackendError('GPU_INIT_FAILED', 'Vulkan unavailable', {
          retryable: true,
          fallbackToCpuSuggested: true,
        });
      },
      unloadModel: async () => null,
      generate: async () => {
        throw new LocalLlmBackendError('MODEL_NOT_LOADED', 'Not loaded');
      },
      dispose: async () => {},
    };

    const service = runLocalLlmService(port, {
      backend: failingBackend,
      exitOnShutdown: false,
    });
    port.deliverFromMain({ ...envelope(), type: 'hello_ack' });
    await waitForMessage(port, 'ready');

    port.deliverFromMain({
      ...envelope(),
      type: 'load_model',
      requestId: 'load-fail',
      modelId: 'qwen3.5-4b',
      modelPath: '/models/qwen3.5-4b.gguf',
    });

    const errMsg = await waitForMessage(port, 'error', (m) => m.requestId === 'load-fail');
    expect(errMsg.code).toBe('GPU_INIT_FAILED');
    expect(errMsg.fallbackToCpuSuggested).toBe(true);
    expect(service.getState()).toBe('ready');

    await service.stop();
  });

  it('awaits unwinding of an aborted generation so an immediately following generate succeeds without spurious BUSY', async () => {
    const port = new InMemoryPort();
    let activeModelId: string | null = null;
    let callCount = 0;

    const slowAbortBackend: ILocalLlmBackend = {
      isMock: true,
      getInfo: () => ({ isMock: true, accelerator: 'mock', activeModelId }),
      loadModel: async (input) => {
        activeModelId = input.modelId;
        return { modelId: input.modelId, accelerator: 'mock', loadTimeMs: 1 };
      },
      unloadModel: async () => {
        const prev = activeModelId;
        activeModelId = null;
        return prev;
      },
      generate: async (input) => {
        callCount++;
        if (callCount === 1) {
          return new Promise((_resolve, reject) => {
            input.signal?.addEventListener(
              'abort',
              () => {
                // 模拟底层推理在收到 abort 后延迟 20ms 才完全退栈清理
                setTimeout(() => {
                  reject(new LocalLlmBackendError('ABORTED', 'Unwound after abort'));
                }, 20);
              },
              { once: true },
            );
          });
        }
        return {
          text: '{"context_sense":"线程","matched_index":1}',
          accelerator: 'mock',
          elapsedMs: 3,
          finishReason: 'stop',
        };
      },
      dispose: async () => {},
    };

    const service = new LocalLlmService({
      port,
      backend: slowAbortBackend,
      exitOnShutdown: false,
    });
    service.start();
    port.deliverFromMain({ ...envelope(), type: 'hello_ack' });
    await waitForMessage(port, 'ready');

    port.deliverFromMain({
      ...envelope(),
      type: 'load_model',
      requestId: 'load-unwind',
      modelId: 'qwen3.5-2b',
      modelPath: '/models/qwen3.5-2b.gguf',
    });
    await waitForMessage(port, 'model_loaded');

    port.deliverFromMain({
      ...envelope(),
      type: 'generate',
      requestId: 'gen-1',
      userPrompt: 'Slow request',
      stream: false,
    });
    await new Promise((r) => setTimeout(r, 5));

    // 发送 abort 后立刻紧跟下一条 generate（此时 gen-1 尚未完成 20ms 退栈）
    port.deliverFromMain({
      ...envelope(),
      type: 'abort',
      requestId: 'gen-1',
      reason: 'timeout',
    });
    port.deliverFromMain({
      ...envelope(),
      type: 'generate',
      requestId: 'gen-2',
      userPrompt: 'Next word judge',
      stream: false,
    });

    const aborted = await waitForMessage(port, 'aborted', (m) => m.requestId === 'gen-1');
    expect(aborted.reason).toBe('timeout');

    const done = await waitForMessage(port, 'done', (m) => m.requestId === 'gen-2');
    expect(done.text).toBe('{"context_sense":"线程","matched_index":1}');
    expect(
      port.sent.some((m) => m.type === 'error' && m.requestId === 'gen-2' && m.code === 'BUSY'),
    ).toBe(false);

    await service.stop();
  });

  it('stop() waits for activeGeneratePromise to unwind before calling backend.dispose()', async () => {
    const port = new InMemoryPort();
    const events: string[] = [];
    let activeModelId: string | null = null;

    const slowUnwindBackend: ILocalLlmBackend = {
      isMock: true,
      getInfo: () => ({ isMock: true, accelerator: 'mock', activeModelId }),
      loadModel: async (input) => {
        activeModelId = input.modelId;
        return { modelId: input.modelId, accelerator: 'mock', loadTimeMs: 1 };
      },
      unloadModel: async () => {
        const prev = activeModelId;
        activeModelId = null;
        return prev;
      },
      generate: async (input) => {
        events.push('generate_start');
        return new Promise((_resolve, reject) => {
          input.signal?.addEventListener(
            'abort',
            () => {
              setTimeout(() => {
                events.push('generate_unwound');
                reject(new LocalLlmBackendError('ABORTED', 'Unwound on stop'));
              }, 25);
            },
            { once: true },
          );
        });
      },
      dispose: async () => {
        events.push('dispose');
      },
    };

    const service = new LocalLlmService({
      port,
      backend: slowUnwindBackend,
      exitOnShutdown: false,
    });
    service.start();
    port.deliverFromMain({ ...envelope(), type: 'hello_ack' });
    await waitForMessage(port, 'ready');

    port.deliverFromMain({
      ...envelope(),
      type: 'load_model',
      requestId: 'load-stop',
      modelId: 'qwen3.5-2b',
      modelPath: '/models/qwen3.5-2b.gguf',
    });
    await waitForMessage(port, 'model_loaded');

    port.deliverFromMain({
      ...envelope(),
      type: 'generate',
      requestId: 'gen-stop',
      userPrompt: 'In flight',
      stream: false,
    });
    await new Promise((r) => setTimeout(r, 5));

    await service.stop();
    expect(events).toEqual(['generate_start', 'generate_unwound', 'dispose']);
  });
});
