import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PERSONA_NAME_MAX_LENGTH, PERSONA_PROMPT_MAX_LENGTH } from '@shared/schemas/personas';
import { describe, expect, it } from 'vitest';
import { validatePersonaDraft } from '@/features/settings/lib/personas';

function readSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(`../../src/${relativePath}`, import.meta.url)), 'utf8');
}

const personasCardSource = readSource('features/settings/components/PersonasCard/index.tsx');
const registrySource = readSource('features/settings/components/SettingsGroupRegistry/index.tsx');

describe('翻译角色草稿校验（Issue #81 / spec #74 §5 第 4 组）', () => {
  it('名称与背景均必填，空串或纯空白一律判空', () => {
    expect(validatePersonaDraft({ name: '', prompt: '精通 React' })).toEqual({
      valid: false,
      nameError: 'name_empty',
    });
    expect(validatePersonaDraft({ name: '   ', prompt: '精通 React' }).nameError).toBe(
      'name_empty',
    );
    expect(validatePersonaDraft({ name: '前端工程师', prompt: '   ' })).toEqual({
      valid: false,
      promptError: 'prompt_empty',
    });
  });

  it('名称上限 12 字、背景上限 300 字，超限即拒绝且不放宽', () => {
    expect(PERSONA_NAME_MAX_LENGTH).toBe(12);
    expect(PERSONA_PROMPT_MAX_LENGTH).toBe(300);

    const nameTooLong = validatePersonaDraft({
      name: '一'.repeat(PERSONA_NAME_MAX_LENGTH + 1),
      prompt: '精通 React',
    });
    expect(nameTooLong.valid).toBe(false);
    expect(nameTooLong.nameError).toBe('name_too_long');

    const promptTooLong = validatePersonaDraft({
      name: '前端工程师',
      prompt: '一'.repeat(PERSONA_PROMPT_MAX_LENGTH + 1),
    });
    expect(promptTooLong.valid).toBe(false);
    expect(promptTooLong.promptError).toBe('prompt_too_long');

    // 边界值恰好等于上限时通过
    expect(
      validatePersonaDraft({
        name: '一'.repeat(PERSONA_NAME_MAX_LENGTH),
        prompt: '一'.repeat(PERSONA_PROMPT_MAX_LENGTH),
      }).valid,
    ).toBe(true);
  });

  it('首尾空白不参与长度判定，合法草稿整体通过', () => {
    const result = validatePersonaDraft({ name: '  金融量化  ', prompt: '  熟悉衍生品定价  ' });
    expect(result.valid).toBe(true);
    expect(result.nameError).toBeUndefined();
    expect(result.promptError).toBeUndefined();
  });
});

describe('翻译角色分组纸面化（Issue #81 / spec #74 §5 第 4 组）', () => {
  it('分组正文挂 SettingsGroupPage，页头不再由卡片自带', () => {
    expect(registrySource).toContain('<SettingsGroupPage groupId="personas">');
    expect(registrySource).toContain('<PersonasCard');
    expect(personasCardSource).not.toContain('AppCard');
    expect(personasCardSource).not.toContain('data-settings-section');
  });

  it('角色列表用 PaperCard(flush) + HairlineRow，默认角色单选可切换', () => {
    expect(personasCardSource).toContain('PaperCard');
    expect(personasCardSource).toContain('HairlineRow');
    expect(personasCardSource).toContain('StatusTag');
    expect(personasCardSource).toContain('Radio');
    expect(personasCardSource).toContain('onSetDefault');
    expect(personasCardSource).toContain('isSystem');
    expect(personasCardSource).toContain('PERSONA_NAME_MAX_LENGTH');
    expect(personasCardSource).toContain('PERSONA_PROMPT_MAX_LENGTH');
    // 无数据时用安静文字空态，不再回退 antd 灰盒插画
    expect(personasCardSource).toContain('EmptyState');
    expect(personasCardSource).not.toContain('PRESENTED_IMAGE_SIMPLE');
    // 弹层仍须在无边框窗口拖拽区内可命中
    expect(personasCardSource).toContain('SETTINGS_MODAL_CLASS_NAMES');
  });
});
