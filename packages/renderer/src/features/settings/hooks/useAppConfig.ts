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
  autoLaunchStatus: AutoLaunchStatus | null;
  isLoading: boolean;
  isTestingConnection: boolean;
  fetchConfig: () => void;
  handleUpdateConfig: (partial: UpdateConfigInput) => Promise<void>;
  handleResetConfig: () => Promise<void>;
  handleTestConnection: (
    input: ProviderConnectivityTestInput,
  ) => Promise<TestConnectionResult | null>;
  handleUpdateAssignments: (input: UpdateModelAssignmentsInput) => Promise<void>;
  handleCreateProvider: (input: CreateProviderInput) => Promise<void>;
  handleUpdateProvider: (input: UpdateProviderInput) => Promise<void>;
  handleDeleteProvider: (input: DeleteProviderInput) => Promise<void>;
  handleSetProviderApiKey: (input: SetProviderApiKeyInput) => Promise<void>;
  handleFetchProviderModels: (input: FetchProviderModelsInput) => Promise<string[] | null>;
}

export function useAppConfig(): UseAppConfigResult {
  const { message } = App.useApp();
  const setLanguage = useAppStore((state) => state.setLanguage);

  // 网络IO（显式挂载触发）—— 拉取偏好配置
  const {
    data: appConfig,
    loading: isFetching,
    refresh: fetchConfig,
    run: fetchConfigRun,
  } = useIpc('config.get', {
    onSuccess: (data) => {
      setLanguage(data.language);
    },
    onError: (err) => {
      const detail = err.message;
      message.error(t`读取偏好设置失败: ${detail}`);
    },
  });

  // 网络IO（显式挂载触发）—— 查询开机自启状态（含平台能力与系统侧拦截标记）
  const {
    data: autoLaunchStatus,
    refresh: fetchAutoLaunchStatus,
    run: fetchAutoLaunchStatusRun,
  } = useIpc('system.getAutoLaunchStatus');

  // 显式挂载触发：初次拉取（run 引用稳定，不会自触循环）
  useEffect(() => {
    fetchConfigRun();
    fetchAutoLaunchStatusRun();
  }, [fetchConfigRun, fetchAutoLaunchStatusRun]);

  // 监听主进程广播（如导入备份或切换默认角色后即时刷新配置）
  useEffect(() => {
    const unbind = subscribeIpc('config.onChanged', (updated) => {
      setLanguage(updated.language);
      fetchConfigRun();
    });
    return () => {
      unbind();
    };
  }, [fetchConfigRun, setLanguage]);

  // 网络IO（显式触发）—— 局部更新后回填
  const { runAsync: updateConfigAsync, loading: isUpdating } = useIpc('config.update', {
    onError: (err) => {
      const detail = err.message;
      message.error(t`更新偏好设置失败: ${detail}`);
    },
  });

  // 网络IO（显式触发）—— 恢复默认值后回填
  const { runAsync: resetConfigAsync, loading: isResetting } = useIpc('config.reset', {
    onSuccess: (data) => {
      setLanguage(data.language);
    },
    onError: (err) => {
      const detail = err.message;
      message.error(t`恢复默认配置失败: ${detail}`);
    },
  });

  // 网络IO（显式触发）—— 模型连通性测试
  const { runAsync: testConnectionAsync, loading: isTestingConnection } = useIpc(
    'config.testConnection',
    {
      onError: (err) => {
        const detail = err.message;
        message.error(t`测试连接失败: ${detail}`);
      },
    },
  );

  // 网络IO（显式触发）—— 模型服务商管理（写操作经 CONFIG_EVENT_CHANGED 广播回写，展示层无需手动刷新）
  const { runAsync: updateAssignmentsAsync } = useIpc('modelProvider.updateModelAssignments');
  const { runAsync: createProviderAsync } = useIpc('modelProvider.create');
  const { runAsync: updateProviderAsync } = useIpc('modelProvider.update');
  const { runAsync: deleteProviderAsync } = useIpc('modelProvider.delete');
  const { runAsync: setProviderApiKeyAsync } = useIpc('modelProvider.setApiKey');
  const { runAsync: fetchProviderModelsAsync } = useIpc('modelProvider.fetchModels');

  // 逻辑处理函数
  const refreshAll = async () => {
    await Promise.all([fetchConfig(), fetchAutoLaunchStatus()]);
  };

  const handleUpdateConfig = async (partial: UpdateConfigInput) => {
    try {
      await updateConfigAsync(partial);
      if (partial.language !== undefined) {
        setLanguage(partial.language);
      }
      await refreshAll();
    } catch {
      // 过期响应 CancelledError 与业务异常均已丢弃/提示，此处防止未处理拒绝
    }
  };

  const handleResetConfig = async () => {
    try {
      await resetConfigAsync();
      await refreshAll();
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

  // 服务商管理：写操作均回填配置缓存（CONFIG_EVENT_CHANGED 广播已触发 refreshAll）
  const handleUpdateAssignments = async (input: UpdateModelAssignmentsInput) => {
    try {
      await updateAssignmentsAsync(input);
      await refreshAll();
    } catch {
      // 过期响应 CancelledError 与业务异常均已丢弃/提示，此处防止未处理拒绝
    }
  };

  const handleCreateProvider = async (input: CreateProviderInput) => {
    try {
      await createProviderAsync(input);
      await refreshAll();
    } catch {
      // 同上
    }
  };

  const handleUpdateProvider = async (input: UpdateProviderInput) => {
    try {
      await updateProviderAsync(input);
      await refreshAll();
    } catch {
      // 同上
    }
  };

  const handleDeleteProvider = async (input: DeleteProviderInput) => {
    try {
      await deleteProviderAsync(input);
      await refreshAll();
    } catch {
      // 同上
    }
  };

  const handleSetProviderApiKey = async (input: SetProviderApiKeyInput) => {
    try {
      await setProviderApiKeyAsync(input);
      await refreshAll();
    } catch {
      // 同上
    }
  };

  const handleFetchProviderModels = async (input: FetchProviderModelsInput) => {
    try {
      return await fetchProviderModelsAsync(input);
    } catch {
      return null;
    }
  };

  return {
    appConfig: appConfig ?? null,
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
