import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * `@app/shared` 契约卫生审计（AGENTS §2.1「禁止手写重复的 TypeScript 类型」）。
 *
 * 放在这里而不是 shared 包内测试：shared 的 tsconfig 不带 node 类型，读不了源码文件，
 * 而这条约束本质上是「源码层不许回退」，只能靠源码契约断言。
 */

function source(relativePath: string): string {
  return readFileSync(new URL(`../../../../${relativePath}`, import.meta.url), 'utf8');
}

describe('shared 类型不重复声明 schema 已推导的枚举', () => {
  it('TranslationAbortedEvent.reason 复用 TranslationAbortReason，不再手写联合（F6）', () => {
    const translateTypes = source('packages/shared/src/types/translate.ts');

    expect(translateTypes).toContain('TranslationAbortReason');
    expect(translateTypes).toContain("from '../schemas/translate'");
    // 手写重复枚举会与 `translationAbortReasonSchema` 分叉，禁止回退
    expect(translateTypes).not.toMatch(/reason:\s*'user_stopped'\s*\|\s*'superseded'/);
  });

  it('历史状态 / 终止原因同样全部由 schema 推导', () => {
    const historySchema = source('packages/shared/src/schemas/history.ts');

    expect(historySchema).toContain('export type HistoryStatus = z.infer');
    expect(historySchema).toContain('export type HistoryAbortReason = z.infer');
  });
});
