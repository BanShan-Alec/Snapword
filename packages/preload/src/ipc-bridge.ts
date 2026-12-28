import type {
  ElectronApi,
  IpcEventChannel,
  IpcInvokeChannel,
  IpcStickyChannel,
} from '@app/shared/types/api';
import type { IpcCallOptions } from '@app/shared/types/telemetry';
import { createEventChannel, createStickyChannel } from './push-channels';
import { invokeTraced } from './telemetry/ipc-tracer';

/**
 * 桥接表：只列通道，不写实现。
 *
 * 键即通道——工厂按键生成转发器，「方法名 ↔ 通道」的手写配对在结构上不存在。
 * 若按旧写法逐个写 `xxx: (_payload, options) => invokeTraced(IPC_CHANNELS.YYY, ...)`，
 * 键名与通道是两句独立的话，写错其中一句编译器不会报任何错；工厂写法里通道只有一处：键。
 *
 * 三组数组都必须给（没有就传 `[]`）：若声明为可选键，未提供的键会被推断成约束里的
 * 完整联合类型，让生成的类型声称拥有并未实现的成员。
 */
export interface IpcBridgeTable {
  /** 请求-响应通道：payload 原样转发，Result 契约由主进程 handleTraced 保证 */
  readonly invoke: readonly IpcInvokeChannel[];
  /** 粘性推送通道（挂载即得最新快照） */
  readonly sticky: readonly IpcStickyChannel[];
  /** 普通事件推送通道（错过即错过） */
  readonly event: readonly IpcEventChannel[];
}

/**
 * 生成的成员类型直接取 `ElectronApi[通道]`，因此调用点无需逐项断言即可满足
 * `apiBridge: ElectronApi`——契约仍是唯一真源，工厂只是按键把实现补齐。
 */
export type IpcBridgeOf<T extends IpcBridgeTable> = {
  [C in Extract<keyof ElectronApi, T['invoke'][number]>]: ElectronApi[C];
} & {
  [C in Extract<keyof ElectronApi, T['sticky'][number]>]: ElectronApi[C];
} & {
  [C in Extract<keyof ElectronApi, T['event'][number]>]: ElectronApi[C];
};

export function defineIpcBridge<const T extends IpcBridgeTable>(table: T): IpcBridgeOf<T> {
  const bridge: Record<string, unknown> = {};

  // 请求-响应：payload 原样转发，参数形状与主进程 Zod schema 一致。无参通道渲染层传 undefined。
  for (const channel of table.invoke) {
    bridge[channel] = (payload: unknown, options?: IpcCallOptions) =>
      invokeTraced(channel, payload, options);
  }

  // 推送通道：与旧实现同一时机（模块求值期）建立监听，粘性缓存语义不变。
  for (const channel of table.sticky) {
    bridge[channel] = createStickyChannel(channel);
  }
  for (const channel of table.event) {
    bridge[channel] = createEventChannel(channel);
  }

  // 唯一一处断言：成员类型来自 ElectronApi[通道]（逐通道不同），实现按通道种类统一生成。
  // 它不覆盖「通道是否存在于契约」——那由 IpcBridgeTable 的元素类型与调用点的
  // `apiBridge: ElectronApi` 标注保证；也不覆盖「主进程是否注册了该通道」——
  // 那与旧实现一样由运行期 invoke 报错暴露。
  return bridge as IpcBridgeOf<T>;
}
