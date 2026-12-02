import { BackupCard } from './components/BackupCard';
import { ModelConfigCard } from './components/ModelConfigCard';
import { PersonasCard } from './components/PersonasCard';
import { SettingsCard } from './components/SettingsCard';
import { useAppConfig } from './hooks/useAppConfig';
import { useBackup } from './hooks/useBackup';
import { usePersonas } from './hooks/usePersonas';

// 私有常量

// 可抽离的逻辑处理函数/组件
/**
 * 偏好设置域入口（feature 唯一公开面）。
 */
function SettingsFeature() {
  // 变量声明、解构
  const {
    appConfig,
    autoLaunchStatus,
    isLoading,
    isTestingConnection,
    handleUpdateConfig,
    handleResetConfig,
    handleTestConnection,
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

  // 组件渲染
  return (
    <div className="max-w-4xl mx-auto flex flex-col gap-6">
      <SettingsCard
        appConfig={appConfig}
        autoLaunchStatus={autoLaunchStatus}
        onUpdate={handleUpdateConfig}
        onReset={handleResetConfig}
        isLoading={isLoading}
      />

      <ModelConfigCard
        appConfig={appConfig}
        isLoading={isLoading}
        isTestingConnection={isTestingConnection}
        onUpdate={handleUpdateConfig}
        onTestConnection={handleTestConnection}
      />

      <PersonasCard
        personas={personas}
        isLoading={isPersonasLoading}
        onSave={handleSavePersona}
        onDelete={handleDeletePersona}
        onSetDefault={handleSetDefaultPersona}
      />

      <BackupCard
        isExporting={isExporting}
        isSelecting={isSelecting}
        isImporting={isImporting}
        onExport={handleExportBackup}
        onSelectBackup={handleSelectBackup}
        onImport={handleImportBackup}
      />
    </div>
  );
}

export { SettingsFeature };
export default SettingsFeature;
