import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/index.css';
import { AppProviders } from '@/components/layout/AppProviders';
import { UpdaterFeature } from '@/features/updater';
import { initSentry } from '@/lib/sentry';
import { activateStartupLocaleSync } from '@/lib/startup-locale';
import { PRELOADED_MESSAGES } from '@/locales/preloaded-messages';
import { applyLightTheme } from '@/styles/design-tokens';

initSentry();
// 生命周期叙事：每次文档加载即落盘（preload 先于页面脚本执行，logger 全局已就绪）
logger.info('Document started', { entry: 'updater' });

// 首帧语言同步激活（语言包静态内联在本入口）：挂载即渲染目标语言，窗口显示首帧不闪中文、不露空白帧
activateStartupLocaleSync(PRELOADED_MESSAGES);

// 早于 React 挂载 cssVar 作用域类与纸感扩展语义变量（浅色单主题）
applyLightTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProviders>
      <UpdaterFeature />
    </AppProviders>
  </StrictMode>,
);
