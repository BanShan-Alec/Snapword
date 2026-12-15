import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DipPoint, DipRect, SelectionPayload } from '@app/shared/schemas/capture';
import { isExplicitCaptureMockEnv } from '@app/shared/utils/capture-mock';

// 模块作用域推导单一真源：优先 import.meta.dirname，非 ESM 转译环境回落 fileURLToPath
const currentDir =
  typeof import.meta.dirname === 'string'
    ? import.meta.dirname
    : path.dirname(fileURLToPath(import.meta.url));

// ─────────────────────────────────────────────────────────────────────────────
// 圆点几何（RD-01 / IA-01）
// ─────────────────────────────────────────────────────────────────────────────

export const DOT_VISUAL_SIZE = 20;
export const DOT_HIT_SIZE = 48;
export const DOT_OFFSET = 8;
export const DOT_DEBOUNCE_MS = 300;
export const DOT_APPEAR_BUDGET_MS = 120;

/**
 * 依据 PRD RD-01 规范计算圆点坐标与越界翻转
 * 优先级顺序：
 * 1. 选区右下
 * 2. 选区左上
 * 3. 选区右侧垂直居中
 * 4. 鼠标指针右下
 * 5. 屏幕中央兜底
 */
export function calculateDotPosition(
  selectionRect: DipRect,
  pointer: DipPoint,
  screenWidth: number,
  screenHeight: number,
): DipPoint {
  const dotW = DOT_HIT_SIZE;
  const dotH = DOT_HIT_SIZE;
  const offset = DOT_OFFSET;

  // 优先级 1：选区右下 (selection bottom-right)
  const x1 = selectionRect.x + selectionRect.width + offset;
  const y1 = selectionRect.y + selectionRect.height + offset;
  if (x1 + dotW <= screenWidth && y1 + dotH <= screenHeight && x1 >= 0 && y1 >= 0) {
    return { x: x1, y: y1 };
  }

  // 优先级 2：选区左上 (selection top-left)
  const x2 = selectionRect.x - dotW - offset;
  const y2 = selectionRect.y - dotH - offset;
  if (x2 >= 0 && y2 >= 0 && x2 + dotW <= screenWidth && y2 + dotH <= screenHeight) {
    return { x: x2, y: y2 };
  }

  // 优先级 3：选区右侧垂直居中 (selection right-center)
  const x3 = selectionRect.x + selectionRect.width + offset;
  const y3 = selectionRect.y + (selectionRect.height - dotH) / 2;
  if (x3 + dotW <= screenWidth && y3 >= 0 && y3 + dotH <= screenHeight) {
    return { x: x3, y: y3 };
  }

  // 优先级 4：鼠标指针右下 (pointer bottom-right)
  const x4 = pointer.x + offset;
  const y4 = pointer.y + offset;
  if (x4 + dotW <= screenWidth && y4 + dotH <= screenHeight && x4 >= 0 && y4 >= 0) {
    return { x: x4, y: y4 };
  }

  // 优先级 5：屏幕中央兜底 (screen center fallback)
  return {
    x: (screenWidth - dotW) / 2,
    y: (screenHeight - dotH) / 2,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 原生 Addon 公开契约（主进程只依赖此契约，不再感知 .node 路径或 Cargo 布局）
// ─────────────────────────────────────────────────────────────────────────────

export interface NativeProbeResult {
  success: boolean;
  errorCode?: string | null;
  errorMessage?: string | null;
  source: 'hotkey' | 'dot';
  seq: number;
  text: string;
  textTruncated: boolean;
  rects: DipRect[];
  anchor: DipPoint;
  pointer: DipPoint;
  processName: string;
  processId: number;
  windowTitle: string;
  paragraph: string;
  paragraphError?: string | null;
  paragraphTruncated: boolean;
  capturedAt: string;
  elapsedMs: number;
  dpiScale: number;
  coordinateSpace: 'dip';
  selectionRanges: number;
  isEnglish: boolean;
  warnings: string[];
}

export interface NativeForegroundInfo {
  processName: string;
  processId: number;
  windowTitle: string;
  isFullscreen: boolean;
}

export interface NativeDiagnoseResult {
  uiaAvailable: boolean;
  hookInstalled: boolean;
  dotVisible: boolean;
  foreground?: NativeForegroundInfo | null;
  addonVersion: string;
  osVersion: string;
  dpiScale: number;
  warnings: string[];
}

export interface NativeDotEvent {
  eventType: 'shown' | 'clicked' | 'hidden' | 'foreground_changed';
  seq: number;
  reason?: string;
  payload?: NativeProbeResult;
  foreground?: NativeForegroundInfo;
}

export interface INativeAddon {
  readonly isMock: boolean;
  probeSelection(timeoutMs?: number): NativeProbeResult;
  probeSelectionDetailed(timeoutMs?: number, windowTitle?: string): NativeProbeResult;
  probeExpandUnits(
    timeoutMs?: number,
    windowTitle?: string,
  ): Array<{ unitName: string; charCount: number; textSample: string }>;
  probeRangeFromPoint(
    x: number,
    y: number,
    timeoutMs?: number,
    windowTitle?: string,
  ): NativeProbeResult;
  startDot(callback: (event: NativeDotEvent) => void): void;
  stopDot(): void;
  hideDot(): void;
  setDotTheme(isDark: boolean): void;
  setDotAppearance(showLogo: boolean, inverted: boolean): void;
  diagnose(): NativeDiagnoseResult;
}

// ─────────────────────────────────────────────────────────────────────────────
// Mock 选区发射器（无 Rust / 非 Windows / 测试环境降级用）
// ─────────────────────────────────────────────────────────────────────────────

export interface MockSelectionOptions {
  source?: 'hotkey' | 'dot';
  text?: string;
  paragraph?: string;
  processName?: string;
  processId?: number;
  windowTitle?: string;
  rects?: DipRect[];
  anchor?: DipPoint;
  pointer?: DipPoint;
  dpiScale?: number;
  elapsedMs?: number;
  warnings?: string[];
}

/**
 * Mock 选区发射器 (MockSelectionEmitter)
 * 在缺少 Native Addon 环境下派发符合 B-02 IPC 协议与 DIP 屏幕坐标系规范的模拟数据
 */
export class MockSelectionEmitter {
  private currentSeq = 0;

  /** 获取递增序号 */
  public nextSeq(): number {
    this.currentSeq += 1;
    return this.currentSeq;
  }

  /** 当前序号 */
  public getSeq(): number {
    return this.currentSeq;
  }

  /** 重置序号（主要供测试使用） */
  public resetSeq(): void {
    this.currentSeq = 0;
  }

  /** 生成符合 DIP 规范的标准模拟选区数据 */
  public createMockSelection(options?: MockSelectionOptions): SelectionPayload {
    const seq = this.nextSeq();
    const source = options?.source ?? 'hotkey';
    const text = options?.text ?? 'Snapword';
    const paragraph =
      options?.paragraph ??
      'Snapword is an efficient, context-aware smart dictionary and translation tool.';
    const processName = options?.processName ?? 'chrome.exe';
    const processId = options?.processId ?? 12345;
    const windowTitle = options?.windowTitle ?? 'GitHub — Snapword Project';
    const dpiScale = options?.dpiScale ?? 1.0;
    const elapsedMs = options?.elapsedMs ?? 15.0;

    // DIP 屏幕坐标模拟：左上角 (512, 320)，宽度 48，高度 22
    // 空数组兜底：rects=[] 时 lastRect 为 undefined 会抛 TypeError（OCR 评审）
    const rects: DipRect[] =
      options?.rects && options.rects.length > 0
        ? options.rects
        : [{ x: 512, y: 320, width: 48, height: 22 }];

    // 锚点规则（B-02 §2.2）：最后一个 rect 的左下角向下 8 DIP
    const lastRect = rects[rects.length - 1];
    const anchor: DipPoint = options?.anchor ?? {
      x: lastRect.x,
      y: lastRect.y + lastRect.height + 8,
    };

    // 鼠标释放点 (DIP)
    const pointer: DipPoint = options?.pointer ?? {
      x: lastRect.x + lastRect.width / 2,
      y: lastRect.y + lastRect.height / 2,
    };

    return {
      source,
      seq,
      text,
      textTruncated: false,
      rects,
      anchor,
      pointer,
      processName,
      processId,
      windowTitle,
      paragraph,
      paragraphError: null,
      paragraphTruncated: false,
      capturedAt: new Date().toISOString(),
      elapsedMs,
      dpiScale,
      coordinateSpace: 'dip',
      selectionRanges: 1,
      warnings: options?.warnings ?? [],
    };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 真实 N-API 适配器
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 真实 Rust 原生 N-API Addon 适配包装类
 */
export class RealNativeAdapter implements INativeAddon {
  public readonly isMock = false;
  // biome-ignore lint/suspicious/noExplicitAny: native binding interface
  private readonly raw: any;

  // biome-ignore lint/suspicious/noExplicitAny: native binding interface
  constructor(rawAddon: any) {
    this.raw = rawAddon;
  }

  /** 原生 Addon 方法缺失（版本不匹配）时的结构完整错误结果 */
  private static missingMethodResult(source: 'hotkey' | 'dot'): NativeProbeResult {
    return {
      success: false,
      errorCode: 'ERR_ADDON_METHOD_MISSING',
      errorMessage: '原生 Addon 方法缺失（版本不匹配），已降级返回错误结果',
      source,
      seq: 0,
      text: '',
      textTruncated: false,
      rects: [],
      anchor: { x: 0, y: 0 },
      pointer: { x: 0, y: 0 },
      processName: '',
      processId: 0,
      windowTitle: '',
      paragraph: '',
      paragraphError: null,
      paragraphTruncated: false,
      capturedAt: new Date().toISOString(),
      elapsedMs: 0,
      dpiScale: 1.0,
      coordinateSpace: 'dip',
      selectionRanges: 0,
      isEnglish: false,
      warnings: ['原生 Addon 方法缺失，已降级返回错误结果'],
    };
  }

  public probeSelection(timeoutMs?: number): NativeProbeResult {
    if (typeof this.raw.probeSelection !== 'function') {
      return RealNativeAdapter.missingMethodResult('hotkey');
    }
    return this.raw.probeSelection(timeoutMs);
  }

  public probeSelectionDetailed(timeoutMs?: number, windowTitle?: string): NativeProbeResult {
    if (typeof this.raw.probeSelectionDetailed !== 'function') {
      // 方法缺失时降级为基础探测，保证调用方拿到结构完整的错误结果
      return this.probeSelection(timeoutMs);
    }
    return this.raw.probeSelectionDetailed(timeoutMs, windowTitle);
  }

  public probeExpandUnits(
    timeoutMs?: number,
    windowTitle?: string,
  ): Array<{ unitName: string; charCount: number; textSample: string }> {
    if (typeof this.raw.probeExpandUnits !== 'function') {
      return [];
    }
    return this.raw.probeExpandUnits(timeoutMs, windowTitle);
  }

  public probeRangeFromPoint(
    x: number,
    y: number,
    timeoutMs?: number,
    windowTitle?: string,
  ): NativeProbeResult {
    if (typeof this.raw.probeRangeFromPoint !== 'function') {
      const res = this.probeSelection(timeoutMs);
      res.pointer = { x, y };
      return res;
    }
    return this.raw.probeRangeFromPoint(x, y, timeoutMs, windowTitle);
  }

  public startDot(callback: (event: NativeDotEvent) => void): void {
    // biome-ignore lint/suspicious/noExplicitAny: N-API threadsafe callback unpacking (err, data) vs (data)
    this.raw.startDot((...args: any[]) => {
      const evt =
        args.length > 1 && (args[0] === null || args[0] === undefined) ? args[1] : (args[0] ?? {});
      callback(evt);
    });
  }

  public stopDot(): void {
    if (typeof this.raw.stopDot === 'function') {
      this.raw.stopDot();
    }
  }

  public hideDot(): void {
    if (typeof this.raw.hideDot === 'function') {
      this.raw.hideDot();
    }
  }

  public setDotTheme(isDark: boolean): void {
    if (typeof this.raw.setDotTheme === 'function') {
      this.raw.setDotTheme(isDark);
    }
  }

  public setDotAppearance(showLogo: boolean, inverted: boolean): void {
    if (typeof this.raw.setDotAppearance === 'function') {
      this.raw.setDotAppearance(showLogo, inverted);
    }
  }

  public diagnose(): NativeDiagnoseResult {
    if (typeof this.raw.diagnose !== 'function') {
      return {
        uiaAvailable: false,
        hookInstalled: false,
        dotVisible: false,
        foreground: null,
        addonVersion: 'unknown',
        osVersion: process.platform,
        dpiScale: 1.0,
        warnings: ['原生 Addon 缺少 diagnose 方法（版本不匹配）'],
      };
    }
    return this.raw.diagnose();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Mock 降级适配器
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Mock 降级适配器：在无 MSVC/Rust 编译环境或非 Windows 平台时保证测试与 CI 100% 顺畅执行
 */
export class MockNativeAdapter implements INativeAddon {
  public readonly isMock = true;
  private readonly mockEmitter = new MockSelectionEmitter();
  private readonly fallbackWarnings: string[];
  private dotVisible = false;
  private dotCallback: ((event: NativeDotEvent) => void) | null = null;
  private seq = 1;

  constructor(fallbackWarnings: string[] = []) {
    this.fallbackWarnings = fallbackWarnings;
  }

  public probeSelection(_timeoutMs?: number): NativeProbeResult {
    const mock = this.mockEmitter.createMockSelection({ source: 'hotkey' });
    return this.toProbeResult(mock, 'hotkey', this.seq++);
  }

  /** SelectionPayload → NativeProbeResult 公共映射（OCR 评审：消除重复字段赋值） */
  private toProbeResult(
    mock: SelectionPayload,
    source: 'hotkey' | 'dot',
    seq: number,
  ): NativeProbeResult {
    return {
      success: true,
      errorCode: null,
      errorMessage: null,
      source,
      seq,
      text: mock.text,
      textTruncated: mock.textTruncated,
      rects: mock.rects,
      anchor: mock.anchor,
      pointer: mock.pointer,
      processName: mock.processName,
      processId: mock.processId,
      windowTitle: mock.windowTitle,
      paragraph: mock.paragraph,
      paragraphError: mock.paragraphError,
      paragraphTruncated: mock.paragraphTruncated,
      capturedAt: mock.capturedAt,
      elapsedMs: mock.elapsedMs,
      dpiScale: mock.dpiScale,
      coordinateSpace: 'dip',
      selectionRanges: mock.selectionRanges,
      isEnglish: true,
      warnings: [],
    };
  }

  public probeSelectionDetailed(timeoutMs?: number, _windowTitle?: string): NativeProbeResult {
    return this.probeSelection(timeoutMs);
  }

  public probeExpandUnits(
    _timeoutMs?: number,
    _windowTitle?: string,
  ): Array<{ unitName: string; charCount: number; textSample: string }> {
    return [
      { unitName: 'Word', charCount: 6, textSample: 'thread' },
      {
        unitName: 'Paragraph',
        charCount: 40,
        textSample: 'A long thread about distributed systems.',
      },
    ];
  }

  public probeRangeFromPoint(
    x: number,
    y: number,
    timeoutMs?: number,
    _windowTitle?: string,
  ): NativeProbeResult {
    const res = this.probeSelection(timeoutMs);
    res.pointer = { x, y };
    return res;
  }

  public startDot(callback: (event: NativeDotEvent) => void): void {
    this.dotCallback = callback;
    this.dotVisible = true;
  }

  public stopDot(): void {
    this.dotVisible = false;
    this.dotCallback = null;
  }

  public hideDot(): void {
    if (this.dotVisible) {
      this.dotVisible = false;
      this.dotCallback?.({
        eventType: 'hidden',
        seq: this.seq,
        reason: 'outside_click',
      });
    }
  }

  public setDotTheme(_isDark: boolean): void {
    // mock no-op
  }

  public setDotAppearance(_showLogo: boolean, _inverted: boolean): void {
    // mock no-op
  }

  public diagnose(): NativeDiagnoseResult {
    return {
      uiaAvailable: true,
      hookInstalled: true,
      dotVisible: this.dotVisible,
      foreground: {
        processName: 'chrome.exe',
        processId: 12345,
        windowTitle: 'Example — Google Chrome',
        isFullscreen: false,
      },
      addonVersion: '1.0.0-mock',
      osVersion: process.platform,
      dpiScale: 1.0,
      warnings: [...this.fallbackWarnings],
    };
  }

  /** 测试辅助：模拟触发圆点浮现 */
  public triggerMockDotShown(seq?: number): void {
    if (this.dotCallback) {
      this.dotVisible = true;
      this.dotCallback({
        eventType: 'shown',
        seq: seq ?? this.seq++,
      });
    }
  }

  /** 测试辅助：模拟触发圆点点击 */
  public triggerMockDotClick(override?: Partial<SelectionPayload>): void {
    if (this.dotCallback) {
      const seq = override?.seq ?? this.seq++;
      const mock = this.mockEmitter.createMockSelection({
        source: 'dot',
        ...override,
      });
      mock.seq = seq;

      this.dotCallback({
        eventType: 'clicked',
        seq,
        payload: this.toProbeResult(mock, 'dot', seq),
      });
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 原生 Addon 定位与加载（唯一知晓 .node / Cargo 输出布局的模块）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 解析原生 Addon 路径候选集。
 * 所有候选路径均相对本包自身推导（`__dirname`），主进程无需再感知任何物理路径：
 * - `dist/uia-probe.node`：构建/打包态产物（打包后位于
 *   `app.asar.unpacked/node_modules/@app/capture-service/dist/uia-probe.node`）
 * - `native/target/{release,debug}/...`：开发态 cargo 编译产物
 */
export function resolveNativeAddonCandidates(): string[] {
  const candidates: string[] = [];
  const pkgRoot = path.resolve(currentDir, '..');

  // 1. 与本模块同目录（dist 产物；打包态由 Electron 透明重定向到 app.asar.unpacked）
  candidates.push(path.join(currentDir, 'uia-probe.node'));
  candidates.push(path.join(currentDir, 'uia_probe_addon.dll'));

  // 2. 打包态：显式指向 app.asar.unpacked 内自身的解包产物（**/*.node 解包规则）
  const resourcesPath = (process as unknown as { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    candidates.push(
      path.join(
        resourcesPath,
        'app.asar.unpacked',
        'node_modules',
        '@app',
        'capture-service',
        'dist',
        'uia-probe.node',
      ),
    );
  }

  // 3. 开发态：包内 Cargo 输出目录
  for (const profile of ['release', 'debug']) {
    candidates.push(path.join(pkgRoot, 'native', 'target', profile, 'uia-probe.node'));
    candidates.push(path.join(pkgRoot, 'native', 'target', profile, 'uia_probe_addon.dll'));
  }

  return Array.from(new Set(candidates));
}

export interface LoadNativeAddonOptions {
  forceMock?: boolean;
}

/**
 * 加载原生 Addon 或无缝降级为 Mock Adapter
 */
export function loadNativeAddon(options?: LoadNativeAddonOptions): INativeAddon {
  if (
    options?.forceMock ||
    isExplicitCaptureMockEnv(process.env) ||
    (process.env.VITEST && !process.env.SNAPWORD_FORCE_NATIVE && options?.forceMock !== false)
  ) {
    return new MockNativeAdapter();
  }

  if (process.platform !== 'win32') {
    return new MockNativeAdapter([
      'Native addon is only supported on Windows; running in mock mode',
    ]);
  }

  for (const candidate of resolveNativeAddonCandidates()) {
    let loadPath = candidate;

    // cargo 产物为 .dll，加载前重命名为 .node 同级文件
    if (candidate.endsWith('.dll')) {
      if (!fs.existsSync(candidate)) {
        continue;
      }
      loadPath = candidate.replace(/uia_probe_addon\.dll$/, 'uia-probe.node');
      try {
        fs.copyFileSync(candidate, loadPath);
      } catch {
        // 忽略重命名失败，直接尝试加载原始候选
        loadPath = candidate;
      }
    }

    if (!fs.existsSync(loadPath)) {
      continue;
    }

    try {
      const dynamicRequire = createRequire(import.meta.url);
      const addon = dynamicRequire(loadPath);
      if (addon && typeof addon.probeSelection === 'function') {
        return new RealNativeAdapter(addon);
      }
    } catch (err) {
      // 继续尝试下一个候选路径
      console.warn(`[native-addon] Failed to load native addon from ${loadPath}:`, err);
    }
  }

  // 未找到或加载失败时降级
  console.warn(
    '[native-addon] Native addon uia-probe.node not found or failed to load; falling back to MockNativeAdapter.',
  );
  return new MockNativeAdapter([
    'Native addon uia-probe.node not found or failed to load; run `pnpm native:build`',
  ]);
}
