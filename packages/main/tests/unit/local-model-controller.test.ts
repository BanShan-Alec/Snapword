import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { LOCAL_LLM_PROVIDER_ID } from '@app/shared/constants/model-presets';
import type { LocalLlmRuntimeStatus } from '@app/shared/types/local-model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (data: unknown) => Promise<unknown> | unknown>());
const broadcastMock = vi.hoisted(() => vi.fn());
const setLocalModelsResolverMock = vi.hoisted(() => vi.fn());
const getConfigMock = vi.hoisted(() =>
  vi.fn(() => ({
    providers: [],
    primaryModel: null as { providerId: string; modelId: string } | null,
    judgeModel: null as { providerId: string; modelId: string } | null,
  })),
);
const getModelAssignmentsSnapshotMock = vi.hoisted(() =>
  vi.fn(() => ({
    primaryModel: null as { providerId: string; modelId: string } | null,
    judgeModel: null as { providerId: string; modelId: string } | null,
  })),
);
const updateModelAssignmentsMock = vi.hoisted(() =>
  vi.fn((input: { primaryModel?: unknown; judgeModel?: unknown }) => ({
    providers: [],
    primaryModel: input.primaryModel ?? null,
    judgeModel: input.judgeModel ?? null,
  })),
);
const setModelResolversMock = vi.hoisted(() => vi.fn());
const getSupervisorSnapshotMock = vi.hoisted(() =>
  vi.fn(() => ({ running: false, activeModelId: null as string | null })),
);
const getRuntimeStatusMock = vi.hoisted(() =>
  vi.fn(
    (): LocalLlmRuntimeStatus => ({
      state: 'stopped',
      activeModelId: null,
      backend: null,
      degradedToCpu: false,
      errorMessage: null,
    }),
  ),
);
const refreshRuntimeStatusMock = vi.hoisted(() => vi.fn(() => getRuntimeStatusMock()));
const releaseRuntimeMock = vi.hoisted(() =>
  vi.fn(async () => ({
    released: true,
    status: {
      state: 'stopped' as const,
      activeModelId: null,
      backend: null,
      degradedToCpu: false,
      errorMessage: null,
    },
  })),
);
const prewarmMock = vi.hoisted(() => vi.fn(async (_modelId?: string) => true));
const logWarnMock = vi.hoisted(() => vi.fn());
const unloadModelMock = vi.hoisted(() => vi.fn(async () => null));
const runtimeStatusListeners = vi.hoisted(() => new Set<(status: LocalLlmRuntimeStatus) => void>());
const dotShownListeners = vi.hoisted(() => new Set<(msg: unknown) => void>());

const progressListeners = vi.hoisted(() => new Set<(event: unknown) => void>());
const downloadServiceMock = vi.hoisted(() => ({
  getCatalogSnapshot: vi.fn(() => ({ models: [], totalInstalledBytes: 0, modelsDir: '/tmp' })),
  listInstalledModelIds: vi.fn(() => ['qwen3.5-2b']),
  resolveInstalledModelPath: vi.fn((id: string) => (id === 'qwen3.5-2b' ? '/tmp/2b.gguf' : null)),
  downloadModel: vi.fn(async (modelId: string) => ({
    modelId,
    filePath: '/tmp/2b.gguf',
    sizeBytes: 100,
    sha256: 'a'.repeat(64),
    source: 'primary' as const,
    resumed: false,
    snapshot: { models: [], totalInstalledBytes: 100, modelsDir: '/tmp' },
  })),
  cancelDownload: vi.fn((modelId: string) => ({ modelId, cancelled: true })),
  deleteModel: vi.fn(async (modelId: string) => ({
    modelId,
    deleted: true,
    snapshot: { models: [], totalInstalledBytes: 0, modelsDir: '/tmp' },
    config: { providers: [], primaryModel: null, judgeModel: null },
  })),
  onProgress: vi.fn((listener: (event: unknown) => void) => {
    progressListeners.add(listener);
    return () => progressListeners.delete(listener);
  }),
}));

vi.mock('../../src/telemetry/ipc-tracer', () => ({
  handleTraced: (
    channel: string,
    optionsOrHandler: unknown,
    maybeHandler?: (data: unknown) => Promise<unknown> | unknown,
  ) => {
    const handler =
      typeof optionsOrHandler === 'function'
        ? (optionsOrHandler as (data: unknown) => Promise<unknown> | unknown)
        : maybeHandler;
    if (handler) {
      handlers.set(channel, handler);
    }
  },
}));

vi.mock('../../src/modules/window/window-registry', () => ({
  broadcast: broadcastMock,
}));

vi.mock('../../src/modules/log.module', () => ({
  getLogManager: () => ({
    scoped: () => ({
      info: vi.fn(),
      warn: logWarnMock,
      error: vi.fn(),
      debug: vi.fn(),
    }),
  }),
}));

vi.mock('../../src/services/config.service', () => ({
  configService: {
    setLocalModelsResolver: setLocalModelsResolverMock,
    getConfig: getConfigMock,
    getModelAssignmentsSnapshot: getModelAssignmentsSnapshotMock,
    updateModelAssignments: updateModelAssignmentsMock,
  },
}));

vi.mock('../../src/services/translation.service', () => ({
  translationService: {
    testConnection: vi.fn(),
    fetchProviderModels: vi.fn(),
  },
}));

vi.mock('../../src/modules/window/card-window.module', () => ({
  getCardWindowModule: () => ({
    reregisterHotkey: vi.fn(),
  }),
}));

vi.mock('../../src/modules/capture-supervisor.module', () => ({
  getCaptureSupervisorModule: () => ({
    on: vi.fn((event: string, listener: (msg: unknown) => void) => {
      if (event === 'dot_shown') {
        dotShownListeners.add(listener);
      }
    }),
  }),
}));

vi.mock('../../src/modules/local-llm-supervisor.module', () => ({
  getLocalLlmSupervisorModule: () => ({
    setModelResolvers: setModelResolversMock,
    getSnapshot: getSupervisorSnapshotMock,
    getRuntimeStatus: getRuntimeStatusMock,
    refreshRuntimeStatus: refreshRuntimeStatusMock,
    releaseRuntime: releaseRuntimeMock,
    prewarm: prewarmMock,
    unloadModel: unloadModelMock,
    onRuntimeStatusChange: vi.fn((listener: (status: LocalLlmRuntimeStatus) => void) => {
      runtimeStatusListeners.add(listener);
      return () => runtimeStatusListeners.delete(listener);
    }),
  }),
}));

vi.mock('../../src/services/local-model-download.service', () => ({
  localModelDownloadService: downloadServiceMock,
}));

import { registerConfigControllers } from '../../src/controllers/config.controller';
import { registerLocalModelControllers } from '../../src/controllers/local-model.controller';

describe('LocalModelController（#108 通道注册、广播与接线）', () => {
  beforeEach(() => {
    handlers.clear();
    broadcastMock.mockClear();
    setLocalModelsResolverMock.mockClear();
    getConfigMock.mockClear();
    setModelResolversMock.mockClear();
    getSupervisorSnapshotMock.mockReset();
    getSupervisorSnapshotMock.mockReturnValue({ running: false, activeModelId: null });
    getRuntimeStatusMock.mockReset();
    getRuntimeStatusMock.mockReturnValue({
      state: 'stopped',
      activeModelId: null,
      backend: null,
      degradedToCpu: false,
      errorMessage: null,
    });
    refreshRuntimeStatusMock.mockClear();
    releaseRuntimeMock.mockClear();
    prewarmMock.mockClear();
    updateModelAssignmentsMock.mockClear();
    getConfigMock.mockReset();
    getConfigMock.mockReturnValue({ providers: [], primaryModel: null, judgeModel: null });
    getModelAssignmentsSnapshotMock.mockReset();
    getModelAssignmentsSnapshotMock.mockReturnValue({ primaryModel: null, judgeModel: null });
    unloadModelMock.mockClear();
    downloadServiceMock.downloadModel.mockClear();
    downloadServiceMock.cancelDownload.mockClear();
    downloadServiceMock.deleteModel.mockClear();
  });

  it('挂载全部通道，接线 ConfigService 与 LocalLlmSupervisorModule 解析器，并转发进度事件', async () => {
    registerLocalModelControllers();

    expect(setLocalModelsResolverMock).toHaveBeenCalledTimes(1);
    const configResolver = setLocalModelsResolverMock.mock.calls[0][0] as () => readonly string[];
    expect(configResolver()).toEqual(['qwen3.5-2b']);

    expect(setModelResolversMock).toHaveBeenCalledTimes(1);
    const supervisorResolvers = setModelResolversMock.mock.calls[0][0] as {
      resolveModelPath: (id: string) => string | null;
      listInstalledModels: () => readonly string[];
    };
    expect(supervisorResolvers.listInstalledModels()).toEqual(['qwen3.5-2b']);
    expect(supervisorResolvers.resolveModelPath('qwen3.5-2b')).toBe('/tmp/2b.gguf');

    expect(handlers.has(IPC_CHANNELS.LOCAL_MODEL_LIST)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.LOCAL_MODEL_DOWNLOAD)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.LOCAL_MODEL_CANCEL)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.LOCAL_MODEL_DELETE)).toBe(true);

    // 进度事件广播
    const sampleEvent = { modelId: 'qwen3.5-2b', phase: 'downloading', percent: 33 };
    for (const listener of progressListeners) {
      listener(sampleEvent);
    }
    expect(broadcastMock).toHaveBeenCalledWith(
      IPC_CHANNELS.LOCAL_MODEL_EVENT_PROGRESS,
      sampleEvent,
    );
  });

  it('下载完成后广播 CONFIG_EVENT_CHANGED；删除已加载模型或删空全部模型时释放子进程并刷新运行态', async () => {
    registerLocalModelControllers();

    await handlers.get(IPC_CHANNELS.LOCAL_MODEL_DOWNLOAD)?.({ modelId: 'qwen3.5-2b' });
    expect(downloadServiceMock.downloadModel).toHaveBeenCalledWith('qwen3.5-2b');
    expect(broadcastMock).toHaveBeenCalledWith(
      IPC_CHANNELS.CONFIG_EVENT_CHANGED,
      getConfigMock.mock.results[0].value,
    );

    // 场景 1：删除当前加载模型 -> 先 releaseRuntime（释放句柄并退出子进程），再删除并刷新状态
    broadcastMock.mockClear();
    releaseRuntimeMock.mockClear();
    refreshRuntimeStatusMock.mockClear();
    getSupervisorSnapshotMock.mockReturnValue({ running: true, activeModelId: 'qwen3.5-2b' });

    await handlers.get(IPC_CHANNELS.LOCAL_MODEL_DELETE)?.({ modelId: 'qwen3.5-2b' });
    expect(releaseRuntimeMock).toHaveBeenCalledTimes(1);
    expect(downloadServiceMock.deleteModel).toHaveBeenCalledWith('qwen3.5-2b');
    expect(refreshRuntimeStatusMock).toHaveBeenCalledTimes(1);
    expect(broadcastMock).toHaveBeenCalledWith(IPC_CHANNELS.CONFIG_EVENT_CHANGED, {
      providers: [],
      primaryModel: null,
      judgeModel: null,
    });

    // 场景 2：删除的虽不是当前 activeModelId，但删后本机已无任何已安装模型且子进程仍存活 -> 同样释放子进程
    releaseRuntimeMock.mockClear();
    refreshRuntimeStatusMock.mockClear();
    getSupervisorSnapshotMock.mockReturnValue({ running: true, activeModelId: null });
    downloadServiceMock.listInstalledModelIds.mockReturnValueOnce([]);

    await handlers.get(IPC_CHANNELS.LOCAL_MODEL_DELETE)?.({ modelId: 'qwen3.5-4b' });
    expect(releaseRuntimeMock).toHaveBeenCalledTimes(1);
    expect(refreshRuntimeStatusMock).toHaveBeenCalledTimes(1);
  });

  it('注册运行时状态查询与立即释放内存通道，并广播运行状态变更事件（#110）', async () => {
    registerLocalModelControllers();

    expect(handlers.has(IPC_CHANNELS.LOCAL_MODEL_GET_RUNTIME_STATUS)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.LOCAL_MODEL_RELEASE_RUNTIME)).toBe(true);

    const status = await handlers.get(IPC_CHANNELS.LOCAL_MODEL_GET_RUNTIME_STATUS)?.(undefined);
    expect(status).toEqual({
      state: 'stopped',
      activeModelId: null,
      backend: null,
      degradedToCpu: false,
      errorMessage: null,
    });

    const releaseRes = await handlers.get(IPC_CHANNELS.LOCAL_MODEL_RELEASE_RUNTIME)?.(undefined);
    expect(releaseRuntimeMock).toHaveBeenCalledTimes(1);
    expect(releaseRes).toMatchObject({ released: true });

    const nextStatus: LocalLlmRuntimeStatus = {
      state: 'ready',
      activeModelId: 'qwen3.5-2b',
      backend: 'vulkan',
      degradedToCpu: false,
      errorMessage: null,
    };
    for (const listener of runtimeStatusListeners) {
      listener(nextStatus);
    }
    expect(broadcastMock).toHaveBeenCalledWith(
      IPC_CHANNELS.LOCAL_MODEL_EVENT_RUNTIME_STATUS,
      nextStatus,
    );
  });

  it('圆点浮现投机预热：使用轻量 getModelAssignmentsSnapshot（不触发 DPAPI 全量解密），仅当端侧指派且 stopped 时触发 prewarm（#110）', async () => {
    registerLocalModelControllers();

    // 1. 非端侧模型时不触发预热
    getModelAssignmentsSnapshotMock.mockReturnValue({
      primaryModel: { providerId: 'prov-openai', modelId: 'gpt-4.1-mini' },
      judgeModel: null,
    });
    for (const listener of dotShownListeners) {
      listener({ type: 'dot_shown', seq: 1 });
    }
    await Promise.resolve();
    expect(prewarmMock).not.toHaveBeenCalled();
    expect(getConfigMock).not.toHaveBeenCalled();

    // 2. 主翻译模型指向 snapword-local 且当前 stopped：异步触发 prewarm
    getModelAssignmentsSnapshotMock.mockReturnValue({
      primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
      judgeModel: null,
    });
    for (const listener of dotShownListeners) {
      listener({ type: 'dot_shown', seq: 2 });
    }
    await Promise.resolve();
    expect(prewarmMock).toHaveBeenCalledTimes(1);
    expect(prewarmMock).toHaveBeenCalledWith('qwen3.5-2b');
    expect(getConfigMock).not.toHaveBeenCalled();

    // 3. 当前已处于 ready 状态时不重复触发投机预热
    prewarmMock.mockClear();
    getRuntimeStatusMock.mockReturnValue({
      state: 'ready',
      activeModelId: 'qwen3.5-2b',
      backend: 'vulkan',
      degradedToCpu: false,
      errorMessage: null,
    });
    for (const listener of dotShownListeners) {
      listener({ type: 'dot_shown', seq: 3 });
    }
    await Promise.resolve();
    expect(prewarmMock).not.toHaveBeenCalled();

    // 4. 主翻译非端侧但语境决策指向 snapword-local 且 stopped 时同样触发预热
    getRuntimeStatusMock.mockReturnValue({
      state: 'stopped',
      activeModelId: null,
      backend: null,
      degradedToCpu: false,
      errorMessage: null,
    });
    getModelAssignmentsSnapshotMock.mockReturnValue({
      primaryModel: { providerId: 'prov-openai', modelId: 'gpt-4.1-mini' },
      judgeModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-4b' },
    });
    for (const listener of dotShownListeners) {
      listener({ type: 'dot_shown', seq: 4 });
    }
    await Promise.resolve();
    expect(prewarmMock).toHaveBeenCalledTimes(1);
    expect(prewarmMock).toHaveBeenCalledWith('qwen3.5-4b');
    expect(getConfigMock).not.toHaveBeenCalled();
  });

  it('设置页将已下载端侧模型设为默认主翻译模型时后台静默触发 prewarm，云端模型不触发（#110）', async () => {
    registerConfigControllers();
    const updateAssignmentsHandler = handlers.get(IPC_CHANNELS.CONFIG_UPDATE_MODEL_ASSIGNMENTS);
    expect(updateAssignmentsHandler).toBeDefined();

    // 设为云端模型不触发端侧预热
    await updateAssignmentsHandler?.({
      primaryModel: { providerId: 'prov-openai', modelId: 'gpt-4.1-mini' },
      judgeModel: null,
    });
    await Promise.resolve();
    expect(prewarmMock).not.toHaveBeenCalled();

    // 设为端侧模型立即在后台静默触发 prewarm 消化首次 Shader 编译
    await updateAssignmentsHandler?.({
      primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
      judgeModel: null,
    });
    await Promise.resolve();
    expect(prewarmMock).toHaveBeenCalledTimes(1);
    expect(prewarmMock).toHaveBeenCalledWith('qwen3.5-2b');
  });

  it('设置页后台预热在 microtask 内同步抛错或异步 reject 时记录告警且不影响配置更新返回', async () => {
    logWarnMock.mockClear();
    registerConfigControllers();
    const updateAssignmentsHandler = handlers.get(IPC_CHANNELS.CONFIG_UPDATE_MODEL_ASSIGNMENTS);
    expect(updateAssignmentsHandler).toBeDefined();

    try {
      prewarmMock.mockImplementationOnce(() => {
        throw new Error('sync prewarm factory error');
      });
      expect(
        updateAssignmentsHandler?.({
          primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
          judgeModel: null,
        }),
      ).toBeDefined();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(logWarnMock).toHaveBeenCalledTimes(1);

      prewarmMock.mockRejectedValueOnce(new Error('async prewarm reject'));
      await updateAssignmentsHandler?.({
        primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
        judgeModel: null,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(logWarnMock).toHaveBeenCalledTimes(2);
    } finally {
      prewarmMock.mockImplementation(async (_modelId?: string) => true);
    }
  });
});
