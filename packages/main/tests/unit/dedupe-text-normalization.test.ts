import { readFileSync } from 'node:fs';
import { shouldSupersedeActiveRequest } from '@app/renderer/features/card/lib/request-lifecycle';
import { isSameDedupeText, normalizeDedupeText } from '@app/shared/utils/text';
import { describe, expect, it } from 'vitest';
import {
  buildTranslationDedupeKey,
  type ResolvedTranslationTarget,
} from '../../src/controllers/translation-coordinator';

/**
 * 「是否同一任务」的判定口径必须主进程与渲染层同源（spec #93 §5）。
 *
 * 两侧不一致会造出孤儿请求：卡片判为「同一任务」不中止旧请求，主进程指纹却不相等、
 * 不合并 → 旧请求继续在后台跑，白烧额度且刷屏历史。
 */

const target: ResolvedTranslationTarget = {
  persona: { id: 'sys-default', name: '通用技术', prompt: '技术专家' },
  primaryModel: { providerId: 'prov-openai', modelId: 'gpt-4.1' },
  judgeModel: null,
  lookupMode: 'two-phase',
  glossaryRevision: 0,
};

function dedupeKey(text: string): string {
  return buildTranslationDedupeKey({ mode: 'word', text, context: '' }, target);
}

function cardSupersedes(text: string, nextText: string): boolean {
  return shouldSupersedeActiveRequest({
    active: { requestId: 'req-active', text, context: '', mode: 'word' },
    next: { text: nextText, context: '', mode: 'word' },
  });
}

describe('去重文本归一化口径（主进程指纹 ↔ 渲染层同一任务判据）', () => {
  it('归一化只有 trim：内部空白不被折叠', () => {
    expect(normalizeDedupeText('  a  b \n')).toBe('a  b');
  });

  const cases: Array<{ a: string; b: string; same: boolean; why: string }> = [
    { a: 'resilient', b: 'resilient', same: true, why: '完全相同' },
    { a: 'resilient', b: '  resilient  ', same: true, why: '仅首尾空白不同' },
    { a: 'Hello world', b: 'Hello world\r\n', same: true, why: '仅行尾空白不同' },
    { a: 'Hello  world', b: 'Hello world', same: false, why: '只有内部空白不同' },
    { a: 'a\nb', b: 'a b', same: false, why: '内部换行 vs 空格' },
    { a: 'resilient', b: 'Resilient', same: false, why: '大小写不同' },
  ];

  it.each(cases)('$why：两侧一致判为同一任务=$same', ({ a, b, same }) => {
    // 唯一真源函数本身的裁决
    expect(isSameDedupeText(a, b)).toBe(same);

    // 主进程语义指纹：同一任务 → 同键；不同任务 → 必然不同键
    expect(dedupeKey(a) === dedupeKey(b)).toBe(same);

    // 渲染层：同一任务不中止旧请求（交给 Single-Flight 合并），不同任务才先 supersede
    expect(cardSupersedes(a, b)).toBe(!same);
  });

  it('两侧不各自手写归一化：主进程与渲染层都引用 shared 单一符号', () => {
    for (const path of [
      'packages/main/src/controllers/translation-coordinator.ts',
      'packages/renderer/src/features/card/lib/request-lifecycle.ts',
    ]) {
      const source = readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');
      expect(source, path).toContain('normalizeDedupeText');
      // 旧口径 replace(/\s+/g, ' ') 与主进程 trim 分叉，禁止回退
      expect(source, path).not.toContain("replace(/\\s+/g, ' ')");
    }
  });
});
