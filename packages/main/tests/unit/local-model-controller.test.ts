import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (data: unknown) => Promise<unknown> | unknown>());
const broadcastMock = vi.hoisted(() => vi.fn());
const setLocalModelsResolverMock = vi.hoisted(() => vi.fn());
const getConfigMock = vi.hoisted(() => vi.fn(() => ({ providers: [], primaryModel: null })));
const setModelResolversMock = vi.hoisted(() => vi.fn());
const getSupervisorSnapshotMock = vi.hoisted(() =>
  vi.fn(() => ({ activeModelId: null as string | null })),
);
const unloadModelMock = vi.hoisted(() => vi.fn(async () => null));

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

vi.mock('../../src/services/config.service', () => ({
  configService: {
    setLocalModelsResolver: setLocalModelsResolverMock,
    getConfig: getConfigMock,
  },
}));

vi.mock('../../src/modules/local-llm-supervisor.module', () => ({
  getLocalLlmSupervisorModule: () => ({
    setModelResolvers: setModelResolversMock,
    getSnapshot: getSupervisorSnapshotMock,
    unloadModel: unloadModelMock,
  }),
}));

vi.mock('../../src/services/local-model-download.service', () => ({
  localModelDownloadService: downloadServiceMock,
}));

import { registerLocalModelControllers } from '../../src/controllers/local-model.controller';

describe('LocalModelController（#108 通道注册、广播与接线）', () => {
  beforeEach(() => {
    handlers.clear();
    broadcastMock.mockClear();
    setLocalModelsResolverMock.mockClear();
    getConfigMock.mockClear();
    setModelResolversMock.mockClear();
    getSupervisorSnapshotMock.mockReset();
    getSupervisorSnapshotMock.mockReturnValue({ activeModelId: null });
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

  it('下载完成后广播 CONFIG_EVENT_CHANGED；删除已加载模型前先卸载再广播配置更新', async () => {
    registerLocalModelControllers();

    await handlers.get(IPC_CHANNELS.LOCAL_MODEL_DOWNLOAD)?.({ modelId: 'qwen3.5-2b' });
    expect(downloadServiceMock.downloadModel).toHaveBeenCalledWith('qwen3.5-2b');
    expect(broadcastMock).toHaveBeenCalledWith(
      IPC_CHANNELS.CONFIG_EVENT_CHANGED,
      getConfigMock.mock.results[0].value,
    );

    broadcastMock.mockClear();
    getSupervisorSnapshotMock.mockReturnValue({ activeModelId: 'qwen3.5-2b' });

    await handlers.get(IPC_CHANNELS.LOCAL_MODEL_DELETE)?.({ modelId: 'qwen3.5-2b' });
    expect(unloadModelMock).toHaveBeenCalledTimes(1);
    expect(downloadServiceMock.deleteModel).toHaveBeenCalledWith('qwen3.5-2b');
    expect(broadcastMock).toHaveBeenCalledWith(IPC_CHANNELS.CONFIG_EVENT_CHANGED, {
      providers: [],
      primaryModel: null,
      judgeModel: null,
    });
  });
});
