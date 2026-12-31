import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { LOCAL_MODEL_CATALOG } from '@app/shared/constants/local-models';
import {
  LOCAL_LLM_PROTOCOL,
  LOCAL_LLM_PROVIDER_ID,
  LOCAL_LLM_PROVIDER_NAME,
} from '@app/shared/constants/model-presets';
import type { AppConfig } from '@app/shared/schemas/config';
import type { LocalModelProgressEvent } from '@app/shared/schemas/local-model';
import type {
  LocalLlmRuntimeStatus,
  LocalModelCatalogSnapshot,
} from '@app/shared/types/local-model';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

vi.mock('@lingui/react', () => ({
  useLingui: () => ({}),
}));

const capturedButtons = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const capturedPopconfirms = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const capturedProgresses = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const messageSpy = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
}));

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const SpyButton = (props: Record<string, unknown>) => {
    capturedButtons.push({ ...props });
    return createElement('button', { 'data-testid': 'spy-button' }, props.children as ReactNode);
  };
  const SpyPopconfirm = (props: Record<string, unknown>) => {
    capturedPopconfirms.push({ ...props });
    return createElement('div', { 'data-testid': 'spy-popconfirm' }, props.children as ReactNode);
  };
  const SpyProgress = (props: Record<string, unknown>) => {
    capturedProgresses.push({ ...props });
    return createElement('div', {
      'data-testid': 'spy-progress',
      'data-percent': String(props.percent ?? 0),
    });
  };
  return {
    ...actual,
    App: {
      ...actual.App,
      useApp: () => ({
        message: messageSpy,
      }),
    },
    Button: SpyButton,
    Popconfirm: SpyPopconfirm,
    Progress: SpyProgress,
  };
});

import { LocalEngineCard } from '@/features/settings/components/LocalEngineCard';
import { ProviderPoolCard } from '@/features/settings/components/ProviderPoolCard';
import {
  canReleaseLocalRuntime,
  formatDownloadSpeed,
  formatModelBytes,
  formatRuntimeBackendTag,
  isLocalModelAssignedAsDefault,
  resolveModelRowView,
  resolveRuntimeStateMeta,
} from '@/features/settings/lib/local-model-format';
import { callIpc, subscribeIpc } from '@/lib/ipc';

function makeSnapshot(
  overrides: Partial<{
    installedIds: string[];
    downloadingId: string | null;
    verifyingId: string | null;
    partialById: Record<string, number>;
  }> = {},
): LocalModelCatalogSnapshot {
  const installedSet = new Set(overrides.installedIds ?? []);
  const models = LOCAL_MODEL_CATALOG.map((entry) => {
    const isInstalled = installedSet.has(entry.id);
    const isDownloading = overrides.downloadingId === entry.id;
    const isVerifying = overrides.verifyingId === entry.id;
    return {
      id: entry.id,
      displayName: entry.displayName,
      tier: entry.tier,
      quantization: entry.quantization,
      capabilities: entry.capabilities,
      sizeBytes: entry.sizeBytes,
      recommendedHardware: entry.recommendedHardware,
      sha256: entry.sha256,
      fileName: entry.fileName,
      status: isVerifying
        ? ('verifying' as const)
        : isDownloading
          ? ('downloading' as const)
          : isInstalled
            ? ('installed' as const)
            : ('not_installed' as const),
      installedSizeBytes: isInstalled ? entry.sizeBytes : null,
      installedAt: isInstalled ? 1_700_000_000_000 : null,
      partialBytes: overrides.partialById?.[entry.id] ?? 0,
      progress: isDownloading
        ? {
            phase: 'downloading' as const,
            source: 'primary' as const,
            percent: 45.5,
            transferredBytes: Math.round(entry.sizeBytes * 0.455),
            totalBytes: entry.sizeBytes,
            bytesPerSecond: 12.5 * 1024 * 1024,
          }
        : isVerifying
          ? {
              phase: 'verifying' as const,
              source: 'primary' as const,
              percent: 100,
              transferredBytes: entry.sizeBytes,
              totalBytes: entry.sizeBytes,
              bytesPerSecond: 0,
            }
          : null,
    };
  });

  const totalInstalledBytes = models.reduce((sum, item) => sum + (item.installedSizeBytes ?? 0), 0);
  return {
    models,
    totalInstalledBytes,
    modelsDir: 'C:\\Users\\Test\\AppData\\Roaming\\Snapword\\local-models\\models',
  };
}

function makeAppConfig(
  overrides: Partial<Pick<AppConfig, 'primaryModel' | 'judgeModel' | 'providers'>> = {},
): AppConfig {
  return {
    providers: overrides.providers ?? [
      {
        id: LOCAL_LLM_PROVIDER_ID,
        name: LOCAL_LLM_PROVIDER_NAME,
        protocol: LOCAL_LLM_PROTOCOL,
        baseUrl: '',
        models: ['qwen3.5-2b'],
        apiKeyStatus: { configured: false, masked: '', source: 'unset' },
      },
      {
        id: 'prov-openai',
        name: 'OpenAI',
        protocol: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        models: ['gpt-4.1-mini'],
        apiKeyStatus: { configured: true, masked: 'sk-****1234', source: 'saved' },
      },
    ],
    primaryModel: overrides.primaryModel ?? null,
    judgeModel: overrides.judgeModel ?? null,
  } as AppConfig;
}

beforeEach(() => {
  capturedButtons.length = 0;
  capturedPopconfirms.length = 0;
  capturedProgresses.length = 0;
  messageSpy.success.mockClear();
  messageSpy.error.mockClear();
  messageSpy.warning.mockClear();
  messageSpy.info.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('设置页「Snapword 端侧引擎」管理卡片（#108）', () => {
  it('字节与下载速率格式化纯函数口径准确', () => {
    expect(formatModelBytes(0)).toBe('0 B');
    expect(formatModelBytes(512 * 1024)).toBe('512.0 KB');
    expect(formatModelBytes(128 * 1024 * 1024)).toBe('128.0 MB');
    expect(formatModelBytes(1_270_808_032)).toBe('1.18 GB');
    expect(formatDownloadSpeed(0)).toBe('0 KB/s');
    expect(formatDownloadSpeed(512 * 1024)).toBe('512.0 KB/s');
    expect(formatDownloadSpeed(12.5 * 1024 * 1024)).toBe('12.50 MB/s');

    const assignedConfig = makeAppConfig({
      primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
      judgeModel: null,
    });
    expect(isLocalModelAssignedAsDefault(assignedConfig, 'qwen3.5-2b')).toBe(true);
    expect(isLocalModelAssignedAsDefault(assignedConfig, 'qwen3.5-4b')).toBe(false);
  });

  it('未安装态展示两档模型信息、硬件建议、预计体积与一键下载动作', () => {
    const onDownload = vi.fn();
    const html = renderToStaticMarkup(
      createElement(LocalEngineCard, {
        appConfig: makeAppConfig(),
        snapshot: makeSnapshot(),
        progressById: {},
        errorById: {},
        deletingModelId: null,
        cancellingModelId: null,
        onDownload,
        onCancel: vi.fn(),
        onDelete: vi.fn(),
        onUpdateAssignments: vi.fn(),
      }),
    );

    expect(html).toContain('Snapword 端侧引擎');
    expect(html).toContain('Qwen3.5-2B');
    expect(html).toContain('Qwen3.5-4B');
    expect(html).toContain('Q4_K_M');
    expect(html).toContain('尚未下载模型');
    expect(html).toContain('极速轻量');
    expect(html).toContain('均衡高质');

    const dl2b = capturedButtons.find((btn) => btn['data-download-local-model'] === 'qwen3.5-2b');
    expect(dl2b).toBeDefined();
    (dl2b?.onClick as () => void)?.();
    expect(onDownload).toHaveBeenCalledWith('qwen3.5-2b');
  });

  it('下载中态渲染实时进度条（百分比 / 速率 / 源标签）与取消下载动作，错误态展示清晰报错', () => {
    const onCancel = vi.fn();
    const liveProgress: LocalModelProgressEvent = {
      modelId: 'qwen3.5-2b',
      phase: 'downloading',
      source: 'fallback',
      percent: 62.5,
      transferredBytes: 800 * 1024 * 1024,
      totalBytes: 1280 * 1024 * 1024,
      bytesPerSecond: 15.25 * 1024 * 1024,
    };

    const view = resolveModelRowView(makeSnapshot().models[0], liveProgress);
    expect(view.status).toBe('downloading');
    expect(view.progress?.percent).toBe(62.5);

    const html = renderToStaticMarkup(
      createElement(LocalEngineCard, {
        appConfig: makeAppConfig(),
        snapshot: makeSnapshot(),
        progressById: { 'qwen3.5-2b': liveProgress },
        errorById: { 'qwen3.5-4b': '磁盘空间不足：需至少 3.06 GB 可用空间' },
        deletingModelId: null,
        cancellingModelId: null,
        onDownload: vi.fn(),
        onCancel,
        onDelete: vi.fn(),
        onUpdateAssignments: vi.fn(),
      }),
    );

    expect(html).toContain('62.5%');
    expect(html).toContain('15.25 MB/s');
    expect(html).toContain('备用源');
    expect(html).toContain('磁盘空间不足：需至少 3.06 GB 可用空间');
    expect(capturedProgresses).toHaveLength(1);
    expect(capturedProgresses[0].percent).toBe(62.5);

    const cancelBtn = capturedButtons.find(
      (btn) => btn['data-cancel-local-model'] === 'qwen3.5-2b',
    );
    expect(cancelBtn).toBeDefined();
    (cancelBtn?.onClick as () => void)?.();
    expect(onCancel).toHaveBeenCalledWith('qwen3.5-2b');
  });

  it('已安装态展示磁盘占用、删除二次确认与「设为默认主翻译模型」（同步跟随语境决策）', async () => {
    const onDelete = vi.fn();
    const onUpdateAssignments = vi.fn().mockResolvedValue(
      makeAppConfig({
        primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
        judgeModel: null,
      }),
    );

    const html = renderToStaticMarkup(
      createElement(LocalEngineCard, {
        appConfig: makeAppConfig(),
        snapshot: makeSnapshot({ installedIds: ['qwen3.5-2b'] }),
        progressById: {},
        errorById: {},
        deletingModelId: null,
        cancellingModelId: null,
        onDownload: vi.fn(),
        onCancel: vi.fn(),
        onDelete,
        onUpdateAssignments,
      }),
    );

    expect(html).toContain('已安装');
    expect(html).toContain('已占用');
    expect(html).toContain('设为默认主翻译模型');

    const setDefaultBtn = capturedButtons.find(
      (btn) => btn['data-set-default-local-model'] === 'qwen3.5-2b',
    );
    expect(setDefaultBtn).toBeDefined();
    (setDefaultBtn?.onClick as () => void)?.();
    await vi.waitFor(() => {
      expect(onUpdateAssignments).toHaveBeenCalledWith({
        primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
        judgeModel: null,
      });
    });

    const deletePopconfirm = capturedPopconfirms.find((pc) =>
      String(pc.title).includes('Qwen3.5-2B'),
    );
    expect(deletePopconfirm).toBeDefined();
    (deletePopconfirm?.onConfirm as () => void)?.();
    expect(onDelete).toHaveBeenCalledWith('qwen3.5-2b');
  });

  it('window.api 扁平通道键 Mock 接缝完整支撑列表拉取、下载、进度推送、取消与删除错误流转', async () => {
    const listeners = new Set<(event: LocalModelProgressEvent) => void>();
    const snapshot = makeSnapshot({ installedIds: ['qwen3.5-2b'] });

    vi.stubGlobal('window', {
      __APP_ENV__: { mode: 'test' },
      api: {
        [IPC_CHANNELS.LOCAL_MODEL_LIST]: vi.fn(async () => ({
          success: true as const,
          data: snapshot,
        })),
        [IPC_CHANNELS.LOCAL_MODEL_DOWNLOAD]: vi.fn(async () => ({
          success: false as const,
          error: '磁盘空间不足',
          code: ErrorCode.LOCAL_MODEL_INSUFFICIENT_DISK_SPACE,
        })),
        [IPC_CHANNELS.LOCAL_MODEL_CANCEL]: vi.fn(async ({ modelId }: { modelId: string }) => ({
          success: true as const,
          data: { modelId, cancelled: true },
        })),
        [IPC_CHANNELS.LOCAL_MODEL_DELETE]: vi.fn(async ({ modelId }: { modelId: string }) => ({
          success: true as const,
          data: {
            modelId,
            deleted: true,
            snapshot: makeSnapshot(),
            config: makeAppConfig({ primaryModel: null, judgeModel: null }),
          },
        })),
        [IPC_CHANNELS.LOCAL_MODEL_EVENT_PROGRESS]: (
          cb: (event: LocalModelProgressEvent) => void,
        ) => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        },
      },
    });
    vi.stubGlobal('logger', {
      error: vi.fn(),
      warn: vi.fn(),
      withTrace: vi.fn(() => ({ error: vi.fn() })),
    });

    const loaded = await callIpc(IPC_CHANNELS.LOCAL_MODEL_LIST);
    expect(loaded.models).toHaveLength(2);

    const received: LocalModelProgressEvent[] = [];
    const unsub = subscribeIpc(IPC_CHANNELS.LOCAL_MODEL_EVENT_PROGRESS, (e) => received.push(e));
    for (const cb of listeners) {
      cb({
        modelId: 'qwen3.5-2b',
        phase: 'downloading',
        source: 'primary',
        percent: 50,
        transferredBytes: 100,
        totalBytes: 200,
        bytesPerSecond: 50,
      });
    }
    expect(received).toHaveLength(1);
    unsub();
    expect(listeners.size).toBe(0);

    await expect(
      callIpc(IPC_CHANNELS.LOCAL_MODEL_DOWNLOAD, { modelId: 'qwen3.5-4b' }),
    ).rejects.toMatchObject({
      code: ErrorCode.LOCAL_MODEL_INSUFFICIENT_DISK_SPACE,
    });
    await expect(
      callIpc(IPC_CHANNELS.LOCAL_MODEL_CANCEL, { modelId: 'qwen3.5-2b' }),
    ).resolves.toEqual({
      modelId: 'qwen3.5-2b',
      cancelled: true,
    });
    const deleted = await callIpc(IPC_CHANNELS.LOCAL_MODEL_DELETE, { modelId: 'qwen3.5-2b' });
    expect(deleted.deleted).toBe(true);
  });

  it('服务商池不给内置 snapword-local 展示编辑（配置）或删除入口，并正确标记内置免密钥', () => {
    const onOpenEditProvider = vi.fn();
    const onTestProvider = vi.fn();
    const html = renderToStaticMarkup(
      createElement(ProviderPoolCard, {
        appConfig: makeAppConfig(),
        testingProviderId: null,
        testResults: {},
        onOpenCreateModal: vi.fn(),
        onOpenEditProvider,
        onTestProvider,
      }),
    );

    expect(html).toContain('Snapword 端侧引擎');
    expect(html).toContain('内置端侧 · 免密钥');
    expect(html).toContain('系统内置');
    // 内置端侧引擎无编辑（配置）入口，防止暴露 Base URL / API Key / 删除操作
    expect(
      capturedButtons.find((btn) => btn['data-edit-provider'] === LOCAL_LLM_PROVIDER_ID),
    ).toBeUndefined();
    // 保留测试连接入口，普通云端服务商仍保留配置入口
    expect(
      capturedButtons.find((btn) => btn['data-test-provider'] === LOCAL_LLM_PROVIDER_ID),
    ).toBeDefined();
    expect(
      capturedButtons.find((btn) => btn['data-edit-provider'] === 'prov-openai'),
    ).toBeDefined();
  });

  it('LocalEngineCard 遵守 DESIGN.md 样式门禁：无 hex、无 text-[Npx]、无 --ant-*、无 border-primary', () => {
    const src = readFileSync(
      fileURLToPath(
        new URL(
          '../../src/features/settings/components/LocalEngineCard/index.tsx',
          import.meta.url,
        ),
      ),
      'utf8',
    );
    expect(src).toContain('PaperCard');
    expect(src).toContain('HairlineRow');
    expect(src).toContain('no-drag');
    expect(src).not.toMatch(/text-\[[^\]\n]*\d+(?:\.\d+)?px[^\]\n]*\]/);
    expect(src).not.toContain('--ant-');
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(src).not.toContain('border-primary');
  });

  it('实时运行态、加速后端标签、GPU 降级提示与「立即释放内存」按钮交互（#110）', async () => {
    expect(canReleaseLocalRuntime(null)).toBe(false);
    expect(
      canReleaseLocalRuntime({
        state: 'stopped',
        activeModelId: null,
        backend: null,
        degradedToCpu: false,
        errorMessage: null,
      }),
    ).toBe(false);
    expect(
      canReleaseLocalRuntime({
        state: 'starting',
        activeModelId: null,
        backend: null,
        degradedToCpu: false,
        errorMessage: null,
      }),
    ).toBe(true);
    expect(
      canReleaseLocalRuntime({
        state: 'switching',
        activeModelId: 'qwen3.5-2b',
        backend: 'vulkan',
        degradedToCpu: false,
        errorMessage: null,
      }),
    ).toBe(true);
    expect(
      canReleaseLocalRuntime({
        state: 'ready',
        activeModelId: 'qwen3.5-2b',
        backend: 'vulkan',
        degradedToCpu: false,
        errorMessage: null,
      }),
    ).toBe(true);
    expect(formatRuntimeBackendTag('vulkan')).toBe('Vulkan GPU');
    expect(formatRuntimeBackendTag('metal')).toBe('Metal GPU');
    expect(formatRuntimeBackendTag('cpu')).toBe('CPU');
    expect(formatRuntimeBackendTag(null)).toBeNull();
    expect(resolveRuntimeStateMeta(null, 0).state).toBe('uninstalled');
    expect(resolveRuntimeStateMeta(null, 1).state).toBe('stopped');

    // 1. 运行中 + Vulkan GPU：展示「运行中」「Vulkan GPU」与可用的「立即释放内存」按钮
    const onReleaseRuntime = vi.fn().mockResolvedValue(undefined);
    const readyStatus: LocalLlmRuntimeStatus = {
      state: 'ready',
      activeModelId: 'qwen3.5-2b',
      backend: 'vulkan',
      degradedToCpu: false,
      errorMessage: null,
    };
    const readyHtml = renderToStaticMarkup(
      createElement(LocalEngineCard, {
        appConfig: makeAppConfig(),
        snapshot: makeSnapshot({ installedIds: ['qwen3.5-2b'] }),
        progressById: {},
        errorById: {},
        deletingModelId: null,
        cancellingModelId: null,
        runtimeStatus: readyStatus,
        isReleasingRuntime: false,
        onReleaseRuntime,
        onDownload: vi.fn(),
        onCancel: vi.fn(),
        onDelete: vi.fn(),
        onUpdateAssignments: vi.fn(),
      }),
    );

    expect(readyHtml).toContain('运行中');
    expect(readyHtml).toContain('Vulkan GPU');
    expect(readyHtml).toContain('立即释放内存');

    const releaseBtn = capturedButtons.find(
      (btn) => btn['data-testid'] === 'release-local-runtime-btn',
    );
    expect(releaseBtn).toBeDefined();
    expect(releaseBtn?.disabled).toBe(false);
    (releaseBtn?.onClick as () => void)?.();
    expect(onReleaseRuntime).toHaveBeenCalledTimes(1);

    // 2. 已休眠 + GPU 降级记忆：展示「已休眠」与 GPU 降级提示，「立即释放内存」按钮禁用
    capturedButtons.length = 0;
    const stoppedDegradedHtml = renderToStaticMarkup(
      createElement(LocalEngineCard, {
        appConfig: makeAppConfig(),
        snapshot: makeSnapshot({ installedIds: ['qwen3.5-2b'] }),
        progressById: {},
        errorById: {},
        deletingModelId: null,
        cancellingModelId: null,
        runtimeStatus: {
          state: 'stopped',
          activeModelId: null,
          backend: null,
          degradedToCpu: true,
          errorMessage: null,
        },
        isReleasingRuntime: false,
        onReleaseRuntime,
        onDownload: vi.fn(),
        onCancel: vi.fn(),
        onDelete: vi.fn(),
        onUpdateAssignments: vi.fn(),
      }),
    );
    expect(stoppedDegradedHtml).toContain('已休眠');
    expect(stoppedDegradedHtml).toContain('已自动降级');
    const disabledReleaseBtn = capturedButtons.find(
      (btn) => btn['data-testid'] === 'release-local-runtime-btn',
    );
    expect(disabledReleaseBtn?.disabled).toBe(true);

    // 3. 唤醒中 / 切换中 / 异常态均可正确展示
    const startingHtml = renderToStaticMarkup(
      createElement(LocalEngineCard, {
        appConfig: makeAppConfig(),
        snapshot: makeSnapshot({ installedIds: ['qwen3.5-2b'] }),
        progressById: {},
        errorById: {},
        deletingModelId: null,
        cancellingModelId: null,
        runtimeStatus: {
          state: 'starting',
          activeModelId: null,
          backend: null,
          degradedToCpu: false,
          errorMessage: null,
        },
        onReleaseRuntime,
        onDownload: vi.fn(),
        onCancel: vi.fn(),
        onDelete: vi.fn(),
        onUpdateAssignments: vi.fn(),
      }),
    );
    expect(startingHtml).toContain('唤醒中');

    const switchingHtml = renderToStaticMarkup(
      createElement(LocalEngineCard, {
        appConfig: makeAppConfig(),
        snapshot: makeSnapshot({ installedIds: ['qwen3.5-2b', 'qwen3.5-4b'] }),
        progressById: {},
        errorById: {},
        deletingModelId: null,
        cancellingModelId: null,
        runtimeStatus: {
          state: 'switching',
          activeModelId: 'qwen3.5-2b',
          backend: 'metal',
          degradedToCpu: false,
          errorMessage: null,
        },
        onReleaseRuntime,
        onDownload: vi.fn(),
        onCancel: vi.fn(),
        onDelete: vi.fn(),
        onUpdateAssignments: vi.fn(),
      }),
    );
    expect(switchingHtml).toContain('切换中');
    expect(switchingHtml).toContain('Metal GPU');

    capturedButtons.length = 0;
    onReleaseRuntime.mockClear();
    const errorHtml = renderToStaticMarkup(
      createElement(LocalEngineCard, {
        appConfig: makeAppConfig(),
        snapshot: makeSnapshot({ installedIds: ['qwen3.5-2b'] }),
        progressById: {},
        errorById: {},
        deletingModelId: null,
        cancellingModelId: null,
        runtimeStatus: {
          state: 'error',
          activeModelId: null,
          backend: null,
          degradedToCpu: true,
          errorMessage: '端侧推理子进程多次异常退出',
        },
        onReleaseRuntime,
        onDownload: vi.fn(),
        onCancel: vi.fn(),
        onDelete: vi.fn(),
        onUpdateAssignments: vi.fn(),
      }),
    );
    expect(errorHtml).toContain('异常');
    expect(errorHtml).toContain('端侧推理子进程多次异常退出');
    expect(
      canReleaseLocalRuntime({
        state: 'error',
        activeModelId: null,
        backend: null,
        degradedToCpu: true,
        errorMessage: '端侧推理子进程多次异常退出',
      }),
    ).toBe(true);
    const errorReleaseBtn = capturedButtons.find(
      (btn) => btn['data-testid'] === 'release-local-runtime-btn',
    );
    expect(errorReleaseBtn).toBeDefined();
    expect(errorReleaseBtn?.disabled).toBe(false);
    (errorReleaseBtn?.onClick as () => void)?.();
    expect(onReleaseRuntime).toHaveBeenCalledTimes(1);
  });

  it('useLocalModels 补齐错误态呈现 logger.warn 且在 SettingsGroupRegistry 内与服务商池重渲染隔离', () => {
    const hookSrc = readFileSync(
      fileURLToPath(
        new URL('../../src/features/settings/hooks/useLocalModels.ts', import.meta.url),
      ),
      'utf8',
    );
    const registrySrc = readFileSync(
      fileURLToPath(
        new URL(
          '../../src/features/settings/components/SettingsGroupRegistry/index.tsx',
          import.meta.url,
        ),
      ),
      'utf8',
    );
    const modelConfigCardSrc = readFileSync(
      fileURLToPath(
        new URL(
          '../../src/features/settings/components/ModelConfigCard/index.tsx',
          import.meta.url,
        ),
      ),
      'utf8',
    );

    // 1. 遵循 logging-specification §5：运行态错误与下载错误事件均记英文 logger.warn
    expect(hookSrc).toContain("logger.warn('[local-model] Download error event received'");
    expect(hookSrc).toContain("logger.warn('[local-model] Runtime error state presented'");

    // 2. 120ms 进度刷新重渲染隔离：useLocalModels 仅在 LocalEngineSection 内部调用，不留在 ModelsGroup 上层
    expect(registrySrc).toContain('function LocalEngineSection');
    const modelsGroupBlock = registrySrc.slice(
      registrySrc.indexOf('function ModelsGroup'),
      registrySrc.indexOf('function PersonasGroup'),
    );
    expect(modelsGroupBlock).not.toContain('useLocalModels(');
    expect(modelsGroupBlock).toContain('LocalEngineSection');
    expect(modelConfigCardSrc).not.toContain('useLocalModels');
  });

  it('首屏 snapshot 为 null 且无错误时展示静态 Skeleton，首拉失败时渲染明确错误态', () => {
    const skeletonHtml = renderToStaticMarkup(
      createElement(LocalEngineCard, {
        appConfig: makeAppConfig(),
        snapshot: null,
        progressById: {},
        errorById: {},
        deletingModelId: null,
        cancellingModelId: null,
        onDownload: vi.fn(),
        onCancel: vi.fn(),
        onDelete: vi.fn(),
        onUpdateAssignments: vi.fn(),
      }),
    );
    expect(skeletonHtml).toContain('ant-skeleton');
    expect(skeletonHtml).not.toContain('读取端侧模型目录失败');

    const errorHtml = renderToStaticMarkup(
      createElement(LocalEngineCard, {
        appConfig: makeAppConfig(),
        snapshot: null,
        error: new Error('catalog ipc timeout'),
        progressById: {},
        errorById: {},
        deletingModelId: null,
        cancellingModelId: null,
        onDownload: vi.fn(),
        onCancel: vi.fn(),
        onDelete: vi.fn(),
        onUpdateAssignments: vi.fn(),
      }),
    );
    expect(errorHtml).toContain('读取端侧模型目录失败');
    expect(errorHtml).toContain('catalog ipc timeout');
    expect(errorHtml).not.toContain('ant-skeleton');
  });
});
