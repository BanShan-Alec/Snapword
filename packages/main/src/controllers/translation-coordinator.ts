import crypto from 'node:crypto';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  TRANSLATION_CACHE_MAX_ITEMS,
  type WordLookupMode,
} from '@app/shared/constants/preferences';
import type { HistoryAbortReason, TranslationHistoryItem } from '@app/shared/schemas/history';
import type { TranslationInput } from '@app/shared/schemas/translate';
import type {
  TranslationAbortedEvent,
  TranslationChunkEvent,
  TranslationDecidedEvent,
  TranslationErrorEvent,
  TranslationFinishEvent,
  TranslationLocalReadyEvent,
  TranslationResult,
} from '@app/shared/types/translate';
import { normalizeDedupeText } from '@app/shared/utils/text';
import { AppError } from '../errors/app-error';
import type { StreamCallbacks } from '../services/translation.service';

/**
 * 解析完成的翻译目标（语义指纹的四个「解析后」维度来源）：
 * 由 Controller 注入的 `resolveTarget` 依当前配置、角色库与术语表版本实时解析，
 * 协调器自身不感知 `configService` / `termService`，保证可无头单测。
 */
export interface ResolvedTranslationTarget {
  persona: { id: string | null; name: string | null; prompt: string };
  /** null = 主翻译模型未配置 */
  primaryModel: { providerId: string | null; modelId: string } | null;
  /** null = 跟随主模型 / 未配置 */
  judgeModel: { providerId: string | null; modelId: string } | null;
  lookupMode: WordLookupMode;
  /** 术语表内存版本号（仅句子模式纳入指纹） */
  glossaryRevision: number;
}

/** 指纹分隔符：不可见控制字符，避免用户文本与字段边界混淆 */
const KEY_SEPARATOR = '\u0000';

function formatModel(model: { providerId: string | null; modelId: string } | null): string {
  if (!model) return '';
  return `${model.providerId ?? ''}/${model.modelId}`;
}

/**
 * 计算翻译请求的语义指纹（spec #93 §5）：
 * `mode` + 归一化 `text` + 归一化 `context`（仅 word）+ 解析后 `personaPrompt` +
 * 解析后主模型 + 解析后 judge 模型（仅 word 且 two-phase）+ `lookupMode` +
 * 术语表版本号（仅 sentence）。
 *
 * 纯函数：同样的入参与解析结果恒定产出同一键，跨圆点 / Alt+W / 剪贴板 / 主窗口共享。
 *
 * 键体对规范化元组取 sha256 后返回固定 64 位 hex：语义维度不变，但不再把原文全文与
 * 角色 prompt 全文内联进 Map 键（200 条 LRU 会常驻数 MB 纯文本，且每次 get/delete/set
 * 都要对长串重新求哈希）。
 */
export function buildTranslationDedupeKey(
  input: Pick<TranslationInput, 'mode' | 'text' | 'context'>,
  target: ResolvedTranslationTarget,
): string {
  const isWord = input.mode === 'word';
  const judgeParticipates = isWord && target.lookupMode === 'two-phase';

  const tuple = [
    input.mode,
    normalizeDedupeText(input.text),
    isWord ? normalizeDedupeText(input.context ?? '') : '',
    normalizeDedupeText(target.persona.prompt),
    formatModel(target.primaryModel),
    judgeParticipates ? formatModel(target.judgeModel) : '',
    target.lookupMode,
    input.mode === 'sentence' ? String(target.glossaryRevision) : '',
  ].join(KEY_SEPARATOR);

  return crypto.createHash('sha256').update(tuple).digest('hex');
}
/** 中止原因：窗口可发起的两类显式终止 + 应用退出（后者静默收尾） */
export type TranslationAbortInternalReason = HistoryAbortReason | 'app_quit';

/**
 * 发起方标识（不透明）：生产实现为主进程窗口名，协调器只负责原样回传给注入的单播依赖，
 * 自身不感知 Electron。缺省（undefined）代表无法定向，退回广播。
 */
export type TranslationRequester = string;

/** 协调器对外依赖（全部可注入，保证无头单测不触碰 Electron / 数据库） */
export interface TranslationCoordinatorDeps {
  translate(input: TranslationInput, callbacks: StreamCallbacks): Promise<TranslationResult>;
  /** 按当前配置 / 角色库 / 术语表版本解析语义指纹所需的四个「解析后」维度 */
  resolveTarget(input: TranslationInput): ResolvedTranslationTarget;
  /**
   * 多窗口广播（生产实现向存活的 CARD / HOME 窗口派发）。
   *
   * `requester` 为本次请求的发起方：广播只覆盖注册窗口，发起方若不在注册表内
   * （动态窗口 / 直建卡片窗口），实现须额外把事件直投它的 webContents，否则该窗口
   * 永远收不到自己请求的任何结果。
   */
  emit(channel: string, payload: unknown, requester?: TranslationRequester): void;
  /**
   * 单播至指定发起方窗口。快照回放与缓存命中 FINISH 必须走这里：
   * 广播会让另一个窗口在「等待期」认领别人的 requestId，渲染出串台结果（spec #93 §5）。
   */
  emitToRequester(requester: TranslationRequester, channel: string, payload: unknown): void;
  /** 写入一条翻译历史（完成 / 终止各一次） */
  persistHistory(item: TranslationHistoryItem): void;
  now(): number;
  maxCacheItems?: number;
  logger?: { info(message: string): void; warn(message: string): void };
}

interface ActiveRequestRecord {
  requestId: string;
  dedupeKey: string;
  /** 发起方标识：实时事件广播时据此兜底直投未注册窗口 */
  requester?: TranslationRequester;
  input: TranslationInput;
  persona: { id: string | null; name: string | null };
  controller: AbortController;
  /** 句模式：边收边累积的已输出片段（终止时作为部分结果落库） */
  accumulatedChunks: string;
  localReady?: TranslationLocalReadyEvent;
  decided?: TranslationDecidedEvent;
  /** 非空即表示本条已被终止，后续成功路径一律不再落库 / 写缓存 / 推 finish */
  abortReason?: TranslationAbortInternalReason;
  /**
   * 本条记录的最后一个终态事件（FINISH / ERROR / ABORTED）。
   *
   * Single-Flight 合并方可能在本条广播终态之后才绑定 requestId（它拿到 id 来自
   * `start()` 的返回值），那条广播会被渲染层的 `shouldHandleTranslationEvent` 丢弃。
   * 回放快照时据此补发一次同 requestId 的终态，保证合并方必然收敛，不再永久 Loading。
   */
  terminalEvent?: { channel: string; payload: unknown };
}

/**
 * 主进程翻译请求协调器（spec #93 §5）：
 * - 语义指纹去重 → Single-Flight 在途合并（同一指纹只发一次上游请求）
 * - 本次运行 200 条纯内存 LRU 缓存（命中 0ms 静默回放，不写重复历史）
 * - 一停全停：任一窗口中止即广播，附着同一 requestId 的窗口同步进入已停止态
 * - 终止落库：`user_stopped` / `superseded` 写 `status:'aborted'` 历史，`app_quit` 不落库
 */
export class TranslationCoordinator {
  private readonly deps: TranslationCoordinatorDeps;
  private readonly maxCacheItems: number;
  private readonly activeRequests = new Map<string, ActiveRequestRecord>();
  private readonly inFlightByKey = new Map<string, string>();
  private readonly completedCache = new Map<string, TranslationResult>();

  constructor(deps: TranslationCoordinatorDeps) {
    this.deps = deps;
    this.maxCacheItems = Math.max(1, deps.maxCacheItems ?? TRANSLATION_CACHE_MAX_ITEMS);
  }

  /**
   * 处理一次翻译请求：命中在途 / 缓存即复用，否则发起新上游请求。
   * 同步返回 `{ requestId }`，实时流式事件经 `emit` 异步广播；
   * 缓存命中 FINISH 与在途快照回放只单播给 `requester`（发起方窗口），避免跨窗口串台。
   */
  start(input: TranslationInput, requester?: TranslationRequester): { requestId: string } {
    const target = this.deps.resolveTarget(input);
    const dedupeKey = buildTranslationDedupeKey(input, target);

    if (!input.bypassCache) {
      const existing = this.activeRequests.get(this.inFlightByKey.get(dedupeKey) ?? '');
      if (existing) {
        // Single-Flight：不发起上游请求，回放快照后续接实时事件，完成后由原任务统一落一条历史。
        // 快照与终态补发同在微任务里执行：本轮同步代码（如合并方刚 abort）写入的终态
        // 也必须能到达它，否则渲染层会停在 Loading。
        queueMicrotask(() => {
          this.replaySnapshot(existing, requester);
          this.replayTerminal(existing, requester);
        });
        return { requestId: existing.requestId };
      }

      const cached = this.completedCache.get(dedupeKey);
      if (cached) {
        // 本次运行 LRU 缓存命中：刷新活跃度，异步推一次 FINISH（静默无感渲染），不写重复历史
        this.touchCache(dedupeKey, cached);
        const cacheHitRequestId = input.requestId || crypto.randomUUID();
        const event: TranslationFinishEvent = { requestId: cacheHitRequestId, result: cached };
        queueMicrotask(() =>
          this.emitToRequester(requester, IPC_CHANNELS.TRANSLATION_EVENT_FINISH, event),
        );
        return { requestId: cacheHitRequestId };
      }
    }

    const requestId = input.requestId || crypto.randomUUID();
    const controller = new AbortController();
    const record: ActiveRequestRecord = {
      requestId,
      dedupeKey,
      requester,
      input,
      persona: { id: target.persona.id, name: target.persona.name },
      controller,
      accumulatedChunks: '',
    };
    this.activeRequests.set(requestId, record);
    this.inFlightByKey.set(dedupeKey, requestId);
    void this.run(record, target);
    return { requestId };
  }

  private async run(record: ActiveRequestRecord, target: ResolvedTranslationTarget): Promise<void> {
    const startedAt = this.deps.now();
    let firstChunkAt: number | null = null;

    try {
      const result = await this.deps.translate(
        { ...record.input, persona: target.persona.prompt },
        {
          signal: record.controller.signal,
          lookupMode: target.lookupMode,
          onLocalReady: ({ entry, contextSnippet }) => {
            if (firstChunkAt === null) firstChunkAt = this.deps.now();
            const event: TranslationLocalReadyEvent = {
              requestId: record.requestId,
              entry,
              contextSnippet,
            };
            record.localReady = event;
            this.deps.emit(IPC_CHANNELS.TRANSLATION_EVENT_LOCAL_READY, event, record.requester);
          },
          onDecided: ({ contextSense, matchedIndex, offline, confidence, contextSnippet }) => {
            const event: TranslationDecidedEvent = {
              requestId: record.requestId,
              contextSense,
              matchedIndex,
              offline,
              confidence,
              contextSnippet,
            };
            record.decided = event;
            this.deps.emit(IPC_CHANNELS.TRANSLATION_EVENT_DECIDED, event, record.requester);
          },
          onChunk: (chunk: string) => {
            if (firstChunkAt === null) firstChunkAt = this.deps.now();
            // 句子模式流式推送；单词模式在完成时一次性渲染结构化结果
            if (record.input.mode !== 'sentence') return;
            record.accumulatedChunks += chunk;
            const event: TranslationChunkEvent = { requestId: record.requestId, chunk };
            this.deps.emit(IPC_CHANNELS.TRANSLATION_EVENT_CHUNK, event, record.requester);
          },
        },
      );

      if (record.abortReason) return;
      this.finish(record, result, startedAt, firstChunkAt);
    } catch (err: unknown) {
      this.fail(record, err, startedAt);
    }
  }

  /**
   * 中止单个在途请求（窗口「停止」或「发起新翻译取代旧任务」）：
   * 立即 abort 上游、清理两个在途 Map、广播 ABORTED，并按原因落一条 `status:'aborted'` 历史。
   * 返回 true 表示确实中止了一条在途请求；已完成 / 未知 requestId 返回 false。
   */
  abort(requestId: string, reason: HistoryAbortReason = 'user_stopped'): boolean {
    const record = this.activeRequests.get(requestId);
    if (!record) return false;
    this.terminate(record, reason);
    return true;
  }

  /** 全量中止（应用退出）：`app_quit` 静默收尾，不广播、不落库 */
  abortAll(reason: TranslationAbortInternalReason = 'app_quit'): void {
    for (const record of [...this.activeRequests.values()]) {
      this.terminate(record, reason);
    }
  }

  /**
   * 清空实例状态（三个 Map）：仅供重复注册（测试装配 / 热重载）复用同一协调器时调用。
   * 否则新一批注册会沿用上一次的在途指纹与 LRU 缓存，导致新请求被旧指纹合并、缓存污染。
   * 生产启动路径只注册一次，不会走到这里。
   *
   * 必须先静默中止在途请求再清 Map（与 `abortAll('app_quit')` 同语义：不广播、不落库）：
   * 旧 `run()` 仍会 settle，回调里的 `dropActive` 虽然已成 no-op，`finish` 却会 `touchCache`
   * 把旧结果写进刚清空的 `completedCache`，污染新一轮缓存。
   */
  reset(): void {
    this.abortAll('app_quit');
    this.activeRequests.clear();
    this.inFlightByKey.clear();
    this.completedCache.clear();
  }

  private terminate(record: ActiveRequestRecord, reason: TranslationAbortInternalReason): void {
    record.abortReason = reason;
    this.dropActive(record);
    record.controller.abort();

    // app_quit 为内部静默中止：无窗口需要通知，也不留历史痕迹
    if (reason === 'app_quit') return;

    const event: TranslationAbortedEvent = { requestId: record.requestId, reason };
    record.terminalEvent = { channel: IPC_CHANNELS.TRANSLATION_EVENT_ABORTED, payload: event };
    this.deps.emit(IPC_CHANNELS.TRANSLATION_EVENT_ABORTED, event, record.requester);
    this.persistHistory(record, buildAbortedResult(record), {
      status: 'aborted',
      abortReason: reason,
    });
  }

  private finish(
    record: ActiveRequestRecord,
    result: TranslationResult,
    startedAt: number,
    firstChunkAt: number | null,
  ): void {
    this.dropActive(record);
    if (record.abortReason) return;

    this.deps.logger?.info(
      `Translation completed: id=${record.requestId}, mode=${result.mode}, total=${this.deps.now() - startedAt}ms, ttfb=${firstChunkAt === null ? this.deps.now() - startedAt : firstChunkAt - startedAt}ms`,
    );

    this.persistHistory(record, result, { status: 'completed' });
    this.touchCache(record.dedupeKey, result);

    const event: TranslationFinishEvent = { requestId: record.requestId, result };
    record.terminalEvent = { channel: IPC_CHANNELS.TRANSLATION_EVENT_FINISH, payload: event };
    this.deps.emit(IPC_CHANNELS.TRANSLATION_EVENT_FINISH, event, record.requester);
  }

  private fail(record: ActiveRequestRecord, err: unknown, startedAt: number): void {
    this.dropActive(record);
    // 已被显式终止：ABORTED 已广播且终止记录已落库，此处静默收尾
    if (record.abortReason) return;

    const errorMsg = err instanceof Error ? err.message : String(err);
    this.deps.logger?.warn(
      `Translation failed: id=${record.requestId}, mode=${record.input.mode}, elapsed=${this.deps.now() - startedAt}ms, error=${errorMsg}`,
    );

    const event: TranslationErrorEvent = {
      requestId: record.requestId,
      error: errorMsg,
      code: err instanceof AppError ? err.code : ErrorCode.INTERNAL_ERROR,
    };
    record.terminalEvent = { channel: IPC_CHANNELS.TRANSLATION_EVENT_ERROR, payload: event };
    this.deps.emit(IPC_CHANNELS.TRANSLATION_EVENT_ERROR, event, record.requester);
  }

  private persistHistory(
    record: ActiveRequestRecord,
    result: TranslationResult,
    extra: { status: 'completed' } | { status: 'aborted'; abortReason: HistoryAbortReason },
  ): void {
    try {
      this.deps.persistHistory({
        id: record.requestId,
        timestamp: this.deps.now(),
        source: record.input.source ?? 'home',
        mode: result.mode,
        text: record.input.text,
        context: record.input.context,
        personaId: record.persona.id,
        personaName: record.persona.name,
        result,
        ...extra,
      });
    } catch (historyErr: unknown) {
      this.deps.logger?.warn(
        `Failed to persist translation history: id=${record.requestId}, error=${historyErr instanceof Error ? historyErr.message : String(historyErr)}`,
      );
    }
  }

  /** 写入 / 刷新 LRU：命中或完成时 delete + set 刷新插入序，超上限淘汰最老条目 */
  private touchCache(dedupeKey: string, result: TranslationResult): void {
    this.completedCache.delete(dedupeKey);
    this.completedCache.set(dedupeKey, result);
    while (this.completedCache.size > this.maxCacheItems) {
      const oldest = this.completedCache.keys().next();
      if (oldest.done) break;
      this.completedCache.delete(oldest.value);
    }
  }

  /** 从两个在途 Map 中移除（inFlight 仅当仍指向本条时才移除，避免挤掉更新的在途） */
  private dropActive(record: ActiveRequestRecord): void {
    this.activeRequests.delete(record.requestId);
    if (this.inFlightByKey.get(record.dedupeKey) === record.requestId) {
      this.inFlightByKey.delete(record.dedupeKey);
    }
  }

  /** 单播至发起方窗口；无法定向时退回广播（未知发送者） */
  private emitToRequester(
    requester: TranslationRequester | undefined,
    channel: string,
    payload: unknown,
  ): void {
    if (!requester) {
      this.deps.emit(channel, payload);
      return;
    }
    this.deps.emitToRequester(requester, channel, payload);
  }

  /**
   * 在途合并时的进度快照回放：localReady → decided → 已累积片段。
   * 只回放给本次发起合并的窗口：原发起窗口已经实时吃过这些片段，重放会重复渲染；
   * 另一个无关窗口更不该拿到（它的等待期会认领任意 requestId）。
   */
  private replaySnapshot(record: ActiveRequestRecord, requester?: TranslationRequester): void {
    if (record.localReady) {
      this.emitToRequester(
        requester,
        IPC_CHANNELS.TRANSLATION_EVENT_LOCAL_READY,
        record.localReady,
      );
    }
    if (record.decided) {
      this.emitToRequester(requester, IPC_CHANNELS.TRANSLATION_EVENT_DECIDED, record.decided);
    }
    if (record.accumulatedChunks) {
      const event: TranslationChunkEvent = {
        requestId: record.requestId,
        chunk: record.accumulatedChunks,
      };
      this.emitToRequester(requester, IPC_CHANNELS.TRANSLATION_EVENT_CHUNK, event);
    }
  }

  /**
   * 合并方补发终态（spec #93 §5）：本条已 FINISH / ERROR / ABORTED 时，广播早已在原
   * 任务收尾的瞬间发出——合并方那一刻还没拿到 requestId，事件会被渲染层丢弃。
   * 在快照回放之后单播一次同 requestId 的终态，保证它拿到一个收敛点。
   */
  private replayTerminal(record: ActiveRequestRecord, requester?: TranslationRequester): void {
    if (!record.terminalEvent) return;
    this.emitToRequester(requester, record.terminalEvent.channel, record.terminalEvent.payload);
  }
}

/**
 * 终止记录的合法结构化结果（满足 `ck_translation_history_result_json`）：
 * - 句子模式：已累积片段，未收到首包则为空串；
 * - 单词模式：已收到本地词典则保存本地词典快照，否则按规格给的空骨架落库。
 */
function buildAbortedResult(record: ActiveRequestRecord): TranslationResult {
  if (record.input.mode === 'sentence') {
    return { mode: 'sentence', data: { text: record.accumulatedChunks } };
  }

  const entry = record.localReady?.entry;
  if (!entry) {
    return {
      mode: 'word',
      data: {
        word: record.input.text.trim(),
        phonetic_us: '',
        phonetic_uk: null,
        context_sense: null,
        context_snippet: null,
        senses: [],
        matched_index: null,
      },
    };
  }

  return {
    mode: 'word',
    data: {
      word: entry.word,
      phonetic_us: entry.phoneticUs,
      phonetic_uk: entry.phoneticUk ?? null,
      context_sense: record.decided?.contextSense ?? null,
      context_snippet: record.decided?.contextSnippet ?? record.localReady?.contextSnippet ?? null,
      senses: entry.senses.map((sense) => ({ pos: sense.pos, def: sense.def })),
      matched_index: record.decided?.matchedIndex ?? null,
      source: 'local_dict',
    },
  };
}
