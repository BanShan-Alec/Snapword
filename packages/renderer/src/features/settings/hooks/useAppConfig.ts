import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { t } from '@lingui/core/macro';
import type { AppConfig, TestConnectionResult, UpdateConfigInput } from '@shared/schemas/config';
import type {
  CreateProviderInput,
  DeleteProviderInput,
  FetchProviderModelsInput,
  ProviderConnectivityTestInput,
  SetProviderApiKeyInput,
  UpdateModelAssignmentsInput,
  UpdateProviderInput,
} from '@shared/schemas/model-providers';
import type { AutoLaunchStatus } from '@shared/types/system';
import { App } from 'antd';
import { useEffect } from 'react';
import { useIpc } from '@/hooks/useIpc';
import { subscribeIpc } from '@/lib/ipc';
import { useAppStore } from '@/stores/useAppStore';

// 私有常量

// 可抽离的逻辑处理函数/组件
export interface UseAppConfigResult {
  appConfig: AppConfig | null;
  error: Error | undefined;
  autoLaunchStatus: AutoLaunchStatus | null;
  isLoading: boolean;
  isTestingConnection: boolean;
  fetchConfig: () => void;
  handleUpdateConfig: (partial: UpdateConfigInput) => Promise<void>;
  handleResetConfig: () => Promise<void>;
  handleTestConnection: (
    input: ProviderConnectivityTestInput,
  ) => Promise<TestConnectionResult | null>;
  handleUpdateAssignments: (input: UpdateModelAssignmentsInput) => Promise<AppConfig>;
  handleCreateProvider: (input: CreateProviderInput) => Promise<AppConfig>;
  handleUpdateProvider: (input: UpdateProviderInput) => Promise<AppConfig>;
  handleDeleteProvider: (input: DeleteProviderInput) => Promise<AppConfig>;
  handleSetProviderApiKey: (input: SetProviderApiKeyInput) => Promise<AppConfig>;
  handleFetchProviderModels: (input: FetchProviderModelsInput) => Promise<string[]>;
}

export function useAppConfig(): UseAppConfigResult {
  const { message } = App.useApp();
  const setLanguage = useAppStore((state) => state.setLanguage);

  // 网络IO（显式挂载触发）—— 拉取偏好配置
  const {
    data: appConfig,
    error: configError,
    loading: isFetching,
    refresh: fetchConfig,
    run: fetchConfigRun,
    mutate: setAppConfig,
  } = useIpc(IPC_CHANNELS.CONFIG_GET, {
    onSuccess: (data) => {
      setLanguage(data.language);
    },
    onError: (err) => {
      const detail = err.message;
      message.error(t`读取偏好设置失败: ${detail}`);
    },
  });

  // 网络IO（显式挂载触发）—— 查询开机自启状态（含平台能力与系统侧拦截标记）
  const { data: autoLaunchStatus, run: fetchAutoLaunchStatusRun } = useIpc(
    IPC_CHANNELS.SYSTEM_GET_AUTO_LAUNCH_STATUS,
  );

  // 显式挂载触发：初次拉取（run 引用稳定，不会自触循环）
  useEffect(() => {
    fetchConfigRun();
    fetchAutoLaunchStatusRun();
  }, [fetchConfigRun, fetchAutoLaunchStatusRun]);

  // 监听主进程广播（如导入备份或切换默认角色后即时刷新配置）：
  // 广播已携带完整 AppConfig，直接回填，不再发一次 IPC_CHANNELS.CONFIG_GET 往返
  useEffect(() => {
    const unbind = subscribeIpc(IPC_CHANNELS.CONFIG_EVENT_CHANGED, (updated) => {
      setAppConfig(updated);
      setLanguage(updated.language);
    });
    return () => {
      unbind();
    };
  }, [setAppConfig, setLanguage]);

  // 网络IO（显式触发）—— 局部更新（写操作由主进程经 CONFIG_EVENT_CHANGED 广播回填）
  const { runAsync: updateConfigAsync, loading: isUpdating } = useIpc(IPC_CHANNELS.CONFIG_UPDATE, {
    onError: (err) => {
      const detail = err.message;
      message.error(t`更新偏好设置失败: ${detail}`);
    },
  });

  // 网络IO（显式触发）—— 恢复默认值（写操作由主进程经 CONFIG_EVENT_CHANGED 广播回填）
  const { runAsync: resetConfigAsync, loading: isResetting } = useIpc(IPC_CHANNELS.CONFIG_RESET, {
    onError: (err) => {
      const detail = err.message;
      message.error(t`恢复默认配置失败: ${detail}`);
    },
  });

  // 网络IO（显式触发）—— 模型连通性测试
  const { runAsync: testConnectionAsync, loading: isTestingConnection } = useIpc(
    IPC_CHANNELS.CONFIG_TEST_CONNECTION,
    {
      onError: (err) => {
        const detail = err.message;
        message.error(t`测试连接失败: ${detail}`);
      },
    },
  );

  // 网络IO（显式触发）—— 模型服务商管理（写操作经 CONFIG_EVENT_CHANGED 广播回写，展示层无需手动刷新）
  const { runAsync: updateAssignmentsAsync } = useIpc(IPC_CHANNELS.CONFIG_UPDATE_MODEL_ASSIGNMENTS);
  const { runAsync: createProviderAsync } = useIpc(IPC_CHANNELS.CONFIG_PROVIDER_CREATE);
  const { runAsync: updateProviderAsync } = useIpc(IPC_CHANNELS.CONFIG_PROVIDER_UPDATE);
  const { runAsync: deleteProviderAsync } = useIpc(IPC_CHANNELS.CONFIG_PROVIDER_DELETE);
  const { runAsync: setProviderApiKeyAsync } = useIpc(IPC_CHANNELS.CONFIG_PROVIDER_SET_API_KEY);
  const { runAsync: fetchProviderModelsAsync } = useIpc(IPC_CHANNELS.CONFIG_FETCH_MODELS);

  // 逻辑处理函数
  const handleUpdateConfig = async (partial: UpdateConfigInput) => {
    try {
      await updateConfigAsync(partial);
      // 主进程在返回前已广播 CONFIG_EVENT_CHANGED（含完整配置），由订阅回调统一回填 appConfig 与 language
      // 开机自启状态是系统侧真值（可能被系统策略拦截），改了就单独回查一次
      if (partial.autoLaunch !== undefined) {
        fetchAutoLaunchStatusRun();
      }
    } catch {
      // 过期响应 CancelledError 与业务异常均已丢弃/提示，此处防止未处理拒绝
    }
  };

  const handleResetConfig = async () => {
    try {
      await resetConfigAsync();
      // 恢复默认值同样由主进程广播 CONFIG_EVENT_CHANGED 统一回填；
      // 复位 autoLaunch 后需回查系统侧真值
      fetchAutoLaunchStatusRun();
    } catch {
      // 同上
    }
  };

  const handleTestConnection = async (
    input: ProviderConnectivityTestInput,
  ): Promise<TestConnectionResult | null> => {
    try {
      return await testConnectionAsync(input);
    } catch {
      return null;
    }
  };

  // 服务商管理：主进程在返回前已广播携带完整 AppConfig 的 CONFIG_EVENT_CHANGED，
  // 订阅回调直接回填缓存；此处将返回值与异常透传给调用方以支撑分步弹窗准确流转
  const handleUpdateAssignments = async (input: UpdateModelAssignmentsInput) => {
    return await updateAssignmentsAsync(input);
  };

  const handleCreateProvider = async (input: CreateProviderInput) => {
    return await createProviderAsync(input);
  };

  const handleUpdateProvider = async (input: UpdateProviderInput) => {
    return await updateProviderAsync(input);
  };

  const handleDeleteProvider = async (input: DeleteProviderInput) => {
    return await deleteProviderAsync(input);
  };

  const handleSetProviderApiKey = async (input: SetProviderApiKeyInput) => {
    return await setProviderApiKeyAsync(input);
  };

  const handleFetchProviderModels = async (input: FetchProviderModelsInput) => {
    return await fetchProviderModelsAsync(input);
  };

  return {
    appConfig: appConfig ?? null,
    error: configError,
    autoLaunchStatus: autoLaunchStatus ?? null,
    isLoading: isFetching || isResetting || isUpdating,
    isTestingConnection,
    fetchConfig,
    handleUpdateConfig,
    handleResetConfig,
    handleTestConnection,
    handleUpdateAssignments,
    handleCreateProvider,
    handleUpdateProvider,
    handleDeleteProvider,
    handleSetProviderApiKey,
    handleFetchProviderModels,
  };
}
