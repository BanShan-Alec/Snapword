import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * spec #93（工单 #99）：主窗口 `useTranslation` 的跨窗口请求生命周期装配契约。
 *
 * hook 无法在 node 环境挂载（无 RTL / 无 DOM），因此判据分两层：
 * - 判定逻辑本身在 `translation-lifecycle.test.ts` 用纯函数覆盖；
 * - 本文件守住「hook 与结果区确实按这些判据接线」——少一行订阅、少一个 reason、
 *   少传一个 prop 都会静默退化成交互 bug，必须靠源码契约拦截。
 */

const hookSource = readFileSync(
  fileURLToPath(new URL('../../src/features/translation/hooks/useTranslation.ts', import.meta.url)),
  'utf8',
);
const featureSource = readFileSync(
  fileURLToPath(new URL('../../src/features/translation/index.tsx', import.meta.url)),
  'utf8',
);

describe('主窗口无缝接管划词卡片在途请求', () => {
  it('card.onOpenInHome 按「inFlight + requestId」绑定 activeRequestIdRef 并承接快照', () => {
    expect(hookSource).toContain("import { callIpc, IpcError, subscribeIpc } from '@/lib/ipc'");
    expect(hookSource).toContain('resolveHandoffRequestId');
    expect(hookSource).toContain('activeRequestIdRef.current = handoffRequestId');
    expect(hookSource).toContain('setStreamingText(payload.streamingText');
    expect(hookSource).toContain('setLookupPhase(payload.lookupPhase)');
    // 旧的伪错误交接态必须彻底消失
    expect(hookSource).not.toContain('payload.aborted');
    expect(hookSource).not.toContain('划词卡片中的翻译请求已中止');
  });

  it('交接竞态用 history.get({ id }) 幂等回填，判据走 decideHandoffBackfill', () => {
    expect(hookSource).toMatch(/callIpc\('history\.get',\s*\{\s*id: handoffRequestId\s*\}\)/);
    expect(hookSource).toContain('decideHandoffBackfill');
    expect(hookSource).toMatch(/outcome\.kind !== 'applied'/);
    // 回填后按 status 决定是否进已停止态，并落结果
    expect(hookSource).toMatch(/outcome\.status === 'aborted'/);
  });

  it('订阅 translation.onAborted：命中当前请求即停流并保留已输出片段', () => {
    expect(hookSource).toMatch(/subscribeIpc\(\s*'translation\.onAborted'/);
    expect(hookSource).toMatch(
      /event\.requestId !== activeRequestIdRef\.current\)\s*return[\s\S]{0,200}?setIsLoading\(false\)[\s\S]{0,200}?setIsStopped\(true\)/,
    );
    expect(hookSource).toContain('unbindAborted()');
  });
});

describe('终止原因显式传递', () => {
  it('「停止」按钮传 reason=user_stopped，发起新翻译取代旧请求传 reason=superseded', () => {
    expect(hookSource).toMatch(/reason: 'user_stopped'/);
    expect(hookSource).toMatch(/reason: 'superseded'/);
  });

  it('取消请求不再依赖 abort 的 success 语义（只发请求不读返回值）', () => {
    expect(hookSource).not.toMatch(/abort\([^)]*\)\.success/);
  });
});

describe('「重试 / 重新翻译」显式绕过缓存', () => {
  it('翻译入参带 bypassCache: true 且只由重试入口触发', () => {
    expect(hookSource).toMatch(/bypassCache/);
    expect(hookSource).toMatch(/handleRetranslate/);
    expect(hookSource).toMatch(/runTranslate\(\{\s*bypassCache: true\s*\}\)/);
  });

  it('结果区「重试 / 重新翻译」接到带 bypassCache 的入口，而非普通翻译', () => {
    expect(featureSource).toContain('onRetry={handleRetranslate}');
  });
});

describe('点开已终止历史记录：只回填不发请求', () => {
  it('handleReplay 用 resolveHistoryReplayFlags 归一终止原因并写入状态', () => {
    expect(hookSource).toContain('resolveHistoryReplayFlags(item)');
    expect(hookSource).toContain('setAbortReason(replayFlags.abortReason)');
    // 回看不自动发起翻译：handleReplay 里不得出现 translate 调用
    const replaySlice = hookSource.slice(
      hookSource.indexOf('const handleReplay'),
      hookSource.indexOf('const toggleResultFavorite'),
    );
    expect(replaySlice).not.toContain("callIpc('translation.translate'");
  });

  it('abortReason 透出给结果区，并随新的翻译 / 清空 / 交接复位', () => {
    expect(hookSource).toMatch(/abortReason,\n/);
    expect(featureSource).toContain('abortReason={abortReason}');
    expect(hookSource).toMatch(/setAbortReason\(null\)/);
  });
});
