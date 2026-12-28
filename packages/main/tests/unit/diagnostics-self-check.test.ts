import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CaptureSupervisorModule,
  type UtilityProcessLike,
} from '@app/main/modules/capture-supervisor.module';
import {
  DiagnosticsService,
  sanitizeDiagnosticLogLine,
} from '@app/main/services/diagnostics.service';
import { CAPTURE_PROTOCOL_VERSION } from '@app/shared/schemas/capture';
import { DEFAULT_CONFIG } from '@app/shared/schemas/config';
import { resolveCaptureAddonIsMock } from '@app/shared/utils/capture-mock';
import { afterEach, describe, expect, it, vi } from 'vitest';

class MockUtilityProcess extends EventEmitter implements UtilityProcessLike {
  public pid = 4321;
  public postedMessages: unknown[] = [];

  public postMessage(message: unknown): void {
    this.postedMessages.push(message);
  }

  public kill(): boolean {
    this.emit('exit', 0);
    return true;
  }
}

const tempDirs: string[] = [];

function createTempLogDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snapword-diag-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// @sentry/electron 在 Vitest node 环境下不可用（其 ESM 入口从 electron 取具名导出）：按外部协作方 mock。
vi.mock('@sentry/electron/main', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  init: vi.fn(),
}));

describe('DiagnosticsService 8 项自检与隐私脱敏（Issue #55）', () => {
  it('sanitizeDiagnosticLogLine 屏蔽 Bearer、sk-*、apiKey 与原文/语境敏感字段', () => {
    const raw =
      '[error] Auth failed Bearer eyJhbGciOiJIUzI1NiJ9 sk-proj-secretKey1234567890 apiKey=abc123xyz authorization=topsecret text="confidential paragraph" context="secret context"';
    const sanitized = sanitizeDiagnosticLogLine(raw);

    expect(sanitized).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(sanitized).not.toContain('sk-proj-secretKey1234567890');
    expect(sanitized).not.toContain('abc123xyz');
    expect(sanitized).not.toContain('topsecret');
    expect(sanitized).not.toContain('confidential paragraph');
    expect(sanitized).not.toContain('secret context');
    expect(sanitized).toContain('Bearer [REDACTED]');
    expect(sanitized).toContain('sk-[REDACTED]');
    expect(sanitized).toContain('apiKey=[REDACTED]');
    expect(sanitized).toContain('authorization=[REDACTED]');
    expect(sanitized).toContain('text="[REDACTED]"');
    expect(sanitized).toContain('context="[REDACTED]"');
  });

  it('runSelfCheck 在全就绪环境下返回全部 8 项正常状态且不回传明文 Key', async () => {
    const logDir = createTempLogDir();
    fs.writeFileSync(path.join(logDir, 'main.log'), '[2026-12-07] [info] App started\n', 'utf8');

    const service = new DiagnosticsService({
      getAppVersion: () => '1.2.3',
      getLogDirectory: () => logDir,
      getConfig: () => ({
        ...DEFAULT_CONFIG,
        providers: [
          {
            id: '11111111-1111-1111-1111-111111111111',
            name: '主服务商',
            protocol: 'openai-compatible',
            baseUrl: 'https://api.example.com/v1',
            models: ['test-model'],
            apiKeyStatus: { configured: true, masked: 'sk-••••7890', source: 'saved' },
          },
        ],
        primaryModel: { providerId: '11111111-1111-1111-1111-111111111111', modelId: 'test-model' },
      }),
      getCaptureSnapshot: async () => ({
        state: 'ready',
        restartCount: 0,
        uiaAvailable: true,
        hookInstalled: true,
        dotVisible: false,
        serviceVersion: '1.0.0',
        addonVersion: '0.2.0',
        foregroundProcess: 'chrome.exe',
        isFullscreen: false,
        warnings: [],
      }),
      getHotkeySnapshot: () => ({
        configuredHotkey: 'Alt+W',
        registeredHotkey: 'Alt+W',
        isRegistered: true,
      }),
      testConnection: async () => ({
        ok: true,
        latencyMs: 124,
        message: 'Connected successfully',
      }),
      resolveProxy: async () => 'DIRECT',
      getStorageSnapshot: () => ({
        dictAvailable: true,
        dbReady: true,
      }),
    });

    const report = await service.runSelfCheck({ testConnection: true });

    expect(report.appVersion).toBe('1.2.3');
    expect(report.serviceVersion).toBe('1.0.0');
    expect(report.addonVersion).toBe('0.2.0');
    expect(report.items.map((i) => i.id)).toEqual([
      'version',
      'uia',
      'whitelist',
      'hotkey',
      'api',
      'proxy',
      'storage',
      'logs',
    ]);
    expect(report.items.every((item) => item.status === 'pass')).toBe(true);
    expect(report.recentErrors).toEqual([]);
  });

  it('runSelfCheck 正确报告降级/异常项，且错误日志截断至最近 50 条并完成脱敏', async () => {
    const logDir = createTempLogDir();
    const lines = Array.from(
      { length: 65 },
      (_, i) =>
        `[2026-12-07 10:00:${String(i).padStart(2, '0')}] [error] Req #${i} failed with sk-secret1234567890 and text="user selection ${i}"`,
    );
    fs.writeFileSync(path.join(logDir, 'main.log'), lines.join('\n'), 'utf8');

    const service = new DiagnosticsService({
      getAppVersion: () => '1.0.0',
      getLogDirectory: () => logDir,
      getConfig: () => ({
        ...DEFAULT_CONFIG,
        providers: [
          {
            id: '11111111-1111-1111-1111-111111111111',
            name: 'Test',
            protocol: 'openai-compatible',
            baseUrl: 'https://proxy.test/v1',
            models: [],
            apiKeyStatus: { configured: false, masked: '', source: 'unset' },
          },
        ],
        primaryModel: { providerId: '11111111-1111-1111-1111-111111111111', modelId: 'test-model' },
        apiKeyStatus: { configured: false, masked: '', source: 'unset' },
      }),
      getCaptureSnapshot: async () => ({
        state: 'degraded',
        restartCount: 3,
        uiaAvailable: false,
        hookInstalled: false,
        dotVisible: false,
        serviceVersion: '-',
        addonVersion: '-',
        foregroundProcess: 'game.exe',
        isFullscreen: true,
        warnings: ['UIA disabled'],
        errorMessage: 'ServiceNotReady',
      }),
      getHotkeySnapshot: () => ({
        configuredHotkey: 'Alt+W',
        registeredHotkey: null,
        isRegistered: false,
      }),
      testConnection: async () => ({
        ok: false,
        latencyMs: 0,
        message: 'unreachable',
      }),
      resolveProxy: async () => 'PROXY 127.0.0.1:7890',
      getStorageSnapshot: () => ({
        dictAvailable: false,
        dbReady: true,
      }),
    });

    const report = await service.runSelfCheck({ testConnection: true });
    const byId = Object.fromEntries(report.items.map((item) => [item.id, item]));

    expect(byId.uia.status).toBe('fail');
    expect(byId.whitelist.status).toBe('warn');
    expect(byId.hotkey.status).toBe('fail');
    expect(byId.api.status).toBe('warn');
    expect(byId.proxy.status).toBe('pass');
    expect(byId.proxy.summary).toContain('PROXY 127.0.0.1:7890');
    expect(byId.storage.status).toBe('fail');
    expect(byId.logs.status).toBe('warn');

    expect(report.recentErrors).toHaveLength(50);
    expect(report.recentErrors[0]).toContain('Req #15');
    expect(report.recentErrors[49]).toContain('Req #64');
    for (const errLine of report.recentErrors) {
      expect(errLine).not.toContain('sk-secret1234567890');
      expect(errLine).not.toContain('user selection');
      expect(errLine).toContain('sk-[REDACTED]');
    }
  });

  it('本地回环端点无 Key：自检仍发起连通探测（不能因免鉴权而误报 pass）', async () => {
    const logDir = createTempLogDir();
    fs.writeFileSync(path.join(logDir, 'main.log'), '[2026-12-07] [info] App started\n', 'utf8');
    const testConnection = vi.fn(async () => ({
      ok: false,
      latencyMs: 0,
      message: 'connect ECONNREFUSED 127.0.0.1:11434',
    }));

    const service = new DiagnosticsService({
      getAppVersion: () => '1.0.0',
      getLogDirectory: () => logDir,
      getConfig: () => ({
        ...DEFAULT_CONFIG,
        providers: [
          {
            id: '22222222-2222-2222-2222-222222222222',
            name: 'Ollama',
            protocol: 'openai-compatible',
            baseUrl: 'http://127.0.0.1:11434/v1',
            models: ['llama3.1'],
            apiKeyStatus: { configured: false, masked: '', source: 'unset' },
          },
        ],
        primaryModel: { providerId: '22222222-2222-2222-2222-222222222222', modelId: 'llama3.1' },
      }),
      getCaptureSnapshot: async () => ({
        state: 'ready',
        restartCount: 0,
        uiaAvailable: true,
        hookInstalled: true,
        dotVisible: true,
        serviceVersion: '1.0.0',
        addonVersion: '0.2.0',
        foregroundProcess: 'code.exe',
        isFullscreen: false,
        warnings: [],
        errorMessage: undefined,
      }),
      getHotkeySnapshot: () => ({
        configuredHotkey: 'Alt+W',
        registeredHotkey: 'Alt+W',
        isRegistered: true,
      }),
      testConnection,
      resolveProxy: async () => 'DIRECT',
      getStorageSnapshot: () => ({ dictAvailable: true, dbReady: true }),
    });

    const report = await service.runSelfCheck({ testConnection: true });
    const byId = Object.fromEntries(report.items.map((item) => [item.id, item]));

    // 免鉴权不等于免探测：必须真实发起连通测试并如实报告失败
    expect(testConnection).toHaveBeenCalledTimes(1);
    expect(byId.api.status).toBe('fail');
    expect(byId.api.summary).toContain('连接测试失败');
  });

  it('clearLogs 清空活动日志文件并移除历史归档文件', () => {
    const logDir = createTempLogDir();
    const mainLog = path.join(logDir, 'main.log');
    const rendererLog = path.join(logDir, 'renderer-home.log');
    const archiveLog = path.join(logDir, 'main.log.1');
    fs.writeFileSync(mainLog, 'error line\n', 'utf8');
    fs.writeFileSync(rendererLog, 'renderer error\n', 'utf8');
    fs.writeFileSync(archiveLog, 'old archive\n', 'utf8');

    const service = new DiagnosticsService({
      getLogDirectory: () => logDir,
    });

    const result = service.clearLogs();

    expect(result.success).toBe(true);
    expect(result.clearedFiles).toBe(3);
    expect(fs.readFileSync(mainLog, 'utf8')).toBe('');
    expect(fs.readFileSync(rendererLog, 'utf8')).toBe('');
    expect(fs.existsSync(archiveLog)).toBe(false);
  });

  it('CaptureSupervisorModule.diagnose 支持与取词守护进程完成 diagnose / diagnose_result 往返及未就绪拦截', async () => {
    vi.useFakeTimers();
    const child = new MockUtilityProcess();
    const supervisor = new CaptureSupervisorModule({
      servicePath: '/mock/capture-service.cjs',
      forkFn: () => child,
    });

    await expect(supervisor.diagnose(500)).rejects.toThrow('ServiceNotReady');

    supervisor.start();
    child.emit('message', {
      type: 'hello',
      protocolVersion: CAPTURE_PROTOCOL_VERSION,
      sentAt: new Date().toISOString(),
    });
    child.emit('message', {
      type: 'config_ack',
      protocolVersion: CAPTURE_PROTOCOL_VERSION,
      sentAt: new Date().toISOString(),
      configRevision: 1,
    });

    const diagPromise = supervisor.diagnose(1000);
    const diagnoseMsg = child.postedMessages.find(
      (m) => typeof m === 'object' && m !== null && (m as { type?: string }).type === 'diagnose',
    ) as { requestId: string };
    expect(diagnoseMsg).toBeDefined();

    child.emit('message', {
      type: 'diagnose_result',
      protocolVersion: CAPTURE_PROTOCOL_VERSION,
      sentAt: new Date().toISOString(),
      requestId: diagnoseMsg.requestId,
      uiaAvailable: true,
      hookInstalled: true,
      dotVisible: false,
      foreground: {
        processName: 'msedge.exe',
        processId: 9001,
        windowTitle: 'Docs',
        isFullscreen: false,
      },
      serviceVersion: '1.0.0',
      addonVersion: '0.3.0',
      isMock: false,
      osVersion: 'Windows 11',
      dpiScale: 1.5,
      warnings: [],
    });

    const diagResult = await diagPromise;
    expect(diagResult.uiaAvailable).toBe(true);
    expect(diagResult.hookInstalled).toBe(true);
    expect(diagResult.isMock).toBe(false);
    expect(diagResult.foreground.processName).toBe('msedge.exe');
    expect(diagResult.addonVersion).toBe('0.3.0');

    const shutdownPromise = supervisor.shutdown();
    await vi.advanceTimersByTimeAsync(1000);
    await shutdownPromise;
  });

  it('runSelfCheck 在原生插件缺失降级为 Mock 时将 UIA 项标为 fail，显式 SNAPWORD_NATIVE_MOCK=1 时标为 warn', async () => {
    const logDir = createTempLogDir();
    fs.writeFileSync(path.join(logDir, 'main.log'), '[2026-12-10] [info] App started\n', 'utf8');

    const service = new DiagnosticsService({
      getAppVersion: () => '1.0.0',
      getLogDirectory: () => logDir,
      getConfig: () => ({ ...DEFAULT_CONFIG }),
      getCaptureSnapshot: async () => ({
        state: 'ready',
        restartCount: 0,
        uiaAvailable: true,
        hookInstalled: true,
        dotVisible: false,
        serviceVersion: '1.0.0',
        addonVersion: '1.0.0-mock',
        isMock: true,
        foregroundProcess: 'chrome.exe',
        isFullscreen: false,
        warnings: [
          'Native addon uia-probe.node not found or failed to load; run `pnpm native:build`',
        ],
      }),
      getHotkeySnapshot: () => ({
        configuredHotkey: 'Alt+W',
        registeredHotkey: 'Alt+W',
        isRegistered: true,
      }),
      resolveProxy: async () => 'DIRECT',
      getStorageSnapshot: () => ({ dictAvailable: true, dbReady: true }),
    });

    vi.stubEnv('SNAPWORD_NATIVE_MOCK', '');
    const missingNativeReport = await service.runSelfCheck({ testConnection: false });
    const uiaMissing = missingNativeReport.items.find((i) => i.id === 'uia');
    expect(uiaMissing?.status).toBe('fail');
    expect(uiaMissing?.summary).toContain('Mock');
    expect(uiaMissing?.nextStep).toContain('pnpm native:build');
    expect(uiaMissing?.detail).toContain('addon=1.0.0-mock');
    expect(uiaMissing?.detail).toContain('warnings=');

    vi.stubEnv('SNAPWORD_NATIVE_MOCK', '1');
    const explicitMockReport = await service.runSelfCheck({ testConnection: false });
    const uiaExplicitMock = explicitMockReport.items.find((i) => i.id === 'uia');
    expect(uiaExplicitMock?.status).toBe('warn');
    expect(uiaExplicitMock?.summary).toContain('Mock');
  });

  it('resolveCaptureAddonIsMock 保留信息缺失时的 undefined 语义，且空字段在自检 detail 中兜底展示', async () => {
    expect(resolveCaptureAddonIsMock(undefined, undefined)).toBeUndefined();
    expect(resolveCaptureAddonIsMock(undefined, '')).toBeUndefined();
    expect(resolveCaptureAddonIsMock(undefined, '-')).toBeUndefined();
    expect(resolveCaptureAddonIsMock(undefined, '1.0.0')).toBe(false);
    expect(resolveCaptureAddonIsMock(undefined, '1.0.0-mock')).toBe(true);
    expect(resolveCaptureAddonIsMock(true, '1.0.0')).toBe(true);

    const logDir = createTempLogDir();
    const service = new DiagnosticsService({
      getAppVersion: () => '1.0.0',
      getLogDirectory: () => logDir,
      getConfig: () => ({ ...DEFAULT_CONFIG }),
      getCaptureSnapshot: async () => ({
        state: 'ready',
        restartCount: 0,
        uiaAvailable: true,
        hookInstalled: true,
        dotVisible: false,
        serviceVersion: '1.0.0',
        addonVersion: '',
        isMock: true,
        foregroundProcess: '',
        isFullscreen: false,
        warnings: [],
      }),
      getHotkeySnapshot: () => ({
        configuredHotkey: 'Alt+W',
        registeredHotkey: 'Alt+W',
        isRegistered: true,
      }),
      resolveProxy: async () => 'DIRECT',
      getStorageSnapshot: () => ({ dictAvailable: true, dbReady: true }),
    });

    vi.stubEnv('SNAPWORD_NATIVE_MOCK', '');
    const report = await service.runSelfCheck({ testConnection: false });
    const uia = report.items.find((i) => i.id === 'uia');
    expect(uia?.status).toBe('fail');
    expect(uia?.detail).toContain('addon=unknown');
    expect(uia?.detail).toContain('foreground=unknown.exe');
    expect(uia?.detail).not.toContain('undefined');
  });
});
