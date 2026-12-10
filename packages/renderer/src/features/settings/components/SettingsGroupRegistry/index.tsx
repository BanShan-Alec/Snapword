import type { AppConfig, UpdateConfigInput } from '@shared/schemas/config';
import type { AutoLaunchStatus } from '@shared/types/system';
import { Book, CloudDownload, Plug, Settings, ShieldCheck, Target, User } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Icon } from '@/components/ui/Icon';
import type { SettingsSectionId } from '../../lib/sections';
import { BackupCard } from '../BackupCard';
import { CaptureDotCard } from '../CaptureDotCard';
import { GeneralSettingsCard } from '../GeneralSettingsCard';
import { GlossarySettingsCard } from '../GlossarySettingsCard';
import { ModelConfigCard } from '../ModelConfigCard';
import { PersonasCard } from '../PersonasCard';
import { SettingsGroupPage } from '../SettingsGroupPage';
import { UpdatesDiagnosticsCard } from '../UpdatesDiagnosticsCard';

// 私有常量

// 可抽离的纯逻辑/子渲染函数

/**
 * 分组注册表（Issue #80 / spec #74 §5）——**#81/#82/#83 的唯一扩展位**。
 *
 * 契约：`SETTINGS_GROUP_ENTRIES` 的数组顺序 = 左侧目录顺序 = `lib/settings-groups.ts`
 * 的 `SETTINGS_GROUP_IDS` 顺序；每项 = `id` + `icon` + `render(ctx)`。
 * 后续票据只做两件事：① 在 `lib/settings-groups.ts` 补分组文案；② 把该分组的
 * `render` 换成 `<SettingsGroupPage groupId="...">{新正文}</SettingsGroupPage>`。
 * 目录高亮、深链解析、分组记忆、滚动归零全部由骨架统一处理，分组内部不用再关心。
 */

/** 分组正文可用的全部输入：新增能力时只在此处扩充，避免各分组自取 hooks */
export interface SettingsGroupContext {
  /** 全局偏好配置（首帧未加载完成时为 null，分组自行决定骨架屏） */
  appConfig: AppConfig | null;
  autoLaunchStatus: AutoLaunchStatus | null;
  isConfigLoading: boolean;
  onUpdateConfig: (partial: UpdateConfigInput) => void;
  onResetConfig: () => void;
  /** 模型与接口分组的入参（跟随 ModelConfigCard props 自动演进） */
  models: Omit<ComponentProps<typeof ModelConfigCard>, 'appConfig'>;
  /** 翻译角色分组的入参（含角色列表，跟随 PersonasCard props 自动演进） */
  personas: ComponentProps<typeof PersonasCard>;
  /** 术语表分组的入参（内联增删改，跟随 GlossarySettingsCard props 自动演进） */
  glossary: ComponentProps<typeof GlossarySettingsCard>;
  backup: ComponentProps<typeof BackupCard>;
  diagnostics: ComponentProps<typeof UpdatesDiagnosticsCard>;
}

/** 单个分组的注册项 */
export interface SettingsGroupEntry {
  id: SettingsSectionId;
  /** 目录图标（7 组固定 antd 图标，与既有设置卡片保持一致） */
  icon: ReactNode;
  /** 单页正文渲染入口 */
  render: (context: SettingsGroupContext) => ReactNode;
}

/**
 * 7 个分组按 DESIGN.md §4.1「Tab 3 · 设置中心」顺序注册。
 *
 * ⚠️ 未迁移分组仍直接渲染原分组卡（自带页头），迁移时改为
 * `<SettingsGroupPage groupId="...">` 包裹即可，不影响目录与切换逻辑。
 */
export const SETTINGS_GROUP_ENTRIES: readonly SettingsGroupEntry[] = [
  {
    id: 'general',
    icon: <Icon glyph={Settings} size="sm" className="text-sm" />,
    render: ({ appConfig, autoLaunchStatus, isConfigLoading, onUpdateConfig, onResetConfig }) => (
      <SettingsGroupPage groupId="general">
        <GeneralSettingsCard
          appConfig={appConfig}
          autoLaunchStatus={autoLaunchStatus}
          isLoading={isConfigLoading}
          onUpdate={onUpdateConfig}
          onReset={onResetConfig}
        />
      </SettingsGroupPage>
    ),
  },
  {
    id: 'capture',
    icon: <Icon glyph={Target} size="sm" className="text-sm" />,
    render: ({ appConfig, isConfigLoading, onUpdateConfig }) => (
      <SettingsGroupPage groupId="capture">
        <CaptureDotCard
          appConfig={appConfig}
          isLoading={isConfigLoading}
          onUpdate={onUpdateConfig}
        />
      </SettingsGroupPage>
    ),
  },
  {
    id: 'models',
    icon: <Icon glyph={Plug} size="sm" className="text-sm" />,
    render: ({ appConfig, models }) => (
      <SettingsGroupPage groupId="models">
        <ModelConfigCard appConfig={appConfig} {...models} />
      </SettingsGroupPage>
    ),
  },
  {
    id: 'personas',
    icon: <Icon glyph={User} size="sm" className="text-sm" />,
    render: ({ personas }) => (
      <SettingsGroupPage groupId="personas">
        <PersonasCard {...personas} />
      </SettingsGroupPage>
    ),
  },
  {
    id: 'glossary',
    icon: <Icon glyph={Book} size="sm" className="text-sm" />,
    render: ({ glossary }) => (
      <SettingsGroupPage groupId="glossary">
        <GlossarySettingsCard {...glossary} />
      </SettingsGroupPage>
    ),
  },
  {
    id: 'backup',
    icon: <Icon glyph={ShieldCheck} size="sm" className="text-sm" />,
    render: ({ backup }) => (
      <SettingsGroupPage groupId="backup">
        <BackupCard {...backup} />
      </SettingsGroupPage>
    ),
  },
  {
    id: 'diagnostics',
    icon: <Icon glyph={CloudDownload} size="sm" className="text-sm" />,
    render: ({ diagnostics }) => (
      <SettingsGroupPage groupId="diagnostics">
        <UpdatesDiagnosticsCard {...diagnostics} />
      </SettingsGroupPage>
    ),
  },
];

/** 按 id 取注册项；id 越界时回落首个分组，保证内容区永不留白 */
export function resolveSettingsGroupEntry(id: SettingsSectionId): SettingsGroupEntry {
  const entry = SETTINGS_GROUP_ENTRIES.find((item) => item.id === id);
  return entry ?? SETTINGS_GROUP_ENTRIES[0];
}
