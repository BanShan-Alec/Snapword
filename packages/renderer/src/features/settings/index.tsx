import { useEffect, useRef, useState } from 'react';
import {
  consumePendingSettingsSection,
  resolveSettingsSectionId,
  SETTINGS_SECTION_NAVIGATE_EVENT,
  type SettingsSectionId,
} from '@/lib/settings-sections';
import { resolveSettingsGroupEntry } from './components/SettingsGroupRegistry';
import { SettingsSidebarNav } from './components/SettingsSidebarNav';
import { useAppConfig } from './hooks/useAppConfig';
import {
  resolveInitialSettingsGroup,
  resolveSettingsGroupTransition,
  writeActiveSettingsGroup,
} from './lib/settings-groups';

// 私有常量

// 可抽离的逻辑处理函数/组件
/**
 * 偏好设置域入口（feature 唯一公开面）。
 *
 * 7 选 1 单页：左侧语境侧栏承载 7 项分组目录（`SettingsSidebarNav`），右侧画布
 * **只渲染当前分组的单页**（`SettingsGroupRegistry`），内容区居中收敛 660px。
 * 分组顺序/标题/图标/正文全部由注册表驱动，新增分组不需要改动本文件。
 *
 * 分组状态：跨页深链（`snapword:settings-section`）> 上次停留分组（
 * `SETTINGS_ACTIVE_GROUP_STORAGE_KEY`）> 首组；切换分组时内容区滚动归零。
 *
 * 数据归属：本文件只实例化跨分组共用的偏好配置（`useAppConfig`）；
 * 角色 / 术语表 / 备份 / 诊断等分组私有数据由注册表里的分组正文组件自行按需实例化。
 */
function SettingsFeature() {
  // ① 变量声明、解构
  const pageRef = useRef<HTMLDivElement>(null);
  const [activeGroup, setActiveGroup] = useState<SettingsSectionId>(() =>
    resolveInitialSettingsGroup(null),
  );

  // ② 网络IO / 业务 Hooks
  const {
    appConfig,
    error: configError,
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

  // ④ 数据转换 / 派生
  const activeEntry = resolveSettingsGroupEntry(activeGroup);
  const groupContext = {
    appConfig,
    configError,
    autoLaunchStatus,
    isConfigLoading: isLoading,
    onUpdateConfig: handleUpdateConfig,
    onResetConfig: handleResetConfig,
    models: {
      isTestingConnection,
      onUpdateAssignments: handleUpdateAssignments,
      onCreateProvider: handleCreateProvider,
      onUpdateProvider: handleUpdateProvider,
      onDeleteProvider: handleDeleteProvider,
      onSetProviderApiKey: handleSetProviderApiKey,
      onFetchModels: handleFetchProviderModels,
      onTestConnection: handleTestConnection,
    },
  };

  // ⑤ 逻辑处理函数
  /** 内容区回到顶部：三条切换路径（侧栏点击 / 深链事件 / 首帧深链）共用这一处 */
  const scrollPageToTop = () => {
    const scrollContainer = pageRef.current?.closest<HTMLElement>('.overflow-y-auto');
    if (scrollContainer) {
      scrollContainer.scrollTop = 0;
    }
  };

  /** 分组切换的唯一入口：迁移状态 + 需要时把内容区回到顶部 */
  const selectGroup = (next: SettingsSectionId) => {
    const transition = resolveSettingsGroupTransition(activeGroup, next);
    setActiveGroup(transition.activeGroup);
    if (!transition.shouldResetScroll) return;
    scrollPageToTop();
  };

  // ⑥ 组件 Effect
  // 初次挂载若带入深链目标分组（如 Ctrl+P > 跳转设置分组），在首帧 rAF 消费并切换，
  // 兼顾 React Compiler 与 StrictMode 的「初始化器重复执行」副作用
  useEffect(() => {
    const timer = requestAnimationFrame(() => {
      const pending = consumePendingSettingsSection();
      if (pending) {
        setActiveGroup(pending);
      }
    });
    return () => cancelAnimationFrame(timer);
  }, []);

  // 分组记忆：持久化键见 lib/settings-groups.ts 的 SETTINGS_ACTIVE_GROUP_STORAGE_KEY
  useEffect(() => {
    writeActiveSettingsGroup(activeGroup);
  }, [activeGroup]);

  // 监听跨页定位事件（#37/#38 约定：snapword:navigate-settings-section）
  useEffect(() => {
    const onNavigateSection = (event: Event) => {
      const custom = event as CustomEvent<string | undefined>;
      const resolved = resolveSettingsSectionId(custom.detail);
      if (!resolved) return;
      setActiveGroup(resolved);
      // 深链是一次显式跳转，同组重复跳转也归零（与侧栏切换「变组才归零」有意不同）
      scrollPageToTop();
    };

    window.addEventListener(SETTINGS_SECTION_NAVIGATE_EVENT, onNavigateSection);
    return () => window.removeEventListener(SETTINGS_SECTION_NAVIGATE_EVENT, onNavigateSection);
  }, []);

  // ⑦ 组件渲染
  return (
    <>
      <SettingsSidebarNav activeSection={activeGroup} onSelectSection={selectGroup} />

      <div
        ref={pageRef}
        data-testid="settings-sections-root"
        data-active-group={activeGroup}
        className="mx-auto flex w-full max-w-[660px] flex-col"
      >
        {activeEntry.render(groupContext)}
      </div>
    </>
  );
}

export { SettingsFeature };
export default SettingsFeature;
