import type { ModelRef } from '@app/shared/schemas/model-providers';
import { describe, expect, it } from 'vitest';
import {
  shouldHandleTranslationEvent,
  shouldSupersedeActiveRequest,
} from '@/features/card/lib/request-lifecycle';
import { buildTranslationPayload } from '@/features/card/lib/retranslate';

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

    it('空白差异（首尾空格 / 连续空格 / 换行）不构成新任务', () => {
      expect(
        shouldSupersedeActiveRequest({
          active,
          next: {
            text: '  ephemeral ',
            context: 'Ephemeral   state disappears after reload.\n',
            mode: 'word',
          },
        }),
      ).toBe(false);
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

  describe('shouldHandleTranslationEvent: 事件归属（主进程返回值与推送存在先后错位）', () => {
    it('id 与当前在途请求一致才处理', () => {
      expect(
        shouldHandleTranslationEvent({
          eventRequestId: 'req-1',
          activeRequestId: 'req-1',
          awaitingRequestId: false,
        }),
      ).toBe(true);
    });

    it('等待 assign 期间认领未知 id：缓存命中会先推 FINISH 再返回 requestId，跨窗口合回放同理', () => {
      expect(
        shouldHandleTranslationEvent({
          eventRequestId: 'req-cache-hit',
          activeRequestId: null,
          awaitingRequestId: true,
        }),
      ).toBe(true);
    });

    it('不在等待期时忽略陌生 id（旧任务的迟到事件不得污染卡片）', () => {
      expect(
        shouldHandleTranslationEvent({
          eventRequestId: 'req-stale',
          activeRequestId: null,
          awaitingRequestId: false,
        }),
      ).toBe(false);
    });

    it('已有在途 id 时不认领陌生 id（合并命中靠 id 身份匹配，不靠「唯一在途」猜测）', () => {
      expect(
        shouldHandleTranslationEvent({
          eventRequestId: 'req-other',
          activeRequestId: 'req-1',
          awaitingRequestId: true,
        }),
      ).toBe(false);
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
});
