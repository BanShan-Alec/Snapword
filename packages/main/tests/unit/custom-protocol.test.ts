import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CUSTOM_PROTOCOL_SCHEME } from '@app/shared/constants/custom-protocol';
import { MAX_TRANSLATABLE_CHARS } from '@app/shared/constants/preferences';
import { SETTINGS_SECTION_IDS } from '@app/shared/constants/settings';
import type { DeepLinkAction } from '@app/shared/schemas/deep-link';
import { describe, expect, it, vi } from 'vitest';
import type { IScopedLogger } from '../../src/modules/log.module';
import type { ModuleContext } from '../../src/runtime/module-context';

vi.mock('../../src/modules/log.module', () => ({
  getLogManager: () => ({
    scoped: () => ({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    }),
  }),
}));

const { REGISTER_DEV_PROTOCOL_ENV, createCustomProtocolModule, hasCustomProtocolArg } =
  await import('../../src/modules/custom-protocol.module');

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeLogger() {
  const calls: Array<{ level: keyof IScopedLogger; message: string; args: unknown[] }> = [];
  const make = (level: keyof IScopedLogger) =>
    vi.fn((message: string, ...args: unknown[]) => {
      calls.push({ level, message, args });
    });

  const logger: IScopedLogger = {
    info: make('info'),
    warn: make('warn'),
    error: make('error'),
    debug: make('debug'),
  };

  return { logger, calls };
}

function createFakeApp(options?: {
  isPackaged?: boolean;
  setAsDefaultProtocolClient?: (...args: unknown[]) => boolean;
  whenReady?: () => Promise<void>;
}) {
  const emitter = new EventEmitter();
  const ready = createDeferred<void>();
  const setAsDefaultProtocolClient = vi.fn(options?.setAsDefaultProtocolClient ?? (() => true));
  const whenReady = vi.fn(options?.whenReady ?? (() => ready.promise));

  const app = Object.assign(emitter, {
    isPackaged: options?.isPackaged ?? false,
    setAsDefaultProtocolClient,
    whenReady,
  });

  return {
    app,
    ready,
    setAsDefaultProtocolClient,
    whenReady,
    context: { app } as unknown as ModuleContext,
  };
}

function serializeLogCalls(
  calls: Array<{ level: keyof IScopedLogger; message: string; args: unknown[] }>,
): string {
  return JSON.stringify(calls, (_key, value) => {
    if (value instanceof Error) {
      return {
        name: value.name,
        message: value.message,
        ...Object.fromEntries(Object.entries(value)),
      };
    }
    return value;
  });
}

describe('CustomProtocolModule', () => {
  describe('协议注册与开发态隔离', () => {
    it('打包态启动时幂等调用 setAsDefaultProtocolClient("snapword")', async () => {
      const fake = createFakeApp({ isPackaged: true });
      const { logger, calls } = createFakeLogger();
      const focusHomeWindow = vi.fn();

      const mod = createCustomProtocolModule({
        isPackaged: true,
        env: {},
        defaultApp: false,
        argv: ['C:\\Snapword\\Snapword.exe'],
        focusHomeWindow,
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      expect(CUSTOM_PROTOCOL_SCHEME).toBe('snapword');
      expect(fake.setAsDefaultProtocolClient).toHaveBeenCalledTimes(1);
      expect(fake.setAsDefaultProtocolClient).toHaveBeenCalledWith('snapword');
      expect(focusHomeWindow).not.toHaveBeenCalled();
      expect(serializeLogCalls(calls)).not.toMatch(/[\u4e00-\u9fff]/);
    });

    it('开发态默认跳过系统协议注册', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();
      const mod = createCustomProtocolModule({
        isPackaged: false,
        env: {},
        defaultApp: true,
        execPath: 'C:\\electron\\electron.exe',
        argv: ['C:\\electron\\electron.exe', 'packages/main/dist/index.cjs'],
        focusHomeWindow: vi.fn(),
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      expect(fake.setAsDefaultProtocolClient).not.toHaveBeenCalled();
    });

    it('开发态显式开启环境变量且 defaultApp=true 时按 Electron 规范传参注册', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();
      const entryArg = 'packages/main/dist/index.cjs';

      const mod = createCustomProtocolModule({
        isPackaged: false,
        env: { [REGISTER_DEV_PROTOCOL_ENV]: '1' },
        defaultApp: true,
        execPath: 'C:\\electron\\electron.exe',
        argv: ['C:\\electron\\electron.exe', entryArg],
        focusHomeWindow: vi.fn(),
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      expect(fake.setAsDefaultProtocolClient).toHaveBeenCalledTimes(1);
      expect(fake.setAsDefaultProtocolClient).toHaveBeenCalledWith(
        'snapword',
        'C:\\electron\\electron.exe',
        [path.resolve(entryArg)],
      );
    });

    it('开发态显式开启环境变量且缺少入口参数时安全跳过并记 warn', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();

      const mod = createCustomProtocolModule({
        isPackaged: false,
        env: { [REGISTER_DEV_PROTOCOL_ENV]: '1' },
        defaultApp: true,
        execPath: 'C:\\electron\\electron.exe',
        argv: ['C:\\electron\\electron.exe'],
        focusHomeWindow: vi.fn(),
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      expect(fake.setAsDefaultProtocolClient).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it('开发态显式开启环境变量且 defaultApp=false 时仅传 scheme 注册', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();

      const mod = createCustomProtocolModule({
        isPackaged: false,
        env: { [REGISTER_DEV_PROTOCOL_ENV]: '1' },
        defaultApp: false,
        argv: ['C:\\Snapword\\Snapword.exe'],
        focusHomeWindow: vi.fn(),
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      expect(fake.setAsDefaultProtocolClient).toHaveBeenCalledWith('snapword');
    });

    it('协议注册返回 false 或抛错时仅记 warn，不阻塞启动', async () => {
      const falseFake = createFakeApp({
        isPackaged: true,
        setAsDefaultProtocolClient: () => false,
      });
      const falseLog = createFakeLogger();
      const focusA = vi.fn();

      const modA = createCustomProtocolModule({
        isPackaged: true,
        argv: ['C:\\Snapword.exe', 'snapword://open'],
        focusHomeWindow: focusA,
        logger: falseLog.logger,
      });

      const promiseA = modA.enable(falseFake.context);
      falseFake.ready.resolve();
      await expect(promiseA).resolves.toBeUndefined();
      expect(falseLog.logger.warn).toHaveBeenCalledTimes(1);
      expect(focusA).toHaveBeenCalledTimes(1);

      const throwFake = createFakeApp({
        isPackaged: true,
        setAsDefaultProtocolClient: () => {
          throw new Error('registry denied');
        },
      });
      const throwLog = createFakeLogger();
      const focusB = vi.fn();

      const modB = createCustomProtocolModule({
        isPackaged: true,
        argv: ['C:\\Snapword.exe', 'snapword://open'],
        focusHomeWindow: focusB,
        logger: throwLog.logger,
      });

      const promiseB = modB.enable(throwFake.context);
      throwFake.ready.resolve();
      await expect(promiseB).resolves.toBeUndefined();
      expect(throwLog.logger.warn).toHaveBeenCalledTimes(1);
      expect(focusB).toHaveBeenCalledTimes(1);
    });
  });

  describe('跨平台入站收敛', () => {
    it('Windows/Linux 冷启动 argv 中的 snapword:// 与 snapword://open 在就绪后聚焦主窗口', async () => {
      for (const rawUrl of ['snapword://', 'snapword://open', 'SNAPWORD://OPEN/']) {
        const fake = createFakeApp({ isPackaged: false });
        const { logger } = createFakeLogger();
        const focusHomeWindow = vi.fn();

        const mod = createCustomProtocolModule({
          isPackaged: false,
          argv: ['C:\\Snapword.exe', '--allow-file-access-from-files', rawUrl],
          focusHomeWindow,
          logger,
        });

        const enablePromise = mod.enable(fake.context);
        expect(focusHomeWindow).not.toHaveBeenCalled();

        fake.ready.resolve();
        await enablePromise;

        expect(focusHomeWindow).toHaveBeenCalledTimes(1);
      }
    });

    it('冷启动 argv 不含 snapword: 协议时不聚焦主窗口', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();
      const focusHomeWindow = vi.fn();

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['C:\\Snapword.exe', '--hidden', 'https://example.com'],
        focusHomeWindow,
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      expect(focusHomeWindow).not.toHaveBeenCalled();
    });

    it('macOS 早到 open-url 在就绪前调用 preventDefault 并缓冲，就绪后冲刷分发', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();
      const focusHomeWindow = vi.fn();

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['/Applications/Snapword.app/Contents/MacOS/Snapword'],
        focusHomeWindow,
        logger,
      });

      const enablePromise = mod.enable(fake.context);

      const earlyEvent1 = { preventDefault: vi.fn() };
      const earlyEvent2 = { preventDefault: vi.fn() };
      fake.app.emit('open-url', earlyEvent1, 'snapword://open');
      fake.app.emit('open-url', earlyEvent2, 'snapword://');

      expect(earlyEvent1.preventDefault).toHaveBeenCalledTimes(1);
      expect(earlyEvent2.preventDefault).toHaveBeenCalledTimes(1);
      expect(focusHomeWindow).not.toHaveBeenCalled();

      fake.ready.resolve();
      await enablePromise;

      expect(focusHomeWindow).toHaveBeenCalledTimes(2);
    });

    it('运行期 open-url 立即调用 preventDefault 并聚焦；非 snapword 协议忽略', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();
      const focusHomeWindow = vi.fn();

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['/Applications/Snapword.app/Contents/MacOS/Snapword'],
        focusHomeWindow,
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      const ignoredEvent = { preventDefault: vi.fn() };
      fake.app.emit('open-url', ignoredEvent, 'https://example.com/page');
      expect(ignoredEvent.preventDefault).not.toHaveBeenCalled();
      expect(focusHomeWindow).not.toHaveBeenCalled();

      const validEvent = { preventDefault: vi.fn() };
      fake.app.emit('open-url', validEvent, 'snapword://open');
      await Promise.resolve();

      expect(validEvent.preventDefault).toHaveBeenCalledTimes(1);
      expect(focusHomeWindow).toHaveBeenCalledTimes(1);
    });

    it('second-instance 在运行期与就绪前均按预期分发并忽略非协议参数', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();
      const focusHomeWindow = vi.fn();

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['C:\\Snapword.exe'],
        focusHomeWindow,
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.app.emit('second-instance', {}, ['C:\\Snapword.exe', 'snapword://open'], 'C:\\');
      expect(focusHomeWindow).not.toHaveBeenCalled();

      fake.ready.resolve();
      await enablePromise;
      expect(focusHomeWindow).toHaveBeenCalledTimes(1);

      fake.app.emit('second-instance', {}, ['C:\\Snapword.exe', '--hidden'], 'C:\\');
      await Promise.resolve();
      expect(focusHomeWindow).toHaveBeenCalledTimes(1);

      fake.app.emit('second-instance', {}, ['C:\\Snapword.exe', 'snapword://'], 'C:\\');
      await Promise.resolve();
      expect(focusHomeWindow).toHaveBeenCalledTimes(2);
    });

    it('hasCustomProtocolArg 跳过可执行路径并大小写不敏感匹配 snapword:', () => {
      expect(hasCustomProtocolArg(['C:\\snapword:fake.exe'])).toBe(false);
      expect(hasCustomProtocolArg(['C:\\Snapword.exe', '--hidden'])).toBe(false);
      expect(hasCustomProtocolArg(['C:\\Snapword.exe', 'snapword://open'])).toBe(true);
      expect(hasCustomProtocolArg(['C:\\Snapword.exe', '  SNAPWORD://translate?text=hi '])).toBe(
        true,
      );
      expect(hasCustomProtocolArg(undefined)).toBe(false);
    });
  });

  describe('安全兜底与隐私脱敏日志不变量', () => {
    it('未知路径降级为仅聚焦主窗口，且 warn 日志不含查询参数与路径原文', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger, calls } = createFakeLogger();
      const focusHomeWindow = vi.fn();
      const secretText = 'SUPER_SECRET_TEXT_12345';
      const secretPath = 'SECRET_ROUTE_TOKEN_67890';
      const rawUrl = `snapword://${secretPath}?text=${secretText}&apiKey=sk-secret`;

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['C:\\Snapword.exe', rawUrl],
        focusHomeWindow,
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      expect(focusHomeWindow).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledTimes(1);

      const serialized = serializeLogCalls(calls);
      expect(serialized).not.toContain(secretText);
      expect(serialized).not.toContain(secretPath);
      expect(serialized).not.toContain('sk-secret');
      expect(serialized).not.toContain(rawUrl);
      expect(serialized).not.toMatch(/[\u4e00-\u9fff]/);
    });

    it('畸形 snapword:// URL 降级为仅聚焦主窗口，且 warn 日志不含完整畸形 URL 或查询原文', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger, calls } = createFakeLogger();
      const focusHomeWindow = vi.fn();
      const malformedUrls = [
        'snapword://[invalid?text=TOP_SECRET_ALPHA',
        'snapword://open:notaport?token=TOP_SECRET_BETA',
      ];

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['C:\\Snapword.exe'],
        focusHomeWindow,
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      for (const rawUrl of malformedUrls) {
        const event = { preventDefault: vi.fn() };
        fake.app.emit('open-url', event, rawUrl);
        expect(event.preventDefault).toHaveBeenCalledTimes(1);
      }
      await vi.waitFor(() => {
        expect(focusHomeWindow).toHaveBeenCalledTimes(2);
        expect(logger.warn).toHaveBeenCalledTimes(2);
      });

      const serialized = serializeLogCalls(calls);
      expect(serialized).not.toContain('TOP_SECRET_ALPHA');
      expect(serialized).not.toContain('TOP_SECRET_BETA');
      expect(serialized).not.toContain(malformedUrls[0]);
      expect(serialized).not.toContain(malformedUrls[1]);
      expect(serialized).not.toMatch(/[\u4e00-\u9fff]/);
    });

    it('focusHomeWindow 抛错或拒绝时仅记 warn，不阻塞模块启动', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger, calls } = createFakeLogger();
      const focusHomeWindow = vi.fn(async () => {
        throw new Error('window unavailable');
      });

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['C:\\Snapword.exe', 'snapword://open?text=NEVER_LOG_ME'],
        focusHomeWindow,
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await expect(enablePromise).resolves.toBeUndefined();

      expect(focusHomeWindow).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(serializeLogCalls(calls)).not.toContain('NEVER_LOG_ME');
      expect(serializeLogCalls(calls)).not.toMatch(/[\u4e00-\u9fff]/);
    });
  });

  describe('功能直达路由解析与派发（#155）', () => {
    it('snapword:// 与 snapword://open 仅聚焦主窗口，不派发深链动作', async () => {
      for (const rawUrl of ['snapword://', 'snapword://open']) {
        const fake = createFakeApp({ isPackaged: false });
        const { logger } = createFakeLogger();
        const focusHomeWindow = vi.fn();
        const dispatchDeepLinkAction = vi.fn();

        const mod = createCustomProtocolModule({
          isPackaged: false,
          argv: ['C:\\Snapword.exe', rawUrl],
          focusHomeWindow,
          dispatchDeepLinkAction,
          logger,
        });

        const enablePromise = mod.enable(fake.context);
        fake.ready.resolve();
        await enablePromise;

        expect(focusHomeWindow).toHaveBeenCalledTimes(1);
        expect(dispatchDeepLinkAction).not.toHaveBeenCalled();
      }
    });

    it('未知路径与畸形 URL 仅降级聚焦，不派发深链动作', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();
      const focusHomeWindow = vi.fn();
      const dispatchDeepLinkAction = vi.fn();

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['C:\\Snapword.exe'],
        focusHomeWindow,
        dispatchDeepLinkAction,
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      fake.app.emit('open-url', { preventDefault: vi.fn() }, 'snapword://unknown-route?foo=bar');
      fake.app.emit('open-url', { preventDefault: vi.fn() }, 'snapword://[invalid?text=secret');
      await vi.waitFor(() => {
        expect(focusHomeWindow).toHaveBeenCalledTimes(2);
      });
      expect(dispatchDeepLinkAction).not.toHaveBeenCalled();
    });

    it('snapword://translate 解码正常中文、特殊字符与加号/空格，绝不记录 text 原文', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger, calls } = createFakeLogger();
      const focusHomeWindow = vi.fn();
      const dispatched: DeepLinkAction[] = [];
      const dispatchDeepLinkAction = vi.fn((action: DeepLinkAction) => {
        dispatched.push(action);
      });

      const originalText = 'Hello 世界 & café + 100% = ?';
      const rawUrl = `snapword://translate?text=${encodeURIComponent(originalText)}`;

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['C:\\Snapword.exe', rawUrl],
        focusHomeWindow,
        dispatchDeepLinkAction,
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      expect(focusHomeWindow).toHaveBeenCalledTimes(1);
      expect(dispatched).toEqual([{ type: 'translate', text: originalText }]);

      const serialized = serializeLogCalls(calls);
      expect(serialized).not.toContain('Hello');
      expect(serialized).not.toContain('世界');
      expect(serialized).not.toContain('café');
      expect(serialized).not.toContain(rawUrl);
      expect(serialized).not.toMatch(/[\u4e00-\u9fff]/);
    });

    it('snapword://translate 缺省、空串或纯空白按仅打开翻译页处理，派发空 text', async () => {
      for (const rawUrl of [
        'snapword://translate',
        'snapword://translate?text=',
        'snapword://translate?text=%20%09%0A',
      ]) {
        const fake = createFakeApp({ isPackaged: false });
        const { logger } = createFakeLogger();
        const focusHomeWindow = vi.fn();
        const dispatchDeepLinkAction = vi.fn();

        const mod = createCustomProtocolModule({
          isPackaged: false,
          argv: ['C:\\Snapword.exe', rawUrl],
          focusHomeWindow,
          dispatchDeepLinkAction,
          logger,
        });

        const enablePromise = mod.enable(fake.context);
        fake.ready.resolve();
        await enablePromise;

        expect(focusHomeWindow).toHaveBeenCalledTimes(1);
        expect(dispatchDeepLinkAction).toHaveBeenCalledWith({ type: 'translate', text: '' });
        expect(logger.warn).not.toHaveBeenCalled();
      }
    });

    it('snapword://translate 超出 MAX_TRANSLATABLE_CHARS 时安全截断并标记 truncated=true，且日志不泄原文', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger, calls } = createFakeLogger();
      const focusHomeWindow = vi.fn();
      const dispatched: DeepLinkAction[] = [];
      const secretPrefix = 'TOP_SECRET_LONG_TEXT_';
      const overLimitText = secretPrefix + 'a'.repeat(MAX_TRANSLATABLE_CHARS + 50);

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: [
          'C:\\Snapword.exe',
          `snapword://translate?text=${encodeURIComponent(overLimitText)}`,
        ],
        focusHomeWindow,
        dispatchDeepLinkAction: (action) => {
          dispatched.push(action);
        },
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      expect(dispatched).toHaveLength(1);
      expect(dispatched[0]).toEqual({
        type: 'translate',
        text: overLimitText.slice(0, MAX_TRANSLATABLE_CHARS),
        truncated: true,
      });
      expect(logger.warn).toHaveBeenCalledTimes(1);

      const serialized = serializeLogCalls(calls);
      expect(serialized).not.toContain(secretPrefix);
      expect(serialized).not.toContain('aaaaaaa');
      expect(serialized).not.toMatch(/[\u4e00-\u9fff]/);
    });

    it('snapword://vocabulary 唤起主窗口并派发 vocabulary 动作', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();
      const focusHomeWindow = vi.fn();
      const dispatchDeepLinkAction = vi.fn();

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['C:\\Snapword.exe', 'snapword://vocabulary'],
        focusHomeWindow,
        dispatchDeepLinkAction,
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      expect(focusHomeWindow).toHaveBeenCalledTimes(1);
      expect(dispatchDeepLinkAction).toHaveBeenCalledWith({ type: 'vocabulary' });
    });

    it('snapword://settings 支持无 section、白名单全部 7 项，非法 section 安全丢弃且不入日志', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger, calls } = createFakeLogger();
      const focusHomeWindow = vi.fn();
      const dispatched: DeepLinkAction[] = [];

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['C:\\Snapword.exe'],
        focusHomeWindow,
        dispatchDeepLinkAction: (action) => {
          dispatched.push(action);
        },
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      fake.app.emit('open-url', { preventDefault: vi.fn() }, 'snapword://settings');
      for (const section of SETTINGS_SECTION_IDS) {
        fake.app.emit(
          'open-url',
          { preventDefault: vi.fn() },
          `snapword://settings?section=${section}`,
        );
      }
      fake.app.emit(
        'open-url',
        { preventDefault: vi.fn() },
        'snapword://settings?section=SECRET_INVALID_SECTION',
      );
      await vi.waitFor(() => {
        expect(dispatched).toHaveLength(SETTINGS_SECTION_IDS.length + 2);
      });

      expect(dispatched[0]).toEqual({ type: 'settings' });
      SETTINGS_SECTION_IDS.forEach((section, index) => {
        expect(dispatched[index + 1]).toEqual({ type: 'settings', section });
      });
      expect(dispatched[SETTINGS_SECTION_IDS.length + 1]).toEqual({ type: 'settings' });

      const serialized = serializeLogCalls(calls);
      expect(serialized).not.toContain('SECRET_INVALID_SECTION');
      expect(serialized).not.toMatch(/[\u4e00-\u9fff]/);
    });

    it('冷启动严格先等待 focusHomeWindow 完成再派发动作（消除窗口未创建/未就绪丢事件）', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();
      const focusDeferred = createDeferred<void>();
      const order: string[] = [];

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['C:\\Snapword.exe', 'snapword://vocabulary'],
        focusHomeWindow: async () => {
          order.push('focus:start');
          await focusDeferred.promise;
          order.push('focus:done');
        },
        dispatchDeepLinkAction: () => {
          order.push('dispatch');
        },
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      expect(order).toEqual([]);

      fake.ready.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(order).toEqual(['focus:start']);

      focusDeferred.resolve();
      await enablePromise;

      expect(order).toEqual(['focus:start', 'focus:done', 'dispatch']);
    });

    it('dispatchDeepLinkAction 抛错时仅记脱敏 warn，不阻塞模块启动', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger, calls } = createFakeLogger();

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['C:\\Snapword.exe', 'snapword://translate?text=PRIVATE_PHRASE'],
        focusHomeWindow: vi.fn(),
        dispatchDeepLinkAction: () => {
          throw new Error('dispatch failed');
        },
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await expect(enablePromise).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalledTimes(1);
      const serialized = serializeLogCalls(calls);
      expect(serialized).not.toContain('PRIVATE_PHRASE');
      expect(serialized).not.toMatch(/[\u4e00-\u9fff]/);
    });
  });

  describe('并发串行化、UTF-16 代理对安全截断与打包配置防漂移', () => {
    it('冷启动冲刷前到达的事件与运行期多事件严格串行执行，不并发重叠且保持 FIFO', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();
      const events: string[] = [];
      let inFlight = 0;
      let maxInFlight = 0;
      const coldFocusDeferred = createDeferred<void>();
      let focusCount = 0;

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: ['C:\\Snapword.exe', 'snapword://translate?text=first'],
        focusHomeWindow: async () => {
          focusCount += 1;
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          const current = focusCount;
          events.push(`focus:start:${current}`);
          if (current === 1) {
            await coldFocusDeferred.promise;
          } else {
            await Promise.resolve();
          }
          events.push(`focus:end:${current}`);
          inFlight -= 1;
        },
        dispatchDeepLinkAction: (action) => {
          events.push(`dispatch:${action.type}:${action.type === 'translate' ? action.text : ''}`);
        },
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await Promise.resolve();
      await Promise.resolve();

      // 冷启动聚焦尚未完成时到达新事件：必须排队等待，不得并发闯入
      fake.app.emit('open-url', { preventDefault: vi.fn() }, 'snapword://vocabulary');
      await Promise.resolve();

      expect(events).toEqual(['focus:start:1']);
      expect(maxInFlight).toBe(1);

      coldFocusDeferred.resolve();
      await enablePromise;

      // 就绪后连续触发两个运行期事件：同样必须严格串行
      fake.app.emit('open-url', { preventDefault: vi.fn() }, 'snapword://translate?text=second');
      fake.app.emit('open-url', { preventDefault: vi.fn() }, 'snapword://translate?text=third');
      await vi.waitFor(() => {
        expect(events).toContain('dispatch:translate:third');
      });

      expect(maxInFlight).toBe(1);
      expect(events).toEqual([
        'focus:start:1',
        'focus:end:1',
        'dispatch:translate:first',
        'focus:start:2',
        'focus:end:2',
        'dispatch:vocabulary:',
        'focus:start:3',
        'focus:end:3',
        'dispatch:translate:second',
        'focus:start:4',
        'focus:end:4',
        'dispatch:translate:third',
      ]);
    });

    it('超长文本在 UTF-16 代理对边界截断时回退 1 位，避免产生孤立代理项', async () => {
      const fake = createFakeApp({ isPackaged: false });
      const { logger } = createFakeLogger();
      const dispatched: DeepLinkAction[] = [];
      // 长度刚好为 MAX_TRANSLATABLE_CHARS - 1 个 'a' 加上一个占 2 UTF-16 单元的 emoji（总长 MAX_TRANSLATABLE_CHARS + 1）
      const overLimitWithEmoji = `${'a'.repeat(MAX_TRANSLATABLE_CHARS - 1)}😀`;

      const mod = createCustomProtocolModule({
        isPackaged: false,
        argv: [
          'C:\\Snapword.exe',
          `snapword://translate?text=${encodeURIComponent(overLimitWithEmoji)}`,
        ],
        focusHomeWindow: vi.fn(),
        dispatchDeepLinkAction: (action) => {
          dispatched.push(action);
        },
        logger,
      });

      const enablePromise = mod.enable(fake.context);
      fake.ready.resolve();
      await enablePromise;

      expect(dispatched).toHaveLength(1);
      const action = dispatched[0];
      expect(action?.type).toBe('translate');
      if (action?.type === 'translate') {
        expect(action.truncated).toBe(true);
        expect(action.text.length).toBe(MAX_TRANSLATABLE_CHARS - 1);
        const lastCodeUnit = action.text.charCodeAt(action.text.length - 1);
        expect(lastCodeUnit < 0xd800 || lastCodeUnit > 0xdbff).toBe(true);
      }
    });

    it('build/electron-builder.ts 的 schemes 与 CUSTOM_PROTOCOL_SCHEME 保持一致', () => {
      const builderConfig = readFileSync(
        new URL('../../../../build/electron-builder.ts', import.meta.url),
        'utf8',
      );
      expect(builderConfig).toContain(`schemes: ['${CUSTOM_PROTOCOL_SCHEME}']`);
    });
  });
});
