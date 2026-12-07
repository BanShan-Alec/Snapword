import {
  DEFAULT_PERSONA_ID,
  DEFAULT_PERSONA_NAME,
  DEFAULT_PERSONA_PROMPT,
} from '@app/shared/constants/preferences';
import type { PersonaDto } from '@app/shared/schemas/personas';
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
import { useEffect, useRef, useState } from 'react';
import { callIpc, subscribeIpc } from '@/lib/ipc';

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
  const [personas, setPersonas] = useState<PersonaDto[]>([FALLBACK_DEFAULT_PERSONA]);
  const [activePersonaId, setActivePersonaId] = useState<string>(DEFAULT_PERSONA_ID);

  const activeRequestIdRef = useRef<string | null>(null);
  const hasLocalWordResultRef = useRef(false);
  const slowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const personasRef = useRef<PersonaDto[]>([FALLBACK_DEFAULT_PERSONA]);
  const activePersonaIdRef = useRef<string>(DEFAULT_PERSONA_ID);

  const activePersona = resolvePersona(personas, activePersonaId);

  const clearSlowTimer = () => {
    if (slowTimerRef.current) {
      clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
  };

  const dismissAutoPinNotice = () => setAutoPinNotice(false);

  const checkFavorite = async (word: string) => {
    const trimmed = word.trim();
    if (!trimmed || !window.api?.vocabulary?.getByWord) return;
    try {
      const record = await callIpc('vocabulary.getByWord', trimmed);
      setIsFavorite(Boolean(record && !record.deletedAt));
    } catch {
      // ignore
    }
  };

  const triggerTranslate = async (
    targetText: string,
    targetContext = '',
    targetMode?: 'word' | 'sentence',
    targetPersonaId?: string,
  ) => {
    const trimmed = targetText.trim();
    if (!trimmed) {
      setAction('notice');
      setNotice(t`未获取到选中文本`);
      setIsLoading(false);
      return;
    }

    const inferredMode = targetMode ?? (isWordCandidate(trimmed) ? 'word' : 'sentence');

    if (!window.api?.translation?.translate) {
      setError(t`翻译接口未初始化`);
      return;
    }

    const selectedPersona = resolvePersona(personasRef.current, targetPersonaId);
    activePersonaIdRef.current = selectedPersona.id;
    setActivePersonaId(selectedPersona.id);

    // 中止上一请求
    if (activeRequestIdRef.current) {
      const prevReqId = activeRequestIdRef.current;
      activeRequestIdRef.current = null;
      try {
        await callIpc('translation.abort', { requestId: prevReqId });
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
      const data = await callIpc('translation.translate', {
        text: trimmed,
        context: targetContext,
        mode: inferredMode,
        source: 'card',
        personaId: selectedPersona.id,
        personaName: selectedPersona.name,
        persona: selectedPersona.prompt,
      });

      if (data?.requestId) {
        activeRequestIdRef.current = data.requestId;
      }
    } catch (err) {
      clearSlowTimer();
      setIsLoading(false);
      setError(err instanceof Error ? err.message : String(err));
    }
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
    if (activeRequestIdRef.current) {
      const reqId = activeRequestIdRef.current;
      activeRequestIdRef.current = null;
      try {
        await callIpc('translation.abort', { requestId: reqId });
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
      void triggerTranslate(text, context, mode, activePersonaIdRef.current);
    }
  };

  const togglePin = async () => {
    const next = !isPinned;
    setIsPinned(next);
    try {
      await callIpc('card.setPin', next);
    } catch {
      // ignore
    }
  };

  const hideCard = async () => {
    await stopTranslation();
    try {
      await callIpc('card.hide');
    } catch {
      // ignore
    }
  };

  const openInHome = async () => {
    const wasLoading = isLoading;
    await stopTranslation();
    try {
      await callIpc('card.openInHome', {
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
  };

  const copyText = async (content: string) => {
    if (!content) return;
    try {
      if (typeof window.api?.card?.copyText === 'function') {
        await callIpc('card.copyText', content);
        return;
      }
    } catch {
      // fallback below
    }
    await navigator.clipboard.writeText(content);
  };

  const saveFavorite = async () => {
    if (!wordResult || !window.api?.vocabulary?.save) return;
    try {
      // 优先保留被语境命中的义项并满足生词本最多 5 条义项的契约约束
      const orderedSenses = [...wordResult.senses];
      const matchedIdx = wordResult.matched_index;
      if (typeof matchedIdx === 'number' && matchedIdx > 0 && matchedIdx < orderedSenses.length) {
        const [matched] = orderedSenses.splice(matchedIdx, 1);
        orderedSenses.unshift(matched);
      }

      await callIpc('vocabulary.save', {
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

    if (typeof window.api?.personas?.list === 'function') {
      callIpc('personas.list')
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

    const unbindPersonas = subscribeIpc('personas.onChanged', (list) => {
      syncPersonas(list);
    });

    return () => {
      mounted = false;
      unbindPersonas();
    };
  }, []);

  // 监听生词本变更广播，实时同步收藏状态
  useEffect(() => {
    const unbind = subscribeIpc('vocabulary.onChanged', () => {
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
        if (activeRequestIdRef.current) {
          const reqId = activeRequestIdRef.current;
          activeRequestIdRef.current = null;
          void callIpc('translation.abort', { requestId: reqId }).catch(() => {});
        }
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
      } else if (payload.action === 'translate') {
        const defaultPersona = findDefaultPersona(personasRef.current);
        void triggerTranslateRef.current(
          payload.text ?? '',
          payload.context ?? '',
          payload.mode,
          defaultPersona.id,
        );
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
          void checkFavoriteRef.current(event.entry.word);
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
          void checkFavoriteRef.current(event.result.data.word);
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
        void callIpc('translation.abort', { requestId: activeRequestIdRef.current }).catch(
          () => {},
        );
      }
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
    streamingText,
    wordResult,
    sentenceResult,
    error,
    isStopped,
    isPinned,
    isFavorite,
    autoPinNotice,
    personas,
    activePersonaId: activePersona.id,
    activePersonaName: activePersona.name,
    triggerTranslate,
    stopTranslation,
    retry,
    togglePin,
    dismissAutoPinNotice,
    hideCard,
    openInHome,
    copyText,
    toggleFavorite,
    saveFavorite,
  };
}
