import { useEffect, useRef, useState } from 'react';
import { BackupCard } from './components/BackupCard';
import { CaptureDotCard } from './components/CaptureDotCard';
import { GeneralSettingsCard } from './components/GeneralSettingsCard';
import { GlossaryEntryCard } from './components/GlossaryEntryCard';
import { ModelConfigCard } from './components/ModelConfigCard';
import { PersonasCard } from './components/PersonasCard';
import { SettingsSidebarNav } from './components/SettingsSidebarNav';
import { UpdatesDiagnosticsCard } from './components/UpdatesDiagnosticsCard';
import { useAppConfig } from './hooks/useAppConfig';
import { useBackup } from './hooks/useBackup';
import { useDiagnostics } from './hooks/useDiagnostics';
import { usePersonas } from './hooks/usePersonas';
import {
  consumePendingSettingsSection,
  resolveSettingsSectionId,
  SETTINGS_SECTION_IDS,
  SETTINGS_SECTION_NAVIGATE_EVENT,
  type SettingsSectionId,
} from './lib/sections';

// 私有常量

// 可抽离的逻辑处理函数/组件
/**
 * 偏好设置域入口（feature 唯一公开面）。
 * 将 7 项设置分组直接锚定到主窗口左侧语境侧栏（SidebarSlot），右侧画布承载纸感单栏分组。
 */
function SettingsFeature() {
  // ① 变量声明、解构
  const rootRef = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] = useState<SettingsSectionId>('general');

  // ② 网络IO / 业务 Hooks
  const {
    appConfig,
    autoLaunchStatus,
    isLoading,
    isTestingConnection,
    handleUpdateConfig,
    handleResetConfig,
    handleTestConnection,
    handleUpdateAssignments,
    handleCreateProvider,
    handleUpdateProvider,
    handleDeleteProvider,
    handleSetProviderApiKey,
    handleFetchProviderModels,
  } = useAppConfig();

  const {
    personas,
    isLoading: isPersonasLoading,
    handleSavePersona,
    handleDeletePersona,
    handleSetDefaultPersona,
  } = usePersonas();

  const {
    isExporting,
    isSelecting,
    isImporting,
    handleExportBackup,
    handleSelectBackup,
    handleImportBackup,
  } = useBackup();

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

  // ⑤ 逻辑处理函数
  const scrollToSection = (sectionId: SettingsSectionId, behavior: ScrollBehavior = 'smooth') => {
    setActiveSection(sectionId);
    const container = rootRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(`[data-settings-section="${sectionId}"]`);
    target?.scrollIntoView({ behavior, block: 'start' });
  };

  // ⑥ 组件 Effect
  // 初次挂载若带入深链目标分组（如 Ctrl+P > 跳转），在首帧 rAF 消费并定位，兼顾 React Compiler 与 StrictMode
  useEffect(() => {
    const timer = requestAnimationFrame(() => {
      const pending = consumePendingSettingsSection();
      if (!pending || pending === 'general') return;
      setActiveSection(pending);
      const target = rootRef.current?.querySelector<HTMLElement>(
        `[data-settings-section="${pending}"]`,
      );
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => cancelAnimationFrame(timer);
  }, []);

  // 监听跨页定位事件（#37/#38 约定：snapword:navigate-settings-section）
  useEffect(() => {
    const onNavigateSection = (event: Event) => {
      const custom = event as CustomEvent<string | undefined>;
      const resolved = resolveSettingsSectionId(custom.detail);
      if (!resolved) return;
      setActiveSection(resolved);
      const container = rootRef.current;
      const target = container?.querySelector<HTMLElement>(`[data-settings-section="${resolved}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    window.addEventListener(SETTINGS_SECTION_NAVIGATE_EVENT, onNavigateSection);
    return () => window.removeEventListener(SETTINGS_SECTION_NAVIGATE_EVENT, onNavigateSection);
  }, []);

  // 滚动联动左侧设置锚点高亮
  useEffect(() => {
    const container = rootRef.current;
    if (!container) return;
    const scrollParent = container.closest('.overflow-y-auto');
    if (!scrollParent) return;

    const updateActiveByScroll = () => {
      const parentTop = scrollParent.getBoundingClientRect().top;
      let current: SettingsSectionId = 'general';
      for (const id of SETTINGS_SECTION_IDS) {
        const el = container.querySelector<HTMLElement>(`[data-settings-section="${id}"]`);
        if (!el) continue;
        if (el.getBoundingClientRect().top - parentTop <= 96) {
          current = id;
        }
      }
      setActiveSection(current);
    };

    scrollParent.addEventListener('scroll', updateActiveByScroll, { passive: true });
    return () => scrollParent.removeEventListener('scroll', updateActiveByScroll);
  }, []);

  // ⑦ 组件渲染
  return (
    <>
      <SettingsSidebarNav
        activeSection={activeSection}
        onSelectSection={(id) => scrollToSection(id)}
      />

      <div
        ref={rootRef}
        data-testid="settings-sections-root"
        className="max-w-4xl mx-auto flex flex-col gap-6"
      >
        <GeneralSettingsCard
          appConfig={appConfig}
          autoLaunchStatus={autoLaunchStatus}
          isLoading={isLoading}
          onUpdate={handleUpdateConfig}
          onReset={handleResetConfig}
        />

        <CaptureDotCard appConfig={appConfig} isLoading={isLoading} onUpdate={handleUpdateConfig} />

        <ModelConfigCard
          appConfig={appConfig}
          isTestingConnection={isTestingConnection}
          onUpdateAssignments={handleUpdateAssignments}
          onCreateProvider={handleCreateProvider}
          onUpdateProvider={handleUpdateProvider}
          onDeleteProvider={handleDeleteProvider}
          onSetProviderApiKey={handleSetProviderApiKey}
          onFetchModels={handleFetchProviderModels}
          onTestConnection={handleTestConnection}
        />

        <PersonasCard
          personas={personas}
          isLoading={isPersonasLoading}
          onSave={handleSavePersona}
          onDelete={handleDeletePersona}
          onSetDefault={handleSetDefaultPersona}
        />

        <GlossaryEntryCard />

        <BackupCard
          isExporting={isExporting}
          isSelecting={isSelecting}
          isImporting={isImporting}
          onExport={handleExportBackup}
          onSelectBackup={handleSelectBackup}
          onImport={handleImportBackup}
        />

        <UpdatesDiagnosticsCard
          appVersion={appVersion}
          report={report}
          isRunningSelfCheck={isRunningSelfCheck}
          isClearingLogs={isClearingLogs}
          hasCopiedReport={hasCopiedReport}
          onRunSelfCheck={handleRunSelfCheck}
          onClearLogs={handleClearLogs}
          onOpenLogFolder={handleOpenLogFolder}
          onOpenUpdaterWindow={handleOpenUpdaterWindow}
          onOpenIssues={handleOpenIssues}
          onCopyReport={handleCopyReport}
        />
      </div>
    </>
  );
}

export { SettingsFeature };
export default SettingsFeature;
