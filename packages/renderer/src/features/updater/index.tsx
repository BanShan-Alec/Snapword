import type React from 'react';
import { AppInfoHeader } from './components/AppInfoHeader';
import { ChangelogCard } from './components/ChangelogCard';
import { DistributionBoundaryBar } from './components/DistributionBoundaryBar';
import { ProgressCard } from './components/ProgressCard';
import { StageFooter } from './components/StageFooter';
import { StatusSection } from './components/StatusSection';
import { UpdaterTopbar } from './components/UpdaterTopbar';
import { useAutoCheckSetting } from './hooks/useAutoCheckSetting';
import { useUpdater } from './hooks/useUpdater';
import { showsChangelog, showsProgress } from './status-mapping';

export const UpdaterFeature: React.FC = () => {
  const {
    snapshot,
    autoLaunchStatus,
    handleCheck,
    handleDownload,
    handleCancel,
    handleInstall,
    handleClose,
    handleRetry,
    handleOpenExternal,
  } = useUpdater();
  const autoCheck = useAutoCheckSetting();

  // 卡片可见性统一由状态映射层裁定（新增状态只改 status-mapping 一处）
  const showChangelog = showsChangelog(snapshot);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden border border-border bg-canvas text-foreground select-none">
      {/* 42px 统一无边框顶栏（bg-shell）：拖拽区 + 右上角「更多（自动检查开关）」与关闭按钮（全部挂 .no-drag） */}
      <UpdaterTopbar
        autoCheck={autoCheck}
        isDownloading={snapshot.state === 'downloading'}
        onClose={handleClose}
      />

      {/* 上半部应用信息头（bg-canvas）：64×64 完整飞燕圆标 + 快照应用名 + 版本/许可证胶囊 + 定位语 + 单行外链（单一真源 window.__APP_ENV__.appInfo） */}
      <AppInfoHeader currentVersion={snapshot.currentVersion} onOpenExternal={handleOpenExternal} />

      {/* 下半部更新状态舞台（链上唯一 overflow-y-auto，DESIGN.md §6）：
          min-h-full + justify-between 让动作行永远贴舞台右下角，内容超高时退回自然流并滚动 */}
      <main className="min-h-0 flex-1 overflow-y-auto px-8 pt-5.5 pb-6.5">
        <div className="flex min-h-full flex-col justify-between gap-4">
          <div className="flex flex-col gap-3.5">
            <StatusSection snapshot={snapshot} />

            {showsProgress(snapshot) && <ProgressCard progress={snapshot.progress} />}

            {showChangelog && (
              <ChangelogCard
                version={snapshot.version}
                releaseDate={snapshot.releaseDate}
                changelog={snapshot.changelog}
                onOpenExternal={handleOpenExternal}
              />
            )}
          </div>

          <StageFooter
            snapshot={snapshot}
            handlers={{
              check: handleCheck,
              download: handleDownload,
              cancel: handleCancel,
              install: handleInstall,
              retry: handleRetry,
            }}
          />
        </div>
      </main>

      {/* 能力边界说明条（bg-canvas）：仅便携版/源码运行/平台受限时渲染，安装版不再常驻占位 */}
      <DistributionBoundaryBar autoLaunchStatus={autoLaunchStatus} />
    </div>
  );
};
