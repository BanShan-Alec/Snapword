import { PAGE_TRANSLATION_HISTORY_MAX_ITEMS } from '@app/shared/constants/extension-persistence';
import {
  type PageTranslationHistoryListOptions,
  type PageTranslationHistoryRecord,
  PageTranslationHistoryRepository,
  type UpsertPageTranslationHistoryInput,
} from '../db/repository';

export interface PageTranslationHistoryServiceOptions {
  repository?: PageTranslationHistoryRepository;
  now?: () => Date;
  maxItems?: number;
  mergeWindowMs?: number;
}

export interface ListPageTranslationHistoryResult {
  items: PageTranslationHistoryRecord[];
  total: number;
  maxItems: number;
}

export class PageTranslationHistoryService {
  private readonly repository: PageTranslationHistoryRepository;
  private readonly now: () => Date;
  private readonly maxItems: number;
  private readonly mergeWindowMs?: number;

  constructor(options: PageTranslationHistoryServiceOptions = {}) {
    this.repository = options.repository ?? new PageTranslationHistoryRepository();
    this.now = options.now ?? (() => new Date());
    this.maxItems = options.maxItems ?? PAGE_TRANSLATION_HISTORY_MAX_ITEMS;
    this.mergeWindowMs = options.mergeWindowMs;
  }

  upsertRecord(
    input: Omit<UpsertPageTranslationHistoryInput, 'now'> & { now?: Date },
  ): PageTranslationHistoryRecord {
    return this.repository.upsertRecord(
      { ...input, now: input.now ?? this.now() },
      { maxItems: this.maxItems, mergeWindowMs: this.mergeWindowMs },
    );
  }

  getRecord(recordId: string): PageTranslationHistoryRecord | null {
    return this.repository.getRecord(recordId);
  }

  listRecords(options: PageTranslationHistoryListOptions = {}): ListPageTranslationHistoryResult {
    return {
      items: this.repository.listRecords(options),
      total: this.repository.countRecords(),
      maxItems: this.maxItems,
    };
  }
}

export const pageTranslationHistoryService = new PageTranslationHistoryService();
