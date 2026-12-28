import { runInNewContext } from 'node:vm';
import { createModuleRunner } from '@app/main/runtime/module-runner';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {},
}));

describe('ModuleRunner 显式就绪契约', () => {
  it('不再暴露隐式 then 成员，必须通过 whenReady() 等待装配链', async () => {
    const runner = createModuleRunner();

    expect('then' in runner).toBe(false);

    const asyncDone = vi.fn();
    runner.init({
      enable: async () => {
        await Promise.resolve();
        asyncDone();
      },
    });

    await runner.whenReady();
    expect(asyncDone).toHaveBeenCalledTimes(1);
  });

  it('同步与跨 realm thenable 模块都收敛到链尾，whenReady() 等全部落定', async () => {
    const order: string[] = [];
    // 真实跨 realm Promise：来自另一 V8 realm，主 realm 下 instanceof Promise 为 false
    const crossRealmPromise = runInNewContext(
      'new Promise((resolve) => { setTimeout(() => { record(); resolve(); }, 10); })',
      {
        setTimeout,
        record: () => {
          order.push('async');
        },
      },
    ) as Promise<void>;
    expect(crossRealmPromise instanceof Promise).toBe(false);

    const runner = createModuleRunner();
    runner
      .init({
        enable: () => {
          order.push('sync');
        },
      })
      .init({
        enable: () => crossRealmPromise,
      });

    expect(order).toEqual(['sync']);
    await runner.whenReady();
    expect(order).toEqual(['sync', 'async']);
  });

  it('任一异步模块失败时 whenReady() 向上抛错，入口可捕获并退出', async () => {
    const failure = new Error('module enable failed');
    const runner = createModuleRunner();
    const skipped = vi.fn();

    runner
      .init({
        // 延后到下一宏任务拒绝：保证执行链接上 rejection handler 后再失败，模拟真实异步初始化失败
        enable: () =>
          new Promise<void>((_resolve, reject) => {
            setTimeout(() => reject(failure), 5);
          }),
      })
      .init({ enable: skipped });

    // init() 同步调用 enable()（真实时序不变），失败在 whenReady() 收敛向上传播
    expect(skipped).toHaveBeenCalledTimes(1);
    await expect(runner.whenReady()).rejects.toBe(failure);
  });
});
