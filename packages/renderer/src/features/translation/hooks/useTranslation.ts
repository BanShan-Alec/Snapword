import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  MAX_TRANSLATABLE_CHARS,
  MAX_TRANSLATABLE_CHARS_LABEL,
} from '@app/shared/constants/preferences';
import type { AppConfig } from '@app/shared/schemas/config';
import type { HistoryAbortReason, TranslationHistoryItem } from '@app/shared/schemas/history';
import type { PersonaDto } from '@app/shared/schemas/personas';
import type {
  SentenceTranslationResult,
  WordTranslationResult,
} from '@app/shared/schemas/translate';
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
import { App } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { callIpc, IpcError, subscribeIpc } from '@/lib/ipc';
import { isLocalEndpointUrl } from '@/lib/model-capability';
import { releaseActiveRequest } from '@/lib/request-release';
import { shouldHandleTranslationEvent } from '@/lib/translation-event';

import {
  decideHandoffBackfill,
  resolveHandoffRequestId,
  resolveHistoryReplayFlags,
} from '../lib/translation-lifecycle';
import {
  estimateLongTextSegmentation,
  resolveEffectiveMode,
  resolveWorkbenchPersona,
  type TranslationMode,
} from '../lib/translation-workbench';

export type { TranslationMode };

export function useTranslation() {
  const { message } = App.useApp();

  const [text, setText] = useState('');
  const [capturedContext, setCapturedContext] = useState('');
  const [resultSource, setResultSource] = useState<'card' | 'home' | null>(null);
  const [mode, setMode] = useState<TranslationMode>('auto');
  const [personas, setPersonas] = useState<PersonaDto[]>([]);
  const [localPersonaId, setLocalPersonaId] = useState<string | null>(null);
  const [resultPersonaName, setResultPersonaName] = useState<string | null>(null);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const [apiKeyConfigured, setApiKeyConfigured] = useState(true);

  const [lookupPhase, setLookupPhase] = useState<WordLookupPhase>('idle');
  const [isLoading, setIsLoading] = useState(false);
  const [isStopped, setIsStopped] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [wordResult, setWordResult] = useState<WordTranslationResult | null>(null);
  const [sentenceResult, setSentenceResult] = useState<SentenceTranslationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);
  const [abortReason, setAbortReason] = useState<HistoryAbortReason | null>(null);
  const [resultFavorite, setResultFavorite] = useState(false);

  // 记录当前活跃的 requestId 与本地词典就绪标记，避免流式回调闭包捕获过期值
  const activeRequestIdRef = useRef<string | null>(null);
  // 等待 `translation.translate` 返回 requestId 期间必须能认领缓存命中 / 合并回放推来的事件（spec #93）
  const awaitingRequestIdRef = useRef(false);
  // 在途标记：等待期若已收到终态事件，不得把已终结的 requestId 写回在途引用
  const inFlightRef = useRef(false);
  const hasLocalWordResultRef = useRef(false);

  // 派生状态（由 React Compiler 自动记忆化）
  const trimmed = text.trim();
  const effectiveMode = resolveEffectiveMode(mode, text);
  const longTextEstimate = estimateLongTextSegmentation(text);
  const resolvedPersona = resolveWorkbenchPersona(personas, localPersonaId);
  const activePersona = resolvedPersona.active;
  const globalDefaultPersona = resolvedPersona.globalDefault;
  const isLocalPersonaOverride = resolvedPersona.isLocalOverride;

  // 1. 加载翻译角色列表并监听变更（仅读取全局默认，切换工作台角色不回写全局默认）
  useEffect(() => {
    let mounted = true;
    void callIpc(IPC_CHANNELS.PERSONAS_LIST)
      .then((list) => {
        if (mounted && Array.isArray(list)) {
          setPersonas(list);
        }
      })
      .catch(() => {});

    const unbindPersonas = subscribeIpc(IPC_CHANNELS.PERSONAS_EVENT_CHANGED, (nextList) => {
      if (mounted && Array.isArray(nextList)) {
        setPersonas(nextList);
      }
    });

    return () => {
      mounted = false;
      unbindPersonas();
    };
  }, []);

  // 2. 加载接口配置状态（用于空态未配置 API 引导；遵循事件非真相源：先 invoke 取值再监听粘性更新）
  useEffect(() => {
    let mounted = true;
    const resolveConfigured = (cfg: AppConfig): boolean => {
      // 主模型已指派且其服务商凭据就绪即视为已配置；
      // 本机回环端点（Ollama 等）免 API Key 直连，与诊断自检同口径，不得误判为未配置
      const primaryProvider = cfg.primaryModel
        ? cfg.providers.find((p) => p.id === cfg.primaryModel?.providerId)
        : undefined;
      if (!cfg.primaryModel || !primaryProvider) return false;
      return primaryProvider.apiKeyStatus.configured || isLocalEndpointUrl(primaryProvider.baseUrl);
    };
    void callIpc(IPC_CHANNELS.CONFIG_GET)
      .then((cfg) => {
        if (mounted) {
          setApiKeyConfigured(resolveConfigured(cfg));
        }
      })
      .catch(() => {});

    const unbindConfig = subscribeIpc(IPC_CHANNELS.CONFIG_EVENT_CHANGED, (cfg) => {
      if (mounted) {
        setApiKeyConfigured(resolveConfigured(cfg));
      }
    });

    return () => {
      mounted = false;
      unbindConfig();
    };
  }, []);

  // 3. 结果收藏状态（仅单词模式）：随当前词条与生词本变更实时同步
  useEffect(() => {
    const word = wordResult?.word;
    if (!word) {
      return;
    }

    let mounted = true;
    const syncFavorite = () => {
      void callIpc(IPC_CHANNELS.VOCABULARY_GET_BY_WORD, { word })
        .then((record) => {
          if (mounted) {
            setResultFavorite(Boolean(record && !record.deletedAt));
          }
        })
        .catch(() => {});
    };

    syncFavorite();
    const unbindVocab = subscribeIpc(IPC_CHANNELS.VOCABULARY_EVENT_CHANGED, syncFavorite);

    return () => {
      mounted = false;
      unbindVocab();
    };
  }, [wordResult?.word]);

  // 4. 挂载主进程翻译流式 IPC 事件监听
  useEffect(() => {
    /** 事件归属判据（`@/lib/translation-event`）：缓存命中的 FINISH 与合并回放快照均早于 requestId 返回 */
    const ownsEvent = (requestId: string) =>
      shouldHandleTranslationEvent({
        eventRequestId: requestId,
        activeRequestId: activeRequestIdRef.current,
        awaitingRequestId: awaitingRequestIdRef.current,
      });

    const unbindChunk = subscribeIpc(
      IPC_CHANNELS.TRANSLATION_EVENT_CHUNK,
      (event: TranslationChunkEvent) => {
        if (ownsEvent(event.requestId)) {
          setStreamingText((prev) => prev + event.chunk);
        }
      },
    );

    const unbindLocalReady = subscribeIpc(
      IPC_CHANNELS.TRANSLATION_EVENT_LOCAL_READY,
      (event: TranslationLocalReadyEvent) => {
        if (ownsEvent(event.requestId)) {
          hasLocalWordResultRef.current = true;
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
          releaseActiveRequest(activeRequestIdRef, inFlightRef);
          setIsLoading(false);
          setIsStopped(false);
          if (event.result.mode === 'word') {
            setWordResult(event.result.data);
            setLookupPhase(event.result.data.source === 'local_dict' ? 'decided' : 'fallback');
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
          releaseActiveRequest(activeRequestIdRef, inFlightRef);
          setIsLoading(false);
          if (hasLocalWordResultRef.current) {
            setLookupPhase('decided');
            setWordResult((prev) => (prev ? { ...prev, offline_context: true } : prev));
          } else {
            setError(event.error);
            setErrorCode(event.code);
          }
        }
      },
    );

    const unbindAborted = subscribeIpc(
      IPC_CHANNELS.TRANSLATION_EVENT_ABORTED,
      (event: TranslationAbortedEvent) => {
        // 一停全停（spec #93）：任意窗口停止都同步切入已停止态，保留已输出片段
        // 但归属仍严格按身份匹配：不得让别的窗口刚停掉的请求把本窗口切成已停止
        if (!ownsEvent(event.requestId)) return;
        releaseActiveRequest(activeRequestIdRef, inFlightRef);
        setIsLoading(false);
        setIsStopped(true);
      },
    );

    return () => {
      unbindChunk();
      unbindLocalReady();
      unbindDecided();
      unbindFinish();
      unbindError();
      unbindAborted();
      if (activeRequestIdRef.current) {
        void callIpc(IPC_CHANNELS.TRANSLATION_ABORT, {
          requestId: activeRequestIdRef.current,
        }).catch(() => {});
      }
    };
  }, []);

  // 5. 联动监听来自划词卡片的「在主窗口打开」：仅此入口与划词历史保留只读捕获原句
  useEffect(() => {
    const unbindOpenInHome = subscribeIpc(IPC_CHANNELS.CARD_EVENT_OPEN_IN_HOME, (payload) => {
      if (!payload) return;

      if (typeof payload.text === 'string') {
        setText(payload.text);
      }
      const nextCaptured =
        payload.context?.trim() || payload.wordResult?.context_snippet?.trim() || '';
      setCapturedContext(nextCaptured);
      setResultSource('card');
      setActiveHistoryId(null);
      setIsStopped(false);
      setAbortReason(null);

      if (payload.mode === 'word' || payload.mode === 'sentence') {
        setMode(payload.mode);
      }
      if (payload.wordResult) {
        setWordResult(payload.wordResult);
        setLookupPhase(payload.wordResult.source === 'local_dict' ? 'decided' : 'fallback');
        setSentenceResult(null);
        setStreamingText('');
      }
      if (payload.sentenceResult) {
        setSentenceResult(payload.sentenceResult);
        setStreamingText(payload.sentenceResult.text);
        setWordResult(null);
        setLookupPhase('idle');
      }
      // spec #93：卡片交接不再中止在途请求，故此处恒为「无错误」续接态
      setError(null);
      setErrorCode(undefined);

      // 在途交接：绑定既有 requestId 并承接已输出快照，后续 chunk / finish 无缝落到主窗口
      const handoffRequestId = resolveHandoffRequestId(payload);
      if (!handoffRequestId) return;

      activeRequestIdRef.current = handoffRequestId;
      inFlightRef.current = true;
      setIsLoading(true);
      if (payload.streamingText !== undefined) {
        setStreamingText(payload.streamingText);
      }
      if (payload.lookupPhase) {
        setLookupPhase(payload.lookupPhase);
      }

      // 交接竞态兜底：请求恰在这一瞬完成时 FINISH 已被错过，故按 id 幂等回填。
      // 取回空数组是正常路径（缓存命中不写历史 / 请求仍在途），保持 Loading 等直播事件。
      void callIpc(IPC_CHANNELS.HISTORY_GET, { id: handoffRequestId })
        .then((items) => {
          const outcome = decideHandoffBackfill({
            items,
            requestId: handoffRequestId,
            activeRequestId: activeRequestIdRef.current,
          });
          if (outcome.kind !== 'applied') return;
          releaseActiveRequest(activeRequestIdRef, inFlightRef);
          setIsLoading(false);
          if (outcome.status === 'aborted') {
            setIsStopped(true);
          }
          if (outcome.result.mode === 'word') {
            setWordResult(outcome.result.data);
            setLookupPhase(outcome.result.data.source === 'local_dict' ? 'decided' : 'fallback');
            setSentenceResult(null);
          } else {
            setSentenceResult(outcome.result.data);
            setStreamingText(outcome.result.data.text);
            setWordResult(null);
          }
        })
        .catch(() => {});
    });

    return () => {
      unbindOpenInHome();
    };
  }, []);

  const handleTextChange = (nextText: string) => {
    setText(nextText);
    // 手动编辑原文后解除旧划词捕获语境与历史高亮，确保不将上一词的原句误用于新输入
    if (capturedContext) {
      setCapturedContext('');
    }
    if (activeHistoryId) {
      setActiveHistoryId(null);
    }
  };

  const handleSelectLocalPersona = (personaId: string) => {
    setLocalPersonaId(personaId === globalDefaultPersona.id ? null : personaId);
  };

  const runTranslate = async (options: { bypassCache?: boolean } = {}) => {
    if (!trimmed) {
      message.warning(t`请输入待翻译内容`);
      return;
    }
    if (trimmed.length > MAX_TRANSLATABLE_CHARS) {
      message.warning(t`输入内容超过 ${MAX_TRANSLATABLE_CHARS_LABEL} 字上限，请分段后重试`);
      return;
    }

    // 同窗口发起新翻译：立即以 superseded 中止上一条未完成请求（不依赖 abort 返回值）
    if (activeRequestIdRef.current) {
      const supersededRequestId = activeRequestIdRef.current;
      releaseActiveRequest(activeRequestIdRef, inFlightRef);
      try {
        await callIpc(IPC_CHANNELS.TRANSLATION_ABORT, {
          requestId: supersededRequestId,
          reason: 'superseded',
        });
      } catch {
        // 忽略中止旧请求的瞬态异常
      }
    }

    const keepCaptured = Boolean(capturedContext) && resultSource === 'card';

    hasLocalWordResultRef.current = false;
    setError(null);
    setErrorCode(undefined);
    setIsStopped(false);
    setAbortReason(null);
    setActiveHistoryId(null);
    setResultSource(keepCaptured ? 'card' : 'home');
    setResultPersonaName(activePersona.name);
    setLookupPhase(effectiveMode === 'word' ? 'fallback' : 'idle');
    setStreamingText('');
    setWordResult(null);
    setSentenceResult(null);
    setIsLoading(true);
    inFlightRef.current = true;
    awaitingRequestIdRef.current = true;

    try {
      const data = await callIpc(IPC_CHANNELS.TRANSLATION_TRANSLATE, {
        mode: effectiveMode,
        text: trimmed,
        context: keepCaptured ? capturedContext : undefined,
        persona: activePersona.prompt,
        personaId: activePersona.id,
        personaName: activePersona.name,
        source: 'home',
        // 用户主动「重译 / 重试」时绕过在途合并与本次运行缓存（spec #93）
        ...(options.bypassCache ? { bypassCache: true } : {}),
      });
      // Single-Flight / 缓存命中时返回的可能是既有在途 id 或新 id，一律以返回值覆盖；
      // 但缓存命中的 FINISH 会先于本返回值到达并已清空在途引用，此处不得把死 id 写回。
      if (data?.requestId && inFlightRef.current) {
        activeRequestIdRef.current = data.requestId;
      }
    } catch (err: unknown) {
      inFlightRef.current = false;
      setIsLoading(false);
      if (err instanceof IpcError) {
        setError(err.message);
        setErrorCode(err.code);
      } else {
        setError(err instanceof Error ? err.message : String(err));
        setErrorCode(undefined);
      }
    } finally {
      awaitingRequestIdRef.current = false;
    }
  };

  const handleTranslate = () => {
    void runTranslate();
  };

  /** 「重试 / 重新翻译」：绕过缓存强制重新请求模型 */
  const handleRetranslate = () => {
    void runTranslate({ bypassCache: true });
  };

  const handleAbort = async () => {
    const reqId = activeRequestIdRef.current;
    if (!reqId) return;
    releaseActiveRequest(activeRequestIdRef, inFlightRef);
    setIsLoading(false);
    setIsStopped(true);
    try {
      await callIpc(IPC_CHANNELS.TRANSLATION_ABORT, { requestId: reqId, reason: 'user_stopped' });
    } catch {
      // 忽略取消时的 IPC 瞬态异常
    }
    message.info(t`已停止翻译`);
  };

  const handleClear = () => {
    if (activeRequestIdRef.current) {
      const reqId = activeRequestIdRef.current;
      releaseActiveRequest(activeRequestIdRef, inFlightRef);
      void callIpc(IPC_CHANNELS.TRANSLATION_ABORT, {
        requestId: reqId,
        reason: 'user_stopped',
      }).catch(() => {});
    }
    setText('');
    setCapturedContext('');
    setResultSource(null);
    setResultPersonaName(null);
    setActiveHistoryId(null);
    setAbortReason(null);
    setLookupPhase('idle');
    setIsLoading(false);
    setIsStopped(false);
    setStreamingText('');
    setWordResult(null);
    setSentenceResult(null);
    setError(null);
    setErrorCode(undefined);
  };

  // 点击历史记录条目回看结果，不重新发起翻译请求
  const handleReplay = (item: TranslationHistoryItem) => {
    if (activeRequestIdRef.current) {
      const reqId = activeRequestIdRef.current;
      releaseActiveRequest(activeRequestIdRef, inFlightRef);
      void callIpc(IPC_CHANNELS.TRANSLATION_ABORT, {
        requestId: reqId,
        reason: 'user_stopped',
      }).catch(() => {});
    }

    // 已终止记录：只回填原文/部分内容 + 终止原因提示条，不发请求；重译由用户显式触发
    const replayFlags = resolveHistoryReplayFlags(item);
    setAbortReason(replayFlags.abortReason);
    setIsLoading(false);
    setIsStopped(false);
    setText(item.text);
    const autoMode = resolveEffectiveMode('auto', item.text);
    setMode(autoMode === item.mode ? 'auto' : item.mode);
    setResultSource(item.source);
    setResultPersonaName(item.personaName ?? null);
    setActiveHistoryId(item.id);
    setError(null);
    setErrorCode(undefined);

    if (item.mode === 'word' && item.result.mode === 'word') {
      const data = item.result.data;
      const cardSnippet =
        item.source === 'card' ? item.context?.trim() || data.context_snippet?.trim() || '' : '';
      setCapturedContext(cardSnippet);
      setWordResult(data);
      setLookupPhase(data.source === 'local_dict' ? 'decided' : 'fallback');
      setSentenceResult(null);
      setStreamingText('');
    } else if (item.mode === 'sentence' && item.result.mode === 'sentence') {
      setCapturedContext('');
      setSentenceResult(item.result.data);
      setWordResult(null);
      setLookupPhase('idle');
      setStreamingText(item.result.data.text || '');
    }
  };

  const toggleResultFavorite = async (): Promise<boolean> => {
    if (!wordResult) return false;
    try {
      const orderedSenses = [...wordResult.senses];
      const matchedIdx = wordResult.matched_index;
      if (typeof matchedIdx === 'number' && matchedIdx > 0 && matchedIdx < orderedSenses.length) {
        const [matched] = orderedSenses.splice(matchedIdx, 1);
        orderedSenses.unshift(matched);
      }

      await callIpc(IPC_CHANNELS.VOCABULARY_SAVE, {
        word: wordResult.word,
        phoneticUs: wordResult.phonetic_us ?? undefined,
        phoneticUk: wordResult.phonetic_uk ?? undefined,
        contextSense: wordResult.context_sense ?? undefined,
        contextSnippet:
          resultSource === 'card'
            ? capturedContext.trim() || wordResult.context_snippet || undefined
            : undefined,
        senses: orderedSenses.slice(0, 5),
      });
      setResultFavorite(true);
      return true;
    } catch {
      return false;
    }
  };

  return {
    text,
    handleTextChange,
    capturedContext,
    resultSource,
    mode,
    setMode,
    effectiveMode,
    longTextEstimate,
    personas,
    activePersona,
    globalDefaultPersona,
    isLocalPersonaOverride,
    handleSelectLocalPersona,
    resultPersonaName,
    activeHistoryId,
    apiKeyConfigured,
    lookupPhase,
    isLoading,
    isStopped,
    streamingText,
    wordResult,
    sentenceResult,
    error,
    errorCode,
    abortReason,
    resultFavorite: Boolean(wordResult?.word) && resultFavorite,
    toggleResultFavorite,
    handleTranslate,
    handleRetranslate,
    handleAbort,
    handleClear,
    handleReplay,
  };
}
