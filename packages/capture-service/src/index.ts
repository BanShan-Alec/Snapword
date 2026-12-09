/**
 * `@app/capture-service` 唯一公开出口。
 *
 * 本包是「取词服务」的单一运行时产物来源：`dist/index.cjs` 既是 Electron utilityProcess
 * 里运行的取词守护进程入口，也是 Rust N-API 取词插件（`uia-probe.node`）的加载层。
 * 主进程只按包名解析它的路径并 fork，不 import 它的任何值。
 *
 * 单一入口是硬约束：入口若被拆成多个 chunk，打包器会把公共依赖折进先构建的那一个，
 * 令子进程入口反向 require 到别的东西（历史上曾把整个主进程 bootstrap 拖进子进程而崩溃）。
 */
import {
  calculateDotPosition,
  DOT_APPEAR_BUDGET_MS,
  DOT_DEBOUNCE_MS,
  DOT_HIT_SIZE,
  DOT_OFFSET,
  DOT_VISUAL_SIZE,
  type INativeAddon,
  type LoadNativeAddonOptions,
  loadNativeAddon,
  MockNativeAdapter,
  MockSelectionEmitter,
  type MockSelectionOptions,
  type NativeDiagnoseResult,
  type NativeDotEvent,
  type NativeForegroundInfo,
  type NativeProbeResult,
  RealNativeAdapter,
  resolveNativeAddonCandidates,
} from './native.ts';
import {
  CaptureService,
  type CaptureServiceOptions,
  getParentPort,
  type MessagePortLike,
} from './service.ts';

export {
  CaptureService,
  type CaptureServiceOptions,
  calculateDotPosition,
  DOT_APPEAR_BUDGET_MS,
  DOT_DEBOUNCE_MS,
  DOT_HIT_SIZE,
  DOT_OFFSET,
  DOT_VISUAL_SIZE,
  getParentPort,
  type INativeAddon,
  type LoadNativeAddonOptions,
  loadNativeAddon,
  type MessagePortLike,
  MockNativeAdapter,
  MockSelectionEmitter,
  type MockSelectionOptions,
  type NativeDiagnoseResult,
  type NativeDotEvent,
  type NativeForegroundInfo,
  type NativeProbeResult,
  RealNativeAdapter,
  resolveNativeAddonCandidates,
};

/**
 * 启动取词守护进程（utilityProcess 自启与手动启动共用同一条路径）。
 */
export function runCaptureService(port?: MessagePortLike): CaptureService {
  const service = new CaptureService({ port: port ?? getParentPort() ?? undefined });
  service.start();
  return service;
}

// utilityProcess 独立启动入口：只有真实跑在 utilityProcess 里（存在 parentPort）才自启，
// 主进程 / 单测 import 本模块时保持无副作用。
const parentPort = getParentPort();
if (parentPort) {
  runCaptureService(parentPort);
}
