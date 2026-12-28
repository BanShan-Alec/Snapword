import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/index.css';
import { Router } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { CloseBehaviorDialog } from '@/components/close-behavior/CloseBehaviorDialog';
import { AppProviders } from '@/components/layout/AppProviders';
import { StartupReadyNotifier } from '@/components/startup/StartupReadyNotifier';
import { initSentry } from '@/lib/sentry';
import { activateStartupLocale } from '@/lib/startup-locale';
import { applyLightTheme } from '@/styles/design-tokens';
import { App } from './App.tsx';

initSentry();
// 生命周期叙事：每次文档加载即落盘（preload 先于页面脚本执行，logger 全局已就绪）
logger.info('Document started', { entry: 'home' });

// 早于 React 挂载 cssVar 作用域类与纸感扩展语义变量（浅色单主题）
applyLightTheme();

async function bootstrap(): Promise<void> {
  // 语言包先于 React 挂载激活：启动壳遮罩期间完成预激活，首帧即为目标语言，不闪 Source-as-Key 中文
  await activateStartupLocale();

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppProviders>
        <Router hook={useHashLocation}>
          <StartupReadyNotifier />
          <CloseBehaviorDialog />
          <App />
        </Router>
      </AppProviders>
    </StrictMode>,
  );
}

void bootstrap();
