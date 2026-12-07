import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { SaveTermInput, TermChangedEvent, TermDto } from '@app/shared/schemas/terms';
import { TermRepository } from '../db/repository';
import { AppError } from '../errors/AppError';
import { broadcast } from '../modules/window/window-registry';
import { secretStorageService } from './secret-storage.service';

export class TermService {
  constructor(
    private readonly repository: TermRepository = new TermRepository(),
    private readonly getDeviceId: () => string = () => secretStorageService.getDeviceId(),
  ) {}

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
    this.broadcastChanged({
      action: 'toggle',
      count: this.repository.listAllTerms().length,
    });
    return updated;
  }

  deleteTerm(id: number | number[]): { batchId: string; affectedCount: number } {
    const res = this.repository.softDeleteTerm(id, this.getDeviceId());
    this.broadcastChanged({
      action: 'delete',
      batchId: res.batchId,
      count: this.repository.listAllTerms().length,
    });
    return res;
  }

  undoDelete(batchId: string): { restoredCount: number } {
    const res = this.repository.undoBatch(batchId, this.getDeviceId());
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
