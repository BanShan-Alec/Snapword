import { app } from 'electron';
import type { AppModule } from './app-module';
import type { ModuleContext } from './module-context';

class ModuleRunner {
  private promise: Promise<void> = Promise.resolve();

  init(module: AppModule): this {
    const p = module.enable(this.createModuleContext());
    // enable() 返回 void 或 Promise：一律接到链尾收敛，不用 instanceof 判断，
    // 以免漏掉跨 realm Promise 与第三方 thenable。
    this.promise = this.promise.then(() => p);
    return this;
  }

  /** 等待整条模块装配链落定。入口显式调用，替代 `await moduleRunner` 的隐式 thenable。 */
  whenReady(): Promise<void> {
    return this.promise;
  }

  private createModuleContext(): ModuleContext {
    return {
      app,
    };
  }
}

export function createModuleRunner() {
  return new ModuleRunner();
}
