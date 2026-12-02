import { t } from '@lingui/core/macro';
import type {
  AppConfig,
  TestConnectionInput,
  TestConnectionResult,
  UpdateConfigInput,
} from '@shared/schemas/config';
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
  handleTestConnection: (input: TestConnectionInput) => Promise<TestConnectionResult | null>;
}

export function useAppConfig(): UseAppConfigResult {
  const { message } = App.useApp();
  const setThemeMode = useAppStore((state) => state.setThemeMode);
  const setLanguage = useAppStore((state) => state.setLanguage);

  // 网络IO（显式挂载触发）—— 拉取偏好配置
  const {
    data: appConfig,
    loading: isFetching,
    refresh: fetchConfig,
    run: fetchConfigRun,
  } = useIpc('config.get', {
    onSuccess: (data) => {
      setThemeMode(data.theme);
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
      setThemeMode(updated.theme);
      setLanguage(updated.language);
      fetchConfigRun();
    });
    return () => {
      unbind();
    };
  }, [fetchConfigRun, setThemeMode, setLanguage]);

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
      setThemeMode(data.theme);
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

  // 逻辑处理函数
  const refreshAll = async () => {
    await Promise.all([fetchConfig(), fetchAutoLaunchStatus()]);
  };

  const handleUpdateConfig = async (partial: UpdateConfigInput) => {
    try {
      await updateConfigAsync(partial);
      if (partial.theme !== undefined) {
        setThemeMode(partial.theme);
      }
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
    input: TestConnectionInput,
  ): Promise<TestConnectionResult | null> => {
    try {
      return await testConnectionAsync(input);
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
  };
}
