import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { TermDto } from '@app/shared/schemas/terms';
import { MAX_TERM_LENGTH, MAX_TERM_TRANSLATION_LENGTH } from '@app/shared/schemas/terms';
import { describe, expect, it } from 'vitest';
import { filterGlossaryTerms, validateTermDraft } from '@/lib/glossary';

function readSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(`../../src/${relativePath}`, import.meta.url)), 'utf8');
}

const glossaryCardSource = readSource(
  'features/settings/components/GlossarySettingsCard/index.tsx',
);
const registrySource = readSource('features/settings/components/SettingsGroupRegistry/index.tsx');
const hookSource = readSource('hooks/useGlossary.ts');

function makeTerm(overrides: Partial<TermDto> = {}): TermDto {
  return {
    id: 1,
    term: 'Scheduler',
    termNorm: 'scheduler',
    matchType: 'exact',
    action: 'keep',
    translation: null,
    enabled: true,
    createdAt: '2026-12-07T10:00:00.000Z',
    updatedAt: '2026-12-07T10:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

describe('术语规则数据契约（迁入设置第 5 组后不改语义 / Issue #81）', () => {
  it('长度上限沿用既有数据契约，不放宽也不收紧', () => {
    expect(MAX_TERM_LENGTH).toBe(200);
    expect(MAX_TERM_TRANSLATION_LENGTH).toBe(500);
  });

  it('「保持不译」只校验词条，「固定译法」必须填译文', () => {
    expect(
      validateTermDraft(
        { term: 'Scheduler', matchType: 'exact', action: 'keep', translation: '' },
        [],
      ).valid,
    ).toBe(true);

    const missingTranslation = validateTermDraft(
      { term: 'Scheduler', matchType: 'exact', action: 'translate', translation: '   ' },
      [],
    );
    expect(missingTranslation.valid).toBe(false);
    expect(missingTranslation.translationError).toBe('translation_empty');
  });

  it('重复规则与非法正则仍旧拦截', () => {
    const existing = [makeTerm()];
    expect(
      validateTermDraft(
        { term: 'scheduler', matchType: 'exact', action: 'keep', translation: '' },
        existing,
      ).termError,
    ).toBe('duplicate_rule');

    expect(
      validateTermDraft(
        { term: 'Sched(uler', matchType: 'regex', action: 'keep', translation: '' },
        [],
      ).termError,
    ).toBe('invalid_regex');
  });

  it('两类规则可按处理方式与关键词筛选', () => {
    const terms = [
      makeTerm(),
      makeTerm({ id: 2, term: 'Hook', termNorm: 'hook', action: 'translate', translation: '钩子' }),
    ];
    expect(filterGlossaryTerms(terms, { actionFilter: 'keep', search: '' })).toHaveLength(1);
    expect(filterGlossaryTerms(terms, { actionFilter: 'translate', search: '钩子' })).toHaveLength(
      1,
    );
    expect(filterGlossaryTerms(terms, { actionFilter: 'all', search: 'hook' })).toHaveLength(1);
  });
});

describe('术语表内联编辑分组（Issue #81 / spec #74 §5 第 5 组）', () => {
  it('分组正文挂 SettingsGroupPage，旧「前往术语表管理」入口卡彻底退场', () => {
    expect(registrySource).toContain('<SettingsGroupPage groupId="glossary">');
    expect(registrySource).toContain('<GlossarySettingsCard');
    expect(registrySource).not.toContain('GlossaryEntryCard');
  });

  it('设置域内联完成增删改，零跨 feature import、零跨页跳转', () => {
    expect(glossaryCardSource).toContain('glossary-term-input');
    expect(glossaryCardSource).toContain('glossary-submit-btn');
    expect(glossaryCardSource).toContain('onSaveTerm');
    expect(glossaryCardSource).toContain('onToggleEnabled');
    expect(glossaryCardSource).toContain('onDeleteTerm');
    expect(glossaryCardSource).not.toContain('@/features/vocabulary');
    expect(glossaryCardSource).not.toContain('前往术语表管理');
    expect(glossaryCardSource).not.toContain('navigate(');
  });

  it('纸面化：PaperCard + HairlineRow 行列表、两类规则状态胶囊、安静空态', () => {
    expect(glossaryCardSource).toContain('PaperCard');
    expect(glossaryCardSource).toContain('HairlineRow');
    expect(glossaryCardSource).toContain('StatusTag');
    expect(glossaryCardSource).toContain('EmptyState');
    expect(glossaryCardSource).not.toContain('AppCard');
    expect(glossaryCardSource).not.toContain('PRESENTED_IMAGE_SIMPLE');
    expect(glossaryCardSource).toContain('保持不译');
    expect(glossaryCardSource).toContain('固定译法');
  });

  it('术语表状态 hook 收敛到跨域层，生词本与设置共用同一实现', () => {
    expect(hookSource).toContain('useIpc(IPC_CHANNELS.TERMS_LIST');
    expect(hookSource).toContain('subscribeIpc(IPC_CHANNELS.TERMS_EVENT_CHANGED');
    expect(hookSource).toContain('callIpc(IPC_CHANNELS.TERMS_SAVE');
    expect(hookSource).toContain('callIpc(IPC_CHANNELS.TERMS_DELETE');
    expect(hookSource).not.toContain('@/features/');
  });
});
