import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  DEFAULT_PERSONA_ID,
  DEFAULT_PERSONA_NAME,
  DEFAULT_PERSONA_PROMPT,
} from '@app/shared/constants/preferences';
import { WINDOW_IDS, type WindowId } from '@app/shared/constants/windows';
import type { TranslationInput } from '@app/shared/schemas/translate';
import { abortTranslationInputSchema, translationInputSchema } from '@app/shared/schemas/translate';
import { app, BrowserWindow } from 'electron';
import { AppError } from '../errors/app-error';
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

/** 注册窗口名集合（`WINDOW_IDS` 的取值集合，供类型守卫在运行期核实） */
const WINDOW_ID_SET: ReadonlySet<string> = new Set(Object.values(WINDOW_IDS));

/**
 * 运行期字符串 → 合法窗口名的类型守卫（替代 `as` 断言）。
 *
 * `requester` 来自 `getWindowName(senderWin)`，只有经 `registerWindow` 注册的窗口才
 * 返回合法窗口名；未注册窗口 / 未来新增的非卡片主窗口可能给出任意串。断言会把非法值
 * 直接交给 `sendToWindow`，它静默返回 false，定向事件就永久丢了。
 */
export function isWindowId(value: string): value is WindowId {
  return WINDOW_ID_SET.has(value);
}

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

  // 守卫失败 = 发起方标识既不是注册窗口名也不是 `win#<id>`：定向投递无从下手，
  // 退回广播（宁可多播也不能让发起方永远收不到自己的结果），并留下诊断痕迹
  if (!isWindowId(requester)) {
    getLogManager()
      .scoped('TranslationController')
      .warn(`Unknown translation requester "${requester}", falling back to broadcast`);
    emitTranslationEvent(channel, payload);
    return;
  }

  // 合法窗口名但窗口已销毁：静默丢弃（没有窗口需要这条定向事件，退回广播会造成串台）
  sendToWindow(requester, channel, payload);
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
 *
 * 异常口径与 `TranslationService.resolveRuntimeConfig` 一致：`AppError`（如 `modelOverride`
 * 指向不存在的服务商 → `INVALID_ARGUMENT`）必须冒泡成 `Result` error，由渲染层把重译错误
 * 路由进气泡内联区；其余存储类异常降级为「未配置」，交给上游给出精确的
 * `MODEL_NOT_CONFIGURED` 事件，而不是把配置读取故障伪装成参数错误。
 */
function resolveTranslationTarget(input: TranslationInput): ResolvedTranslationTarget {
  const persona = resolveTranslationPersona(input);

  try {
    const runtime = configService.getEffectiveModelRuntimeConfig(input.modelOverride);
    return {
      persona,
      primaryModel: runtime.primary
        ? { providerId: runtime.primary.providerId, modelId: runtime.primary.modelId }
        : null,
      judgeModel: runtime.judge
        ? { providerId: runtime.judge.providerId, modelId: runtime.judge.modelId }
        : null,
      lookupMode: input.lookupMode ?? runtime.wordLookupMode,
      // 术语表版本号在此读一次进指纹。注意：`translation.service.translate` 当前并不读取术语表
      // 版本（也不把术语表内容注入 prompt），故不存在「指纹用一个版本、翻译用另一个版本」的分叉。
      // 该维度只用于「术语表改动后让旧缓存失效」，等术语表真正接入翻译链路时需重新评估取值口径。
      glossaryRevision: termService.getRevision(),
    };
  } catch (err) {
    if (err instanceof AppError) throw err;

    getLogManager()
      .scoped('TranslationController')
      .warn('Failed to resolve translation runtime config, degrading to unconfigured:', err);
    return {
      persona,
      primaryModel: null,
      judgeModel: null,
      lookupMode: input.lookupMode ?? 'two-phase',
      // 降级态用 `-1` 哨兵：真实 revision 初值就是 0，用 0 会让降级请求与正常请求
      // 在指纹的术语表维度上无法区分（其余维度也可能同为 null，届时会错误合并）。
      glossaryRevision: -1,
    };
  }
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
let controllersRegistered = false;

/** 应用退出前全量中止（spec #93 §5：`app_quit` 不落库） */
function registerTranslationQuitHook(): void {
  if (quitHookRegistered || typeof app?.on !== 'function') return;
  quitHookRegistered = true;
  app.on('before-quit', () => {
    abortAllTranslations();
  });
}

export function registerTranslationControllers(): void {
  // 重复注册（测试装配 / 热重载）：协调器是模块级单例，在途 Map 与 LRU 缓存必须清空，
  // 否则新一批注册会沿用上一次的在途指纹（新请求被旧指纹合并）与污染缓存。
  if (controllersRegistered) {
    coordinator?.reset();
  }
  controllersRegistered = true;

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
