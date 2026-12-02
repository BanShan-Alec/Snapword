import {
  isWordCandidate,
  type SentenceTranslationResult,
  type WordTranslationResult,
} from '@app/shared/schemas/translate';
import type { CardActionPayload } from '@app/shared/types/card';
import type {
  TranslationChunkEvent,
  TranslationDecidedEvent,
  TranslationErrorEvent,
  TranslationFinishEvent,
  TranslationLocalReadyEvent,
  WordLookupPhase,
} from '@app/shared/types/translate';
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeIpc } from '@/lib/ipc';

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
  const [autoPinNotice, setAutoPinNotice] = useState(false);

  const activeRequestIdRef = useRef<string | null>(null);
  const hasLocalWordResultRef = useRef(false);
  const slowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSlowTimer = useCallback(() => {
    if (slowTimerRef.current) {
      clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
  }, []);

  const dismissAutoPinNotice = useCallback(() => setAutoPinNotice(false), []);

  const triggerTranslate = useCallback(
    async (targetText: string, targetContext = '', targetMode?: 'word' | 'sentence') => {
      const trimmed = targetText.trim();
      if (!trimmed) {
        setAction('notice');
        setNotice(t`未获取到选中文本`);
        setIsLoading(false);
        return;
      }

      const inferredMode = targetMode ?? (isWordCandidate(trimmed) ? 'word' : 'sentence');

      const translationApi = window.api?.translation;
      if (!translationApi) {
        setError(t`翻译接口未初始化`);
        return;
      }

      // 中止上一请求
      if (activeRequestIdRef.current) {
        try {
          await translationApi.abort({ requestId: activeRequestIdRef.current });
        } catch {
          // ignore
        }
      }

      clearSlowTimer();
      hasLocalWordResultRef.current = false;
      setAction('translate');
      setNotice(null);
      setError(null);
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

      // 3 秒无首包提示 (RC-09/RC-10)
      slowTimerRef.current = setTimeout(() => {
        setIsSlow(true);
      }, 3000);

      try {
        const res = await translationApi.translate({
          text: trimmed,
          context: targetContext,
          mode: inferredMode,
          source: 'card',
        });

        if (res.success && res.data?.requestId) {
          activeRequestIdRef.current = res.data.requestId;
        } else if (!res.success) {
          clearSlowTimer();
          setIsLoading(false);
          setError(res.error ?? '发起翻译请求失败');
        }
      } catch (err) {
        clearSlowTimer();
        setIsLoading(false);
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [clearSlowTimer],
  );

  const stopTranslation = useCallback(async () => {
    if (activeRequestIdRef.current) {
      const reqId = activeRequestIdRef.current;
      activeRequestIdRef.current = null;
      try {
        await window.api?.translation?.abort({ requestId: reqId });
      } catch {
        // ignore
      }
    }
    clearSlowTimer();
    setIsLoading(false);
    setIsStopped(true);
  }, [clearSlowTimer]);

  const retry = useCallback(() => {
    if (text) {
      triggerTranslate(text, context, mode);
    }
  }, [text, context, mode, triggerTranslate]);

  const togglePin = useCallback(async () => {
    const next = !isPinned;
    setIsPinned(next);
    try {
      await window.api?.card?.setPin(next);
    } catch {
      // ignore
    }
  }, [isPinned]);

  const hideCard = useCallback(async () => {
    await stopTranslation();
    try {
      await window.api?.card?.hide();
    } catch {
      // ignore
    }
  }, [stopTranslation]);

  const openInHome = useCallback(async () => {
    const wasLoading = isLoading;
    await stopTranslation();
    try {
      await window.api?.card?.openInHome({
        text,
        context,
        mode,
        wordResult: wordResult ?? undefined,
        sentenceResult: sentenceResult ?? undefined,
        aborted: wasLoading,
      });
    } catch {
      // ignore
    }
  }, [text, context, mode, wordResult, sentenceResult, isLoading, stopTranslation]);

  const checkFavorite = useCallback(async (word: string) => {
    if (!word?.trim() || !window.api?.vocabulary?.getByWord) return;
    try {
      const res = await window.api.vocabulary.getByWord(word.trim());
      if (res?.success && res.data && !res.data.deletedAt) {
        setIsFavorite(true);
      } else {
        setIsFavorite(false);
      }
    } catch {
      // ignore
    }
  }, []);

  const saveFavorite = useCallback(async () => {
    if (!wordResult || !window.api?.vocabulary?.save) return;
    try {
      // 优先保留被语境命中的义项并满足生词本最多 5 条义项的契约约束
      const orderedSenses = [...wordResult.senses];
      const matchedIdx = wordResult.matched_index;
      if (typeof matchedIdx === 'number' && matchedIdx > 0 && matchedIdx < orderedSenses.length) {
        const [matched] = orderedSenses.splice(matchedIdx, 1);
        orderedSenses.unshift(matched);
      }

      const res = await window.api.vocabulary.save({
        word: wordResult.word,
        phoneticUs: wordResult.phonetic_us,
        phoneticUk: wordResult.phonetic_uk,
        contextSense: wordResult.context_sense,
        contextSnippet: context.trim() || wordResult.context_snippet || undefined,
        senses: orderedSenses.slice(0, 5),
      });
      if (res?.success) {
        setIsFavorite(true);
      }
    } catch {
      // ignore
    }
  }, [wordResult, context]);

  const toggleFavorite = useCallback(() => {
    if (!isFavorite) {
      saveFavorite();
    }
  }, [isFavorite, saveFavorite]);

  // 监听生词本变更广播，实时同步收藏状态
  useEffect(() => {
    const unbind = subscribeIpc('vocabulary.onChanged', () => {
      if (wordResult?.word) {
        checkFavorite(wordResult.word);
      }
    });
    return () => {
      unbind();
    };
  }, [wordResult?.word, checkFavorite]);

  // 挂载主进程 Card 事件与 Translation 流式事件
  useEffect(() => {
    const translationApi = window.api?.translation;

    const handleAction = (payload: CardActionPayload) => {
      if (payload.action === 'notice') {
        if (activeRequestIdRef.current) {
          const reqId = activeRequestIdRef.current;
          activeRequestIdRef.current = null;
          if (translationApi) {
            translationApi.abort({ requestId: reqId }).catch(() => {});
          }
        }
        clearSlowTimer();
        hasLocalWordResultRef.current = false;
        setLookupPhase('idle');
        setAction('notice');
        setNotice(payload.notice ?? '未获取到选中文本');
        setError(null);
        setText(payload.text ?? '');
        setIsLoading(false);
        setIsSlow(false);
        setIsStopped(false);
        setWordResult(null);
        setSentenceResult(null);
        setStreamingText('');
      } else if (payload.action === 'translate') {
        triggerTranslate(payload.text ?? '', payload.context ?? '', payload.mode);
      } else if (payload.action === 'auto_pin') {
        setIsPinned(true);
        setAutoPinNotice(true);
      }
    };

    const unbindCardAction = subscribeIpc('card.onAction', handleAction);

    const unbindChunk = subscribeIpc('translation.onChunk', (event: TranslationChunkEvent) => {
      if (event.requestId === activeRequestIdRef.current) {
        clearSlowTimer();
        setIsSlow(false);
        setStreamingText((prev) => prev + event.chunk);
      }
    });

    const unbindLocalReady = subscribeIpc(
      'translation.onLocalReady',
      (event: TranslationLocalReadyEvent) => {
        if (event.requestId === activeRequestIdRef.current) {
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
          checkFavorite(event.entry.word);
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
        clearSlowTimer();
        setIsLoading(false);
        setIsSlow(false);
        activeRequestIdRef.current = null;
        if (event.result.mode === 'word') {
          setWordResult(event.result.data);
          setLookupPhase(event.result.data.source === 'local_dict' ? 'decided' : 'fallback');
          checkFavorite(event.result.data.word);
        } else {
          setSentenceResult(event.result.data);
          setStreamingText(event.result.data.text);
        }
      }
    });

    const unbindError = subscribeIpc('translation.onError', (event: TranslationErrorEvent) => {
      if (event.requestId === activeRequestIdRef.current) {
        clearSlowTimer();
        setIsLoading(false);
        setIsSlow(false);
        activeRequestIdRef.current = null;
        // 两阶段模式已呈现本地词典结果时，断网或模型报错不白屏，保留本地词典并标离线
        if (hasLocalWordResultRef.current) {
          setLookupPhase('decided');
          setWordResult((prev) => (prev ? { ...prev, offline_context: true } : prev));
        } else {
          setError(event.error);
        }
      }
    });

    return () => {
      clearSlowTimer();
      unbindCardAction();
      unbindChunk();
      unbindLocalReady();
      unbindDecided();
      unbindFinish();
      unbindError();
      if (activeRequestIdRef.current) {
        translationApi?.abort({ requestId: activeRequestIdRef.current });
      }
    };
  }, [triggerTranslate, checkFavorite, clearSlowTimer]);

  return {
    action,
    notice,
    text,
    context,
    mode,
    lookupPhase,
    isLoading,
    isSlow,
    streamingText,
    wordResult,
    sentenceResult,
    error,
    isStopped,
    isPinned,
    isFavorite,
    autoPinNotice,
    triggerTranslate,
    stopTranslation,
    retry,
    togglePin,
    dismissAutoPinNotice,
    hideCard,
    openInHome,
    toggleFavorite,
    saveFavorite,
  };
}
