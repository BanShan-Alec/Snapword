import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  DEFAULT_PERSONA_ID,
  DEFAULT_PERSONA_NAME,
  DEFAULT_PERSONA_PROMPT,
} from '@app/shared/constants/preferences';
import { WINDOW_IDS } from '@app/shared/constants/windows';
import type { TranslationInput } from '@app/shared/schemas/translate';
import { abortTranslationInputSchema, translationInputSchema } from '@app/shared/schemas/translate';
import { app } from 'electron';
import { getLogManager } from '../modules/log.module';
import { sendToWindow } from '../modules/window/window-registry';
import { configService } from '../services/config.service';
import { translationHistoryService } from '../services/history.service';
import { personasService } from '../services/personas.service';
import { termService } from '../services/term.service';
import { translationService } from '../services/translation.service';
import { handleTraced } from '../telemetry/ipc-tracer';
import { type ResolvedTranslationTarget, TranslationCoordinator } from './translation-coordinator';

/**
 * 翻译事件的订阅窗口集合（spec #93 §5 多窗口安全广播）：
 * 卡片与主窗口都可能附着同一 requestId，事件必须双播，渲染层各自按 requestId 过滤。
 */
const TRANSLATION_EVENT_WINDOWS = [WINDOW_IDS.CARD, WINDOW_IDS.HOME] as const;

/** 向存活的卡片与主窗口广播一次翻译事件（`sendToWindow` 内部已判 isDestroyed / 未注册） */
export function emitTranslationEvent(channel: string, payload: unknown): void {
  for (const windowId of TRANSLATION_EVENT_WINDOWS) {
    sendToWindow(windowId, channel, payload);
  }
}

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

/**
 * 解析语义指纹所需的四个「解析后」维度（spec #93 §5）：
 * 角色提示词、实际生效的主翻译模型、judge 模型、查词链路与术语表版本号。
 * 直接在每次请求入口解析（而非启用时缓存），保证配置 / 术语表变更即刻令指纹失效。
 */
function resolveTranslationTarget(input: TranslationInput): ResolvedTranslationTarget {
  const runtime = configService.getEffectiveModelRuntimeConfig(input.modelOverride);
  return {
    persona: resolveTranslationPersona(input),
    primaryModel: runtime.primary
      ? { providerId: runtime.primary.providerId, modelId: runtime.primary.modelId }
      : null,
    judgeModel: runtime.judge
      ? { providerId: runtime.judge.providerId, modelId: runtime.judge.modelId }
      : null,
    lookupMode: input.lookupMode ?? runtime.wordLookupMode,
    glossaryRevision: termService.getRevision(),
  };
}

let coordinator: TranslationCoordinator | null = null;

/** 延迟装配协调器：避免模块 import 期触发配置 / 日志初始化副作用 */
function getCoordinator(): TranslationCoordinator {
  coordinator ??= new TranslationCoordinator({
    translate: (input, callbacks) => translationService.translate(input, callbacks),
    resolveTarget: resolveTranslationTarget,
    emit: emitTranslationEvent,
    persistHistory: (item) => {
      translationHistoryService.addRecord(item);
    },
    now: () => Date.now(),
    logger: getLogManager().scoped('TranslationCoordinator'),
  });
  return coordinator;
}

/**
 * 全量中止在途翻译（应用退出）：静默中止，不广播、不落 `translation_history`。
 * 尚未创建过协调器即代表没有在途请求，无需装配。
 */
export function abortAllTranslations(): void {
  coordinator?.abortAll('app_quit');
}

/**
 * 按触发来源中止在途翻译。
 * @deprecated spec #93 起卡片关闭 / 主窗口接管不再中止请求；仅保留给尚未下线的旧调用点，
 * 调用方移除后本函数与 `TranslationCoordinator.abortBySource` 一并删除。
 */
export function abortTranslationsBySource(source: 'card' | 'home'): void {
  coordinator?.abortBySource(source);
}

let quitHookRegistered = false;

/** 应用退出前全量中止（spec #93 §5：`app_quit` 不落库） */
function registerTranslationQuitHook(): void {
  if (quitHookRegistered || typeof app?.on !== 'function') return;
  quitHookRegistered = true;
  app.on('before-quit', () => {
    abortAllTranslations();
  });
}

export function registerTranslationControllers(): void {
  handleTraced(IPC_CHANNELS.TRANSLATION_TRANSLATE, { schema: translationInputSchema }, (input) =>
    getCoordinator().start(input),
  );

  handleTraced(
    IPC_CHANNELS.TRANSLATION_ABORT,
    { schema: abortTranslationInputSchema },
    ({ requestId, reason }) => ({
      success: getCoordinator().abort(requestId, reason ?? 'user_stopped'),
    }),
  );

  registerTranslationQuitHook();
}
