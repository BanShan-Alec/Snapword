import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  DEFAULT_PERSONA_ID,
  DEFAULT_PERSONA_NAME,
  DEFAULT_PERSONA_PROMPT,
} from '@app/shared/constants/preferences';
import type { CaptureErrorCode } from '@app/shared/schemas/capture';
import type { AppConfig } from '@app/shared/schemas/config';
import type { ModelProviderDto, ModelRef } from '@app/shared/schemas/model-providers';
import type { PersonaDto } from '@app/shared/schemas/personas';
import {
  isWordCandidate,
  type SentenceTranslationResult,
  type WordTranslationResult,
} from '@app/shared/schemas/translate';
import type {
  CardActionPayload,
  CardInputSource,
  ClipboardFallbackSnapshot,
} from '@app/shared/types/card';
import type { LocalLlmRuntimeStatus } from '@app/shared/types/local-model';
import type {
  TranslationAbortedEvent,
  TranslationChunkEvent,
  TranslationDecidedEvent,
  TranslationErrorEvent,
  TranslationFinishEvent,
  TranslationLocalReadyEvent,
  WordLookupPhase,
} from '@app/shared/types/translate';
import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState } from 'react';
import { callIpc, IpcError, subscribeIpc } from '@/lib/ipc';
import { releaseActiveRequest } from '@/lib/request-release';
import { shouldHandleTranslationEvent } from '@/lib/translation-event';
import { clipboardReadFailedHint, decideClipboardFallback } from '../lib/clipboard-fallback';
import { doesRequestUseLocalModel, shouldShowLocalModelWakeupHint } from '../lib/local-wakeup';
import { shouldSupersedeActiveRequest } from '../lib/request-lifecycle';
import { buildTranslationPayload, isRetranslateInlineErrorCode } from '../lib/retranslate';

import {
  allowsResultEvent,
  type CardStopIntent,
  NO_STOP_INTENT,
  resolveRequestIdBinding,
  resolveStopCommand,
} from '../lib/stop-intent';

const FALLBACK_DEFAULT_PERSONA: PersonaDto = {
  id: DEFAULT_PERSONA_ID,
  name: DEFAULT_PERSONA_NAME,
  prompt: DEFAULT_PERSONA_PROMPT,
  isSystem: true,
  isDefault: true,
  sortOrder: 0,
  createdAt: '',
  updatedAt: '',
  rev: 0,
  deletedAt: null,
  originDevice: 'local',
};

function findDefaultPersona(personas: readonly PersonaDto[]): PersonaDto {
  return (
    personas.find((item) => item.isDefault) ??
    personas.find((item) => item.id === DEFAULT_PERSONA_ID) ??
    personas[0] ??
    FALLBACK_DEFAULT_PERSONA
  );
}

function resolvePersona(personas: readonly PersonaDto[], personaId?: string): PersonaDto {
  if (personaId) {
    const matched = personas.find((item) => item.id === personaId);
    if (matched) {
      return matched;
    }
  }
  return findDefaultPersona(personas);
}

export interface TriggerTranslateOptions {
  text: string;
  context?: string;
  mode?: 'word' | 'sentence';
  personaId?: string;
  /** 仅本次请求生效的模型覆写（ADR-0013） */
  modelOverride?: ModelRef;
  /** 显式「重译」/「重试」：绕过在途合并与 LRU 缓存（spec #93 §4） */
  bypassCache?: boolean;
  /** 气泡发起：INVALID_ARGUMENT / MODEL_NOT_CONFIGURED 路由进气泡内联区 */
  fromBubble?: boolean;
}

/**
 * 卡片侧翻译状态机：承接主进程 Card 动作与 Translation 流式事件。
 *
 * spec #93：关窗/切主窗不中止在途请求；只有「显式停止」（user_stopped）与
 * 「发起另一个任务」（superseded）会中止上游，两者均由主进程落库为 aborted 历史。
 */
export function useCardTranslation() {
  const [action, setAction] = useState<'idle' | 'notice' | 'translate'>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [context, setContext] = useState('');
  const [mode, setMode] = useState<'word' | 'sentence'>('word');
  const [lookupPhase, setLookupPhase] = useState<WordLookupPhase>('idle');
  const [isLoading, setIsLoading] = useState(false);
  const [isSlow, setIsSlow] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [wordResult, setWordResult] = useState<WordTranslationResult | null>(null);
  const [sentenceResult, setSentenceResult] = useState<SentenceTranslationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isStopped, setIsStopped] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);
  const [personas, setPersonas] = useState<PersonaDto[]>([FALLBACK_DEFAULT_PERSONA]);
  const [activePersonaId, setActivePersonaId] = useState<string>(DEFAULT_PERSONA_ID);
  // 服务商池与全局主翻译指派（ADR-0013）：供重译气泡模型下拉与初始选中
  const [modelProviders, setModelProviders] = useState<ModelProviderDto[]>([]);
  const [primaryModelRef, setPrimaryModelRef] = useState<ModelRef | null>(null);
  // 重译气泡错误（INVALID_ARGUMENT / MODEL_NOT_CONFIGURED）：仅呈现于气泡内，原结果保留
  const [bubbleError, setBubbleError] = useState<string | null>(null);
  // 划词失效兜底（spec #93 §1）：失败原因码 + 前台进程名 + 内容来源 + 剪贴板评估快照
  const [failureCode, setFailureCode] = useState<CaptureErrorCode | null>(null);
  // 进程名仅承接契约字段（320px 视口文案不单独占行），供后续 OCR / 诊断复用
  const [processName, setProcessName] = useState<string | undefined>(undefined);
  const [inputSource, setInputSource] = useState<CardInputSource>('selection');
  const [clipboardFallback, setClipboardFallback] = useState<ClipboardFallbackSnapshot | null>(
    null,
  );
  // 「读取剪贴板」点击后的卡内联提示（不关窗、不打断引导态）
  const [inlineHint, setInlineHint] = useState<string | null>(null);
  // 端侧引擎实时运行态与当前请求归属（工单 110）：唤醒阶段展示轻提示，首包到达无缝切走
  const [localRuntimeStatus, setLocalRuntimeStatus] = useState<LocalLlmRuntimeStatus | null>(null);
  const [currentRequestUsesLocalModel, setCurrentRequestUsesLocalModel] = useState(false);

  const activeRequestIdRef = useRef<string | null>(null);
  // 在途镜像：主进程可能返回既有在途 id 或缓存命中的新 id，据此判定「写回 requestId 时是否已终结」
  const inFlightRef = useRef(false);
  // 「已停止」意图：盖住「请求已发出、requestId 未返回」的窗口期，并让迟到事件不再改写结果态
  const stopIntentRef = useRef<CardStopIntent>(NO_STOP_INTENT);
  // 正在等待 IPC_CHANNELS.TRANSLATION_TRANSLATE 返回 requestId（缓存命中 / 合并回放的推送会早于它到达）
  const awaitingRequestIdRef = useRef(false);
  const hasLocalWordResultRef = useRef(false);
  const slowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const personasRef = useRef<PersonaDto[]>([FALLBACK_DEFAULT_PERSONA]);
  const activePersonaIdRef = useRef<string>(DEFAULT_PERSONA_ID);
  const modelProvidersRef = useRef<ModelProviderDto[]>([]);
  const primaryModelRefRef = useRef<ModelRef | null>(null);
  const judgeModelRefRef = useRef<ModelRef | null>(null);
  const retranslateFromBubbleRef = useRef(false);

  const activePersona = resolvePersona(personas, activePersonaId);
  const isWakingLocalModel = shouldShowLocalModelWakeupHint({
    isLoading,
    usesLocalModel: currentRequestUsesLocalModel,
    runtimeState: localRuntimeStatus?.state ?? null,
    hasStreamingText: Boolean(streamingText),
    hasWordResult: Boolean(wordResult),
    hasError: Boolean(error),
    isStopped,
  });

  const clearSlowTimer = () => {
    if (slowTimerRef.current) {
      clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
  };

  const checkFavorite = async (word: string) => {
    const trimmed = word.trim();
    if (!trimmed || !window.api?.[IPC_CHANNELS.VOCABULARY_GET_BY_WORD]) return;
    try {
      const record = await callIpc(IPC_CHANNELS.VOCABULARY_GET_BY_WORD, { word: trimmed });
      setIsFavorite(Boolean(record && !record.deletedAt));
    } catch {
      // ignore
    }
  };

  /**
   * 发起一次翻译（全卡片唯一入口）。
   *
   * spec #93 §3 / §5.5：先按 `shouldSupersedeActiveRequest` 裁决是否中止上一条，
   * 同内容重复触发交由主进程 Single-Flight 合并（不先自杀）；用户显式「重译」/「重试」
   * 以 `bypassCache: true` 强制绕过在途合并与 LRU 缓存。
   */
  const triggerTranslate = async ({
    text: targetText,
    context: targetContext = '',
    mode: targetMode,
    personaId: targetPersonaId,
    modelOverride: targetModelOverride,
    bypassCache = false,
    fromBubble = false,
  }: TriggerTranslateOptions) => {
    const trimmed = targetText.trim();
    if (!trimmed) {
      setAction('notice');
      setNotice(t`未获取到选中文本`);
      setIsLoading(false);
      return;
    }

    const inferredMode = targetMode ?? (isWordCandidate(trimmed) ? 'word' : 'sentence');

    if (!window.api?.[IPC_CHANNELS.TRANSLATION_TRANSLATE]) {
      setError(t`翻译接口未初始化`);
      return;
    }

    const selectedPersona = resolvePersona(personasRef.current, targetPersonaId);
    activePersonaIdRef.current = selectedPersona.id;
    setActivePersonaId(selectedPersona.id);
    // 非气泡发起的重译/首发请求不把错误路由进气泡
    retranslateFromBubbleRef.current = fromBubble;
    setBubbleError(null);

    // 取代旧任务：仅当确实是另一个任务（或显式重译）时才止旧，避免白杀在途合并
    if (
      shouldSupersedeActiveRequest({
        active: { requestId: activeRequestIdRef.current, text, context, mode },
        next: { text: trimmed, context: targetContext, mode: inferredMode },
        bypassCache,
      })
    ) {
      const prevReqId = activeRequestIdRef.current;
      if (prevReqId) {
        releaseActiveRequest(activeRequestIdRef, inFlightRef);
        try {
          await callIpc(IPC_CHANNELS.TRANSLATION_ABORT, {
            requestId: prevReqId,
            reason: 'superseded',
          });
        } catch {
          // ignore
        }
      }
    }

    clearSlowTimer();
    hasLocalWordResultRef.current = false;
    inFlightRef.current = true;
    stopIntentRef.current = NO_STOP_INTENT;
    setAction('translate');
    setNotice(null);
    setError(null);
    setFailureCode(null);
    setProcessName(undefined);
    setClipboardFallback(null);
    setInlineHint(null);
    setText(trimmed);
    setContext(targetContext);
    setMode(inferredMode);
    setLookupPhase(inferredMode === 'word' ? 'fallback' : 'idle');
    setStreamingText('');
    setWordResult(null);
    setSentenceResult(null);
    setIsStopped(false);
    setIsLoading(true);
    setIsSlow(false);
    setCurrentRequestUsesLocalModel(
      doesRequestUseLocalModel({
        mode: inferredMode,
        primaryModel: primaryModelRef ?? primaryModelRefRef.current,
        judgeModel: judgeModelRefRef.current,
        modelOverride: targetModelOverride,
      }),
    );

    // 3 秒无首包提示 (RC-09/RC-10)
    slowTimerRef.current = setTimeout(() => {
      setIsSlow(true);
    }, 3000);

    awaitingRequestIdRef.current = true;
    try {
      const data = await callIpc(
        IPC_CHANNELS.TRANSLATION_TRANSLATE,
        buildTranslationPayload({
          text: trimmed,
          context: targetContext,
          mode: inferredMode,
          personaId: selectedPersona.id,
          personaName: selectedPersona.name,
          persona: selectedPersona.prompt,
          modelOverride: targetModelOverride,
          bypassCache,
        }),
      );

      // 返回值可能是既有在途请求（合并命中）或缓存命中的新 id，一律以它为准；
      // 若等待期间用户点了「停止」，不得把已终结的 id 写回在途引用，而是补发中止。
      if (data?.requestId) {
        const binding = resolveRequestIdBinding(stopIntentRef.current, data.requestId);
        stopIntentRef.current = binding.intent;
        if (binding.bindRequestId && inFlightRef.current) {
          activeRequestIdRef.current = binding.bindRequestId;
        }
        if (binding.abortRequestId) {
          void callIpc(IPC_CHANNELS.TRANSLATION_ABORT, {
            requestId: binding.abortRequestId,
            reason: 'user_stopped',
          }).catch(() => {});
        }
      }
    } catch (err) {
      inFlightRef.current = false;
      clearSlowTimer();
      setIsLoading(false);
      // 同步失败（如 modelOverride 指向不存在的服务商 → INVALID_ARGUMENT）与异步 ERROR
      // 事件同口径路由：气泡发起的可路由错误只进气泡内联区，保留原结果
      const failureCode = err instanceof IpcError ? err.code : undefined;
      if (retranslateFromBubbleRef.current && isRetranslateInlineErrorCode(failureCode)) {
        retranslateFromBubbleRef.current = false;
        setBubbleError(err instanceof Error ? err.message : String(err));
        return;
      }
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      awaitingRequestIdRef.current = false;
    }
  };

  /**
   * 重译气泡发起的重译（ADR-0013 / 工单 #70）：
   * modelOverride 仅本次请求生效（主进程逐次解析 env > override > 场景指派，不写回持久化），
   * 错误码 INVALID_ARGUMENT / MODEL_NOT_CONFIGURED 路由进气泡内联区而非整卡错误。
   * targetContext 必须透传当前语境句：否则单词重译丢失词义消歧，退化为无语境基础义。
   */
  const retranslateFromBubble = (
    targetText: string,
    targetContext: string,
    targetPersonaId?: string,
    targetModelOverride?: ModelRef,
  ) => {
    // 用户显式重译：必须真正重新请求模型，绕过在途合并与 LRU 缓存（spec #93 §4）
    void triggerTranslate({
      text: targetText,
      context: targetContext,
      personaId: targetPersonaId,
      modelOverride: targetModelOverride,
      bypassCache: true,
      fromBubble: true,
    });
  };

  const triggerTranslateRef = useRef(triggerTranslate);
  const checkFavoriteRef = useRef(checkFavorite);

  useEffect(() => {
    triggerTranslateRef.current = triggerTranslate;
    checkFavoriteRef.current = checkFavorite;
  });

  useEffect(() => {
    personasRef.current = personas;
  }, [personas]);

  const stopTranslation = async () => {
    // 盖住「请求已发出、requestId 未返回」的窗口期：置已停止意图，id 到手后由
    // triggerTranslate 补发 abort(user_stopped)，迟到 FINISH 不再改写结果态（spec #93 §3）
    const { intent, abortRequestId } = resolveStopCommand(activeRequestIdRef.current);
    stopIntentRef.current = intent;
    if (abortRequestId) {
      releaseActiveRequest(activeRequestIdRef, inFlightRef);
      try {
        // 显式「停止」：一停全停 + 落库 aborted(user_stopped)（spec #93 §3）
        await callIpc(IPC_CHANNELS.TRANSLATION_ABORT, {
          requestId: abortRequestId,
          reason: 'user_stopped',
        });
      } catch {
        // ignore
      }
    }
    clearSlowTimer();
    setIsLoading(false);
    setIsStopped(true);
  };

  const retry = () => {
    if (text) {
      // 显式重试：绕过缓存重新请求（spec #93 §4）
      void triggerTranslate({
        text,
        context,
        mode,
        personaId: activePersonaIdRef.current,
        bypassCache: true,
      });
    }
  };

  const togglePin = async () => {
    const next = !isPinned;
    setIsPinned(next);
    try {
      await callIpc(IPC_CHANNELS.CARD_PIN_TOGGLE, { pin: next });
    } catch {
      // ignore
    }
  };

  // spec #93 §5：关窗（隐藏）不中止在途请求——后台继续完成、落库并在本次运行缓存可命中
  const hideCard = async () => {
    try {
      await callIpc(IPC_CHANNELS.CARD_HIDE);
    } catch {
      // ignore
    }
  };

  // 「在主窗口打开」：不中止在途请求，携带 requestId 与已输出快照交接，主窗口无缝续接
  const openInHome = async () => {
    try {
      await callIpc(IPC_CHANNELS.CARD_OPEN_IN_HOME, {
        text,
        context,
        mode,
        wordResult: wordResult ?? undefined,
        sentenceResult: sentenceResult ?? undefined,
        requestId: activeRequestIdRef.current ?? undefined,
        inFlight: inFlightRef.current,
        streamingText: streamingText || undefined,
        lookupPhase,
        inputSource,
      });
    } catch {
      // ignore
    }
  };

  /** 剪贴板预览确认：内容已确定，直接开译并打上「剪贴板」来源徽标 */
  const translateFromClipboard = (clipboardText: string) => {
    setInputSource('clipboard');
    setInlineHint(null);
    void triggerTranslate({
      text: clipboardText,
      context: '',
      personaId: activePersonaIdRef.current,
    });
  };

  /**
   * 兜底引导态的「读取剪贴板」：单次只读（绝不后台监听、绝不模拟按键）。
   * 有效英文直接开译；否则只更新卡内联提示，不关窗、不改失败原因。
   */
  const readClipboardAndTranslate = async () => {
    try {
      const snapshot = await callIpc(IPC_CHANNELS.CARD_READ_CLIPBOARD);
      setClipboardFallback(snapshot);
      const decision = decideClipboardFallback(snapshot);
      if (decision.kind === 'translate') {
        translateFromClipboard(decision.text);
        return;
      }
      setInlineHint(decision.hint);
    } catch {
      setInlineHint(clipboardReadFailedHint());
    }
  };

  const copyText = async (content: string) => {
    if (!content) return;
    try {
      if (typeof window.api?.[IPC_CHANNELS.CARD_COPY_TEXT] === 'function') {
        await callIpc(IPC_CHANNELS.CARD_COPY_TEXT, { text: content });
        return;
      }
    } catch {
      // fallback below
    }
    await navigator.clipboard.writeText(content);
  };

  const saveFavorite = async () => {
    if (!wordResult || !window.api?.[IPC_CHANNELS.VOCABULARY_SAVE]) return;
    try {
      // 优先保留被语境命中的义项并满足生词本最多 5 条义项的契约约束
      const orderedSenses = [...wordResult.senses];
      const matchedIdx = wordResult.matched_index;
      if (typeof matchedIdx === 'number' && matchedIdx > 0 && matchedIdx < orderedSenses.length) {
        const [matched] = orderedSenses.splice(matchedIdx, 1);
        orderedSenses.unshift(matched);
      }

      await callIpc(IPC_CHANNELS.VOCABULARY_SAVE, {
        word: wordResult.word,
        phoneticUs: wordResult.phonetic_us,
        phoneticUk: wordResult.phonetic_uk,
        contextSense: wordResult.context_sense,
        contextSnippet: context.trim() || wordResult.context_snippet || undefined,
        senses: orderedSenses.slice(0, 5),
      });
      setIsFavorite(true);
    } catch {
      // ignore
    }
  };

  const toggleFavorite = () => {
    if (!isFavorite) {
      void saveFavorite();
    }
  };

  // 拉取开放翻译角色集合并订阅主进程变更广播
  useEffect(() => {
    let mounted = true;
    const syncPersonas = (list: PersonaDto[]) => {
      if (!mounted || list.length === 0) return;
      personasRef.current = list;
      setPersonas(list);
      const currentStillExists = list.some((item) => item.id === activePersonaIdRef.current);
      if (!currentStillExists) {
        const nextDefault = findDefaultPersona(list);
        activePersonaIdRef.current = nextDefault.id;
        setActivePersonaId(nextDefault.id);
      }
    };

    if (typeof window.api?.[IPC_CHANNELS.PERSONAS_LIST] === 'function') {
      callIpc(IPC_CHANNELS.PERSONAS_LIST)
        .then((list) => {
          if (mounted && Array.isArray(list) && list.length > 0) {
            const nextDefault = findDefaultPersona(list);
            personasRef.current = list;
            setPersonas(list);
            if (!list.some((item) => item.id === activePersonaIdRef.current)) {
              activePersonaIdRef.current = nextDefault.id;
              setActivePersonaId(nextDefault.id);
            } else if (activePersonaIdRef.current === DEFAULT_PERSONA_ID) {
              activePersonaIdRef.current = nextDefault.id;
              setActivePersonaId(nextDefault.id);
            }
          }
        })
        .catch(() => {
          // 保留内置默认角色兜底
        });
    }

    const unbindPersonas = subscribeIpc(IPC_CHANNELS.PERSONAS_EVENT_CHANGED, (list) => {
      syncPersonas(list);
    });

    return () => {
      mounted = false;
      unbindPersonas();
    };
  }, []);

  // 拉取服务商池与全局主翻译指派（ADR-0013），供重译气泡模型下拉与初始选中；订阅配置变更广播
  useEffect(() => {
    let mounted = true;
    const applyConfig = (config: AppConfig) => {
      if (!mounted) return;
      modelProvidersRef.current = config.providers;
      setModelProviders(config.providers);
      primaryModelRefRef.current = config.primaryModel;
      judgeModelRefRef.current = config.judgeModel;
      setPrimaryModelRef(config.primaryModel);
    };

    if (typeof window.api?.[IPC_CHANNELS.CONFIG_GET] === 'function') {
      callIpc(IPC_CHANNELS.CONFIG_GET)
        .then((config) => {
          if (mounted && config) applyConfig(config);
        })
        .catch(() => {
          // 服务商池拉取失败时气泡以「暂无可用模型」兜底
        });
    }

    const unbindConfig = subscribeIpc(IPC_CHANNELS.CONFIG_EVENT_CHANGED, (config) => {
      applyConfig(config);
    });

    return () => {
      mounted = false;
      unbindConfig();
    };
  }, []);

  // 拉取端侧推理引擎实时运行态并订阅粘性状态广播（工单 110）
  useEffect(() => {
    let mounted = true;
    if (typeof window.api?.[IPC_CHANNELS.LOCAL_MODEL_GET_RUNTIME_STATUS] === 'function') {
      callIpc(IPC_CHANNELS.LOCAL_MODEL_GET_RUNTIME_STATUS)
        .then((status) => {
          if (mounted && status) {
            setLocalRuntimeStatus(status);
          }
        })
        .catch(() => {
          // 端侧状态查询失败时静默降级，不阻断翻译卡片主路径
        });
    }

    const unbindLocalRuntime =
      typeof window.api?.[IPC_CHANNELS.LOCAL_MODEL_EVENT_RUNTIME_STATUS] === 'function'
        ? subscribeIpc(IPC_CHANNELS.LOCAL_MODEL_EVENT_RUNTIME_STATUS, (status) => {
            if (mounted) {
              setLocalRuntimeStatus(status);
            }
          })
        : () => {};

    return () => {
      mounted = false;
      unbindLocalRuntime();
    };
  }, []);

  // 监听生词本变更广播，实时同步收藏状态
  useEffect(() => {
    const unbind = subscribeIpc(IPC_CHANNELS.VOCABULARY_EVENT_CHANGED, () => {
      if (wordResult?.word) {
        void checkFavoriteRef.current(wordResult.word);
      }
    });
    return () => {
      unbind();
    };
  }, [wordResult?.word]);

  // 挂载主进程 Card 事件与 Translation 流式事件
  useEffect(() => {
    const handleAction = (payload: CardActionPayload) => {
      if (payload.action === 'notice') {
        // 提示态不是「新翻译」：不以 superseded 中止在途请求——那会落一条原因错误的 aborted 历史。
        // 只把卡片从该请求上摘下来（结果态已交给提示态），主进程侧请求照常跑完、落库并进缓存。
        releaseActiveRequest(activeRequestIdRef, inFlightRef);
        awaitingRequestIdRef.current = false;
        stopIntentRef.current = NO_STOP_INTENT;
        clearSlowTimer();
        hasLocalWordResultRef.current = false;
        setLookupPhase('idle');
        setAction('notice');
        setNotice(payload.notice ?? t`未获取到选中文本`);
        setError(null);
        setText(payload.text ?? '');
        setIsLoading(false);
        setIsSlow(false);
        setIsStopped(false);
        setWordResult(null);
        setSentenceResult(null);
        setStreamingText('');
        // 划词失效兜底：原因码与剪贴板快照决定 CardNotice 的呈现形态（spec #93 §6）
        setFailureCode(payload.failureCode ?? null);
        setProcessName(payload.processName);
        setInputSource(payload.inputSource ?? 'selection');
        setClipboardFallback(payload.clipboardFallback ?? null);
        setInlineHint(null);
      } else if (payload.action === 'translate') {
        setFailureCode(null);
        setProcessName(undefined);
        setInputSource(payload.inputSource ?? 'selection');
        setClipboardFallback(null);
        setInlineHint(null);
        const defaultPersona = findDefaultPersona(personasRef.current);
        void triggerTranslateRef.current({
          text: payload.text ?? '',
          context: payload.context ?? '',
          mode: payload.mode,
          personaId: defaultPersona.id,
        });
      }
    };

    const unbindCardAction = subscribeIpc(IPC_CHANNELS.CARD_EVENT_ACTION, handleAction);

    /** 事件归属判据（`@/lib/translation-event`）：缓存命中与合并回放的推送早于 requestId 返回，必须一并认领 */
    const ownsEvent = (requestId: string) =>
      // 已点「停止」后，任何迟到事件（含等待期认领的缓存命中 FINISH）都不得再改写结果态
      allowsResultEvent(stopIntentRef.current) &&
      shouldHandleTranslationEvent({
        eventRequestId: requestId,
        activeRequestId: activeRequestIdRef.current,
        awaitingRequestId: awaitingRequestIdRef.current,
      });

    const unbindChunk = subscribeIpc(
      IPC_CHANNELS.TRANSLATION_EVENT_CHUNK,
      (event: TranslationChunkEvent) => {
        if (ownsEvent(event.requestId)) {
          clearSlowTimer();
          setIsSlow(false);
          setBubbleError(null);
          setStreamingText((prev) => prev + event.chunk);
        }
      },
    );

    const unbindLocalReady = subscribeIpc(
      IPC_CHANNELS.TRANSLATION_EVENT_LOCAL_READY,
      (event: TranslationLocalReadyEvent) => {
        if (ownsEvent(event.requestId)) {
          clearSlowTimer();
          hasLocalWordResultRef.current = true;
          setIsSlow(false);
          setLookupPhase('local_ready');
          setWordResult({
            word: event.entry.word,
            phonetic_us: event.entry.phoneticUs,
            phonetic_uk: event.entry.phoneticUk ?? null,
            context_sense: null,
            context_snippet: event.contextSnippet ?? null,
            senses: event.entry.senses.map((s) => ({ pos: s.pos, def: s.def })),
            matched_index: null,
            source: 'local_dict',
          });
          void checkFavoriteRef.current(event.entry.word);
        }
      },
    );

    const unbindDecided = subscribeIpc(
      IPC_CHANNELS.TRANSLATION_EVENT_DECIDED,
      (event: TranslationDecidedEvent) => {
        if (ownsEvent(event.requestId)) {
          setLookupPhase('decided');
          setWordResult((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              context_sense: event.contextSense,
              matched_index: event.matchedIndex,
              offline_context: event.offline ? true : undefined,
              judge_confidence: event.confidence,
              context_snippet: event.contextSnippet ?? prev.context_snippet,
            };
          });
        }
      },
    );

    const unbindFinish = subscribeIpc(
      IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
      (event: TranslationFinishEvent) => {
        if (ownsEvent(event.requestId)) {
          clearSlowTimer();
          setIsLoading(false);
          setIsSlow(false);
          setBubbleError(null);
          releaseActiveRequest(activeRequestIdRef, inFlightRef);
          if (event.result.mode === 'word') {
            setWordResult(event.result.data);
            setLookupPhase(event.result.data.source === 'local_dict' ? 'decided' : 'fallback');
            void checkFavoriteRef.current(event.result.data.word);
          } else {
            setSentenceResult(event.result.data);
            setStreamingText(event.result.data.text);
          }
        }
      },
    );

    const unbindError = subscribeIpc(
      IPC_CHANNELS.TRANSLATION_EVENT_ERROR,
      (event: TranslationErrorEvent) => {
        if (ownsEvent(event.requestId)) {
          clearSlowTimer();
          setIsLoading(false);
          setIsSlow(false);
          releaseActiveRequest(activeRequestIdRef, inFlightRef);
          // 重译气泡发起且为指派无效 / 未配置主模型：错误仅路由进气泡内联区，保留原结果
          if (retranslateFromBubbleRef.current && isRetranslateInlineErrorCode(event.code)) {
            retranslateFromBubbleRef.current = false;
            setBubbleError(event.error);
            return;
          }
          // 两阶段模式已呈现本地词典结果时，断网或模型报错不白屏，保留本地词典并标离线
          if (hasLocalWordResultRef.current) {
            setLookupPhase('decided');
            setWordResult((prev) => (prev ? { ...prev, offline_context: true } : prev));
          } else {
            setError(event.error);
          }
        }
      },
    );

    // 「一停全停」（spec #93 §3）：任意窗口点了「停止」或同窗口发起新翻译，
    // 命中当前 requestId 即切已停止态，并保留已输出片段
    const unbindAborted = subscribeIpc(
      IPC_CHANNELS.TRANSLATION_EVENT_ABORTED,
      (event: TranslationAbortedEvent) => {
        // 终止广播只认身份匹配：不能被别的窗口刚停掉的请求把本卡片切成已停止
        if (event.requestId !== activeRequestIdRef.current) return;
        clearSlowTimer();
        setIsLoading(false);
        setIsSlow(false);
        setIsStopped(true);
        releaseActiveRequest(activeRequestIdRef, inFlightRef);
      },
    );

    return () => {
      clearSlowTimer();
      unbindCardAction();
      unbindChunk();
      unbindLocalReady();
      unbindDecided();
      unbindFinish();
      unbindError();
      unbindAborted();
      // 不在卸载时中止在途请求：卡片窗口只 hide 不卸载，应用退出由主进程
      // `before-quit` 统一以 app_quit 静默收尾（spec #93 §5）。
    };
  }, []);

  return {
    action,
    notice,
    text,
    context,
    mode,
    lookupPhase,
    isLoading,
    isSlow,
    isWakingLocalModel,
    streamingText,
    wordResult,
    sentenceResult,
    error,
    isStopped,
    isPinned,
    isFavorite,
    failureCode,
    processName,
    inputSource,
    clipboardFallback,
    inlineHint,
    personas,
    activePersonaId: activePersona.id,
    activePersonaName: activePersona.name,
    modelProviders,
    primaryModelRef,
    bubbleError,
    triggerTranslate,
    retranslateFromBubble,
    translateFromClipboard,
    readClipboardAndTranslate,
    dismissBubbleError: () => setBubbleError(null),
    stopTranslation,
    retry,
    togglePin,
    hideCard,
    openInHome,
    copyText,
    toggleFavorite,
    saveFavorite,
  };
}
