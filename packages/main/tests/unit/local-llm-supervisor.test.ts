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
import type { LocalLlmRuntimeStatus } from '@app/shared/types/local-model';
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

describe('LocalLlmSupervisorModule 生命周期、预热、降级与退避状态机（#110）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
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
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('冷启动区分 uninstalled 与 stopped，并在投机预热后 2 分钟无请求自动卸载退出子进程', async () => {
    const pairs: Array<ReturnType<typeof createInMemoryLocalLlmPair>> = [];
    const forkFn = vi.fn(() => {
      const pair = createInMemoryLocalLlmPair({
        mockOptions: { chunkSize: 4, chunkDelayMs: 0, responder: () => 'ok' },
      });
      pairs.push(pair);
      queueMicrotask(() => pair.startService());
      return pair.parentProcess;
    });

    let installed = false;
    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: (id) => (installed && id === 'qwen3.5-2b' ? '/models/2b.gguf' : null),
      listInstalledModels: () => (installed ? ['qwen3.5-2b'] : []),
      prewarmIdleUnloadMs: 120_000,
      idleUnloadMs: 600_000,
    });

    const transitions: LocalLlmRuntimeStatus[] = [];
    const unsubscribe = supervisor.onRuntimeStatusChange((status) => {
      transitions.push({ ...status });
    });

    // 未安装时为 uninstalled，prewarm 静默跳过不 fork
    expect(supervisor.getRuntimeStatus()).toEqual({
      state: 'uninstalled',
      activeModelId: null,
      backend: null,
      degradedToCpu: false,
      errorMessage: null,
    });
    expect(await supervisor.prewarm('qwen3.5-2b')).toBe(false);
    expect(forkFn).not.toHaveBeenCalled();

    // 安装后刷新状态为 stopped
    installed = true;
    supervisor.refreshRuntimeStatus();
    expect(supervisor.getRuntimeStatus().state).toBe('stopped');

    // 投机预热唤醒模型：stopped -> starting -> ready
    expect(await supervisor.prewarm('qwen3.5-2b')).toBe(true);
    expect(forkFn).toHaveBeenCalledTimes(1);
    expect(supervisor.getRuntimeStatus()).toEqual({
      state: 'ready',
      activeModelId: 'qwen3.5-2b',
      backend: 'mock',
      degradedToCpu: false,
      errorMessage: null,
    });
    expect(transitions.map((s) => s.state)).toContain('starting');
    expect(transitions.at(-1)?.state).toBe('ready');

    // 推进 1 分 59 秒仍保持常驻
    await vi.advanceTimersByTimeAsync(119_000);
    expect(supervisor.isReady()).toBe(true);
    expect(supervisor.getRuntimeStatus().state).toBe('ready');

    // 满 2 分钟无实际翻译请求：自动卸载并退出子进程，回到 stopped
    await vi.advanceTimersByTimeAsync(1_500);
    expect(supervisor.isReady()).toBe(false);
    expect(pairs[0].mainToChildMessages.some((m) => m.type === 'shutdown')).toBe(true);
    expect(supervisor.getRuntimeStatus()).toEqual({
      state: 'stopped',
      activeModelId: null,
      backend: null,
      degradedToCpu: false,
      errorMessage: null,
    });

    unsubscribe();
  });

  it('投机预热后命中实际翻译请求则转为 10 分钟空闲卸载，期间续约重置计时器', async () => {
    const pairs: Array<ReturnType<typeof createInMemoryLocalLlmPair>> = [];
    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn: () => {
        const pair = createInMemoryLocalLlmPair({
          mockOptions: { chunkSize: 10, chunkDelayMs: 0, responder: () => '译文' },
        });
        pairs.push(pair);
        queueMicrotask(() => pair.startService());
        return pair.parentProcess;
      },
      resolveModelPath: () => '/models/2b.gguf',
      listInstalledModels: () => ['qwen3.5-2b'],
      prewarmIdleUnloadMs: 120_000,
      idleUnloadMs: 600_000,
    });

    await supervisor.prewarm('qwen3.5-2b');
    await vi.advanceTimersByTimeAsync(60_000);

    // 1 分钟时收到实际翻译请求：切换为 10 分钟正常空闲计时
    const res = await supervisor.generate({
      modelId: 'qwen3.5-2b',
      userPrompt: 'Hello',
      stream: false,
    });
    expect(res.text).toBe('译文');

    // 经过 3 分钟（早已超过原 2 分钟预热快收窗口）仍应保持运行中
    await vi.advanceTimersByTimeAsync(180_000);
    expect(supervisor.isReady()).toBe(true);
    expect(supervisor.getRuntimeStatus().state).toBe('ready');

    // 第 8 分钟再来一次翻译，重置 10 分钟空闲计时器
    await vi.advanceTimersByTimeAsync(300_000);
    await supervisor.generate({
      modelId: 'qwen3.5-2b',
      userPrompt: 'Again',
      stream: false,
    });

    // 再过 9 分钟仍存活，满 10 分钟才卸载退出
    await vi.advanceTimersByTimeAsync(540_000);
    expect(supervisor.isReady()).toBe(true);

    await vi.advanceTimersByTimeAsync(61_000);
    expect(supervisor.isReady()).toBe(false);
    expect(supervisor.getRuntimeStatus().state).toBe('stopped');
    expect(pairs[0].mainToChildMessages.some((m) => m.type === 'shutdown')).toBe(true);
  });

  it('单实例模型切换：跨端侧模型请求切至 switching、先卸载旧模型再加载新模型', async () => {
    const pairs: Array<ReturnType<typeof createInMemoryLocalLlmPair>> = [];
    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn: () => {
        const pair = createInMemoryLocalLlmPair({
          mockOptions: { chunkSize: 10, chunkDelayMs: 0, responder: () => 'ok' },
        });
        pairs.push(pair);
        queueMicrotask(() => pair.startService());
        return pair.parentProcess;
      },
      resolveModelPath: (id) => `/models/${id}.gguf`,
      listInstalledModels: () => ['qwen3.5-2b', 'qwen3.5-4b'],
    });

    const states: string[] = [];
    supervisor.onRuntimeStatusChange((s) => states.push(s.state));

    await supervisor.ensureModelLoaded('qwen3.5-2b');
    expect(supervisor.getRuntimeStatus().activeModelId).toBe('qwen3.5-2b');

    await supervisor.ensureModelLoaded('qwen3.5-4b');
    expect(supervisor.getRuntimeStatus().activeModelId).toBe('qwen3.5-4b');
    expect(supervisor.getRuntimeStatus().state).toBe('ready');
    expect(states).toContain('switching');

    // 验证消息顺序：先 load 2b -> unload -> load 4b
    const modelOps = pairs[0].mainToChildMessages
      .filter((m) => m.type === 'load_model' || m.type === 'unload_model')
      .map((m) => (m.type === 'load_model' ? `load:${m.modelId}` : 'unload'));
    expect(modelOps).toEqual(['load:qwen3.5-2b', 'unload', 'load:qwen3.5-4b']);

    await supervisor.shutdown();
  });

  it('GPU 初始化失败或驱动导致子进程崩溃时自动降级 CPU 并在本次运行内持续记住该状态', async () => {
    const loadAttempts: Array<{ modelId: string; gpuPreference?: string }> = [];
    let forkCount = 0;

    const createCrashingGpuBackend = (pairRef: {
      crash?: (code?: number) => void;
    }): ILocalLlmBackend => {
      let activeModelId: string | null = null;
      let accelerator: 'cpu' | null = null;
      return {
        isMock: false,
        getInfo: () => ({ isMock: false, accelerator, activeModelId }),
        loadModel: async (input) => {
          loadAttempts.push({ modelId: input.modelId, gpuPreference: input.gpuPreference });
          if (input.gpuPreference !== 'cpu') {
            // 模拟 Vulkan/Metal 驱动导致子进程直接原生崩溃退出
            pairRef.crash?.(139);
            throw new LocalLlmBackendError('GPU_INIT_FAILED', 'Driver segfault');
          }
          activeModelId = input.modelId;
          accelerator = 'cpu';
          return { modelId: input.modelId, accelerator: 'cpu', loadTimeMs: 15 };
        },
        unloadModel: async () => {
          const prev = activeModelId;
          activeModelId = null;
          return prev;
        },
        generate: async () => ({
          text: 'CPU 安全译文',
          accelerator: 'cpu',
          elapsedMs: 12,
          finishReason: 'stop',
        }),
        dispose: async () => {},
      };
    };

    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn: () => {
        forkCount += 1;
        const pairRef: { crash?: (code?: number) => void } = {};
        const pair = createInMemoryLocalLlmPair({
          backend: createCrashingGpuBackend(pairRef),
        });
        pairRef.crash = (code) => pair.parentProcess.crash(code);
        queueMicrotask(() => pair.startService());
        return pair.parentProcess;
      },
      resolveModelPath: () => '/models/2b.gguf',
      listInstalledModels: () => ['qwen3.5-2b'],
      crashBackoffDelaysMs: [100, 200, 400],
    });

    // 首次 GPU 加载因驱动崩溃，进程退出并自动记住 degradedToCpu = true
    await expect(supervisor.ensureModelLoaded('qwen3.5-2b')).rejects.toMatchObject({
      code: 'PROCESS_EXITED',
    });
    expect(supervisor.getRuntimeStatus().degradedToCpu).toBe(true);

    // 退避 100ms 后自动拉起并直接用 CPU 完成加载
    await vi.advanceTimersByTimeAsync(150);
    expect(forkCount).toBe(2);
    expect(supervisor.getRuntimeStatus()).toMatchObject({
      state: 'ready',
      backend: 'cpu',
      degradedToCpu: true,
      activeModelId: 'qwen3.5-2b',
    });

    // 手动释放后再翻译：本次运行内仍记住 degradedToCpu = true，直接用 cpu 不再碰 GPU
    await supervisor.releaseRuntime();
    expect(supervisor.getRuntimeStatus()).toMatchObject({
      state: 'stopped',
      degradedToCpu: true,
    });

    const result = await supervisor.generate({
      modelId: 'qwen3.5-2b',
      userPrompt: 'After release',
      stream: false,
    });
    expect(result.text).toBe('CPU 安全译文');
    expect(loadAttempts).toEqual([
      { modelId: 'qwen3.5-2b', gpuPreference: 'auto' },
      { modelId: 'qwen3.5-2b', gpuPreference: 'cpu' },
      { modelId: 'qwen3.5-2b', gpuPreference: 'cpu' },
    ]);

    await supervisor.shutdown();
  });

  it('子进程连续崩溃按退避延时自动重启，达到上限进入 error 态并停止重试，手动释放可复位', async () => {
    const pairs: Array<ReturnType<typeof createInMemoryLocalLlmPair>> = [];
    const forkFn = vi.fn(() => {
      const pair = createInMemoryLocalLlmPair({
        mockOptions: { chunkSize: 10, chunkDelayMs: 0, responder: () => 'ok' },
      });
      pairs.push(pair);
      queueMicrotask(() => pair.startService());
      return pair.parentProcess;
    });

    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: () => '/models/2b.gguf',
      listInstalledModels: () => ['qwen3.5-2b'],
      maxCrashRestarts: 2,
      crashBackoffDelaysMs: [100, 200],
      crashWindowResetMs: 60_000,
    });

    await supervisor.ensureModelLoaded('qwen3.5-2b');
    expect(forkFn).toHaveBeenCalledTimes(1);

    // 第 1 次崩溃：100ms 后自动重启
    pairs[0].parentProcess.crash(139);
    await vi.advanceTimersByTimeAsync(50);
    expect(forkFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60);
    expect(forkFn).toHaveBeenCalledTimes(2);
    expect(supervisor.getRuntimeStatus().state).toBe('ready');

    // 第 2 次崩溃：200ms 后自动重启
    pairs[1].parentProcess.crash(139);
    await vi.advanceTimersByTimeAsync(150);
    expect(forkFn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60);
    expect(forkFn).toHaveBeenCalledTimes(3);
    expect(supervisor.getRuntimeStatus().state).toBe('ready');

    // 第 3 次崩溃：超过 maxCrashRestarts=2，进入 error 态且不再自动重启
    pairs[2].parentProcess.crash(139);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(forkFn).toHaveBeenCalledTimes(3);
    expect(supervisor.getRuntimeStatus().state).toBe('error');
    expect(supervisor.getRuntimeStatus().errorMessage).toBeTruthy();

    await expect(
      supervisor.generate({ modelId: 'qwen3.5-2b', userPrompt: 'blocked', stream: false }),
    ).rejects.toMatchObject({ code: 'PROCESS_EXITED' });

    // 手动释放复位崩溃上限，可重新按需启动
    const released = await supervisor.releaseRuntime();
    expect(released.status.state).toBe('stopped');
    const recovered = await supervisor.generate({
      modelId: 'qwen3.5-2b',
      userPrompt: 'after reset',
      stream: false,
    });
    expect(recovered.text).toBe('ok');
    expect(forkFn).toHaveBeenCalledTimes(4);

    await supervisor.shutdown();
  });

  it('手动 releaseRuntime 与 before-quit 优雅销毁子进程并清理全部挂起定时器', async () => {
    const pairs: Array<ReturnType<typeof createInMemoryLocalLlmPair>> = [];
    const forkFn = vi.fn(() => {
      const pair = createInMemoryLocalLlmPair({
        mockOptions: { chunkSize: 10, chunkDelayMs: 0, responder: () => 'ok' },
      });
      pairs.push(pair);
      queueMicrotask(() => pair.startService());
      return pair.parentProcess;
    });

    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: () => '/models/2b.gguf',
      listInstalledModels: () => ['qwen3.5-2b'],
    });

    const beforeQuitHandlers: Array<(event: { preventDefault: () => void }) => void> = [];
    const quitMock = vi.fn();
    supervisor.enable({
      app: {
        on: (event: string, cb: (e: { preventDefault: () => void }) => void) => {
          if (event === 'before-quit') beforeQuitHandlers.push(cb);
        },
        quit: quitMock,
      } as never,
    });

    await supervisor.ensureModelLoaded('qwen3.5-2b');
    const releaseRes = await supervisor.releaseRuntime();
    expect(releaseRes.released).toBe(true);
    expect(releaseRes.status.state).toBe('stopped');
    expect(pairs[0].parentProcess.killed).toBe(true);

    // 再次加载后触发 before-quit 优雅关闭并继续退出
    await supervisor.ensureModelLoaded('qwen3.5-2b');
    const preventDefault = vi.fn();
    expect(beforeQuitHandlers).toHaveLength(1);
    beforeQuitHandlers[0]({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(100);
    expect(pairs[1].parentProcess.killed).toBe(true);
    expect(quitMock).toHaveBeenCalledTimes(1);
    expect(supervisor.getRuntimeStatus().state).toBe('stopped');
  });

  it('推理期 GPU 后端（vulkan/metal）崩溃时同样自动降级 CPU 并在本次运行持续记住（US#27）', async () => {
    const loadAttempts: Array<{ modelId: string; gpuPreference?: string }> = [];
    const pairs: Array<ReturnType<typeof createInMemoryLocalLlmPair>> = [];

    const createRuntimeCrashGpuBackend = (pairRef: {
      crash?: (code?: number) => void;
    }): ILocalLlmBackend => {
      let activeModelId: string | null = null;
      let accelerator: 'vulkan' | 'cpu' | null = null;
      return {
        isMock: false,
        getInfo: () => ({ isMock: false, accelerator, activeModelId }),
        loadModel: async (input) => {
          loadAttempts.push({ modelId: input.modelId, gpuPreference: input.gpuPreference });
          activeModelId = input.modelId;
          accelerator = input.gpuPreference === 'cpu' ? 'cpu' : 'vulkan';
          return { modelId: input.modelId, accelerator, loadTimeMs: 10 };
        },
        unloadModel: async () => {
          const prev = activeModelId;
          activeModelId = null;
          return prev;
        },
        generate: async () => {
          if (accelerator === 'vulkan') {
            // 模型已成功以 Vulkan GPU 加载，但在推理期触发原生驱动崩溃
            pairRef.crash?.(139);
            throw new LocalLlmBackendError('GENERATION_FAILED', 'Vulkan device lost');
          }
          return {
            text: 'CPU 降级后译文',
            accelerator: 'cpu',
            elapsedMs: 15,
            finishReason: 'stop',
          };
        },
        dispose: async () => {},
      };
    };

    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn: () => {
        const pairRef: { crash?: (code?: number) => void } = {};
        const pair = createInMemoryLocalLlmPair({
          backend: createRuntimeCrashGpuBackend(pairRef),
        });
        pairRef.crash = (code) => pair.parentProcess.crash(code);
        pairs.push(pair);
        queueMicrotask(() => pair.startService());
        return pair.parentProcess;
      },
      resolveModelPath: () => '/models/2b.gguf',
      listInstalledModels: () => ['qwen3.5-2b'],
      crashBackoffDelaysMs: [100, 200, 400],
    });

    await supervisor.ensureModelLoaded('qwen3.5-2b');
    expect(supervisor.getRuntimeStatus()).toMatchObject({
      state: 'ready',
      backend: 'vulkan',
      degradedToCpu: false,
    });

    await expect(
      supervisor.generate({ modelId: 'qwen3.5-2b', userPrompt: 'Crash on vulkan', stream: false }),
    ).rejects.toMatchObject({ code: 'PROCESS_EXITED' });
    expect(supervisor.getRuntimeStatus().degradedToCpu).toBe(true);

    // 退避重启后自动使用 cpu 后端加载并成功推理
    await vi.advanceTimersByTimeAsync(150);
    expect(supervisor.getRuntimeStatus()).toMatchObject({
      state: 'ready',
      backend: 'cpu',
      degradedToCpu: true,
    });
    const recovered = await supervisor.generate({
      modelId: 'qwen3.5-2b',
      userPrompt: 'After vulkan runtime crash',
      stream: false,
    });
    expect(recovered.text).toBe('CPU 降级后译文');
    expect(loadAttempts).toEqual([
      { modelId: 'qwen3.5-2b', gpuPreference: 'auto' },
      { modelId: 'qwen3.5-2b', gpuPreference: 'cpu' },
    ]);

    await supervisor.shutdown();
  });

  it('GPU 加载失败降级 CPU 重试再次失败时切至 error 态并输出脱敏中文文案（绝不卡死在 starting/switching）', async () => {
    const alwaysFailBackend: ILocalLlmBackend = {
      isMock: false,
      getInfo: () => ({ isMock: false, accelerator: null, activeModelId: null }),
      loadModel: async (input) => {
        if (input.gpuPreference !== 'cpu') {
          throw new LocalLlmBackendError('GPU_INIT_FAILED', 'ggml_vulkan: out of device memory', {
            retryable: true,
            fallbackToCpuSuggested: true,
          });
        }
        throw new LocalLlmBackendError(
          'MODEL_LOAD_FAILED',
          'llama_model_load: invalid GGUF magic at C:\\Users\\secret\\model.gguf',
        );
      },
      unloadModel: async () => null,
      generate: async () => {
        throw new LocalLlmBackendError('MODEL_NOT_LOADED', 'not loaded');
      },
      dispose: async () => {},
    };

    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn: () => {
        const pair = createInMemoryLocalLlmPair({ backend: alwaysFailBackend });
        queueMicrotask(() => pair.startService());
        return pair.parentProcess;
      },
      resolveModelPath: () => '/models/2b.gguf',
      listInstalledModels: () => ['qwen3.5-2b'],
    });

    const statuses: LocalLlmRuntimeStatus[] = [];
    supervisor.onRuntimeStatusChange((s) => statuses.push({ ...s }));

    await expect(supervisor.ensureModelLoaded('qwen3.5-2b')).rejects.toMatchObject({
      code: 'MODEL_LOAD_FAILED',
    });

    const current = supervisor.getRuntimeStatus();
    expect(current.state).toBe('error');
    expect(current.degradedToCpu).toBe(true);
    expect(current.errorMessage).toBeTruthy();
    // 广播给前端的错误文案已脱敏为友好中文，不得泄露底层英文错误或路径
    expect(current.errorMessage).not.toContain('llama_model_load');
    expect(current.errorMessage).not.toContain('C:\\Users');
    expect(statuses.at(-1)?.state).toBe('error');

    await supervisor.shutdown();
  });

  it('删空所有已安装模型后 refreshRuntimeStatus 将运行态刷新为 uninstalled 并广播', async () => {
    let installed = true;
    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn: () => {
        const pair = createInMemoryLocalLlmPair({
          mockOptions: { chunkSize: 10, chunkDelayMs: 0, responder: () => 'ok' },
        });
        queueMicrotask(() => pair.startService());
        return pair.parentProcess;
      },
      resolveModelPath: (id) => (installed && id === 'qwen3.5-2b' ? '/models/2b.gguf' : null),
      listInstalledModels: () => (installed ? ['qwen3.5-2b'] : []),
    });

    const statuses: LocalLlmRuntimeStatus[] = [];
    supervisor.onRuntimeStatusChange((s) => statuses.push({ ...s }));

    await supervisor.ensureModelLoaded('qwen3.5-2b');
    expect(supervisor.getRuntimeStatus().state).toBe('ready');

    // 即使只执行 unloadModel 后磁盘删空模型，refreshRuntimeStatus 也必须刷新为 uninstalled 而非滞留 ready
    await supervisor.unloadModel();
    installed = false;
    const refreshed = supervisor.refreshRuntimeStatus();
    expect(refreshed.state).toBe('uninstalled');
    expect(statuses.at(-1)?.state).toBe('uninstalled');

    await supervisor.shutdown();
  });

  it('并发竞态保护：ensureStarted 等待在途 shutdown；shutdown 退出后清理超时定时器；并发 generate 串行排队且支持排队期 AbortSignal 立即出队', async () => {
    vi.useRealTimers();
    const pairs: Array<ReturnType<typeof createInMemoryLocalLlmPair>> = [];
    let forkCount = 0;

    const forkFn = vi.fn(() => {
      forkCount += 1;
      let activeModelId: string | null = null;
      const slowBackend: ILocalLlmBackend = {
        isMock: true,
        getInfo: () => ({ isMock: true, accelerator: 'mock', activeModelId }),
        loadModel: async (input) => {
          await new Promise((r) => setTimeout(r, 15));
          activeModelId = input.modelId;
          return { modelId: input.modelId, accelerator: 'mock', loadTimeMs: 15 };
        },
        unloadModel: async () => {
          const prev = activeModelId;
          activeModelId = null;
          return prev;
        },
        generate: async (input) => {
          await new Promise((r) => setTimeout(r, 25));
          return {
            text: `res:${activeModelId}:${input.userPrompt}`,
            accelerator: 'mock',
            elapsedMs: 25,
            finishReason: 'stop',
          };
        },
        dispose: async () => {
          await new Promise((r) => setTimeout(r, 20));
        },
      };

      const pair = createInMemoryLocalLlmPair({ backend: slowBackend });
      pairs.push(pair);
      queueMicrotask(() => pair.startService());
      return pair.parentProcess;
    });

    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: (id) => `/models/${id}.gguf`,
      listInstalledModels: () => ['qwen3.5-2b', 'qwen3.5-4b'],
      shutdownTimeoutMs: 5_000,
    });

    // 1. 并发发起 3 个 generate（含中间一个在排队期被 AbortSignal 取消 + 跨模型切换），不得触发 BUSY
    const abortMiddle = new AbortController();
    const p1 = supervisor.generate({ modelId: 'qwen3.5-2b', userPrompt: 'first', stream: false });
    const p2 = supervisor.generate({
      modelId: 'qwen3.5-2b',
      userPrompt: 'cancelled-in-queue',
      stream: false,
      signal: abortMiddle.signal,
    });
    const p3 = supervisor.generate({ modelId: 'qwen3.5-4b', userPrompt: 'third', stream: false });

    abortMiddle.abort('user_stopped');
    await expect(p2).rejects.toMatchObject({ code: 'ABORTED' });

    const [r1, r3] = await Promise.all([p1, p3]);
    expect(r1.text).toBe('res:qwen3.5-2b:first');
    expect(r3.text).toBe('res:qwen3.5-4b:third');

    // 2. shutdown 在途时并发调用 ensureStarted，必须等待 shutdown 完成后再重启新子进程
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    const shutdownPromise = supervisor.shutdown();
    const restartPromise = supervisor.ensureStarted();
    await Promise.all([shutdownPromise, restartPromise]);
    expect(forkCount).toBe(2);
    expect(supervisor.isReady()).toBe(true);
    // 验证 shutdown 正常退出时清理了超时定时器
    expect(clearTimeoutSpy).toHaveBeenCalled();

    await supervisor.shutdown();
  });
});
