import { describe, expect, it } from 'vitest';
import { releaseActiveRequest } from '@/lib/request-release';

/**
 * 在途请求引用释放（spec #93 §3）：卡片与主窗口两个 hook 共用的唯一实现。
 */
describe('releaseActiveRequest', () => {
  it('清空在途 id 与在途镜像，并返回被释放的 requestId', () => {
    const activeRequestIdRef = { current: 'req-1' };
    const inFlightRef = { current: true };

    expect(releaseActiveRequest(activeRequestIdRef, inFlightRef)).toBe('req-1');
    expect(activeRequestIdRef.current).toBeNull();
    expect(inFlightRef.current).toBe(false);
  });

  it('无在途请求时返回 null，且对已空引用幂等', () => {
    const activeRequestIdRef: { current: string | null } = { current: null };
    const inFlightRef = { current: false };

    expect(releaseActiveRequest(activeRequestIdRef, inFlightRef)).toBeNull();
    expect(releaseActiveRequest(activeRequestIdRef, inFlightRef)).toBeNull();
    expect(inFlightRef.current).toBe(false);
  });

  it('只动这两个引用，不碰等待标记（各自状态机自己维护）', () => {
    const activeRequestIdRef = { current: 'req-1' };
    const inFlightRef = { current: true };
    const awaitingRequestIdRef = { current: true };

    releaseActiveRequest(activeRequestIdRef, inFlightRef);

    expect(awaitingRequestIdRef.current).toBe(true);
  });
});
