import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { SaveTermInput, TermChangedEvent, TermDto } from '@app/shared/schemas/terms';
import { TermRepository } from '../db/repository';
import { AppError } from '../errors/app-error';
import { broadcast } from '../modules/window/window-registry';
import { secretStorageService } from './secret-storage.service';

/**
 * 术语表内存版本号（spec #93 §5 语义指纹的 glossaryRevision 真源）。
 *
 * 进程级共享：同一进程内无论经 TermService 还是备份导入改动术语表，均推进同一个计数器，
 * 保证主进程翻译协调器的去重键因此失效。不落盘，重启归零（与「本次运行 LRU 缓存」同生命周期）。
 */
let glossaryRevision = 0;

/** 只读查询当前术语表版本号（进程内单调递增） */
export function getGlossaryRevision(): number {
  return glossaryRevision;
}

/** 推进术语表版本号（仅供绕过 TermService 直接改写术语表的路径调用，如备份导入） */
export function bumpGlossaryRevision(): number {
  glossaryRevision += 1;
  return glossaryRevision;
}

export class TermService {
  constructor(
    private readonly repository: TermRepository = new TermRepository(),
    private readonly getDeviceId: () => string = () => secretStorageService.getDeviceId(),
  ) {}

  /** 只读查询当前术语表版本号（术语新增/编辑/启停/删除/撤销后严格递增） */
  getRevision(): number {
    return getGlossaryRevision();
  }

  listTerms(): TermDto[] {
    return this.repository.listAllTerms();
  }

  saveTerm(input: SaveTermInput): TermDto {
    try {
      const saved = this.repository.saveTerm({
        id: input.id,
        term: input.term,
        matchType: input.matchType,
        action: input.action,
        translation: input.action === 'translate' ? (input.translation ?? '') : null,
        enabled: input.enabled,
        originDevice: this.getDeviceId(),
      });
      bumpGlossaryRevision();
      this.broadcastChanged({
        action: 'save',
        count: this.repository.listAllTerms().length,
      });
      return saved;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('already exists')) {
        throw new AppError('该词条与匹配方式规则已存在', ErrorCode.INVALID_OPERATION);
      }
      if (msg.includes('not found')) {
        throw new AppError('目标术语规则不存在或已被删除', ErrorCode.NOT_FOUND);
      }
      if (msg.includes('Invalid regular expression')) {
        throw new AppError(`正则表达式无效: ${msg}`, ErrorCode.VALIDATION_ERROR);
      }
      throw new AppError(msg, ErrorCode.VALIDATION_ERROR);
    }
  }

  toggleEnabled(id: number, enabled: boolean): TermDto {
    const updated = this.repository.setTermEnabled(id, enabled, this.getDeviceId());
    if (!updated) {
      throw new AppError('目标术语规则不存在或已被删除', ErrorCode.NOT_FOUND);
    }
    bumpGlossaryRevision();
    this.broadcastChanged({
      action: 'toggle',
      count: this.repository.listAllTerms().length,
    });
    return updated;
  }

  deleteTerm(id: number | number[]): { batchId: string; affectedCount: number } {
    const res = this.repository.softDeleteTerm(id, this.getDeviceId());
    bumpGlossaryRevision();
    this.broadcastChanged({
      action: 'delete',
      batchId: res.batchId,
      count: this.repository.listAllTerms().length,
    });
    return res;
  }

  undoDelete(batchId: string): { restoredCount: number } {
    const res = this.repository.undoBatch(batchId, this.getDeviceId());
    bumpGlossaryRevision();
    this.broadcastChanged({
      action: 'undo',
      batchId,
      count: this.repository.listAllTerms().length,
    });
    return res;
  }

  private broadcastChanged(payload: TermChangedEvent): void {
    try {
      broadcast(IPC_CHANNELS.TERMS_EVENT_CHANGED, payload);
    } catch {
      // 容错无窗口测试环境
    }
  }
}

export const termService = new TermService();
