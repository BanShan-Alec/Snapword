import { ALLOWED_EXTERNAL_URLS } from '@app/shared/constants/security';
import { app, nativeTheme } from 'electron';
import log from 'electron-log/main';
import { SILENT_CHECK_DELAY_MS } from './constants/updater';
import type { AppInitConfig } from './env/app-init-config';
import { devServerUrl } from './env/runtime-env';
import { terminateAppOnLastWindowClose } from './modules/auto-terminate.module';
import { createCaptureSupervisorModule } from './modules/capture-supervisor.module';
import { createConfigModule, getAppConfigStore } from './modules/config.module';
import { createCustomProtocolModule } from './modules/custom-protocol.module';
import { createDatabaseModule } from './modules/db.module';
import { createExtensionBridgeModule } from './modules/extension-bridge.module';
import { createIPCModule } from './modules/ipc.module';
import { createLocalLlmSupervisorModule } from './modules/local-llm-supervisor.module';
import { createLogModule } from './modules/log.module';
import { allowInternalOrigins } from './modules/security/block-origins';
import { createContentSecurityPolicyModule } from './modules/security/csp';
import { allowExternalUrls } from './modules/security/external-urls';
import { createSentryModule, initMainSentry } from './modules/sentry.module';
import { disallowMultipleAppInstance } from './modules/single-instance.module';
import { createTrayModule } from './modules/tray.module';
import { createCardWindowModule } from './modules/window/card-window.module';
import { createHomeWindowModule, getHomeWindowModule } from './modules/window/home-window.module';
import { createUpdaterWindowModule } from './modules/window/updater-window.module';
import { createModuleRunner } from './runtime/module-runner';
import { autoLaunchService } from './services/auto-launch.service';
import { updaterService } from './services/updater.service';
import { getTracer } from './telemetry/tracer';

// 主进程最早期初始化 Sentry
initMainSentry();

export async function initApp(initConfig: AppInitConfig) {
  // 浅色单主题锁定（ADR-0010）：启动即钉死原生层为浅色，避免系统暗色主题污染原生控件与标题栏
  nativeTheme.themeSource = 'light';

  // 冷启动仪表盘：span 覆盖「模块装配开始 → 全部同步/异步模块完成」，
  // initMs 属性保留以进程启动为锚的总耗时（performance.now() 原点即进程启动）。
  // 注意 ModuleRunner.init() 是同步调用 enable()，所以 span 必须建在 init 链之前；
  // 入口以 moduleRunner.whenReady() 等待整条装配链落定（不再依赖隐式 thenable）。
  const startupSpan = getTracer().startManualSpan('app.initialization');

  const moduleRunner = createModuleRunner()
    .init(createLogModule())
    .init(createSentryModule())
    .init(createConfigModule())
    .init(createDatabaseModule())
    .init(createIPCModule())
    .init(createExtensionBridgeModule())
    .init(createHomeWindowModule({ initConfig }))
    .init(createUpdaterWindowModule({ initConfig }))
    .init(createCardWindowModule({ initConfig }))
    .init(createTrayModule())
    .init(createCaptureSupervisorModule())
    .init(createLocalLlmSupervisorModule())
    .init(disallowMultipleAppInstance())
    .init(
      createCustomProtocolModule({
        focusHomeWindow: async () => {
          const homeWindow = getHomeWindowModule();
          if (!homeWindow) {
            throw new Error('Home window module is unavailable');
          }
          await homeWindow.restoreOrCreateWindow(true);
        },
        dispatchDeepLinkAction: (action) => {
          const homeWindow = getHomeWindowModule();
          if (!homeWindow) {
            throw new Error('Home window module is unavailable');
          }
          homeWindow.sendDeepLinkAction(action);
        },
      }),
    )
    .init(terminateAppOnLastWindowClose())

    // Security
    .init(createContentSecurityPolicyModule())
    .init(
      allowInternalOrigins(
        new Set(
          devServer
            ? [new URL(devServer).origin]
            : [
                initConfig.windows.home instanceof URL ? initConfig.windows.home.origin : 'file://',
                'null',
              ],
        ),
      ),
    )
    .init(allowExternalUrls(new Set(ALLOWED_EXTERNAL_URLS)));

  await moduleRunner.whenReady();
  // 所有同步/异步模块（含异步窗口创建与注册）均已完成：封板冷启动 span 后进入后台任务
  startupSpan.addEvent('app.modules_ready');
  startupSpan.setAttributes({ initMs: Math.round(performance.now()) });
  startupSpan.end('OK');

  // 开机自启状态静默校验（若配置开启但底层被系统禁用，输出 Warn 日志）
  try {
    const configStore = getAppConfigStore();
    autoLaunchService.checkStartupStatus(configStore.get('autoLaunch'));
  } catch (err) {
    log.warn('[AutoLaunch] Startup status check failed:', err);
  }

  // 应用就绪后若开启自动更新则延迟执行后台静默检查
  try {
    const configStore = getAppConfigStore();
    if (configStore.get('autoCheckUpdate')) {
      setTimeout(() => {
        try {
          updaterService.checkSilently().catch((err) => {
            log.warn('[AutoUpdater] Silent update check failed:', err);
          });
        } catch (err) {
          log.warn('[AutoUpdater] Silent update check invocation failed:', err);
        }
      }, SILENT_CHECK_DELAY_MS);
    }
  } catch (err) {
    log.warn('[AutoUpdater] Failed to schedule silent update check:', err);
  }
}

// 自动引导启动主进程流水线
const devServer = devServerUrl;

initApp({
  windows: {
    home: devServer
      ? new URL('src/entries/home/index.html', devServer)
      : { path: require.resolve('@app/renderer') },
    updater: devServer
      ? new URL('src/entries/updater/index.html', devServer)
      : { path: require.resolve('@app/renderer/updater') },
    card: devServer
      ? new URL('src/entries/card/index.html', devServer)
      : { path: require.resolve('@app/renderer/card') },
  },
  preload: {
    path: require.resolve('@app/preload'),
  },
  // 初始化失败记入 main.log，并以非零状态码退出，杜绝无窗口僵尸进程驻留
}).catch((error) => {
  log.error('[initAppFailed]', error);
  app.exit(1);
});
