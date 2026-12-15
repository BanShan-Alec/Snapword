import crypto from 'node:crypto';
import {
  TRANSLATION_CACHE_MAX_ENTRIES,
  TRANSLATION_CACHE_TTL_MS,
} from '@app/shared/constants/extension-persistence';
import { PROMPT_CONTRACT_VERSION } from '@app/shared/constants/prompt-contract';
import { buildTranslationCacheKey, TranslationCacheRepository } from '../db/repository';

export interface TranslationCacheServiceOptions {
  repository?: TranslationCacheRepository;
  promptContractVersion?: string;
  now?: () => Date;
  ttlMs?: number;
  maxItems?: number;
}

export interface StoreTranslationCacheInput {
  sourceText: string;
  model: string;
  resultText: string;
  /** 缺省按当前世代计算；调用方仅在需要与一次翻译运行绑定时显式传入。 */
  contextVersion?: string;
  now?: Date;
}

/**
 * 网页翻译持久化译文缓存服务（B-03 §4.6b / ADR-0014 §7）。
 *
 * 与桌面端主进程本次运行 200 条纯内存 LRU 完全正交，互不读写。
 * context_version = hash(PROMPT_CONTRACT_VERSION + terms.max(updated_at) + personas.max(updated_at))。
 */
export class TranslationCacheService {
  private readonly repository: TranslationCacheRepository;
  private readonly promptContractVersion: string;
  private readonly now: () => Date;
  private readonly ttlMs: number;
  private readonly maxItems: number;

  constructor(options: TranslationCacheServiceOptions = {}) {
    this.repository = options.repository ?? new TranslationCacheRepository();
    this.promptContractVersion = options.promptContractVersion ?? PROMPT_CONTRACT_VERSION;
    this.now = options.now ?? (() => new Date());
    this.ttlMs = options.ttlMs ?? TRANSLATION_CACHE_TTL_MS;
    this.maxItems = options.maxItems ?? TRANSLATION_CACHE_MAX_ENTRIES;
  }

  getRepository(): TranslationCacheRepository {
    return this.repository;
  }

  resolveContextVersion(): string {
    const latestTermUpdatedAt = this.repository.getLatestTermUpdatedAt() ?? '';
    const latestPersonaUpdatedAt = this.repository.getLatestPersonaUpdatedAt() ?? '';
    return crypto
      .createHash('sha256')
      .update(
        [this.promptContractVersion, latestTermUpdatedAt, latestPersonaUpdatedAt].join('\u0000'),
      )
      .digest('hex');
  }

  /** 按「原文 + 模型」查询；世代失配由仓储强制视为未命中。 */
  lookup(sourceText: string, model: string, now?: Date): string | null {
    const contextVersion = this.resolveContextVersion();
    const record = this.repository.lookup(sourceText, model, contextVersion, now ?? this.now());
    return record?.resultText ?? null;
  }

  /** 仅在完整译文完成时写入或覆写。 */
  store(input: StoreTranslationCacheInput): void {
    this.repository.upsert({
      sourceText: input.sourceText,
      model: input.model,
      contextVersion: input.contextVersion ?? this.resolveContextVersion(),
      resultText: input.resultText,
      now: input.now ?? this.now(),
    });
  }

  /** 应用启动时执行一次（过期 + 超容量 FIFO 淘汰），不设定时器。 */
  cleanupOnStartup(now?: Date): { expired: number; evicted: number } {
    return this.repository.cleanup({
      now: now ?? this.now(),
      ttlMs: this.ttlMs,
      maxItems: this.maxItems,
    });
  }
}

export { buildTranslationCacheKey };

export const translationCacheService = new TranslationCacheService();
