import type { AppConfig, UpdateConfigInput } from '@shared/schemas/config';
import type { AutoLaunchStatus } from '@shared/types/system';
import { Book, CloudDownload, Plug, Settings, ShieldCheck, Target, User } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Icon } from '@/components/ui/Icon';
import { useGlossary } from '@/hooks/useGlossary';
import type { SettingsSectionId } from '@/lib/settings-sections';
import { useBackup } from '../../hooks/useBackup';
import { useDiagnostics } from '../../hooks/useDiagnostics';
import { useLocalModels } from '../../hooks/useLocalModels';
import { usePersonas } from '../../hooks/usePersonas';
import { SETTINGS_GROUP_IDS } from '../../lib/settings-groups';
import { BackupCard } from '../BackupCard';
import { CaptureDotCard } from '../CaptureDotCard';
import { GeneralSettingsCard } from '../GeneralSettingsCard';
import { GlossarySettingsCard } from '../GlossarySettingsCard';
import { LocalEngineCard } from '../LocalEngineCard';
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
 *
 * **按需实例化**：每个分组的业务 hooks 写在各自的正文组件里，切走即卸载。
 * 设置页只常驻跨分组共用的偏好配置（`useAppConfig`），其余分组（角色 / 术语表 /
 * 备份 / 诊断）进入时才发起请求，避免"打开设置就拉满全量数据"。
 */

/** 分组正文可用的全部输入：新增能力时只在此处扩充，避免各分组自取 hooks */
export interface SettingsGroupContext {
  /** 全局偏好配置（首帧未加载完成时为 null，分组自行决定骨架屏） */
  appConfig: AppConfig | null;
  configError?: Error | null;
  autoLaunchStatus: AutoLaunchStatus | null;
  isConfigLoading: boolean;
  onUpdateConfig: (partial: UpdateConfigInput) => void;
  onResetConfig: () => void;
  /** 模型与接口分组的写入能力（与偏好配置同源，不产生额外往返，由骨架统一注入） */
  models: Omit<ComponentProps<typeof ModelConfigCard>, 'appConfig' | 'localEngineSlot'>;
}

/** 单个分组的注册项 */
export interface SettingsGroupEntry {
  id: SettingsSectionId;
  /** 目录图标（7 组固定图标，与既有设置卡片保持一致） */
  icon: ReactNode;
  /** 单页正文渲染入口 */
  render: (context: SettingsGroupContext) => ReactNode;
}

/**
 * 分组正文组件。
 *
 * 四个「自带数据」的分组把对应 hook 收回本组件内部实例化：分组不被渲染时，
 * 该 hook 的挂载请求与订阅也一并消失（这是设置页性能的关键，骨架不再预实例化）。
 */

/** 端侧引擎管理区：独立持有 useLocalModels，使 120ms 下载进度刷新仅重渲染 LocalEngineCard */
function LocalEngineSection(props: {
  appConfig: AppConfig | null;
  onUpdateAssignments: SettingsGroupContext['models']['onUpdateAssignments'];
}) {
  const { appConfig, onUpdateAssignments } = props;
  const localModels = useLocalModels();
  return (
    <LocalEngineCard
      appConfig={appConfig}
      snapshot={localModels.snapshot}
      isLoading={localModels.isLoading}
      progressById={localModels.progressById}
      errorById={localModels.errorById}
      deletingModelId={localModels.deletingModelId}
      cancellingModelId={localModels.cancellingModelId}
      runtimeStatus={localModels.runtimeStatus}
      isReleasingRuntime={localModels.isReleasingRuntime}
      onReleaseRuntime={localModels.handleReleaseRuntime}
      onDownload={localModels.handleDownload}
      onCancel={localModels.handleCancel}
      onDelete={localModels.handleDelete}
      onUpdateAssignments={onUpdateAssignments}
    />
  );
}

/** 模型与接口：将端侧引擎隔离在独立子组件内，避免下载进度更新波及指派表单与服务商池 */
function ModelsGroup(props: {
  appConfig: AppConfig | null;
  models: SettingsGroupContext['models'];
}) {
  const { appConfig, models: baseModels } = props;
  const models = {
    ...baseModels,
    localEngineSlot: (
      <LocalEngineSection
        appConfig={appConfig}
        onUpdateAssignments={baseModels.onUpdateAssignments}
      />
    ),
  };
  return (
    <SettingsGroupPage groupId="models">
      <ModelConfigCard appConfig={appConfig} {...models} />
    </SettingsGroupPage>
  );
}

/** 翻译角色：进入分组才拉角色列表 */
function PersonasGroup() {
  const {
    personas,
    error,
    isLoading,
    handleSavePersona,
    handleDeletePersona,
    handleSetDefaultPersona,
  } = usePersonas();
  const props: ComponentProps<typeof PersonasCard> = {
    personas,
    error,
    isLoading,
    onSave: handleSavePersona,
    onDelete: handleDeletePersona,
    onSetDefault: handleSetDefaultPersona,
  };
  return (
    <SettingsGroupPage groupId="personas">
      <PersonasCard {...props} />
    </SettingsGroupPage>
  );
}

/** 术语表：进入分组才拉全量术语（内联增删改，删除即时完成，不挂撤销条） */
function GlossaryGroup() {
  const glossary = useGlossary();
  const props: ComponentProps<typeof GlossarySettingsCard> = {
    terms: glossary.filteredTerms,
    allTerms: glossary.terms,
    termsData: glossary.termsData,
    error: glossary.error,
    totalCount: glossary.totalCount,
    keepCount: glossary.keepCount,
    translateCount: glossary.translateCount,
    loading: glossary.loading,
    isSaving: glossary.isSaving,
    search: glossary.search,
    onSearchChange: glossary.handleSearchChange,
    onSaveTerm: glossary.handleSaveTerm,
    onToggleEnabled: glossary.handleToggleEnabled,
    onDeleteTerm: (record) => void glossary.handleDeleteTerms(record.id, record.term),
    onResetFilters: glossary.handleResetFilters,
  };
  return (
    <SettingsGroupPage groupId="glossary">
      <GlossarySettingsCard {...props} />
    </SettingsGroupPage>
  );
}

/** 备份：导出摘要要统计三路数据，只有进入分组才值得付这份往返 */
function BackupGroup() {
  const {
    exportSummary,
    isExporting,
    isSelecting,
    isImporting,
    handleExportBackup,
    handleSelectBackup,
    handleImportBackup,
  } = useBackup();
  const props: ComponentProps<typeof BackupCard> = {
    summary: exportSummary,
    isExporting,
    isSelecting,
    isImporting,
    onExport: handleExportBackup,
    onSelectBackup: handleSelectBackup,
    onImport: handleImportBackup,
  };
  return (
    <SettingsGroupPage groupId="backup">
      <BackupCard {...props} />
    </SettingsGroupPage>
  );
}

/** 更新与诊断：进入分组才查版本快照与自检报告 */
function DiagnosticsGroup() {
  const {
    appVersion,
    report,
    isRunningSelfCheck,
    isClearingLogs,
    hasCopiedReport,
    handleRunSelfCheck,
    handleClearLogs,
    handleOpenLogFolder,
    handleOpenUpdaterWindow,
    handleOpenIssues,
    handleCopyReport,
  } = useDiagnostics();
  const props: ComponentProps<typeof UpdatesDiagnosticsCard> = {
    appVersion,
    report,
    isRunningSelfCheck,
    isClearingLogs,
    hasCopiedReport,
    onRunSelfCheck: handleRunSelfCheck,
    onClearLogs: handleClearLogs,
    onOpenLogFolder: handleOpenLogFolder,
    onOpenUpdaterWindow: handleOpenUpdaterWindow,
    onOpenIssues: handleOpenIssues,
    onCopyReport: handleCopyReport,
  };
  return (
    <SettingsGroupPage groupId="diagnostics">
      <UpdatesDiagnosticsCard {...props} />
    </SettingsGroupPage>
  );
}

/**
 * 7 个分组的正文与图标定义（**顺序不在此处**：由 `SETTINGS_GROUP_IDS` 派生）。
 *
 * 前三组共用偏好配置（由骨架传入 `context`），其余四组自持数据、只需渲染入口。
 * `Record<SettingsSectionId, …>` 的结构保证「新增分组必须同时补正文」编译期可查，
 * 而目录顺序始终只有一个事实源。
 */
const SETTINGS_GROUP_DEFINITIONS: Readonly<
  Record<SettingsSectionId, Omit<SettingsGroupEntry, 'id'>>
> = {
  general: {
    icon: <Icon glyph={Settings} size="sm" className="text-sm" />,
    render: ({
      appConfig,
      configError,
      autoLaunchStatus,
      isConfigLoading,
      onUpdateConfig,
      onResetConfig,
    }) => (
      <SettingsGroupPage groupId="general">
        <GeneralSettingsCard
          appConfig={appConfig}
          error={configError}
          autoLaunchStatus={autoLaunchStatus}
          isLoading={isConfigLoading}
          onUpdate={onUpdateConfig}
          onReset={onResetConfig}
        />
      </SettingsGroupPage>
    ),
  },
  capture: {
    icon: <Icon glyph={Target} size="sm" className="text-sm" />,
    render: ({ appConfig, configError, isConfigLoading, onUpdateConfig }) => (
      <SettingsGroupPage groupId="capture">
        <CaptureDotCard
          appConfig={appConfig}
          error={configError}
          isLoading={isConfigLoading}
          onUpdate={onUpdateConfig}
        />
      </SettingsGroupPage>
    ),
  },
  models: {
    icon: <Icon glyph={Plug} size="sm" className="text-sm" />,
    render: ({ appConfig, models }) => <ModelsGroup appConfig={appConfig} models={models} />,
  },
  personas: {
    icon: <Icon glyph={User} size="sm" className="text-sm" />,
    render: () => <PersonasGroup />,
  },
  glossary: {
    icon: <Icon glyph={Book} size="sm" className="text-sm" />,
    render: () => <GlossaryGroup />,
  },
  backup: {
    icon: <Icon glyph={ShieldCheck} size="sm" className="text-sm" />,
    render: () => <BackupGroup />,
  },
  diagnostics: {
    icon: <Icon glyph={CloudDownload} size="sm" className="text-sm" />,
    render: () => <DiagnosticsGroup />,
  },
};

/** 注册表顺序 = `SETTINGS_GROUP_IDS` 顺序，不再维护第三份数组字面量 */
export const SETTINGS_GROUP_ENTRIES: readonly SettingsGroupEntry[] = SETTINGS_GROUP_IDS.map(
  (id) => ({ id, ...SETTINGS_GROUP_DEFINITIONS[id] }),
);

/** 按 id 取注册项；id 越界时回落首个分组，保证内容区永不留白 */
export function resolveSettingsGroupEntry(id: SettingsSectionId): SettingsGroupEntry {
  const entry = SETTINGS_GROUP_ENTRIES.find((item) => item.id === id);
  return entry ?? SETTINGS_GROUP_ENTRIES[0];
}
