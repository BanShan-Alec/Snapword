import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

import { SETTINGS_SECTION_IDS } from '@/features/settings/lib/sections';
import {
  readActiveSettingsGroup,
  resolveInitialSettingsGroup,
  resolveSettingsGroupIndex,
  resolveSettingsGroupTransition,
  SETTINGS_ACTIVE_GROUP_STORAGE_KEY,
  SETTINGS_GROUP_IDS,
  settingsGroupDescription,
  settingsGroupTestIds,
  settingsGroupTitle,
  writeActiveSettingsGroup,
} from '@/features/settings/lib/settings-groups';

const readRendererSource = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${relativePath}`, import.meta.url)), 'utf8');

const settingsEntrySource = readRendererSource('features/settings/index.tsx');
const registrySource = readRendererSource(
  'features/settings/components/SettingsGroupRegistry/index.tsx',
);
const sidebarNavSource = readRendererSource(
  'features/settings/components/SettingsSidebarNav/index.tsx',
);
const groupPageSource = readRendererSource(
  'features/settings/components/SettingsGroupPage/index.tsx',
);
const generalCardSource = readRendererSource(
  'features/settings/components/GeneralSettingsCard/index.tsx',
);
const captureDotSource = readRendererSource(
  'features/settings/components/CaptureDotCard/index.tsx',
);
const surfaceStyleSource = readRendererSource('features/settings/lib/surface-style.ts');

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('设置中心 7 选 1 单页骨架（Issue #80 / spec #74 §5）', () => {
  it('7 个分组按票据顺序注册，标题与 DESIGN.md 分组清单逐字一致', () => {
    expect(SETTINGS_GROUP_IDS).toEqual([
      'general',
      'capture',
      'models',
      'personas',
      'glossary',
      'backup',
      'diagnostics',
    ]);
    // 分组注册表与深链锚点必须同源同序，避免后续票据挂载错位
    expect(SETTINGS_GROUP_IDS).toEqual([...SETTINGS_SECTION_IDS]);

    expect(SETTINGS_GROUP_IDS.map((id) => settingsGroupTitle(id))).toEqual([
      '通用与语言',
      '取词与圆点',
      '模型与接口',
      '翻译角色',
      '术语表',
      '备份与迁移',
      '软件更新与自检诊断',
    ]);

    for (const id of SETTINGS_GROUP_IDS) {
      const description = settingsGroupDescription(id);
      expect(description.length).toBeGreaterThan(6);
      // 分组描述只面向用户，不携带工程内部版本注记
      expect(description).not.toContain('v1.0');
      expect(description).not.toMatch(/工程|阶段 \d/);
    }

    expect(resolveSettingsGroupIndex('general')).toBe(0);
    expect(resolveSettingsGroupIndex('diagnostics')).toBe(6);
  });

  it('分组切换过渡只在新分组上触发滚动归零', () => {
    expect(resolveSettingsGroupTransition('general', 'capture')).toEqual({
      activeGroup: 'capture',
      shouldResetScroll: true,
    });
    // 重复点击同一分组不打扰当前滚动位置
    expect(resolveSettingsGroupTransition('models', 'models')).toEqual({
      activeGroup: 'models',
      shouldResetScroll: false,
    });
  });

  it('当前分组记忆走独立 storage key，非法值回落 general', () => {
    expect(SETTINGS_ACTIVE_GROUP_STORAGE_KEY).toBe('snapword:settings-active-group');
    // 记忆键不得与一次性深链键混用
    expect(SETTINGS_ACTIVE_GROUP_STORAGE_KEY).not.toBe('snapword:settings-section');

    const storage = createMemoryStorage();
    expect(readActiveSettingsGroup(storage)).toBe('general');

    writeActiveSettingsGroup('glossary', storage);
    expect(storage.getItem(SETTINGS_ACTIVE_GROUP_STORAGE_KEY)).toBe('glossary');
    expect(readActiveSettingsGroup(storage)).toBe('glossary');

    storage.setItem(SETTINGS_ACTIVE_GROUP_STORAGE_KEY, 'not-a-group');
    expect(readActiveSettingsGroup(storage)).toBe('general');

    // storage 不可用（隐私模式 / 无 window）时静默回落，不抛错
    expect(readActiveSettingsGroup(null)).toBe('general');
    expect(() => writeActiveSettingsGroup('backup', null)).not.toThrow();
  });

  it('深链待决分组优先于记忆分组，缺省回落 general', () => {
    const storage = createMemoryStorage({
      [SETTINGS_ACTIVE_GROUP_STORAGE_KEY]: 'legacy-unknown',
    });
    expect(resolveInitialSettingsGroup('models', storage)).toBe('models');
    storage.setItem(SETTINGS_ACTIVE_GROUP_STORAGE_KEY, 'backup');
    expect(resolveInitialSettingsGroup(null, storage)).toBe('backup');
    expect(resolveInitialSettingsGroup(null, createMemoryStorage())).toBe('general');
  });

  it('分组 page / nav / heading 的 data-testid 命名约定统一', () => {
    expect(settingsGroupTestIds('models')).toEqual({
      nav: 'settings-nav-models',
      page: 'settings-group-models',
      heading: 'settings-group-heading-models',
    });
  });

  it('侧栏目录与内容区只渲染当前单页，内容区收敛 660px', () => {
    // 入口不再滚动定位七段长页面，改为按注册表解析当前分组
    expect(settingsEntrySource).not.toContain('scrollIntoView');
    expect(settingsEntrySource).toContain('resolveSettingsGroupEntry');
    expect(settingsEntrySource).toContain('resolveSettingsGroupTransition');
    expect(settingsEntrySource).toContain('resolveInitialSettingsGroup');
    expect(settingsEntrySource).toContain('SETTINGS_ACTIVE_GROUP_STORAGE_KEY');
    expect(settingsEntrySource).toContain('max-w-[660px]');
    // 同一时刻只挂载一个分组（渲染入口按 activeGroup 单值解析）
    expect(settingsEntrySource).not.toContain('<GeneralSettingsCard');
    expect(settingsEntrySource).not.toContain('<PersonasCard');

    // 分组注册表：id / 图标 / 顺序 / 渲染入口四要素齐全，且顺序即目录顺序
    expect(registrySource).toContain('SETTINGS_GROUP_ENTRIES');
    expect(registrySource).toContain('icon:');
    expect(registrySource).toContain('render:');
    const entryPositions = SETTINGS_GROUP_IDS.map((id) => registrySource.indexOf(`id: '${id}'`));
    expect(entryPositions.every((position) => position >= 0)).toBe(true);
    expect(entryPositions).toEqual([...entryPositions].sort((a, b) => a - b));

    // 页头：纯纸面标题 + 描述 + 发丝线
    expect(groupPageSource).toContain('settingsGroupTitle');
    expect(groupPageSource).toContain('settingsGroupDescription');
    expect(groupPageSource).toContain('border-b border-split');
    expect(groupPageSource).toContain('data-settings-section');

    // 侧栏目录：选中项抬升纸面 + aria-current 可访问性契约
    expect(sidebarNavSource).toContain('SETTINGS_GROUP_ENTRIES');
    expect(sidebarNavSource).toContain('aria-current');
    expect(sidebarNavSource).toContain('bg-paper');
    expect(sidebarNavSource).toContain('shadow-raised');
    expect(sidebarNavSource).toContain('settingsGroupTestIds');
  });

  it('通用与语言：纸面卡 + 发丝线行 + 自然中文文案 + 等高中性下拉框', () => {
    expect(generalCardSource).toContain('PaperCard');
    expect(generalCardSource).toContain('HairlineRow');
    // 行标题 14px / 说明 13px 的字阶契约（#74 复核定稿：字阶只存于 lib/surface-style.ts）
    expect(generalCardSource).toContain('SETTINGS_ROW_TITLE_CLASS');
    expect(generalCardSource).toContain('SETTINGS_ROW_DESC_CLASS');
    expect(surfaceStyleSource).toContain('text-sm font-semibold text-foreground');
    expect(surfaceStyleSource).toContain('text-13 text-foreground-secondary');
    // 彻底消除灰砖块行容器
    expect(generalCardSource).not.toContain('bg-background-sunken');
    expect(generalCardSource).not.toContain('v1.0');
    // 语言选项去工程注记：不再出现 locale 代码后缀
    expect(generalCardSource).not.toContain('(zh-CN)');
    expect(generalCardSource).not.toContain('(en-US)');
    expect(generalCardSource).toContain('跟随系统');
    // 下拉框不再单独降档，与其他控件等高
    expect(generalCardSource).not.toContain('size="small"');
  });

  it('取词与圆点：双底预览去灰框、查词链路整卡可选、热键单按钮录制', () => {
    expect(captureDotSource).toContain('PaperCard');
    expect(captureDotSource).toContain('HairlineRow');
    expect(captureDotSource).toContain('ChoiceCard');
    // 查词链路从 Radio 组升为整块可点击选卡
    expect(captureDotSource).not.toContain('Radio.Group');
    // 白名单说明不再套三层框
    expect(captureDotSource).not.toContain('bg-background-sunken');
    // 热键录制：单按钮直接生效，去掉「输入框 + 保存热键」两步
    expect(captureDotSource).not.toContain('保存热键');
    expect(captureDotSource).toContain('formatHotkeyFromEvent');
    expect(captureDotSource).toContain('onUpdate({ hotkey');

    // 既有交互契约不回归：双底预览、20px 圆点、精简燕标
    expect(captureDotSource).toContain('dot-preview-light-tile');
    expect(captureDotSource).toContain('dot-preview-dark-tile');
    expect(captureDotSource).toContain('@/assets/logo-compact.svg?url');
    expect(captureDotSource).toContain('h-5 w-5');
    expect(captureDotSource).toContain('dot-logo-switch');
    expect(captureDotSource).toContain('dot-invert-switch');
  });
});
