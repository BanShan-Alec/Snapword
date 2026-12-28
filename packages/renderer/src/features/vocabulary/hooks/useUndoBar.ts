import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { t } from '@lingui/core/macro';
import { App } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { callIpc } from '@/lib/ipc';

export type UndoDomain = 'vocabulary' | 'glossary';

export interface UndoDeleteState {
  domain: UndoDomain;
  batchId: string;
  affectedCount: number;
  wordNorms: string[];
  subjectLabel?: string;
  remainingSeconds: number;
}

export interface StartUndoParams {
  domain: UndoDomain;
  batchId: string;
  affectedCount: number;
  wordNorms?: string[];
  subjectLabel?: string;
}

/**
 * 5 秒暗墨软删除撤销条状态机：统一承接生词本（单条/批量/清空）与术语表（单条/批量）撤销。
 */
export function useUndoBar() {
  const { message } = App.useApp();

  const [undoState, setUndoState] = useState<UndoDeleteState | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeBatchRef = useRef<UndoDeleteState | null>(null);

  const clearUndoTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const dismissUndo = () => {
    clearUndoTimer();
    activeBatchRef.current = null;
    setUndoState(null);
  };

  const dismissIfWordResaved = (savedWord: string) => {
    const current = activeBatchRef.current;
    if (current?.domain !== 'vocabulary') return;
    const norm = savedWord.trim().toLowerCase();
    if (current.wordNorms.includes(norm)) {
      dismissUndo();
    }
  };

  const startUndo = (params: StartUndoParams) => {
    clearUndoTimer();
    const initial: UndoDeleteState = {
      domain: params.domain,
      batchId: params.batchId,
      affectedCount: params.affectedCount,
      wordNorms: params.wordNorms ?? [],
      subjectLabel: params.subjectLabel,
      remainingSeconds: 5,
    };
    activeBatchRef.current = initial;
    setUndoState(initial);

    timerRef.current = setInterval(() => {
      setUndoState((prev) => {
        if (!prev) return null;
        if (prev.remainingSeconds <= 1) {
          clearUndoTimer();
          activeBatchRef.current = null;
          return null;
        }
        const next = { ...prev, remainingSeconds: prev.remainingSeconds - 1 };
        activeBatchRef.current = next;
        return next;
      });
    }, 1000);
  };

  const handleUndo = async (): Promise<UndoDomain | null> => {
    const current = activeBatchRef.current;
    if (!current) return null;

    dismissUndo();
    try {
      const res =
        current.domain === 'vocabulary'
          ? await callIpc(IPC_CHANNELS.VOCABULARY_UNDO_DELETE, { batchId: current.batchId })
          : await callIpc(IPC_CHANNELS.TERMS_UNDO_DELETE, { batchId: current.batchId });

      if (res.restoredCount > 0) {
        message.success(
          current.domain === 'vocabulary' ? t`已恢复已删除的生词` : t`已恢复已删除的术语规则`,
        );
      } else {
        message.info(t`撤销窗口已失效，未变更现有记录`);
      }
      return current.domain;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(t`撤销失败: ${detail}`);
      return null;
    }
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  return {
    undoState,
    startUndo,
    dismissUndo,
    dismissIfWordResaved,
    handleUndo,
  };
}
