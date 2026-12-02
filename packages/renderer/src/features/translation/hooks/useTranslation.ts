import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import {
  isWordCandidate,
  type SentenceTranslationResult,
  type WordTranslationResult,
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
import { callIpc, subscribeIpc } from '@/lib/ipc';

export type TranslationMode = 'auto' | 'word' | 'sentence';

export function useTranslation() {
  const { message } = App.useApp();

  const [text, setText] = useState('');
  const [context, setContext] = useState('');
  const [mode, setMode] = useState<TranslationMode>('auto');
  const [lookupPhase, setLookupPhase] = useState<WordLookupPhase>('idle');
  const [isLoading, setIsLoading] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [wordResult, setWordResult] = useState<WordTranslationResult | null>(null);
  const [sentenceResult, setSentenceResult] = useState<SentenceTranslationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resultFavorite, setResultFavorite] = useState(false);

  // 记录当前活跃的 requestId 引用，避免闭包捕获旧值
  const activeRequestIdRef = useRef<string | null>(null);
  const hasLocalWordResultRef = useRef(false);

  // 结果收藏状态（仅单词模式）：随当前词条变化异步校验；IPC 收敛在本 hook
  useEffect(() => {
    const word = wordResult?.word;
    if (!word) return;
    let mounted = true;
    window.api?.vocabulary
      ?.getByWord(word)
      .then((res) => {
        if (mounted) setResultFavorite(Boolean(res?.success && res.data));
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [wordResult?.word]);

  // 自动推断模式：纯单英文单词走 word，多词或包含标点/句子走 sentence
  const trimmed = text.trim();
  const isSingleWord = isWordCandidate(trimmed);
  const effectiveMode: 'word' | 'sentence' =
    mode === 'auto' ? (isSingleWord ? 'word' : 'sentence') : mode;

  // 挂载主进程流式 IPC 事件监听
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
          message.error(event.error);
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
        void callIpc('translation.abort', [{ requestId: activeRequestIdRef.current }]).catch(
          () => {},
        );
      }
    };
  }, [message]);

  // 联动监听来自卡片的「在主窗口打开」(RC-18 / IA-25)
  useEffect(() => {
    const unbindOpenInHome = subscribeIpc('card.onOpenInHome', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return;
      const data = payload as {
        text?: string;
        context?: string;
        mode?: 'word' | 'sentence';
        wordResult?: WordTranslationResult;
        sentenceResult?: SentenceTranslationResult;
        aborted?: boolean;
      };

      if (typeof data.text === 'string') {
        setText(data.text);
      }
      if (typeof data.context === 'string') {
        setContext(data.context);
      }
      if (data.mode === 'word' || data.mode === 'sentence') {
        setMode(data.mode);
      }
      if (data.wordResult) {
        setWordResult(data.wordResult);
      }
      if (data.sentenceResult) {
        setSentenceResult(data.sentenceResult);
        setStreamingText(data.sentenceResult.text);
      }
      if (data.aborted) {
        setError('请求已中止 · 重新翻译');
      } else {
        setError(null);
      }
    });

    return () => {
      unbindOpenInHome();
    };
  }, []);

  const handleTranslate = async () => {
    if (!trimmed) {
      message.warning(t`请输入待翻译内容`);
      return;
    }

    const translationApi = window.api?.translation;
    if (!translationApi) {
      message.error(t`翻译接口未初始化`);
      return;
    }

    // 中止上一个请求
    if (activeRequestIdRef.current) {
      await translationApi.abort({ requestId: activeRequestIdRef.current });
    }

    hasLocalWordResultRef.current = false;
    setError(null);
    setLookupPhase(effectiveMode === 'word' ? 'fallback' : 'idle');
    setStreamingText('');
    setWordResult(null);
    setSentenceResult(null);
    setIsLoading(true);

    try {
      const res = await translationApi.translate({
        mode: effectiveMode,
        text: trimmed,
        context: context.trim() || undefined,
        source: 'home',
      });

      if (!res.success) {
        setIsLoading(false);
        setError(res.error);
        message.error(res.error);
        return;
      }

      activeRequestIdRef.current = res.data.requestId;
    } catch (err: unknown) {
      setIsLoading(false);
      const detail = err instanceof Error ? err.message : String(err);
      setError(detail);
      message.error(detail);
    }
  };

  const handleAbort = async () => {
    const reqId = activeRequestIdRef.current;
    if (reqId && window.api?.translation) {
      await window.api.translation.abort({ requestId: reqId });
      activeRequestIdRef.current = null;
      setIsLoading(false);
      message.info(t`翻译已中止`);
    }
  };

  const handleClear = () => {
    setText('');
    setContext('');
    setLookupPhase('idle');
    setStreamingText('');
    setWordResult(null);
    setSentenceResult(null);
    setError(null);
  };

  // 点击历史记录条目恢复结果，不重新请求 (RM-03 / IA-27)
  const handleReplay = (item: TranslationHistoryItem) => {
    setText(item.text);
    setContext(item.context || '');
    setMode(item.mode);
    setError(null);
    if (item.mode === 'word') {
      const data = item.result.data as WordTranslationResult;
      setWordResult(data);
      setLookupPhase(data.source === 'local_dict' ? 'decided' : 'fallback');
      setSentenceResult(null);
      setStreamingText('');
    } else {
      setSentenceResult(item.result.data as SentenceTranslationResult);
      setWordResult(null);
      setLookupPhase('idle');
      setStreamingText((item.result.data as SentenceTranslationResult).text || '');
    }
  };

  const toggleResultFavorite = async (): Promise<boolean> => {
    if (!wordResult) return false;
    try {
      const res = await window.api?.vocabulary?.save({
        word: wordResult.word,
        phoneticUs: wordResult.phonetic_us ?? undefined,
        phoneticUk: wordResult.phonetic_uk ?? undefined,
        contextSense: wordResult.context_sense ?? undefined,
        contextSnippet: wordResult.context_snippet ?? undefined,
        senses: wordResult.senses,
      });
      if (res?.success) {
        setResultFavorite(true);
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  };

  return {
    text,
    setText,
    context,
    setContext,
    mode,
    setMode,
    effectiveMode,
    lookupPhase,
    isLoading,
    streamingText,
    wordResult,
    sentenceResult,
    error,
    resultFavorite,
    toggleResultFavorite,
    handleTranslate,
    handleAbort,
    handleClear,
    handleReplay,
  };
}
