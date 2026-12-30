import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  findLocalModelCatalogEntry,
  LOCAL_MODEL_CATALOG,
  LOCAL_MODEL_DISK_SPACE_MULTIPLIER,
  LOCAL_MODEL_IDS,
} from '@app/shared/constants/local-models';
import {
  cancelLocalModelDownloadInputSchema,
  deleteLocalModelInputSchema,
  downloadLocalModelInputSchema,
  localModelProgressEventSchema,
} from '@app/shared/schemas/local-model';
import { describe, expect, it } from 'vitest';

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

describe('端侧模型目录常量与跨端契约（#108）', () => {
  it('内置模型目录包含 qwen3.5-2b 与 qwen3.5-4b 两档 Q4_K_M 预设且字段完整合法', () => {
    expect(LOCAL_MODEL_CATALOG).toHaveLength(2);
    expect(LOCAL_MODEL_CATALOG.map((item) => item.id)).toEqual([
      LOCAL_MODEL_IDS.QWEN_3_5_2B,
      LOCAL_MODEL_IDS.QWEN_3_5_4B,
    ]);
    expect(LOCAL_MODEL_DISK_SPACE_MULTIPLIER).toBe(1.2);

    for (const model of LOCAL_MODEL_CATALOG) {
      expect(model.quantization).toBe('Q4_K_M');
      expect(model.sizeBytes).toBeGreaterThan(500 * 1024 * 1024);
      expect(model.recommendedHardware.trim().length).toBeGreaterThan(0);
      expect(model.sha256).toMatch(SHA256_HEX_REGEX);
      expect(model.primaryUrl.startsWith('https://modelscope.cn/')).toBe(true);
      expect(model.fallbackUrl.startsWith('https://huggingface.co/')).toBe(true);
      expect(model.fileName.endsWith('.gguf')).toBe(true);
      expect(model.capabilities).toEqual(['translate', 'judge']);
      expect(findLocalModelCatalogEntry(model.id)).toBe(model);
    }

    expect(findLocalModelCatalogEntry('unknown-model')).toBeUndefined();
  });

  it('声明 local-model 域 IPC 通道与错误码常量', () => {
    expect(IPC_CHANNELS.LOCAL_MODEL_LIST).toBe('local-model:list');
    expect(IPC_CHANNELS.LOCAL_MODEL_DOWNLOAD).toBe('local-model:download');
    expect(IPC_CHANNELS.LOCAL_MODEL_CANCEL).toBe('local-model:cancel');
    expect(IPC_CHANNELS.LOCAL_MODEL_DELETE).toBe('local-model:delete');
    expect(IPC_CHANNELS.LOCAL_MODEL_EVENT_PROGRESS).toBe('local-model:event:progress');

    expect(ErrorCode.LOCAL_MODEL_NOT_FOUND).toBe('LOCAL_MODEL_NOT_FOUND');
    expect(ErrorCode.LOCAL_MODEL_INSUFFICIENT_DISK_SPACE).toBe(
      'LOCAL_MODEL_INSUFFICIENT_DISK_SPACE',
    );
    expect(ErrorCode.LOCAL_MODEL_DOWNLOAD_IN_PROGRESS).toBe('LOCAL_MODEL_DOWNLOAD_IN_PROGRESS');
    expect(ErrorCode.LOCAL_MODEL_DOWNLOAD_FAILED).toBe('LOCAL_MODEL_DOWNLOAD_FAILED');
    expect(ErrorCode.LOCAL_MODEL_DOWNLOAD_ABORTED).toBe('LOCAL_MODEL_DOWNLOAD_ABORTED');
    expect(ErrorCode.LOCAL_MODEL_CHECKSUM_MISMATCH).toBe('LOCAL_MODEL_CHECKSUM_MISMATCH');
  });

  it('Zod Schema 校验下载/取消/删除入参与进度推送载荷', () => {
    expect(downloadLocalModelInputSchema.parse({ modelId: ' qwen3.5-2b ' })).toEqual({
      modelId: 'qwen3.5-2b',
    });
    expect(() => downloadLocalModelInputSchema.parse({ modelId: '   ' })).toThrow();
    expect(() => cancelLocalModelDownloadInputSchema.parse({ modelId: '' })).toThrow();
    expect(() => deleteLocalModelInputSchema.parse({})).toThrow();

    expect(
      localModelProgressEventSchema.parse({
        modelId: 'qwen3.5-2b',
        phase: 'downloading',
        source: 'primary',
        percent: 42.5,
        transferredBytes: 512,
        totalBytes: 1024,
        bytesPerSecond: 256,
      }),
    ).toMatchObject({
      modelId: 'qwen3.5-2b',
      phase: 'downloading',
      source: 'primary',
      percent: 42.5,
    });

    expect(() =>
      localModelProgressEventSchema.parse({
        modelId: 'qwen3.5-2b',
        phase: 'downloading',
        percent: 120,
        transferredBytes: 100,
        totalBytes: 100,
        bytesPerSecond: 0,
      }),
    ).toThrow();
  });
});
