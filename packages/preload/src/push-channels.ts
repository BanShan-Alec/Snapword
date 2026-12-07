import type {
  EventChannelSubscriber,
  StickyEventSubscriber,
  Unsubscribe,
} from '@app/shared/types/api';
import { ipcRenderer } from 'electron';

/**
 * 创建基于 Preload 闭包的粘性事件通道（Sticky Event Channel）
 *
 * 核心机制：
 * 1. Preload 加载后常驻监听目标 IPC 通道，自动缓存最新的事件数据；
 * 2. 任何新监听器注册时，若已有已到达的缓存事件，立即通过微任务（queueMicrotask）向其重放；
 * 3. 彻底消除主进程先发推与渲染层 React 挂载迟到导致的时序竞争（Race Condition）。
 */
export function createStickyChannel<T>(channel: string): StickyEventSubscriber<T> {
  let latestData: T | null = null;
  const listeners = new Set<(data: T) => void>();

  ipcRenderer.on(channel, (_event: Electron.IpcRendererEvent, data: T) => {
    latestData = data;
    for (const listener of listeners) {
      try {
        listener(data);
      } catch (err) {
        console.error(`[preload] Error in sticky listener for "${channel}":`, err);
      }
    }
  });

  const subscribe = (callback: (data: T) => void): Unsubscribe => {
    listeners.add(callback);

    if (latestData !== null) {
      const cached = latestData;
      queueMicrotask(() => {
        // 引用相等守卫：订阅到重放之间若有新事件送达，实时路径已投递更新的数据，
        // 此时重放旧缓存会让监听器状态倒退；IPC 每次投递都是新对象，同值不会误判
        if (listeners.has(callback) && latestData === cached) {
          try {
            callback(cached);
          } catch (err) {
            console.error(`[preload] Error in sticky listener for "${channel}":`, err);
          }
        }
      });
    }

    return () => {
      listeners.delete(callback);
    };
  };

  return subscribe as StickyEventSubscriber<T>;
}

/**
 * 创建普通事件推送通道（Event Channel）：标准发布订阅，错过即错过，订阅与取消成对管理底层监听。
 * 载荷契约：主进程 send 什么就回调什么——void 通道主进程不传 payload，回调以零参/undefined 形式收到
 * （消费方无感）；非 void 通道若主进程漏传 payload，undefined 会如实透传给 (data: T) => void，
 * 让问题在消费方尽早暴露而非被零参调用静默掩埋。类型擦除后无法区分 void/非 void，故不做分支。
 * 需要「挂载即得最新快照」的状态型推送请改用 createStickyChannel。
 */
export function createEventChannel<T = void>(channel: string): EventChannelSubscriber<T> {
  const subscribe = (callback: (...args: unknown[]) => void): Unsubscribe => {
    const listener = (_event: Electron.IpcRendererEvent, data: unknown) => {
      try {
        callback(data);
      } catch (err) {
        console.error(`[preload] Error in event channel listener for "${channel}":`, err);
      }
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  };

  return subscribe as EventChannelSubscriber<T>;
}
