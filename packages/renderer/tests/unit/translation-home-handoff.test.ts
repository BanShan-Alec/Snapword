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
    expect(hookSource).toMatch(
      /callIpc\(IPC_CHANNELS\.HISTORY_GET,\s*\{\s*id: handoffRequestId\s*\}\)/,
    );
    expect(hookSource).toContain('decideHandoffBackfill');
    expect(hookSource).toMatch(/outcome\.kind !== 'applied'/);
    // 回填后按 status 决定是否进已停止态，并落结果
    expect(hookSource).toMatch(/outcome\.status === 'aborted'/);
  });

  it('订阅 translation.onAborted：命中当前请求即停流并保留已输出片段', () => {
    expect(hookSource).toMatch(/subscribeIpc\(\s*IPC_CHANNELS\.TRANSLATION_EVENT_ABORTED/);
    // 归属判据与其余流式事件同源（工单 #100 B1）；未知 id 不得把本窗口切成已停止
    expect(hookSource).toMatch(
      /if \(!ownsEvent\(event\.requestId\)\) return;[\s\S]{0,300}?setIsLoading\(false\)[\s\S]{0,200}?setIsStopped\(true\)/,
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
    expect(replaySlice).not.toContain('callIpc(IPC_CHANNELS.TRANSLATION_TRANSLATE');
  });

  it('abortReason 透出给结果区，并随新的翻译 / 清空 / 交接复位', () => {
    expect(hookSource).toMatch(/abortReason,\n/);
    expect(featureSource).toContain('abortReason={abortReason}');
    expect(hookSource).toMatch(/setAbortReason\(null\)/);
  });
});

describe('缓存命中 / 合并回放的推送早于 requestId 返回：主窗口不得卡 Loading（工单 #100 B1）', () => {
  it('事件归属统一走共用判据，禁止残留纯身份匹配', () => {
    expect(hookSource).toContain("from '@/lib/translation-event'");
    expect(hookSource).toContain('shouldHandleTranslationEvent');
    expect(hookSource).toContain('awaitingRequestIdRef');
    // 旧的纯身份匹配守卫必须全部退场（含 chunk / localReady / decided / finish / error）
    expect(hookSource).not.toContain('event.requestId === activeRequestIdRef.current');
  });

  it('等待期标记在 invoke 前后成对开关，且终态事件清空在途引用', () => {
    expect(hookSource).toMatch(/awaitingRequestIdRef\.current = true;/);
    expect(hookSource).toMatch(/finally\s*\{[\s\S]{0,120}?awaitingRequestIdRef\.current = false;/);
    // FINISH / ERROR / ABORTED 都必须释放在途引用（`@/lib/request-release` 单一实现），
    // 避免把已终结 id 写回在途引用
    const finishSlice = hookSource.slice(
      hookSource.indexOf('IPC_CHANNELS.TRANSLATION_EVENT_FINISH'),
      hookSource.indexOf('IPC_CHANNELS.TRANSLATION_EVENT_ERROR'),
    );
    expect(finishSlice).toContain('releaseActiveRequest(activeRequestIdRef, inFlightRef)');
    expect(finishSlice).toContain('setIsLoading(false);');
  });

  it('translate 返回后仅在仍在途时回写 requestId，缓存命中的 FINISH 不会被覆盖成 Loading', () => {
    expect(hookSource).toMatch(/if \(data\?\.requestId && inFlightRef\.current\)/);
    expect(hookSource).toContain('activeRequestIdRef.current = data.requestId;');
  });
});
