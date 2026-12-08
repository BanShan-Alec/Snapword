import crypto from 'node:crypto';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  DEFAULT_PERSONA_ID,
  DEFAULT_PERSONA_NAME,
  DEFAULT_PERSONA_PROMPT,
} from '@app/shared/constants/preferences';
import type { TranslationInput } from '@app/shared/schemas/translate';
import { abortTranslationInputSchema, translationInputSchema } from '@app/shared/schemas/translate';
import type {
  TranslationChunkEvent,
  TranslationDecidedEvent,
  TranslationErrorEvent,
  TranslationFinishEvent,
  TranslationLocalReadyEvent,
} from '@app/shared/types/translate';
import { AppError } from '../errors/AppError';
import { getLogManager } from '../modules/log.module';
import { configService } from '../services/config.service';
import { translationHistoryService } from '../services/history.service';
import { personasService } from '../services/personas.service';
import { translationService } from '../services/translation.service';
import { handleTraced } from '../telemetry/ipc-tracer';

function resolveTranslationPersona(input: TranslationInput): {
  id: string | null;
  name: string | null;
  prompt: string;
} {
  const trimmedPersonaId = input.personaId?.trim();
  const trimmedPersonaPrompt = input.persona?.trim();
  const trimmedPersonaName = input.personaName?.trim();

  try {
    const personas = personasService.listPersonas();
    const defaultPersona =
      personas.find((p) => p.isDefault) ?? personasService.getActiveDefaultPersona();
    const matched = trimmedPersonaId
      ? personas.find((p) => p.id === trimmedPersonaId)
      : trimmedPersonaPrompt
        ? personas.find((p) => p.prompt === trimmedPersonaPrompt)
        : undefined;

    if (matched) {
      return {
        id: matched.id,
        name: trimmedPersonaName || matched.name,
        prompt: trimmedPersonaPrompt || matched.prompt,
      };
    }

    if (trimmedPersonaPrompt) {
      return {
        id: trimmedPersonaId || null,
        name: trimmedPersonaName || null,
        prompt: trimmedPersonaPrompt,
      };
    }

    if (trimmedPersonaId) {
      return {
        id: trimmedPersonaId,
        name: trimmedPersonaName || defaultPersona.name,
        prompt: defaultPersona.prompt,
      };
    }

    return {
      id: defaultPersona.id,
      name: defaultPersona.name,
      prompt: defaultPersona.prompt,
    };
  } catch {
    return {
      id: trimmedPersonaId || (trimmedPersonaPrompt ? null : DEFAULT_PERSONA_ID),
      name: trimmedPersonaName || (trimmedPersonaPrompt ? null : DEFAULT_PERSONA_NAME),
      prompt: trimmedPersonaPrompt || DEFAULT_PERSONA_PROMPT,
    };
  }
}

// 维护进行中的请求与 AbortController，便于中途取消
interface ActiveRequestRecord {
  controller: AbortController;
  source?: 'card' | 'home';
}
const activeRequests = new Map<string, ActiveRequestRecord>();

export function abortTranslationsBySource(source: 'card' | 'home'): void {
  for (const [requestId, record] of activeRequests.entries()) {
    if (record.source === source) {
      record.controller.abort();
      activeRequests.delete(requestId);
    }
  }
}

export function abortAllTranslations(): void {
  for (const [requestId, record] of activeRequests.entries()) {
    record.controller.abort();
    activeRequests.delete(requestId);
  }
}

export function registerTranslationControllers(): void {
  handleTraced(
    IPC_CHANNELS.TRANSLATION_TRANSLATE,
    { schema: translationInputSchema },
    (input, { event }) => {
      const requestId = input.requestId || crypto.randomUUID();
      const abortController = new AbortController();
      activeRequests.set(requestId, {
        controller: abortController,
        source: input.source,
      });

      const sender = event.sender;

      // 异步执行流式翻译并在完成/错误时通知前端与统计耗时
      (async () => {
        const startTime = performance.now();
        let firstChunkTime: number | null = null;

        try {
          const lookupMode = input.lookupMode ?? configService.getConfig().wordLookupMode;
          const resolvedPersonaMeta = resolveTranslationPersona(input);
          const result = await translationService.translate(
            { ...input, persona: resolvedPersonaMeta.prompt },
            {
              signal: abortController.signal,
              lookupMode,
              onLocalReady: ({ entry, contextSnippet }) => {
                if (firstChunkTime === null) {
                  firstChunkTime = performance.now() - startTime;
                }
                if (!sender.isDestroyed()) {
                  const localEvent: TranslationLocalReadyEvent = {
                    requestId,
                    entry,
                    contextSnippet,
                  };
                  sender.send(IPC_CHANNELS.TRANSLATION_EVENT_LOCAL_READY, localEvent);
                }
              },
              onDecided: ({ contextSense, matchedIndex, offline, confidence, contextSnippet }) => {
                if (!sender.isDestroyed()) {
                  const decidedEvent: TranslationDecidedEvent = {
                    requestId,
                    contextSense,
                    matchedIndex,
                    offline,
                    confidence,
                    contextSnippet,
                  };
                  sender.send(IPC_CHANNELS.TRANSLATION_EVENT_DECIDED, decidedEvent);
                }
              },
              onChunk: (chunk: string) => {
                if (firstChunkTime === null) {
                  firstChunkTime = performance.now() - startTime;
                }
                // 句子模式流式推送到前端；单词模式在完成时一次性渲染结构化结果
                if (input.mode === 'sentence' && !sender.isDestroyed()) {
                  const chunkEvent: TranslationChunkEvent = { requestId, chunk };
                  sender.send(IPC_CHANNELS.TRANSLATION_EVENT_CHUNK, chunkEvent);
                }
              },
            },
          );

          const totalTime = performance.now() - startTime;
          const ttfbStr =
            firstChunkTime !== null ? (firstChunkTime as number).toFixed(0) : totalTime.toFixed(0);
          getLogManager()
            .scoped('TranslationController')
            .info(
              `Translation completed: id=${requestId}, mode=${result.mode}, total=${totalTime.toFixed(0)}ms, ttfb=${ttfbStr}ms`,
            );

          // 持久化保存至 SQLite 翻译历史（单事务 FIFO 上限 500 条）
          try {
            translationHistoryService.addRecord({
              id: requestId,
              timestamp: Date.now(),
              source: input.source ?? 'home',
              mode: result.mode,
              text: input.text,
              context: input.context,
              personaId: resolvedPersonaMeta.id,
              personaName: resolvedPersonaMeta.name,
              result,
            });
          } catch (historyErr: unknown) {
            getLogManager()
              .scoped('TranslationController')
              .warn(
                `Failed to persist translation history: id=${requestId}, error=${historyErr instanceof Error ? historyErr.message : String(historyErr)}`,
              );
          }

          if (!sender.isDestroyed()) {
            const finishEvent: TranslationFinishEvent = { requestId, result };
            sender.send(IPC_CHANNELS.TRANSLATION_EVENT_FINISH, finishEvent);
          }
        } catch (err: unknown) {
          const totalTime = performance.now() - startTime;
          const errorMsg = err instanceof Error ? err.message : String(err);
          getLogManager()
            .scoped('TranslationController')
            .warn(
              `Translation failed: id=${requestId}, mode=${input.mode}, elapsed=${totalTime.toFixed(0)}ms, error=${errorMsg}`,
            );

          if (!sender.isDestroyed()) {
            const errorCode = err instanceof AppError ? err.code : ErrorCode.INTERNAL_ERROR;
            const errorEvent: TranslationErrorEvent = {
              requestId,
              error: errorMsg,
              code: errorCode,
            };
            sender.send(IPC_CHANNELS.TRANSLATION_EVENT_ERROR, errorEvent);
          }
        } finally {
          activeRequests.delete(requestId);
        }
      })();

      return { requestId };
    },
  );

  handleTraced(
    IPC_CHANNELS.TRANSLATION_ABORT,
    { schema: abortTranslationInputSchema },
    ({ requestId }) => {
      const record = activeRequests.get(requestId);
      if (record) {
        record.controller.abort();
        activeRequests.delete(requestId);
      }
      return { success: true };
    },
  );
}
