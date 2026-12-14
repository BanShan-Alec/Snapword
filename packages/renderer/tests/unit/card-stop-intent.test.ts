import { describe, expect, it } from 'vitest';
import {
  allowsResultEvent,
  NO_STOP_INTENT,
  resolveRequestIdBinding,
  resolveStopCommand,
} from '@/features/card/lib/stop-intent';

/**
 * 卡片「停止」竞态（spec #93 §3）：`translation.translate` 是异步 IPC，
 * 用户完全可能在「请求已发出、requestId 还没回来」的窗口期点下「停止」。
 */
describe('停止竞态：请求已发出但 requestId 未返回', () => {
  it('停止指令挂起意图：不立即中止（无 id），但已置「已停止」', () => {
    const { intent, abortRequestId } = resolveStopCommand(null);

    expect(abortRequestId).toBeNull();
    expect(intent).toEqual({ stopped: true, pendingAbort: true });
  });

  it('挂起意图期间迟到的 FINISH 不再允许改写结果态', () => {
    const { intent } = resolveStopCommand(null);

    expect(allowsResultEvent(intent)).toBe(false);
    // 未停止时事件照常写入
    expect(allowsResultEvent(NO_STOP_INTENT)).toBe(true);
  });

  it('id 一旦返回即补发 abort(user_stopped)，且不把已停止的 id 绑回在途引用', () => {
    const { intent } = resolveStopCommand(null);

    const binding = resolveRequestIdBinding(intent, 'req-late');

    expect(binding.abortRequestId).toBe('req-late');
    expect(binding.bindRequestId).toBeNull();
    // 补发后意图收敛为「已停止且无待办」
    expect(binding.intent).toEqual({ stopped: true, pendingAbort: false });
  });

  it('完整时序：停止 → 拒绝 FINISH → id 返回补发 abort', () => {
    // 1. 请求已发出，activeRequestId 仍为 null
    let intent = NO_STOP_INTENT;

    // 2. 用户点「停止」
    const stop = resolveStopCommand(null);
    intent = stop.intent;
    const abortCalls: string[] = [];
    if (stop.abortRequestId) abortCalls.push(stop.abortRequestId);

    // 3. 缓存命中 / 合并回放的 FINISH 迟到：必须被拒绝，不得把完整结果盖到已停止态
    expect(allowsResultEvent(intent)).toBe(false);

    // 4. translate 返回 requestId：补发中止
    const binding = resolveRequestIdBinding(intent, 'req-late');
    intent = binding.intent;
    if (binding.abortRequestId) abortCalls.push(binding.abortRequestId);

    expect(abortCalls).toEqual(['req-late']);
    expect(allowsResultEvent(intent)).toBe(false);
  });
});

describe('停止：requestId 已知时立即中止', () => {
  it('直接返回待中止 id，不挂起意图', () => {
    const { intent, abortRequestId } = resolveStopCommand('req-known');

    expect(abortRequestId).toBe('req-known');
    expect(intent).toEqual({ stopped: true, pendingAbort: false });
  });

  it('已中止的请求再次收到 id 绑定时不再重复补发', () => {
    const { intent } = resolveStopCommand('req-known');

    const binding = resolveRequestIdBinding(intent, 'req-known');

    expect(binding.abortRequestId).toBeNull();
    expect(binding.bindRequestId).toBeNull();
    expect(allowsResultEvent(binding.intent)).toBe(false);
  });
});

describe('正常在途请求：返回的 id 绑回在途引用', () => {
  it('无停止意图时不产生 abort，requestId 正常绑定', () => {
    const binding = resolveRequestIdBinding(NO_STOP_INTENT, 'req-ok');

    expect(binding).toEqual({
      intent: NO_STOP_INTENT,
      bindRequestId: 'req-ok',
      abortRequestId: null,
    });
  });
});
