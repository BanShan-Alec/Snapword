import type { AppModule } from '../runtime/app-module';
import type { ModuleContext } from '../runtime/module-context';
import type {
  BridgeLogger,
  ExtensionBridgeHandlerDeps,
} from '../services/extension-bridge-handler';
import type { ExtensionBridgeHostRegistrationOptions } from '../services/extension-bridge-host.service';
import { ExtensionBridgeHostService } from '../services/extension-bridge-host.service';
import { createExtensionBridgeRuntimeDeps } from '../services/extension-bridge-runtime';
import { ExtensionBridgeServer } from '../services/extension-bridge-server';
import { getLogManager } from './log.module';

export interface ExtensionBridgeModuleOptions {
  pipePath?: string;
  hostRegistration?: ExtensionBridgeHostRegistrationOptions;
  skipHostRegistration?: boolean;
  createHandlerDeps?: () => ExtensionBridgeHandlerDeps;
  appVersion?: string;
}

/**
 * 扩展桥接生命周期模块：
 * 1) 启动时幂等落位 snapword-bridge 并注册 Chrome/Edge Native Messaging 宿主（异常仅记日志）；
 * 2) 启动限定当前用户的 B-13 命名管道服务端；
 * 3) 应用退出时有序停止监听并中止全部连接在途请求。
 */
export class ExtensionBridgeModule implements AppModule {
  private readonly options: ExtensionBridgeModuleOptions;
  private server: ExtensionBridgeServer | null = null;
  private logger: BridgeLogger | null = null;
  private quitHookRegistered = false;
  private readonly loggerScope = 'ExtensionBridge';

  constructor(options: ExtensionBridgeModuleOptions = {}) {
    this.options = options;
  }

  async enable(context: ModuleContext): Promise<void> {
    const scoped = getLogManager().scoped(this.loggerScope);
    const logger: BridgeLogger = scoped;
    this.logger = logger;

    // 1) 宿主落位与自注册：任何异常只记录诊断日志，绝不阻塞桌面端启动
    if (!this.options.skipHostRegistration) {
      try {
        const registrar = new ExtensionBridgeHostService({
          ...this.options.hostRegistration,
          logger: this.options.hostRegistration?.logger ?? logger,
        });
        const result = registrar.ensureRegistered();
        if (result.skipped) {
          logger.info(`[ExtensionBridge] 宿主注册已跳过: ${result.skipReason ?? 'unknown'}`);
        }
      } catch (err) {
        logger.warn('[ExtensionBridge] 宿主注册异常（不阻塞启动）:', err);
      }
    }

    // 2) 命名管道服务端
    let appVersion = this.options.appVersion;
    if (!appVersion) {
      try {
        appVersion = context.app?.getVersion?.();
      } catch {
        appVersion = undefined;
      }
    }

    const createDeps =
      this.options.createHandlerDeps ?? (() => createExtensionBridgeRuntimeDeps({ appVersion }));
    const server = new ExtensionBridgeServer({
      pipePath: this.options.pipePath,
      appVersion,
      logger,
      createHandlerDeps: createDeps,
    });
    this.server = server;

    // 3) 退出钩子：有序停止监听并中止全部连接在途请求
    if (!this.quitHookRegistered && typeof context.app?.on === 'function') {
      this.quitHookRegistered = true;
      context.app.on('before-quit', () => {
        void this.stop();
      });
    }

    try {
      await server.start();
    } catch (err) {
      this.server = null;
      logger.warn('[ExtensionBridge] 命名管道服务端启动失败（不阻塞桌面端启动）:', err);
    }
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    try {
      await server.stop();
    } catch (err) {
      this.logger?.warn('[ExtensionBridge] 停止命名管道服务端失败:', err);
    }
  }

  getServer(): ExtensionBridgeServer | null {
    return this.server;
  }
}

export function createExtensionBridgeModule(
  options: ExtensionBridgeModuleOptions = {},
): ExtensionBridgeModule {
  return new ExtensionBridgeModule(options);
}
