import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { describe, expect, it } from 'vitest';

describe('IPC 通道 · 服务商池与场景指派（ADR-0013）', () => {
  it('新增服务商池 CRUD 与密钥写入通道，沿用 config: 前缀命名惯例', () => {
    expect(IPC_CHANNELS.CONFIG_PROVIDER_CREATE).toBe('config:provider:create');
    expect(IPC_CHANNELS.CONFIG_PROVIDER_UPDATE).toBe('config:provider:update');
    expect(IPC_CHANNELS.CONFIG_PROVIDER_DELETE).toBe('config:provider:delete');
    expect(IPC_CHANNELS.CONFIG_PROVIDER_SET_API_KEY).toBe('config:provider:set-api-key');
  });

  it('场景指派更新通道独立于 config:update', () => {
    expect(IPC_CHANNELS.CONFIG_UPDATE_MODEL_ASSIGNMENTS).toBe('config:update-model-assignments');
    expect(IPC_CHANNELS.CONFIG_UPDATE_MODEL_ASSIGNMENTS).not.toBe(IPC_CHANNELS.CONFIG_UPDATE);
  });

  it('连通性测试沿用既有通道，拉取模型列表走新通道', () => {
    expect(IPC_CHANNELS.CONFIG_TEST_CONNECTION).toBe('config:test-connection');
    expect(IPC_CHANNELS.CONFIG_FETCH_MODELS).toBe('config:fetch-models');
  });

  it('全部通道值全局唯一（防同名通道互相覆盖）', () => {
    const values = Object.values(IPC_CHANNELS);
    expect(new Set(values).size).toBe(values.length);
  });
});

describe('IPC 通道 · 剪贴板兜底与请求终止（spec #93）', () => {
  it('剪贴板单次读取走独立 invoke 通道', () => {
    expect(IPC_CHANNELS.CARD_READ_CLIPBOARD).toBe('card:read-clipboard');
  });

  it('一停全停终止广播归入 translation:event: 事件前缀', () => {
    expect(IPC_CHANNELS.TRANSLATION_EVENT_ABORTED).toBe('translation:event:aborted');
    expect(IPC_CHANNELS.TRANSLATION_EVENT_ABORTED).not.toBe(IPC_CHANNELS.TRANSLATION_ABORT);
  });
});
