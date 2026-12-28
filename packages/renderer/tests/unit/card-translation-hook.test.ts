import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const hookSource = readFileSync(
  'packages/renderer/src/features/card/hooks/useCardTranslation.ts',
  'utf-8',
);

const cardFeatureSource = readFileSync('packages/renderer/src/features/card/index.tsx', 'utf-8');

/** 截取 `const <name> = ... ` 箭头函数的函数体（按花括号配平），避免整文件正则误伤 */
function arrowFunctionBody(source: string, name: string): string {
  const startIndex = source.indexOf(`const ${name} = `);
  expect(startIndex, `未找到 ${name}`).toBeGreaterThan(-1);
  const bodyStart = source.indexOf('{', source.indexOf('=>', startIndex));
  expect(bodyStart, `${name} 不是花括号函数体`).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = bodyStart; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(bodyStart, i + 1);
    }
  }
  throw new Error(`${name} 函数体未闭合`);
}

describe('useCardTranslation 请求生命周期与兜底承接（spec #93 §3 / §5.5 / #98）', () => {
  describe('关窗 / 切主窗口不再中止在途请求', () => {
    it('hideCard 只发 card.hide，不碰 requestId 与 translation.abort', () => {
      const body = arrowFunctionBody(hookSource, 'hideCard');
      expect(body).toContain('callIpc(IPC_CHANNELS.CARD_HIDE)');
      expect(body).not.toContain('abort');
      expect(body).not.toContain('stopTranslation');
      expect(body).not.toContain('activeRequestIdRef');
    });

    it('openInHome 只做交接，不中止请求、不清空 activeRequestIdRef', () => {
      const body = arrowFunctionBody(hookSource, 'openInHome');
      expect(body).toContain('callIpc(IPC_CHANNELS.CARD_OPEN_IN_HOME');
      expect(body).not.toContain('abort');
      expect(body).not.toContain('stopTranslation');
      expect(body).not.toContain('activeRequestIdRef.current = null');
    });

    it('openInHome 携带 requestId + 在途快照 + 来源，供主窗口无缝续接', () => {
      const body = arrowFunctionBody(hookSource, 'openInHome');
      expect(body).toContain('requestId: activeRequestIdRef.current');
      // 在途判定必须取 ref 而不是可能滞后的 state（F8）
      expect(body).toContain('inFlight: inFlightRef.current');
      expect(body).not.toContain('inFlight: isLoading');
      expect(body).toContain('streamingText');
      expect(body).toContain('lookupPhase');
      expect(body).toContain('inputSource');
      // 旧交接态字段已随契约删除（strict schema 会直接拒绝）
      expect(body).not.toContain('aborted');
    });
  });

  describe('终止语义：只有显式「停止」与「取代」两条路径', () => {
    it('stopTranslation 以 user_stopped 一停全停', () => {
      const body = arrowFunctionBody(hookSource, 'stopTranslation');
      expect(body).toContain('callIpc(IPC_CHANNELS.TRANSLATION_ABORT');
      expect(body).toContain("reason: 'user_stopped'");
    });

    it('发起新翻译前用共用判据裁决是否 superseded（同内容交由主进程 Single-Flight 合并）', () => {
      expect(hookSource).toContain('shouldSupersedeActiveRequest');
      expect(hookSource).toContain("reason: 'superseded'");
      // 旧的无条件中止分支已删除：不再出现「有 requestId 就 abort」
      expect(hookSource).not.toMatch(/\/\/ 中止上一请求/);
    });

    it('handleAction 收到 notice 时不中止在途请求（提示态不是新翻译，不得写 superseded 历史）', () => {
      const body = arrowFunctionBody(hookSource, 'handleAction');
      const noticeBranch = body.slice(0, body.indexOf("payload.action === 'translate'"));
      expect(noticeBranch).not.toContain('IPC_CHANNELS.TRANSLATION_ABORT');
      expect(noticeBranch).not.toContain("reason: 'superseded'");
      // 但必须把卡片从旧请求上摘下来，否则迟到事件会盖掉提示态
      expect(noticeBranch).toContain('releaseActiveRequest(activeRequestIdRef, inFlightRef)');
      expect(noticeBranch).toContain('awaitingRequestIdRef.current = false');
    });
  });

  describe('显式重译 / 重试绕过缓存', () => {
    it('retry 与 retranslateFromBubble 都带 bypassCache: true', () => {
      for (const name of ['retry', 'retranslateFromBubble']) {
        const body = arrowFunctionBody(hookSource, name);
        expect(body, name).toContain('bypassCache: true');
      }
    });
  });

  describe('重译错误路由：同步失败与异步事件同口径（ADR-0013）', () => {
    it('triggerTranslate 的 catch 把可路由错误码送进气泡内联区，而非整卡错误', () => {
      const body = arrowFunctionBody(hookSource, 'triggerTranslate');
      expect(body).toContain('isRetranslateInlineErrorCode');
      expect(body).toContain('setBubbleError');
      // 同步失败必须取 IpcError.code（Result error 携带的失败码），不能只看 message
      expect(body).toContain('err instanceof IpcError');
    });

    it('onError 事件复用同一判据，不再硬编码错误码字面量', () => {
      expect(hookSource).toContain('isRetranslateInlineErrorCode(event.code)');
      expect(hookSource).not.toContain("event.code === 'INVALID_ARGUMENT'");
      expect(hookSource).not.toContain("event.code === 'MODEL_NOT_CONFIGURED'");
    });
  });

  describe('一停全停订阅', () => {
    it('订阅 translation.onAborted，命中当前 requestId 即切已停止态并保留已输出片段', () => {
      expect(hookSource).toContain('IPC_CHANNELS.TRANSLATION_EVENT_ABORTED');
      expect(hookSource).toMatch(/subscribeIpc\(\s*IPC_CHANNELS\.TRANSLATION_EVENT_ABORTED/);
      expect(hookSource).toContain('setIsStopped(true)');
      // 订阅必须在 cleanup 成对释放
      expect(hookSource).toContain('unbindAborted()');
    });

    it('停止意图盖住「请求已发出但 id 未回」的窗口期（spec #93 §3）', () => {
      const stopBody = arrowFunctionBody(hookSource, 'stopTranslation');
      expect(stopBody).toContain('resolveStopCommand');
      expect(stopBody).toContain('stopIntentRef.current');
      // 迟到事件一律经 allowsResultEvent 拦下，FINISH 不得把完整结果盖到已停止态
      expect(hookSource).toContain('allowsResultEvent(stopIntentRef.current)');
      expect(hookSource).toContain('resolveRequestIdBinding');
    });

    it('等待 requestId 期间认领缓存命中 / 合并回放的推送，避免卡在骨架屏', () => {
      expect(hookSource).toContain('shouldHandleTranslationEvent');
      expect(hookSource).toContain('awaitingRequestIdRef');
      // 终止广播仍严格身份匹配：不得让别的窗口刚停掉的请求把本卡片切成已停止
      expect(hookSource).toContain('if (event.requestId !== activeRequestIdRef.current) return;');
    });
  });

  describe('兜底动作承接', () => {
    it('notice 动作承接 failureCode / processName / inputSource / clipboardFallback', () => {
      const body = arrowFunctionBody(hookSource, 'handleAction');
      expect(body).toContain('setFailureCode(');
      expect(body).toContain('setProcessName(');
      expect(body).toContain('setInputSource(');
      expect(body).toContain('setClipboardFallback(');
    });

    it('translateFromClipboard 以 clipboard 来源发起翻译', () => {
      const body = arrowFunctionBody(hookSource, 'translateFromClipboard');
      expect(body).toContain("setInputSource('clipboard')");
      expect(body).toContain('triggerTranslate');
    });

    it('readClipboardAndTranslate 单次只读 card.readClipboard，并按评估结果开译或给内联提示', () => {
      const body = arrowFunctionBody(hookSource, 'readClipboardAndTranslate');
      expect(body).toContain('callIpc(IPC_CHANNELS.CARD_READ_CLIPBOARD)');
      expect(body).toContain('decideClipboardFallback');
      expect(body).toContain('translateFromClipboard');
      expect(body).toContain('setInlineHint');
      // 只读一次：不得循环或轮询读取剪贴板
      expect((body.match(/IPC_CHANNELS\.CARD_READ_CLIPBOARD/g) ?? []).length).toBe(1);
    });
  });

  describe('废弃的 auto_pin 死代码已清理', () => {
    it('hook 与卡片装配不再出现 autoPinNotice / auto_pin', () => {
      for (const source of [hookSource, cardFeatureSource]) {
        expect(source).not.toContain('autoPinNotice');
        expect(source).not.toContain('auto_pin');
      }
    });
  });

  describe('卡片装配把兜底态接进 CardNotice / CardHeader', () => {
    it('CardNotice 接收 failureCode / clipboardFallback / inlineHint 与两个剪贴板动作', () => {
      expect(cardFeatureSource).toContain('failureCode={failureCode}');
      expect(cardFeatureSource).toContain('clipboardFallback={clipboardFallback}');
      expect(cardFeatureSource).toContain('inlineHint={inlineHint}');
      expect(cardFeatureSource).toContain('onTranslateClipboard={translateFromClipboard}');
      expect(cardFeatureSource).toContain('onReadClipboard={readClipboardAndTranslate}');
    });

    it('CardHeader 接收 inputSource 以渲染剪贴板来源徽标', () => {
      expect(cardFeatureSource).toContain('inputSource={inputSource}');
    });
  });
});
