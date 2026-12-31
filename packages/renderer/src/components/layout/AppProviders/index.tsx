import { StyleProvider } from '@ant-design/cssinjs';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { resolveLocale } from '@app/shared/constants/preferences';
import { I18nProvider } from '@lingui/react';
import { App as AntdApp, ConfigProvider } from 'antd';
import type React from 'react';
import { useEffect } from 'react';
import { ErrorBoundary } from '@/components/layout/ErrorBoundary';
import { AppLoadingIcon } from '@/components/ui/AppLoadingIcon';
import { useInputModality } from '@/hooks/useInputModality';
import { usePlatform } from '@/hooks/usePlatform';
import { callIpc, subscribeIpc } from '@/lib/ipc';
import { dynamicActivate, getAntdLocale, i18n } from '@/locales/i18n';
import { useAppStore } from '@/stores/useAppStore';
import { getAntdThemeConfig } from '@/styles/antd-theme';
import { applyLightTheme } from '@/styles/design-tokens';

const LIGHT_THEME_CONFIG = getAntdThemeConfig();

export const AppProviders: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const languageMode = useAppStore((state) => state.language);
  // 'system' 在渲染层解析一次：navigator.language 反映 Chromium/OS 语言，无需额外 IPC
  const language = resolveLocale(languageMode, navigator.language);
  const setLanguage = useAppStore((state) => state.setLanguage);

  // 注入平台类名，供 CSS 做平台避让
  usePlatform();

  // 跟踪输入模态：指针聚焦走软环，键盘导航才升级强环
  useInputModality();

  // 幂等挂载浅色单主题 cssVar 作用域类与扩展语义变量
  useEffect(() => {
    applyLightTheme();
  }, []);

  // 国际化语言包按需动态激活
  useEffect(() => {
    dynamicActivate(language);
  }, [language]);

  // 初始配置拉取与跨窗口多语言变更同步
  useEffect(() => {
    // 拉取失败由 callIpc 统一落盘，语言静默回落默认值（启动兜底不打扰，日志是唯一痕迹）
    callIpc(IPC_CHANNELS.CONFIG_GET)
      .then((data) => {
        if (data.language) setLanguage(data.language);
      })
      .catch(() => {});

    const unsubscribe = subscribeIpc(IPC_CHANNELS.CONFIG_EVENT_CHANGED, (config) => {
      if (config.language) setLanguage(config.language);
    });

    return () => {
      unsubscribe();
    };
  }, [setLanguage]);

  return (
    <I18nProvider i18n={i18n}>
      {/*
        layer：把 cssinjs 注入的 antd 样式收进 @layer antd（层名由 cssinjs 默认提供），
        配合 index.css 首行的层序声明，使 Tailwind utilities 可直接覆盖 antd 组件样式。
      */}
      <StyleProvider layer>
        <ConfigProvider
          button={{ loadingIcon: <AppLoadingIcon /> }}
          spin={{ indicator: <AppLoadingIcon /> }}
          select={{ loadingIcon: <AppLoadingIcon /> }}
          theme={LIGHT_THEME_CONFIG}
          locale={getAntdLocale(language)}
        >
          <AntdApp className="h-full w-full flex flex-col">
            <ErrorBoundary>{children}</ErrorBoundary>
          </AntdApp>
        </ConfigProvider>
      </StyleProvider>
    </I18nProvider>
  );
};
