import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  DEFAULT_PERSONA_ID,
  DEFAULT_PERSONA_NAME,
  DEFAULT_PERSONA_PROMPT,
} from '@app/shared/constants/preferences';
import { WINDOW_IDS } from '@app/shared/constants/windows';
import type { TranslationInput } from '@app/shared/schemas/translate';
import { abortTranslationInputSchema, translationInputSchema } from '@app/shared/schemas/translate';
import { app, BrowserWindow } from 'electron';
import { getLogManager } from '../modules/log.module';
import { sendToWindow } from '../modules/window/window-registry';
import { configService } from '../services/config.service';
import { translationHistoryService } from '../services/history.service';
import { personasService } from '../services/personas.service';
import { termService } from '../services/term.service';
import { translationService } from '../services/translation.service';
import { handleTraced, type IpcHandlerContext } from '../telemetry/ipc-tracer';
import {
  type ResolvedTranslationTarget,
  TranslationCoordinator,
  type TranslationRequester,
} from './translation-coordinator';

/**
 * 翻译事件的订阅窗口集合（spec #93 §5 多窗口安全广播）：
 * 卡片与主窗口都可能附着同一 requestId，事件必须双播，渲染层各自按 requestId 过滤。
 */
const TRANSLATION_EVENT_WINDOWS = [WINDOW_IDS.CARD, WINDOW_IDS.HOME] as const;

/** 未注册发起方的标识前缀：`win#<BrowserWindow.id>`，见 `resolveTranslationRequester` */
const UNREGISTERED_WINDOW_PREFIX = 'win#';

/**
 * 解析发起方标识（spec #93 §5）：注册窗口优先用窗口名（CARD / HOME），
 * 未注册窗口（直建卡片窗口 / 未来动态窗口）退回 `win#<id>`。
 * 两者都拿不到时返回 undefined，协调器退回广播语义。
 */
function resolveTranslationRequester(ctx: IpcHandlerContext): TranslationRequester | undefined {
  if (ctx.windowName) return ctx.windowName;
  return ctx.windowId === undefined ? undefined : `${UNREGISTERED_WINDOW_PREFIX}${ctx.windowId}`;
}

/**
 * 把未注册发起方标识还原成具体窗口；未知 / 已销毁返回 undefined。
 *
 * 注册窗口名（CARD / HOME）不走这里——它们由 `sendToWindow` 按注册表派发。
 */
function resolveUnregisteredWindow(requester: TranslationRequester): BrowserWindow | undefined {
  const windowId = Number.parseInt(requester.slice(UNREGISTERED_WINDOW_PREFIX.length), 10);
  if (!Number.isInteger(windowId)) return undefined;
  const win = BrowserWindow.fromId(windowId);
  return win && !win.isDestroyed() ? win : undefined;
}

/** 发起方是否为注册表之外的窗口（形如 `win#<id>`） */
function isUnregisteredRequester(requester: TranslationRequester): boolean {
  return requester.startsWith(UNREGISTERED_WINDOW_PREFIX);
}

/**
 * 向存活的卡片与主窗口广播一次翻译事件（`sendToWindow` 内部已判 isDestroyed / 未注册）。
 *
 * 广播只能覆盖注册窗口：发起方若在注册表之外，它自己的请求事件必须在广播之外直投它
 * 自己的 webContents（否则这类窗口永远收不到任何结果）。注册窗口名已在上面双播覆盖，
 * 不重复派发。
 */
export function emitTranslationEvent(
  channel: string,
  payload: unknown,
  requester?: TranslationRequester,
): void {
  for (const windowId of TRANSLATION_EVENT_WINDOWS) {
    sendToWindow(windowId, channel, payload);
  }

  if (!requester || !isUnregisteredRequester(requester)) return;
  resolveUnregisteredWindow(requester)?.webContents.send(channel, payload);
}

/**
 * 只发给发起本次请求的窗口（spec #93 §5）。
 *
 * 快照回放与缓存命中 FINISH 若走双播，另一窗口在「等待 requestId 返回」的窗口期会认领
 * 任意 requestId（`shouldHandleTranslationEvent`），把别人的结果渲染到自己卡片上。
 * 目标窗口已销毁时静默丢弃：没有窗口需要这条定向事件，退回广播反而会造成串台。
 */
function emitTranslationEventToRequester(
  requester: TranslationRequester,
  channel: string,
  payload: unknown,
): void {
  if (isUnregisteredRequester(requester)) {
    resolveUnregisteredWindow(requester)?.webContents.send(channel, payload);
    return;
  }
  sendToWindow(requester as (typeof TRANSLATION_EVENT_WINDOWS)[number], channel, payload);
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
    emitToRequester: emitTranslationEventToRequester,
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
  handleTraced(
    IPC_CHANNELS.TRANSLATION_TRANSLATE,
    { schema: translationInputSchema },
    (input, ctx) =>
      // 发起方窗口名作为不透明标识下传：协调器据此把快照回放 / 缓存命中 FINISH 定向单播，
      // 并在广播时兜底直投未注册窗口（见 `resolveTranslationRequester`）
      getCoordinator().start(input, resolveTranslationRequester(ctx)),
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
