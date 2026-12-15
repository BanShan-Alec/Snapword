import { EventEmitter } from 'node:events';
import {
  type ILocalLlmBackend,
  LocalLlmBackendError,
  type LocalLlmMainMessage,
  LocalLlmService,
  type MessagePortLike,
  MockLocalLlmBackend,
  type MockLocalLlmBackendOptions,
} from '@app/local-llm-service';
import type { UtilityProcessLike } from '@app/main/modules/capture-supervisor.module';
import {
  LocalLlmSupervisorError,
  LocalLlmSupervisorModule,
} from '@app/main/modules/local-llm-supervisor.module';
import * as logModule from '@app/main/modules/log.module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 内存 MessagePort 对：把主进程侧 UtilityProcessLike 与真实 LocalLlmService 的 parentPort
 * 直接桥接，零外网、零 GGUF 权重验证完整结构化消息协议与流式/中止闭环。
 */
function createInMemoryLocalLlmPair(options?: {
  backend?: ILocalLlmBackend;
  mockOptions?: MockLocalLlmBackendOptions;
}) {
  const mainToChildMessages: LocalLlmMainMessage[] = [];
  const childPortEmitter = new EventEmitter();
  const parentProcess = new EventEmitter() as EventEmitter &
    UtilityProcessLike & {
      pid: number;
      killed: boolean;
      crash: (code?: number) => void;
    };

  parentProcess.pid = 24680;
  parentProcess.killed = false;

  const childPort: MessagePortLike = {
    postMessage(message: unknown) {
      if (parentProcess.killed) return;
      queueMicrotask(() => {
        if (!parentProcess.killed) {
          parentProcess.emit('message', message);
        }
      });
    },
    on(event, listener) {
      childPortEmitter.on(event, listener);
      return this;
    },
    off(event, listener) {
      childPortEmitter.off(event, listener);
      return this;
    },
    removeListener(event, listener) {
      childPortEmitter.removeListener(event, listener);
      return this;
    },
  };

  const service = new LocalLlmService({
    port: childPort,
    backend: options?.backend,
    mockOptions: options?.mockOptions,
    forceMock: !options?.backend,
    exitOnShutdown: false,
  });

  parentProcess.postMessage = (message: unknown) => {
    if (parentProcess.killed) return;
    mainToChildMessages.push(message as LocalLlmMainMessage);
    queueMicrotask(() => {
      if (!parentProcess.killed) {
        childPortEmitter.emit('message', { data: message });
      }
    });
  };

  parentProcess.kill = () => {
    if (parentProcess.killed) return false;
    parentProcess.killed = true;
    void service.stop();
    queueMicrotask(() => {
      parentProcess.emit('exit', 0);
    });
    return true;
  };

  parentProcess.crash = (code = 139) => {
    if (parentProcess.killed) return;
    parentProcess.killed = true;
    void service.stop();
    parentProcess.emit('exit', code);
  };

  return {
    parentProcess,
    service,
    mainToChildMessages,
    startService: () => service.start(),
  };
}

describe('LocalLlmSupervisorModule 端侧推理监督器（#107）', () => {
  beforeEach(() => {
    vi.spyOn(logModule, 'getLogManager').mockReturnValue({
      scoped: () => ({
        warn: vi.fn(),
        info: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      }),
    } as unknown as logModule.LogManager);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('enable 不在冷启动时提前拉起子进程；首次 generate 按需 fork、握手、加载模型并流式转发 chunk，第二次复用已加载模型', async () => {
    const pairs: Array<ReturnType<typeof createInMemoryLocalLlmPair>> = [];
    const forkFn = vi.fn(() => {
      const pair = createInMemoryLocalLlmPair({
        mockOptions: {
          chunkSize: 3,
          chunkDelayMs: 2,
          responder: (input) => `译文:${input.userPrompt}`,
        },
      });
      pairs.push(pair);
      queueMicrotask(() => pair.startService());
      return pair.parentProcess;
    });

    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: (modelId) =>
        modelId === 'qwen3.5-2b' || modelId === 'qwen3.5-4b' ? `/models/${modelId}.gguf` : null,
      listInstalledModels: () => ['qwen3.5-2b', 'qwen3.5-4b'],
    });

    // 1. enable 阶段仅挂 before-quit，不提前 fork
    const fakeApp = { on: vi.fn(), quit: vi.fn() };
    supervisor.enable({ app: fakeApp as never });
    expect(forkFn).not.toHaveBeenCalled();
    expect(supervisor.isReady()).toBe(false);

    // 2. 首次 generate 触发懒启动 + 握手 + load_model + 流式 chunk
    const chunks: string[] = [];
    const res1 = await supervisor.generate({
      modelId: 'qwen3.5-2b',
      systemPrompt: 'Translate to Chinese.',
      userPrompt: 'Hello world',
      temperature: 0,
      disableThinking: true,
      stream: true,
      onChunk: (delta) => chunks.push(delta),
    });

    expect(forkFn).toHaveBeenCalledTimes(1);
    expect(supervisor.isReady()).toBe(true);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join('')).toBe('译文:Hello world');
    expect(res1.text).toBe('译文:Hello world');
    expect(res1.accelerator).toBe('mock');

    const loadCallsAfterFirst = pairs[0].mainToChildMessages.filter((m) => m.type === 'load_model');
    expect(loadCallsAfterFirst).toHaveLength(1);

    // 3. 同一模型第二次 generate 直接复用已加载模型（不再发 load_model）
    const res2 = await supervisor.generate({
      modelId: 'qwen3.5-2b',
      systemPrompt: 'Translate to Chinese.',
      userPrompt: 'Second sentence',
      stream: true,
    });
    expect(res2.text).toBe('译文:Second sentence');
    expect(pairs[0].mainToChildMessages.filter((m) => m.type === 'load_model')).toHaveLength(1);

    // 4. 切换模型触发新一轮 load_model
    const res3 = await supervisor.generate({
      modelId: 'qwen3.5-4b',
      userPrompt: 'Switch model',
      stream: true,
    });
    expect(res3.text).toBe('译文:Switch model');
    expect(pairs[0].mainToChildMessages.filter((m) => m.type === 'load_model')).toHaveLength(2);

    // 5. 状态查询与优雅退出
    const status = await supervisor.getStatus();
    expect(status.state).toBe('ready');
    expect(status.activeModelId).toBe('qwen3.5-4b');

    await supervisor.shutdown();
    expect(pairs[0].mainToChildMessages.some((m) => m.type === 'shutdown')).toBe(true);
    expect(supervisor.isReady()).toBe(false);
  });

  it('透传 AbortSignal：流式生成中途取消立即向子进程发 abort，reject ABORTED 且服务保持 ready 可继续翻译', async () => {
    const pairs: Array<ReturnType<typeof createInMemoryLocalLlmPair>> = [];
    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn: () => {
        const pair = createInMemoryLocalLlmPair({
          mockOptions: {
            chunkSize: 2,
            chunkDelayMs: 25,
            responder: () => '这是一段较长的端侧流式译文用于验证实时中止能力',
          },
        });
        pairs.push(pair);
        queueMicrotask(() => pair.startService());
        return pair.parentProcess;
      },
      resolveModelPath: (id) => (id === 'qwen3.5-2b' ? '/models/qwen3.5-2b.gguf' : null),
    });

    const controller = new AbortController();
    const receivedChunks: string[] = [];

    const genPromise = supervisor.generate({
      modelId: 'qwen3.5-2b',
      userPrompt: 'Long sentence',
      stream: true,
      signal: controller.signal,
      onChunk: (delta) => {
        receivedChunks.push(delta);
        if (receivedChunks.length === 1) {
          controller.abort('user_stopped');
        }
      },
    });

    await expect(genPromise).rejects.toMatchObject({
      name: 'LocalLlmSupervisorError',
      code: 'ABORTED',
    });
    expect(receivedChunks.length).toBeGreaterThanOrEqual(1);
    expect(pairs[0]?.mainToChildMessages.some((m) => m.type === 'abort')).toBe(true);

    // 取消后服务保持 ready，下一条请求可继续正常完成
    const followUp = await supervisor.generate({
      modelId: 'qwen3.5-2b',
      userPrompt: 'After abort',
      stream: false,
    });
    expect(followUp.text).toBe('这是一段较长的端侧流式译文用于验证实时中止能力');

    await supervisor.shutdown();
  });

  it('GPU 初始化失败且建议回退 CPU 时自动以 gpuPreference=cpu 重试加载成功', async () => {
    const loadAttempts: Array<{ gpuPreference?: string }> = [];
    let loadedModelId: string | null = null;
    const fallbackBackend: ILocalLlmBackend = {
      isMock: false,
      getInfo: () => ({
        isMock: false,
        accelerator: loadedModelId ? 'cpu' : null,
        activeModelId: loadedModelId,
      }),
      loadModel: async (input) => {
        loadAttempts.push({ gpuPreference: input.gpuPreference });
        if (input.gpuPreference !== 'cpu') {
          throw new LocalLlmBackendError('GPU_INIT_FAILED', 'Vulkan init failed', {
            retryable: true,
            fallbackToCpuSuggested: true,
          });
        }
        loadedModelId = input.modelId;
        return { modelId: input.modelId, accelerator: 'cpu', loadTimeMs: 12 };
      },
      unloadModel: async () => null,
      generate: async () => ({
        text: 'CPU 回退译文',
        accelerator: 'cpu',
        elapsedMs: 10,
        finishReason: 'stop',
      }),
      dispose: async () => {},
    };

    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn: () => {
        const pair = createInMemoryLocalLlmPair({ backend: fallbackBackend });
        queueMicrotask(() => pair.startService());
        return pair.parentProcess;
      },
      resolveModelPath: () => '/models/qwen3.5-2b.gguf',
    });

    const result = await supervisor.generate({
      modelId: 'qwen3.5-2b',
      userPrompt: 'Hello',
      stream: false,
    });

    expect(loadAttempts).toEqual([{ gpuPreference: 'auto' }, { gpuPreference: 'cpu' }]);
    expect(result.text).toBe('CPU 回退译文');
    expect(result.accelerator).toBe('cpu');

    await supervisor.shutdown();
  });

  it('testConnection：未安装可用模型时不 fork 并返回中文下载引导；已安装时唤醒并汇报耗时与推理后端', async () => {
    const forkFn = vi.fn(() => {
      const pair = createInMemoryLocalLlmPair({
        mockOptions: { responder: () => 'ok' },
      });
      queueMicrotask(() => pair.startService());
      return pair.parentProcess;
    });

    let installedPath: string | null = null;
    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: (id) => (id === 'qwen3.5-2b' ? installedPath : null),
      listInstalledModels: () => (installedPath ? ['qwen3.5-2b'] : []),
    });

    // 未安装时直接返回中文引导，不拉起子进程
    const missingRes = await supervisor.testConnection('qwen3.5-2b');
    expect(missingRes.ok).toBe(false);
    expect(missingRes.message).toContain('下载');
    expect(forkFn).not.toHaveBeenCalled();

    // 安装后完成唤醒并回报耗时与当前后端
    installedPath = '/models/qwen3.5-2b.gguf';
    const okRes = await supervisor.testConnection('qwen3.5-2b');
    expect(okRes.ok).toBe(true);
    expect(okRes.latencyMs).toBeGreaterThanOrEqual(0);
    expect(okRes.resolvedModel).toBe('qwen3.5-2b');
    expect(okRes.message).toMatch(/ms/);
    expect(okRes.message).toContain('Mock');
    expect(forkFn).toHaveBeenCalledTimes(1);

    await supervisor.shutdown();
  });

  it('子进程崩溃退出时立即拒绝在途请求并支持下一次按需重建', async () => {
    const pairs: Array<ReturnType<typeof createInMemoryLocalLlmPair>> = [];
    const forkFn = vi.fn(() => {
      const pair = createInMemoryLocalLlmPair({
        backend: new MockLocalLlmBackend({
          chunkSize: 2,
          chunkDelayMs: 30,
          responder: () => '恢复后的完整译文',
        }),
      });
      pairs.push(pair);
      queueMicrotask(() => pair.startService());
      return pair.parentProcess;
    });

    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: () => '/models/qwen3.5-2b.gguf',
    });

    const crashingPromise = supervisor.generate({
      modelId: 'qwen3.5-2b',
      userPrompt: 'Trigger crash',
      stream: true,
      onChunk: () => {
        pairs[0].parentProcess.crash(139);
      },
    });

    await expect(crashingPromise).rejects.toBeInstanceOf(LocalLlmSupervisorError);
    await expect(crashingPromise).rejects.toMatchObject({ code: 'PROCESS_EXITED' });
    expect(supervisor.isReady()).toBe(false);

    // 下一条请求按需重新 fork 并成功返回
    const recovered = await supervisor.generate({
      modelId: 'qwen3.5-2b',
      userPrompt: 'Recovered',
      stream: false,
    });
    expect(recovered.text).toBe('恢复后的完整译文');
    expect(forkFn).toHaveBeenCalledTimes(2);

    await supervisor.shutdown();
  });
});
