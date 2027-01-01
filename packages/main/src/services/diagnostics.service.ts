import fs from 'node:fs';
import path from 'node:path';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { LOCAL_LLM_PROTOCOL } from '@app/shared/constants/model-presets';
import type { AppConfig, TestConnectionResult } from '@app/shared/schemas/config';
import type {
  LogInput,
  PerformActionInput,
  RunSelfCheckInput,
} from '@app/shared/schemas/diagnostics';
import type { ProviderConnectivityTestInput } from '@app/shared/schemas/model-providers';
import type {
  ActionResult,
  ClearLogsResult,
  DiagnosticCheckItem,
  SelfCheckReport,
} from '@app/shared/types/diagnostics';
import {
  isCaptureMockAddon,
  isExplicitCaptureMockEnv,
  resolveCaptureAddonIsMock,
} from '@app/shared/utils/capture-mock';
import { app, BrowserWindow, session } from 'electron';
import { RENDER_LOG_THROTTLE_LIMIT, RENDER_LOG_THROTTLE_WINDOW_MS } from '../constants/logging';
import { getRawClient } from '../db/client';
import { AppError } from '../errors/app-error';
import { getCaptureSupervisorModule } from '../modules/capture-supervisor.module';
import { getLogManager } from '../modules/log.module';
import { openExternalUrl } from '../modules/security/external-urls';
import { getCardWindowModule } from '../modules/window/card-window.module';
import { configService, isLocalEndpoint, resolveJudgeRef } from './config.service';
import { dictService } from './dict.service';
import { translationService } from './translation.service';

const MAX_RECENT_ERROR_LINES = 50;

/**
 * 对单行诊断日志执行隐私与凭据脱敏：
 * 屏蔽 Bearer Token、sk-* 密钥、apiKey/token 字段与选区/语境原文。
 */
export function sanitizeDiagnosticLogLine(line: string): string {
  return line
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-[REDACTED]')
    .replace(
      /((?:api[_-]?key|judge[_-]?api[_-]?key|authorization|token|secret)\s*[=:]\s*)([^\s,;'"}\]]+)/gi,
      '$1[REDACTED]',
    )
    .replace(/(\btext\s*[=:]\s*")([^"]*)(")/gi, '$1[REDACTED]$3')
    .replace(/(\bcontext\s*[=:]\s*")([^"]*)(")/gi, '$1[REDACTED]$3');
}

function collectRecentErrorLines(logDir: string, limit = MAX_RECENT_ERROR_LINES): string[] {
  if (!logDir || !fs.existsSync(logDir)) return [];

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(logDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const logFiles = entries
    .filter((entry) => entry.isFile() && /^(main|renderer-[^.]+)\.log$/i.test(entry.name))
    .map((entry) => path.join(logDir, entry.name))
    .sort((a, b) => {
      try {
        return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs;
      } catch {
        return 0;
      }
    });

  const errorLines: string[] = [];
  for (const filePath of logFiles) {
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const lines = content.split(/\r?\n/);
      const fileTag = path.basename(filePath);
      for (const rawLine of lines) {
        if (!rawLine.trim()) continue;
        if (/\[error\]/i.test(rawLine) || rawLine.includes('[Uncaught Exception]')) {
          errorLines.push(`[${fileTag}] ${sanitizeDiagnosticLogLine(rawLine.trim())}`);
        }
      }
    } catch {
      // 单个日志文件不可读时跳过，避免阻塞其余诊断项
    }
  }

  return errorLines.slice(-limit);
}

/**
 * 渲染日志滑窗节流器（D3）：每调用方每秒准入上限，超限静默丢弃并延迟汇总一条告警。
 */
export function createRenderLogThrottle(
  onAggregate: (key: string, dropped: number) => void,
  { limit = RENDER_LOG_THROTTLE_LIMIT, windowMs = RENDER_LOG_THROTTLE_WINDOW_MS } = {},
): (key: string) => boolean {
  const hits = new Map<string, number[]>();
  const droppedCounts = new Map<string, number>();
  const flushTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const flush = (key: string): void => {
    clearTimeout(flushTimers.get(key));
    flushTimers.delete(key);
    const dropped = droppedCounts.get(key) ?? 0;
    droppedCounts.delete(key);
    if (dropped > 0) {
      onAggregate(key, dropped);
    }
  };

  return (key: string): boolean => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
    if (recent.length >= limit) {
      hits.set(key, recent);
      droppedCounts.set(key, (droppedCounts.get(key) ?? 0) + 1);
      if (!flushTimers.has(key)) {
        flushTimers.set(
          key,
          setTimeout(() => flush(key), windowMs),
        );
      }
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    return true;
  };
}

export interface CaptureDiagnosticSnapshot {
  state: string;
  restartCount: number;
  uiaAvailable: boolean;
  hookInstalled: boolean;
  dotVisible: boolean;
  serviceVersion: string;
  addonVersion: string;
  isMock?: boolean;
  foregroundProcess: string;
  isFullscreen: boolean;
  warnings: string[];
  errorMessage?: string;
}

export interface HotkeyDiagnosticSnapshot {
  configuredHotkey: string;
  registeredHotkey: string | null;
  isRegistered: boolean;
}

export interface StorageDiagnosticSnapshot {
  dictAvailable: boolean;
  dbReady: boolean;
}

export interface DiagnosticsServiceDeps {
  getAppVersion?: () => string;
  getLogDirectory?: () => string;
  getConfig?: () => AppConfig;
  getCaptureSnapshot?: () => Promise<CaptureDiagnosticSnapshot>;
  getHotkeySnapshot?: () => HotkeyDiagnosticSnapshot;
  testConnection?: (input: ProviderConnectivityTestInput) => Promise<TestConnectionResult>;
  resolveProxy?: (targetUrl: string) => Promise<string>;
  getStorageSnapshot?: () => StorageDiagnosticSnapshot;
}

async function defaultCaptureSnapshot(): Promise<CaptureDiagnosticSnapshot> {
  const supervisor = getCaptureSupervisorModule();
  const state = supervisor.getState();
  const restartCount = supervisor.getRestartCount();
  try {
    const diag = await supervisor.diagnose(1500);
    return {
      state,
      restartCount,
      uiaAvailable: diag.uiaAvailable,
      hookInstalled: diag.hookInstalled,
      dotVisible: diag.dotVisible,
      serviceVersion: diag.serviceVersion,
      addonVersion: diag.addonVersion,
      isMock: resolveCaptureAddonIsMock(diag.isMock, diag.addonVersion),
      foregroundProcess: diag.foreground.processName,
      isFullscreen: diag.foreground.isFullscreen,
      warnings: diag.warnings,
    };
  } catch (err) {
    return {
      state,
      restartCount,
      uiaAvailable: false,
      hookInstalled: false,
      dotVisible: false,
      serviceVersion: '-',
      addonVersion: '-',
      foregroundProcess: 'unknown.exe',
      isFullscreen: false,
      warnings: [],
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }
}

function defaultHotkeySnapshot(): HotkeyDiagnosticSnapshot {
  try {
    return getCardWindowModule().getHotkeyStatus();
  } catch {
    const configuredHotkey = configService.getConfig().hotkey || 'Alt+W';
    return {
      configuredHotkey,
      registeredHotkey: null,
      isRegistered: false,
    };
  }
}

function defaultStorageSnapshot(): StorageDiagnosticSnapshot {
  const dictAvailable = dictService.isAvailable();
  let dbReady = false;
  try {
    const row = getRawClient().prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
    dbReady = row?.ok === 1;
  } catch {
    dbReady = false;
  }
  return { dictAvailable, dbReady };
}

async function defaultResolveProxy(targetUrl: string): Promise<string> {
  try {
    if (session?.defaultSession?.resolveProxy) {
      return await session.defaultSession.resolveProxy(targetUrl);
    }
  } catch {
    // 非 Electron 或会话未就绪时回落未知
  }
  return 'UNKNOWN';
}

export class DiagnosticsService {
  private readonly deps: Required<DiagnosticsServiceDeps>;

  private readonly allowRenderLog = createRenderLogThrottle((key, dropped) => {
    getLogManager()
      .scoped('DiagnosticsService')
      .warn(`Dropped ${dropped} renderer log line(s) in 1s window (${key})`);
  });

  constructor(deps: DiagnosticsServiceDeps = {}) {
    this.deps = {
      getAppVersion: deps.getAppVersion ?? (() => (app?.getVersion ? app.getVersion() : '0.0.0')),
      getLogDirectory: deps.getLogDirectory ?? (() => getLogManager().getLogDirectory()),
      getConfig: deps.getConfig ?? (() => configService.getConfig()),
      getCaptureSnapshot: deps.getCaptureSnapshot ?? defaultCaptureSnapshot,
      getHotkeySnapshot: deps.getHotkeySnapshot ?? defaultHotkeySnapshot,
      testConnection: deps.testConnection ?? ((input) => translationService.testConnection(input)),
      resolveProxy: deps.resolveProxy ?? defaultResolveProxy,
      getStorageSnapshot: deps.getStorageSnapshot ?? defaultStorageSnapshot,
    };
  }

  logMessage(input: LogInput, windowName?: string, webContentsId?: number): void {
    const key = webContentsId === undefined ? `win:${windowName || 'home'}` : `wc#${webContentsId}`;
    if (!this.allowRenderLog(key)) return;
    getLogManager().logRendererMessage(
      input.level,
      input.message,
      input.args,
      windowName,
      input.traceId,
      input.spanId,
    );
  }

  async openLogFolder(): Promise<{ success: boolean; path: string }> {
    await getLogManager().openLogFolder();
    return { success: true, path: this.deps.getLogDirectory() };
  }

  async performAction(input: PerformActionInput): Promise<ActionResult> {
    const window = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];

    if (input.action === 'toggleDevTools') {
      if (!window) {
        throw new AppError('No active window found to toggle DevTools', ErrorCode.WINDOW_NOT_FOUND);
      }
      if (window.webContents.isDevToolsOpened()) {
        window.webContents.closeDevTools();
        return { success: true, message: 'DevTools closed' };
      }
      window.webContents.openDevTools();
      return { success: true, message: 'DevTools opened' };
    }

    if (input.action === 'openUrl' && input.url) {
      await openExternalUrl(input.url);
      return { success: true, message: `Opened ${input.url}` };
    }

    return { success: false, message: 'No action performed' };
  }

  async runSelfCheck(input?: RunSelfCheckInput): Promise<SelfCheckReport> {
    const shouldTestConnection = input?.testConnection !== false;
    const appVersion = this.deps.getAppVersion();
    const logDirectory = this.deps.getLogDirectory();
    const cfg = this.deps.getConfig();

    // 场景指派解析（ADR-0013：judge null = 跟随主模型）
    const primaryRef = cfg.primaryModel ?? null;
    const primaryProvider = primaryRef
      ? (cfg.providers.find((p) => p.id === primaryRef.providerId) ?? null)
      : null;
    const judgeRef = resolveJudgeRef(cfg);
    const judgeProvider = judgeRef
      ? (cfg.providers.find((p) => p.id === judgeRef.providerId) ?? null)
      : null;

    const storage = this.deps.getStorageSnapshot();
    const hotkey = this.deps.getHotkeySnapshot();
    const recentErrors = collectRecentErrorLines(logDirectory, MAX_RECENT_ERROR_LINES);

    const [capture, proxyRule, primaryTest] = await Promise.all([
      this.deps.getCaptureSnapshot(),
      // 无服务商时不兜底硬编码厂商 URL（ADR-0013 §1 彻底移除厂商兜底）：
      // 无主翻译端点即跳过代理解析，代理项按「未能读取」呈现
      primaryProvider?.baseUrl.trim()
        ? this.deps.resolveProxy(primaryProvider.baseUrl.trim())
        : Promise.resolve(null),
      // 免鉴权（本地回环或内置端侧引擎）同样需要真实探测，否则不可用时会误报 pass
      shouldTestConnection &&
      primaryProvider &&
      (primaryProvider.protocol === LOCAL_LLM_PROTOCOL ||
        primaryProvider.apiKeyStatus.configured ||
        isLocalEndpoint(primaryProvider.baseUrl))
        ? this.deps.testConnection({ providerId: primaryProvider.id }).catch((err: unknown) => ({
            ok: false,
            latencyMs: 0,
            message: err instanceof Error ? err.message : String(err),
          }))
        : Promise.resolve<TestConnectionResult | null>(null),
    ]);

    const electronVersion = process.versions.electron || '-';
    const nodeVersion = process.versions.node || '-';
    const chromeVersion = process.versions.chrome || '-';

    // 1. 版本与运行时
    const versionItem: DiagnosticCheckItem = {
      id: 'version',
      label: '版本与运行时',
      status: 'pass',
      summary: `Snapword v${appVersion}`,
      detail: `Electron ${electronVersion} · Node ${nodeVersion} · 取词服务 ${capture.serviceVersion} (Addon ${capture.addonVersion})`,
    };

    // 2. UIA 取词与钩子
    const isMockAddon = isCaptureMockAddon(capture.isMock, capture.addonVersion);
    const isExplicitMockEnv = isExplicitCaptureMockEnv(process.env);
    const addonVersionText = capture.addonVersion || 'unknown';
    const foregroundProcessText = capture.foregroundProcess || 'unknown.exe';
    const baseUiaDetail = `service=${capture.state} · restarts=${capture.restartCount} · addon=${addonVersionText} · uia=${capture.uiaAvailable ? 'ok' : 'unavailable'} · hook=${capture.hookInstalled ? 'ok' : 'missing'} · foreground=${foregroundProcessText}`;
    const uiaDetail =
      capture.warnings.length > 0
        ? `${baseUiaDetail} · warnings=${capture.warnings.join('; ')}`
        : baseUiaDetail;

    let uiaItem: DiagnosticCheckItem;
    if (capture.state !== 'ready' || capture.errorMessage) {
      uiaItem = {
        id: 'uia',
        label: 'UIA 取词能力',
        status: capture.state === 'degraded' ? 'fail' : 'warn',
        summary: capture.errorMessage
          ? `取词服务暂未就绪（${capture.errorMessage}）`
          : `取词服务状态：${capture.state}`,
        detail: uiaDetail,
        nextStep:
          '请确认前台窗口非管理员提权进程或密码输入框；若连续重启降级，请重启应用并附上日志反馈。',
      };
    } else if (isMockAddon) {
      uiaItem = {
        id: 'uia',
        label: 'UIA 取词能力',
        status: isExplicitMockEnv ? 'warn' : 'fail',
        summary: isExplicitMockEnv
          ? '当前处于 Mock 取词模式（原生 UIA 与圆点未启用）'
          : '原生取词插件未加载（已降级为 Mock 模式）',
        detail: uiaDetail,
        nextStep: isExplicitMockEnv
          ? '已启用 SNAPWORD_NATIVE_MOCK=1；如需真实划词圆点与 UIA 取词，请取消该环境变量并确认存在 uia-probe.node。'
          : '缺少有效 uia-probe.node 原生插件，划词小圆点与 UIA 取词不可用。开发环境请执行 pnpm native:build 后重启应用；若为安装包请重新安装。',
      };
    } else if (!capture.uiaAvailable || !capture.hookInstalled) {
      uiaItem = {
        id: 'uia',
        label: 'UIA 取词能力',
        status: 'warn',
        summary: `取词服务状态：${capture.state}`,
        detail: uiaDetail,
        nextStep:
          '请确认前台窗口非管理员提权进程或密码输入框；若连续重启降级，请重启应用并附上日志反馈。',
      };
    } else {
      uiaItem = {
        id: 'uia',
        label: 'UIA 取词能力',
        status: 'pass',
        summary: 'UIA 与鼠标钩子就绪',
        detail: uiaDetail,
      };
    }

    // 3. 取词范围与白名单
    const whitelistItem: DiagnosticCheckItem = {
      id: 'whitelist',
      label: '取词范围与隐私保护',
      status: capture.isFullscreen ? 'warn' : 'pass',
      summary: capture.isFullscreen
        ? '当前检测到全屏应用（已静默抑制）'
        : '全程序取词 + 隐私拦截已启用',
      detail: `Chrome / Edge 138+ 优先验收 · 自动跳过密码框与全屏独占应用（当前前台: ${capture.foregroundProcess}）`,
      nextStep: capture.isFullscreen ? '退出全屏应用后即可恢复悬浮圆点取词。' : undefined,
    };

    // 4. 全局划词热键
    const hotkeyItem: DiagnosticCheckItem = {
      id: 'hotkey',
      label: '全局划词热键',
      status: hotkey.isRegistered ? 'pass' : 'fail',
      summary: hotkey.isRegistered
        ? `${hotkey.configuredHotkey} 已注册`
        : `${hotkey.configuredHotkey} 注册失败或被占用`,
      detail: `configured=${hotkey.configuredHotkey} · registered=${hotkey.registeredHotkey ?? 'none'}`,
      nextStep: hotkey.isRegistered
        ? undefined
        : '其他软件可能占用了该热键，请前往「取词与圆点」更换新的组合键并保存。',
    };

    // 5. 模型接口与凭据（绝不回显明文 Key）
    let apiItem: DiagnosticCheckItem;
    if (!primaryProvider) {
      apiItem = {
        id: 'api',
        label: '模型接口连通性',
        status: 'warn',
        summary: '主翻译模型未指派（离线词典模式可用）',
        detail: `主模型=未指派 · 决策模型=${judgeProvider ? judgeProvider.name : '跟随主模型'}（未指派）`,
        nextStep: '前往「模型与接口」添加服务商、配置 API Key 并指派主翻译模型。',
      };
    } else if (
      primaryProvider.protocol !== LOCAL_LLM_PROTOCOL &&
      !primaryProvider.apiKeyStatus.configured &&
      !isLocalEndpoint(primaryProvider.baseUrl)
    ) {
      apiItem = {
        id: 'api',
        label: '模型接口连通性',
        status: 'warn',
        summary: '主翻译模型未配置 API Key（离线词典模式可用）',
        detail: `服务商=${primaryProvider.name} · 模型=${primaryRef?.modelId ?? '-'} · 凭据状态=未配置 · 决策模型=${judgeProvider ? judgeProvider.name : '跟随主模型'}`,
        nextStep: '前往「模型与接口」为该服务商填入 API Key 并点击测试连接。',
      };
    } else if (primaryTest) {
      apiItem = {
        id: 'api',
        label: '模型接口连通性',
        status: primaryTest.ok ? 'pass' : 'fail',
        summary: primaryTest.ok
          ? `主模型已连通（${primaryTest.latencyMs} ms）`
          : '主模型连接测试失败',
        detail: `${sanitizeDiagnosticLogLine(primaryTest.message)} · Key来源=${primaryProvider.apiKeyStatus.source} (${primaryProvider.apiKeyStatus.masked})`,
        nextStep: primaryTest.ok
          ? undefined
          : '请检查「模型与接口」中的 Base URL、模型名、API Key 有效性或本地网络代理。',
      };
    } else {
      apiItem = {
        id: 'api',
        label: '模型接口连通性',
        status: 'pass',
        summary: `已配置主模型凭据（${primaryProvider.apiKeyStatus.masked || '本地端点免鉴权'}）`,
        detail: `Key来源=${primaryProvider.apiKeyStatus.source} · 服务商=${primaryProvider.name} · 决策模型=${judgeProvider ? judgeProvider.name : '跟随主模型'}（本次未发起远端连通探测）`,
      };
    }

    // 6. 系统网络代理（无服务商时 proxyRule 为 null → 按「未能读取系统代理策略」呈现）
    const normalizedProxy = proxyRule?.trim() || 'UNKNOWN';
    const isDirect = normalizedProxy.toUpperCase() === 'DIRECT';
    const proxyItem: DiagnosticCheckItem = {
      id: 'proxy',
      label: '系统网络代理',
      status: normalizedProxy === 'UNKNOWN' ? 'unknown' : 'pass',
      summary:
        normalizedProxy === 'UNKNOWN'
          ? '未能读取系统代理策略'
          : isDirect
            ? 'DIRECT（直连网络）'
            : `已检测到代理：${normalizedProxy}`,
      detail: `resolveProxy=${normalizedProxy}`,
      nextStep:
        normalizedProxy === 'UNKNOWN'
          ? '若请求超时，请检查 Windows 系统代理设置或代理客户端端口。'
          : undefined,
    };

    // 7. 本地词典与 SQLite 存储
    const storageOk = storage.dictAvailable && storage.dbReady;
    const storageItem: DiagnosticCheckItem = {
      id: 'storage',
      label: '本地词典与数据存储',
      status: storageOk ? 'pass' : 'fail',
      summary: storageOk ? '本地词典与 SQLite 数据库就绪' : '部分本地存储资源不可用',
      detail: `ecdict-core.db=${storage.dictAvailable ? 'ready' : 'missing'} · vocab.db=${storage.dbReady ? 'ready' : 'unavailable'}`,
      nextStep: storageOk
        ? undefined
        : '请检查安装目录下 resources/data/dict/ecdict-core.db 与用户数据目录读写权限。',
    };

    // 8. 最近错误日志（脱敏）
    const logsItem: DiagnosticCheckItem = {
      id: 'logs',
      label: '错误日志（最近 50 条）',
      status: recentErrors.length === 0 ? 'pass' : 'warn',
      summary:
        recentErrors.length === 0
          ? '近期未发现错误日志'
          : `发现 ${recentErrors.length} 条错误记录（已自动脱敏）`,
      detail: `日志目录：${logDirectory}`,
      nextStep:
        recentErrors.length > 0
          ? '可点击「复制诊断信息」附带脱敏错误日志排查，或「打开日志目录」查看完整文件。'
          : undefined,
    };

    return {
      checkedAt: new Date().toISOString(),
      appVersion,
      platform: process.platform,
      arch: process.arch,
      electronVersion,
      nodeVersion,
      chromeVersion,
      serviceVersion: capture.serviceVersion,
      addonVersion: capture.addonVersion,
      items: [
        versionItem,
        uiaItem,
        whitelistItem,
        hotkeyItem,
        apiItem,
        proxyItem,
        storageItem,
        logsItem,
      ],
      recentErrors,
      logDirectory,
    };
  }

  clearLogs(): ClearLogsResult {
    const logDir = this.deps.getLogDirectory();
    if (!logDir || !fs.existsSync(logDir)) {
      return { success: true, clearedFiles: 0 };
    }

    let clearedFiles = 0;
    const entries = fs.readdirSync(logDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const fullPath = path.join(logDir, entry.name);
      if (/^(main|renderer-[^.]+)\.log$/i.test(entry.name) || entry.name === 'traces.ndjson') {
        fs.writeFileSync(fullPath, '', 'utf8');
        clearedFiles += 1;
      } else if (/\.(log|ndjson|gz)(\.\d+)?$/i.test(entry.name)) {
        fs.unlinkSync(fullPath);
        clearedFiles += 1;
      }
    }

    getLogManager().scoped('DiagnosticsService').info('Diagnostic logs cleared by user');
    return { success: true, clearedFiles };
  }
}

export const diagnosticsService = new DiagnosticsService();
