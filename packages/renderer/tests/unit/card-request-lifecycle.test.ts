import type { ModelRef } from '@app/shared/schemas/model-providers';
import { describe, expect, it } from 'vitest';
import { shouldSupersedeActiveRequest } from '@/features/card/lib/request-lifecycle';
import {
  buildTranslationPayload,
  isRetranslateInlineErrorCode,
} from '@/features/card/lib/retranslate';

const PERSONA = {
  personaId: 'sys-default',
  personaName: '通用技术',
  persona: '精通计算机科学与主流软硬件开发的技术专家',
};

describe('卡片请求生命周期（spec #93 §3 / §5.5 / #98）', () => {
  describe('shouldSupersedeActiveRequest: 同内容不自杀、异内容才 superseded', () => {
    const active = {
      requestId: 'req-1',
      text: 'ephemeral',
      context: 'Ephemeral state disappears after reload.',
      mode: 'word' as const,
    };

    it('无在途请求时不中止任何东西', () => {
      expect(
        shouldSupersedeActiveRequest({
          active: { ...active, requestId: null },
          next: { text: 'other', context: '', mode: 'sentence' },
        }),
      ).toBe(false);
    });

    it('同文本 + 同语境 + 同模式的重复触发交由主进程 Single-Flight 合并，不先自杀', () => {
      expect(
        shouldSupersedeActiveRequest({
          active,
          next: {
            text: 'ephemeral',
            context: 'Ephemeral state disappears after reload.',
            mode: 'word',
          },
        }),
      ).toBe(false);
    });

    it('首尾空白不构成新任务（与主进程 dedupeKey 的 trim 同口径）', () => {
      expect(
        shouldSupersedeActiveRequest({
          active,
          next: {
            text: '  ephemeral ',
            context: 'Ephemeral state disappears after reload.\n',
            mode: 'word',
          },
        }),
      ).toBe(false);
    });

    it('内部空白不同即构成新任务：口径必须与主进程指纹一致，否则造出孤儿请求', () => {
      // 主进程 dedupeKey 只 trim：'Ephemeral   state' 与 'Ephemeral state' 指纹不同、不合并，
      // 因此卡片也必须先中止旧请求，否则旧请求会在后台白跑到底。
      expect(
        shouldSupersedeActiveRequest({
          active,
          next: {
            text: 'ephemeral',
            context: 'Ephemeral   state disappears after reload.',
            mode: 'word',
          },
        }),
      ).toBe(true);
    });

    it('文本、语境、模式任一维度变化即取代旧任务（省额度、避免双跑）', () => {
      expect(
        shouldSupersedeActiveRequest({
          active,
          next: { text: 'transient', context: active.context, mode: 'word' },
        }),
      ).toBe(true);
      expect(
        shouldSupersedeActiveRequest({
          active,
          next: { text: active.text, context: 'Another sentence entirely.', mode: 'word' },
        }),
      ).toBe(true);
      expect(
        shouldSupersedeActiveRequest({
          active,
          next: { text: active.text, context: active.context, mode: 'sentence' },
        }),
      ).toBe(true);
    });

    it('显式重译/重试带 bypassCache 时即使内容完全相同也必须取代旧任务', () => {
      expect(
        shouldSupersedeActiveRequest({
          active,
          next: { text: 'ephemeral', context: active.context, mode: 'word' },
          bypassCache: true,
        }),
      ).toBe(true);
    });
  });

  describe('buildTranslationPayload: bypassCache 缺省无键、true 才出现', () => {
    const base = {
      text: 'ephemeral',
      context: 'Ephemeral state disappears after reload.',
      mode: 'word' as const,
      ...PERSONA,
    };

    it('常规触发不带 bypassCache 键（不污染既有入参形状）', () => {
      const payload = buildTranslationPayload(base);
      expect(payload).not.toHaveProperty('bypassCache');
      expect(payload).not.toHaveProperty('modelOverride');
      expect(payload.source).toBe('card');
    });

    it('显式重译置 bypassCache: true，强制绕过在途合并与 LRU 缓存', () => {
      const payload = buildTranslationPayload({ ...base, bypassCache: true });
      expect(payload.bypassCache).toBe(true);
    });

    it('bypassCache: false 与缺省等价（保持缺省无键）', () => {
      const payload = buildTranslationPayload({ ...base, bypassCache: false });
      expect(payload).not.toHaveProperty('bypassCache');
    });

    it('模型覆写与 bypassCache 可并存，且不写回全局指派字段', () => {
      const modelOverride: ModelRef = { providerId: 'prov-openai', modelId: 'gpt-4.1' };
      const payload = buildTranslationPayload({ ...base, modelOverride, bypassCache: true });
      expect(payload.modelOverride).toEqual(modelOverride);
      expect(payload.bypassCache).toBe(true);
      expect(payload).not.toHaveProperty('primaryModel');
      expect(payload).not.toHaveProperty('judgeModel');
    });
  });

  describe('isRetranslateInlineErrorCode: 同步失败与异步事件共用一份气泡路由判据', () => {
    it('指派无效 / 主模型未配置走气泡内联区', () => {
      expect(isRetranslateInlineErrorCode('INVALID_ARGUMENT')).toBe(true);
      expect(isRetranslateInlineErrorCode('MODEL_NOT_CONFIGURED')).toBe(true);
    });

    it('其余错误码（含缺失 code）仍走整卡错误', () => {
      expect(isRetranslateInlineErrorCode('INTERNAL_ERROR')).toBe(false);
      expect(isRetranslateInlineErrorCode('')).toBe(false);
      expect(isRetranslateInlineErrorCode(undefined)).toBe(false);
    });
  });
});
