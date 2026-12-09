import { ErrorCode } from '@app/shared/constants/error-codes';
import type { AppConfig } from '@app/shared/schemas/config';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import type { PersonaDto } from '@app/shared/schemas/personas';
import type {
  SentenceTranslationResult,
  WordTranslationResult,
} from '@app/shared/schemas/translate';
import type {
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
import {
  estimateLongTextSegmentation,
  MAX_TRANSLATION_LENGTH,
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
  const [resultFavorite, setResultFavorite] = useState(false);

  // 记录当前活跃的 requestId 与本地词典就绪标记，避免流式回调闭包捕获过期值
  const activeRequestIdRef = useRef<string | null>(null);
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
    void callIpc('personas.list')
      .then((list) => {
        if (mounted && Array.isArray(list)) {
          setPersonas(list);
        }
      })
      .catch(() => {});

    const unbindPersonas = subscribeIpc('personas.onChanged', (nextList) => {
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
    void callIpc('config.get')
      .then((cfg) => {
        if (mounted) {
          setApiKeyConfigured(resolveConfigured(cfg));
        }
      })
      .catch(() => {});

    const unbindConfig = subscribeIpc('config.onChanged', (cfg) => {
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
      void callIpc('vocabulary.getByWord', word)
        .then((record) => {
          if (mounted) {
            setResultFavorite(Boolean(record && !record.deletedAt));
          }
        })
        .catch(() => {});
    };

    syncFavorite();
    const unbindVocab = subscribeIpc('vocabulary.onChanged', syncFavorite);

    return () => {
      mounted = false;
      unbindVocab();
    };
  }, [wordResult?.word]);

  // 4. 挂载主进程翻译流式 IPC 事件监听
  useEffect(() => {
    const unbindChunk = subscribeIpc('translation.onChunk', (event: TranslationChunkEvent) => {
      if (event.requestId === activeRequestIdRef.current) {
        setStreamingText((prev) => prev + event.chunk);
      }
    });

    const unbindLocalReady = subscribeIpc(
      'translation.onLocalReady',
      (event: TranslationLocalReadyEvent) => {
        if (event.requestId === activeRequestIdRef.current) {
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
      'translation.onDecided',
      (event: TranslationDecidedEvent) => {
        if (event.requestId === activeRequestIdRef.current) {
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

    const unbindFinish = subscribeIpc('translation.onFinish', (event: TranslationFinishEvent) => {
      if (event.requestId === activeRequestIdRef.current) {
        setIsLoading(false);
        setIsStopped(false);
        activeRequestIdRef.current = null;
        if (event.result.mode === 'word') {
          setWordResult(event.result.data);
          setLookupPhase(event.result.data.source === 'local_dict' ? 'decided' : 'fallback');
        } else {
          setSentenceResult(event.result.data);
          setStreamingText(event.result.data.text);
        }
      }
    });

    const unbindError = subscribeIpc('translation.onError', (event: TranslationErrorEvent) => {
      if (event.requestId === activeRequestIdRef.current) {
        setIsLoading(false);
        activeRequestIdRef.current = null;
        if (hasLocalWordResultRef.current) {
          setLookupPhase('decided');
          setWordResult((prev) => (prev ? { ...prev, offline_context: true } : prev));
        } else {
          setError(event.error);
          setErrorCode(event.code);
        }
      }
    });

    return () => {
      unbindChunk();
      unbindLocalReady();
      unbindDecided();
      unbindFinish();
      unbindError();
      if (activeRequestIdRef.current) {
        void callIpc('translation.abort', {
          requestId: activeRequestIdRef.current,
        }).catch(() => {});
      }
    };
  }, []);

  // 5. 联动监听来自划词卡片的「在主窗口打开」：仅此入口与划词历史保留只读捕获原句
  useEffect(() => {
    const unbindOpenInHome = subscribeIpc('card.onOpenInHome', (payload) => {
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
      if (payload.aborted) {
        setError(t`划词卡片中的翻译请求已中止`);
        setErrorCode(ErrorCode.TRANSLATION_ABORTED);
      } else {
        setError(null);
        setErrorCode(undefined);
      }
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

  const handleTranslate = async () => {
    if (!trimmed) {
      message.warning(t`请输入待翻译内容`);
      return;
    }
    if (trimmed.length > MAX_TRANSLATION_LENGTH) {
      message.warning(t`输入内容超过 20,000 字上限，请分段后重试`);
      return;
    }

    if (activeRequestIdRef.current) {
      try {
        await callIpc('translation.abort', {
          requestId: activeRequestIdRef.current,
        });
      } catch {
        // 忽略中止旧请求的瞬态异常
      }
      activeRequestIdRef.current = null;
    }

    const keepCaptured = Boolean(capturedContext) && resultSource === 'card';

    hasLocalWordResultRef.current = false;
    setError(null);
    setErrorCode(undefined);
    setIsStopped(false);
    setActiveHistoryId(null);
    setResultSource(keepCaptured ? 'card' : 'home');
    setResultPersonaName(activePersona.name);
    setLookupPhase(effectiveMode === 'word' ? 'fallback' : 'idle');
    setStreamingText('');
    setWordResult(null);
    setSentenceResult(null);
    setIsLoading(true);

    try {
      const data = await callIpc('translation.translate', {
        mode: effectiveMode,
        text: trimmed,
        context: keepCaptured ? capturedContext : undefined,
        persona: activePersona.prompt,
        personaId: activePersona.id,
        personaName: activePersona.name,
        source: 'home',
      });
      activeRequestIdRef.current = data.requestId;
    } catch (err: unknown) {
      setIsLoading(false);
      if (err instanceof IpcError) {
        setError(err.message);
        setErrorCode(err.code);
      } else {
        setError(err instanceof Error ? err.message : String(err));
        setErrorCode(undefined);
      }
    }
  };

  const handleAbort = async () => {
    const reqId = activeRequestIdRef.current;
    if (!reqId) return;
    activeRequestIdRef.current = null;
    setIsLoading(false);
    setIsStopped(true);
    try {
      await callIpc('translation.abort', { requestId: reqId });
    } catch {
      // 忽略取消时的 IPC 瞬态异常
    }
    message.info(t`已停止翻译`);
  };

  const handleClear = () => {
    if (activeRequestIdRef.current) {
      const reqId = activeRequestIdRef.current;
      activeRequestIdRef.current = null;
      void callIpc('translation.abort', { requestId: reqId }).catch(() => {});
    }
    setText('');
    setCapturedContext('');
    setResultSource(null);
    setResultPersonaName(null);
    setActiveHistoryId(null);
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
      activeRequestIdRef.current = null;
      void callIpc('translation.abort', { requestId: reqId }).catch(() => {});
    }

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

      await callIpc('vocabulary.save', {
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
    resultFavorite: Boolean(wordResult?.word) && resultFavorite,
    toggleResultFavorite,
    handleTranslate,
    handleAbort,
    handleClear,
    handleReplay,
  };
}
