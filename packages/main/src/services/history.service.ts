import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  HISTORY_MAX_ITEMS,
  type ListHistoryInput,
  type ListHistoryResult,
  type TranslationHistoryItem,
} from '@app/shared/schemas/history';
import { TranslationHistoryRepository } from '../db/repository';
import { broadcast } from '../modules/window/window-registry';

export interface TranslationHistoryServiceOptions {
  repository?: TranslationHistoryRepository;
  maxItems?: number;
}

/**
 * 翻译历史持久化服务
 * 基于本地 SQLite（translation_history 表）持久化存储，单事务 FIFO 上限 500 条
 */
export class TranslationHistoryService {
  private readonly repository: TranslationHistoryRepository;
  private readonly maxItems: number;

  constructor(options: TranslationHistoryServiceOptions = {}) {
    this.repository = options.repository ?? new TranslationHistoryRepository();
    this.maxItems = Math.max(1, options.maxItems ?? HISTORY_MAX_ITEMS);
  }

  addRecord(item: TranslationHistoryItem): TranslationHistoryItem {
    const saved = this.repository.addRecord(item, this.maxItems);
    this.broadcastChanged();
    return saved;
  }

  getRecords(filter?: ListHistoryInput): TranslationHistoryItem[] {
    return this.repository.getRecords(filter);
  }

  /** 按单条 id 精确取，未命中返回 null */
  getRecordById(id: string): TranslationHistoryItem | null {
    return this.repository.getRecordById(id);
  }

  listRecords(filter?: ListHistoryInput): ListHistoryResult {
    const items = this.repository.getRecords(filter);
    const total = this.repository.countRecords(filter);
    return {
      items,
      total,
      maxItems: this.maxItems,
    };
  }

  deleteRecord(id: string): boolean {
    const deleted = this.repository.deleteRecord(id);
    if (deleted) {
      this.broadcastChanged();
    }
    return deleted;
  }

  clearRecords(): void {
    this.repository.clearRecords();
    this.broadcastChanged();
  }

  private broadcastChanged(): void {
    try {
      broadcast(IPC_CHANNELS.HISTORY_EVENT_CHANGED, this.repository.getRecords());
    } catch {
      // 在无窗口环境或单元测试中容错静默
    }
  }
}

export const translationHistoryService = new TranslationHistoryService();
