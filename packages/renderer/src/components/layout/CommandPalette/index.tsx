import type { UpdateConfigInput } from '@app/shared/schemas/config';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { App, Input, type InputRef } from 'antd';
import {
  Book,
  Bot,
  CloudDownload,
  CloudUpload,
  Code,
  FolderOpen,
  Languages,
  LayoutGrid,
  PanelLeftClose,
  Plug,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Tags,
  User,
  Wrench,
} from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { PRIMARY_NAV_ROUTES } from '@/components/layout/Sidebar/lib/sidebar';
import { Icon } from '@/components/ui/Icon';
import { Keycap } from '@/components/ui/Keycap';
import {
  SETTINGS_SECTION_NAVIGATE_EVENT,
  SETTINGS_SECTION_STORAGE_KEY,
  type SettingsSectionId,
} from '@/lib/settings-sections';
import { useAppStore } from '@/stores/useAppStore';
import { CommandScopeList } from './components/CommandScopeList';
import { HistoryScopeList } from './components/HistoryScopeList';
import { VocabScopeList } from './components/VocabScopeList';
import { useCommandPaletteData } from './hooks/useCommandPalette';
import {
  buildPrimaryModelOptions,
  buildQueryForScope,
  clampActiveIndex,
  cyclePaletteScope,
  detectCommandPaletteTrigger,
  filterHistoryItems,
  filterPageTranslationItems,
  filterPaletteEntries,
  filterVocabularyItems,
  type HistoryModeFilter,
  type HistorySourceFilter,
  moveActiveIndex,
  PALETTE_HEIGHT,
  PALETTE_SCOPE_ORDER,
  PALETTE_WIDTH,
  type PaletteEntry,
  type PaletteScope,
  parsePaletteQuery,
  VOCAB_FOCUS_EVENT,
  VOCAB_FOCUS_STORAGE_KEY,
} from './lib/palette';
import {
  paletteScopeCountClass,
  paletteScopePrefixClass,
  paletteScopeTabClass,
} from './lib/palette-visual';

// 1. 私有常量
const SCOPE_PREFIX_BADGES: Readonly<Record<PaletteScope, string | null>> = {
  history: null,
  commands: '>',
  vocabulary: '#',
};

// 2. 可抽离的纯逻辑/子渲染函数
function writeSessionStorageSafe(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // 忽略沙盒或隐私模式下的存储异常
  }
}

function getFocusableActiveElement(): HTMLElement | null {
  const el = document.activeElement;
  return el instanceof HTMLElement ? el : null;
}

// 3. 组件本体
/**
 * VSCode 式统一历史检索与命令面板（居中 600×540，ADR-0010 / DESIGN.md §4.1）：
 * - 默认作用域（Ctrl+P）：500 条持久化翻译历史检索、类型/来源筛选、按日分组、清空二次确认与选中回填工作台；
 * - 命令与设置作用域（`>` 或 Ctrl+Shift+P）：导航、快捷动作、行内实时偏好开关（保持开启）、默认角色切换、
 *   主翻译模型切换（具备 translate 能力的已配模型，Issue #69 / ADR-0013）、7 组设置直达；
 * - 生词本作用域（`#`）：检索收藏生词并直达定位；
 * - 支持 Tab / Shift+Tab 循环切换作用域、方向键选择、Enter 执行与 Esc 关闭并归还焦点。
 */
const _CommandPalette = (props: CommandPaletteProps) => {
  useLingui();

  // ① 变量声明、解构
  const { open, onClose } = props;
  const [, navigate] = useLocation();
  const { message } = App.useApp();
  const setPendingReplay = useAppStore((s) => s.setPendingReplay);

  // ② 组件状态
  const [query, setQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<HistoryModeFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<HistorySourceFilter>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [openedAtMs, setOpenedAtMs] = useState(0);

  const inputRef = useRef<InputRef>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pendingInitialScopeRef = useRef<'history' | 'commands' | null>(null);
  const skipFocusRestoreRef = useRef(false);
  const wasOpenRef = useRef(false);
  const currentScopeRef = useRef<PaletteScope>('history');

  // ③ 网络IO / 异步操作
  const {
    historyItems,
    historyTotal,
    historyMaxItems,
    historyLoading,
    pageItems,
    pageTotal,
    pageMaxItems,
    pageLoading,
    vocabItems,
    vocabTotal,
    vocabLoading,
    appConfig,
    personas,
    autoLaunchStatus,
    pendingToggleKey,
    clearingHistory,
    deleteHistoryItem,
    clearHistory,
    openPageSource,
    updateConfig,
    setDefaultPersona,
    setPrimaryModel,
    openUpdaterWindow,
    openLogFolder,
  } = useCommandPaletteData(open);

  // ④ 数据转换 / 派生
  const parsed = parsePaletteQuery(query);
  const scope = parsed.scope;
  const keyword = parsed.keyword;

  const isAutoLaunchSupported = autoLaunchStatus?.isSupported !== false;

  const filteredHistory = filterHistoryItems(historyItems, {
    keyword,
    mode: modeFilter,
    source: sourceFilter,
  });

  const filteredPageItems = filterPageTranslationItems(pageItems, keyword);

  const filteredVocab = filterVocabularyItems(vocabItems, keyword);

  const closeAndNavigate = (path: string) => {
    skipFocusRestoreRef.current = true;
    navigate(path);
    onClose();
  };

  const navigateToSettingsSection = (sectionId: SettingsSectionId) => {
    skipFocusRestoreRef.current = true;
    writeSessionStorageSafe(SETTINGS_SECTION_STORAGE_KEY, sectionId);
    window.dispatchEvent(new CustomEvent(SETTINGS_SECTION_NAVIGATE_EVENT, { detail: sectionId }));
    navigate(PRIMARY_NAV_ROUTES.settings);
    onClose();
  };

  const handleToggleConfig = async (
    toggleKey: string,
    label: string,
    nextEnabled: boolean,
    partial: UpdateConfigInput,
  ) => {
    const updated = await updateConfig(toggleKey, partial);
    if (updated) {
      message.success(nextEnabled ? t`已开启「${label}」` : t`已关闭「${label}」`);
    } else {
      message.error(t`更新「${label}」失败，请稍后重试`);
    }
    inputRef.current?.focus();
  };

  const handleSelectDefaultPersona = async (personaId: string, personaName: string) => {
    const ok = await setDefaultPersona(personaId);
    if (ok) {
      message.success(t`已将默认翻译角色切换为「${personaName}」`);
    } else {
      message.error(t`切换默认翻译角色失败，请稍后重试`);
    }
    inputRef.current?.focus();
  };

  const handleSelectPrimaryModel = async (
    providerId: string,
    providerName: string,
    modelId: string,
  ) => {
    const ok = await setPrimaryModel(providerId, modelId);
    if (ok) {
      message.success(t`已将主翻译模型切换为「${providerName} · ${modelId}」`);
    } else {
      message.error(t`切换主翻译模型失败，请稍后重试`);
    }
    inputRef.current?.focus();
  };

  const commandEntries: PaletteEntry[] = (() => {
    const pageGroup = t`页面导航`;
    const actionGroup = t`快捷动作`;
    const toggleGroup = t`实时偏好开关`;
    const personaGroup = t`全局默认翻译角色`;
    const modelGroup = t`切换主翻译模型`;
    const settingsGroup = t`设置分组`;

    const pages: PaletteEntry[] = [
      {
        key: 'nav-translation',
        label: t`翻译工作台`,
        description: t`切换至翻译输入与结果工作台`,
        group: pageGroup,
        keywords: 'translation translate workbench 翻译',
        shortcut: 'Ctrl+1',
        kind: 'navigation',
        icon: <Icon glyph={Languages} size="sm" className="text-xs" />,
        run: () => closeAndNavigate(PRIMARY_NAV_ROUTES.translation),
      },
      {
        key: 'nav-vocabulary',
        label: t`生词本`,
        description: t`浏览与检索已收藏生词与术语表`,
        group: pageGroup,
        keywords: 'vocabulary words glossary 生词 术语表',
        shortcut: 'Ctrl+2',
        kind: 'navigation',
        icon: <Icon glyph={Book} size="sm" className="text-xs" />,
        run: () => closeAndNavigate(PRIMARY_NAV_ROUTES.vocabulary),
      },
      {
        key: 'nav-settings',
        label: t`设置中心`,
        description: t`管理模型接口、取词圆点与本地备份`,
        group: pageGroup,
        keywords: 'settings preferences config 设置 偏好',
        shortcut: 'Ctrl+3',
        kind: 'navigation',
        icon: <Icon glyph={Settings} size="sm" className="text-xs" />,
        run: () => closeAndNavigate(PRIMARY_NAV_ROUTES.settings),
      },
    ];

    const quickActions: PaletteEntry[] = [
      {
        key: 'action-new-translation',
        label: t`新建翻译`,
        description: t`切回翻译工作台并开始一次全新翻译`,
        group: actionGroup,
        keywords: 'new translation reset 新建翻译 清空',
        shortcut: 'Ctrl+N',
        kind: 'action',
        icon: <Icon glyph={Plus} size="sm" className="text-xs" />,
        run: () => {
          skipFocusRestoreRef.current = true;
          onClose();
          const btn = document.querySelector<HTMLButtonElement>(
            '[data-testid="new-translation-btn"]',
          );
          if (btn) {
            btn.click();
          } else {
            navigate(PRIMARY_NAV_ROUTES.translation);
          }
        },
      },
      {
        key: 'action-toggle-sidebar',
        label: t`折叠或展开左侧边栏`,
        description: t`在 244px 展开态与 56px 图标轨之间切换`,
        group: actionGroup,
        keywords: 'sidebar collapse expand toggle 侧栏 折叠',
        shortcut: 'Ctrl+B',
        kind: 'action',
        icon: <Icon glyph={PanelLeftClose} size="sm" className="text-xs" />,
        run: () => {
          onClose();
          document.querySelector<HTMLButtonElement>('[data-testid="sidebar-toggle"]')?.click();
        },
      },
      {
        key: 'action-check-updates',
        label: t`检查软件更新`,
        description: t`打开软件更新与关于窗口`,
        group: actionGroup,
        keywords: 'update updater version about 更新 版本 关于',
        kind: 'action',
        icon: <Icon glyph={CloudDownload} size="sm" className="text-xs" />,
        run: () => {
          skipFocusRestoreRef.current = true;
          onClose();
          void openUpdaterWindow().then((ok) => {
            if (!ok) message.error(t`打开更新窗口失败`);
          });
        },
      },
      {
        key: 'action-open-logs',
        label: t`打开日志目录`,
        description: t`在文件管理器中定位本地运行日志`,
        group: actionGroup,
        keywords: 'log logs folder diagnostics 日志 诊断',
        kind: 'action',
        icon: <Icon glyph={FolderOpen} size="sm" className="text-xs" />,
        run: () => {
          skipFocusRestoreRef.current = true;
          onClose();
          void openLogFolder().then((ok) => {
            if (!ok) message.error(t`打开日志目录失败`);
          });
        },
      },
    ];

    const dotShowLogoEnabled = Boolean(appConfig?.dotShowLogo);
    const dotInvertedEnabled = Boolean(appConfig?.dotInverted);
    const twoPhaseEnabled = (appConfig?.wordLookupMode ?? 'two-phase') === 'two-phase';
    const minimizeToTrayEnabled = appConfig?.minimizeToTray ?? true;
    const autoCheckUpdateEnabled = appConfig?.autoCheckUpdate ?? true;
    const autoLaunchEnabled = isAutoLaunchSupported && Boolean(appConfig?.autoLaunch);

    const liveToggles: PaletteEntry[] = [
      {
        key: 'toggle-dot-logo',
        label: t`圆点内显示 Logo`,
        description: t`在划词悬浮圆点中心显示精简版燕子微标`,
        group: toggleGroup,
        keywords: 'dot logo swallow capture 圆点 徽标',
        kind: 'toggle',
        checked: dotShowLogoEnabled,
        keepOpen: true,
        icon: <Icon glyph={LayoutGrid} size="sm" className="text-xs" />,
        run: () => {
          void handleToggleConfig('toggle-dot-logo', t`圆点内显示 Logo`, !dotShowLogoEnabled, {
            dotShowLogo: !dotShowLogoEnabled,
          });
        },
      },
      {
        key: 'toggle-dot-inverted',
        label: t`圆点反色模式`,
        description: t`使用暖炭黑高对比圆点样式，适配浅色或亮色网页`,
        group: toggleGroup,
        keywords: 'dot inverted dark contrast 圆点 反色',
        kind: 'toggle',
        checked: dotInvertedEnabled,
        keepOpen: true,
        icon: <Icon glyph={SlidersHorizontal} size="sm" className="text-xs" />,
        run: () => {
          void handleToggleConfig('toggle-dot-inverted', t`圆点反色模式`, !dotInvertedEnabled, {
            dotInverted: !dotInvertedEnabled,
          });
        },
      },
      {
        key: 'toggle-two-phase-lookup',
        label: t`两阶段极速查词`,
        description: twoPhaseEnabled
          ? t`当前：本地词典 0ms 召回 + 语境决策模型`
          : t`当前：纯大模型端到端查词`,
        group: toggleGroup,
        keywords: 'word lookup two-phase dict llm 两阶段 词典 查词',
        kind: 'toggle',
        checked: twoPhaseEnabled,
        keepOpen: true,
        icon: <Icon glyph={Bot} size="sm" className="text-xs" />,
        run: () => {
          const nextMode = twoPhaseEnabled ? 'legacy-llm' : 'two-phase';
          void handleToggleConfig('toggle-two-phase-lookup', t`两阶段极速查词`, !twoPhaseEnabled, {
            wordLookupMode: nextMode,
          });
        },
      },
      {
        key: 'toggle-minimize-tray',
        label: t`关闭后保留在托盘`,
        description: t`点击关闭按钮时隐藏至系统托盘而非退出`,
        group: toggleGroup,
        keywords: 'tray close minimize background 托盘 关闭',
        kind: 'toggle',
        checked: minimizeToTrayEnabled,
        keepOpen: true,
        icon: <Icon glyph={Settings} size="sm" className="text-xs" />,
        run: () => {
          void handleToggleConfig(
            'toggle-minimize-tray',
            t`关闭后保留在托盘`,
            !minimizeToTrayEnabled,
            {
              minimizeToTray: !minimizeToTrayEnabled,
              closeBehaviorConfirmed: true,
            },
          );
        },
      },
      {
        key: 'toggle-auto-update',
        label: t`自动检查更新`,
        description: t`启动后自动在后台检查新版本`,
        group: toggleGroup,
        keywords: 'auto check update updater 自动更新',
        kind: 'toggle',
        checked: autoCheckUpdateEnabled,
        keepOpen: true,
        icon: <Icon glyph={CloudDownload} size="sm" className="text-xs" />,
        run: () => {
          void handleToggleConfig('toggle-auto-update', t`自动检查更新`, !autoCheckUpdateEnabled, {
            autoCheckUpdate: !autoCheckUpdateEnabled,
          });
        },
      },
      {
        key: 'toggle-auto-launch',
        label: t`开机自动启动`,
        description: isAutoLaunchSupported
          ? t`登录系统后自动在后台启动 Snapword`
          : t`当前运行模式不支持开机自启`,
        group: toggleGroup,
        keywords: 'auto launch startup boot 开机 自启',
        kind: 'toggle',
        checked: autoLaunchEnabled,
        disabled: !isAutoLaunchSupported,
        keepOpen: true,
        icon: <Icon glyph={Settings} size="sm" className="text-xs" />,
        run: () => {
          if (!isAutoLaunchSupported) return;
          void handleToggleConfig('toggle-auto-launch', t`开机自动启动`, !autoLaunchEnabled, {
            autoLaunch: !autoLaunchEnabled,
          });
        },
      },
    ];

    const personaEntries: PaletteEntry[] = personas.map((persona) => {
      const isDefault =
        persona.isDefault ||
        (appConfig?.defaultPersonaId ? persona.id === appConfig.defaultPersonaId : false);
      return {
        key: `persona-${persona.id}`,
        label: persona.name,
        description: persona.prompt,
        group: personaGroup,
        keywords: `persona role default 角色 翻译角色 ${persona.name} ${persona.prompt}`,
        kind: 'persona',
        activeDefault: isDefault,
        keepOpen: true,
        icon: <Icon glyph={User} size="sm" className="text-xs" />,
        run: () => {
          void handleSelectDefaultPersona(persona.id, persona.name);
        },
      };
    });

    const modelOptions = buildPrimaryModelOptions(
      appConfig?.providers ?? [],
      appConfig?.primaryModel ?? null,
    );

    // 具备 translate 能力的已配模型 × 服务商展开；空态给出直达设置页的引导文案（Issue #69）
    const modelEntries: PaletteEntry[] =
      modelOptions.length === 0
        ? [
            {
              key: 'model-empty',
              label: t`暂无已配置的翻译模型，前往设置页添加`,
              description: t`在「模型与接口」中添加服务商并勾选模型`,
              group: modelGroup,
              keywords: 'model provider empty settings primary 翻译模型 服务商',
              kind: 'action',
              icon: <Icon glyph={Plug} size="sm" className="text-xs" />,
              run: () => navigateToSettingsSection('models'),
            },
          ]
        : modelOptions.map((option) => ({
            key: option.key,
            label: option.modelId,
            description: option.providerName,
            group: modelGroup,
            keywords: `model provider primary translate 主翻译 模型 ${option.providerName} ${option.modelId}`,
            kind: 'model',
            activeDefault: option.isCurrent,
            keepOpen: true,
            icon: <Icon glyph={Plug} size="sm" className="text-xs" />,
            run: () => {
              void handleSelectPrimaryModel(option.providerId, option.providerName, option.modelId);
            },
          }));

    const settingsSections: PaletteEntry[] = [
      {
        key: 'settings-general',
        label: t`设置 · 通用与语言`,
        description: t`界面语言、关闭窗口行为与开机自启`,
        group: settingsGroup,
        keywords: 'settings general language tray 通用 语言',
        kind: 'settings-section',
        icon: <Icon glyph={Settings} size="sm" className="text-xs" />,
        run: () => navigateToSettingsSection('general'),
      },
      {
        key: 'settings-capture',
        label: t`设置 · 取词与圆点`,
        description: t`圆点外观预览、查词链路与全局热键`,
        group: settingsGroup,
        keywords: 'settings capture dot hotkey 取词 圆点 热键',
        kind: 'settings-section',
        icon: <Icon glyph={LayoutGrid} size="sm" className="text-xs" />,
        run: () => navigateToSettingsSection('capture'),
      },
      {
        key: 'settings-models',
        label: t`设置 · 模型与接口`,
        description: t`主翻译模型、API Key 与语境决策模型`,
        group: settingsGroup,
        keywords: 'settings models api key openai base url 模型 接口',
        kind: 'settings-section',
        icon: <Icon glyph={Plug} size="sm" className="text-xs" />,
        run: () => navigateToSettingsSection('models'),
      },
      {
        key: 'settings-personas',
        label: t`设置 · 翻译角色`,
        description: t`管理自定义翻译角色与默认提示词`,
        group: settingsGroup,
        keywords: 'settings personas roles prompt 翻译角色',
        kind: 'settings-section',
        icon: <Icon glyph={User} size="sm" className="text-xs" />,
        run: () => navigateToSettingsSection('personas'),
      },
      {
        key: 'settings-glossary',
        label: t`设置 · 术语表`,
        description: t`配置保持不译与固定译法术语规则`,
        group: settingsGroup,
        keywords: 'settings glossary terms 术语表 占位符',
        kind: 'settings-section',
        icon: <Icon glyph={Tags} size="sm" className="text-xs" />,
        run: () => navigateToSettingsSection('glossary'),
      },
      {
        key: 'settings-backup',
        label: t`设置 · 备份与迁移`,
        description: t`导出单文件加密快照与智能合并导入`,
        group: settingsGroup,
        keywords: 'settings backup export import migration 备份 迁移',
        kind: 'settings-section',
        icon: <Icon glyph={CloudUpload} size="sm" className="text-xs" />,
        run: () => navigateToSettingsSection('backup'),
      },
      {
        key: 'settings-diagnostics',
        label: t`设置 · 诊断与更新`,
        description: t`环境自检诊断、运行日志与软件更新`,
        group: settingsGroup,
        keywords: 'settings diagnostics logs update 诊断 日志 更新',
        kind: 'settings-section',
        icon: <Icon glyph={Wrench} size="sm" className="text-xs" />,
        run: () => navigateToSettingsSection('diagnostics'),
      },
    ];

    return [
      ...pages,
      ...quickActions,
      ...liveToggles,
      ...personaEntries,
      ...modelEntries,
      ...settingsSections,
    ];
  })();

  const filteredCommands = filterPaletteEntries(commandEntries, keyword);

  const currentListCount =
    scope === 'history'
      ? filteredPageItems.length + filteredHistory.length
      : scope === 'commands'
        ? filteredCommands.length
        : filteredVocab.length;

  const safeActiveIndex = clampActiveIndex(activeIndex, currentListCount);

  const scopeTabs: Array<{
    key: PaletteScope;
    label: string;
    prefix: string | null;
    count?: number;
  }> = [
    {
      key: 'history',
      label: t`翻译历史`,
      prefix: SCOPE_PREFIX_BADGES.history,
      count: historyTotal,
    },
    { key: 'commands', label: t`命令与设置`, prefix: SCOPE_PREFIX_BADGES.commands },
    {
      key: 'vocabulary',
      label: t`生词本`,
      prefix: SCOPE_PREFIX_BADGES.vocabulary,
      count: vocabTotal,
    },
  ];

  const inputPlaceholder =
    scope === 'history'
      ? t`检索翻译历史…（输入 > 切命令，# 查生词）`
      : scope === 'commands'
        ? t`输入命令、偏好开关、翻译角色或设置分组…`
        : t`检索已收藏生词、释义或标签…`;

  const enterHintLabel =
    scope === 'history'
      ? safeActiveIndex >= 0 && safeActiveIndex < filteredPageItems.length
        ? t`打开来源页面`
        : t`回填工作台`
      : scope === 'commands'
        ? t`执行 / 切换`
        : t`定位生词`;

  // ⑤ 逻辑处理函数
  const handleSelectHistory = (item: TranslationHistoryItem) => {
    skipFocusRestoreRef.current = true;
    setPendingReplay(item);
    navigate(PRIMARY_NAV_ROUTES.translation);
    onClose();
  };

  const handleDeleteHistory = (id: string) => {
    void deleteHistoryItem(id).then((ok) => {
      if (!ok) {
        message.error(t`删除历史记录失败`);
      }
    });
  };

  const handleConfirmClearHistory = () => {
    void clearHistory().then((ok) => {
      if (ok) {
        setClearConfirmOpen(false);
        message.success(t`已清空翻译历史`);
      } else {
        message.error(t`清空历史记录失败`);
      }
      inputRef.current?.focus();
    });
  };

  const handleSelectVocab = (record: VocabularyRecordDto) => {
    skipFocusRestoreRef.current = true;
    writeSessionStorageSafe(
      VOCAB_FOCUS_STORAGE_KEY,
      JSON.stringify({ id: record.id, word: record.word }),
    );
    window.dispatchEvent(
      new CustomEvent(VOCAB_FOCUS_EVENT, { detail: { id: record.id, word: record.word } }),
    );
    navigate(PRIMARY_NAV_ROUTES.vocabulary);
    onClose();
  };

  const handleSwitchScope = (targetScope: PaletteScope) => {
    setQuery(buildQueryForScope(targetScope, keyword));
    setActiveIndex(0);
    setClearConfirmOpen(false);
    requestAnimationFrame(() => {
      inputRef.current?.focus({ cursor: 'end' });
    });
  };

  const handleDismiss = () => {
    setClearConfirmOpen(false);
    onClose();
  };

  const handleExecuteActive = () => {
    if (safeActiveIndex < 0) return;

    if (scope === 'history') {
      if (safeActiveIndex < filteredPageItems.length) {
        const pageItem = filteredPageItems[safeActiveIndex];
        if (pageItem) openPageSource(pageItem);
        return;
      }
      const item = filteredHistory[safeActiveIndex - filteredPageItems.length];
      if (item) handleSelectHistory(item);
      return;
    }

    if (scope === 'commands') {
      const entry = filteredCommands[safeActiveIndex];
      if (entry && !entry.disabled) {
        entry.run();
      }
      return;
    }

    const record = filteredVocab[safeActiveIndex];
    if (record) handleSelectVocab(record);
  };

  // ⑥ 组件 Effect
  // 保持 ref 追踪当前作用域，供全局捕获态 Ctrl+Shift+P 判定
  useEffect(() => {
    currentScopeRef.current = scope;
  }, [scope]);

  // 捕获态监听 Ctrl+P / Ctrl+Shift+P：在 App.tsx 切换前记录原焦点并识别隐藏别名 Ctrl+Shift+P
  useEffect(() => {
    const onCaptureKeyDown = (event: KeyboardEvent) => {
      const trigger = detectCommandPaletteTrigger(event);
      if (!trigger) return;

      if (!open) {
        previousFocusRef.current = getFocusableActiveElement();
        pendingInitialScopeRef.current = trigger;
        return;
      }

      // 面板已开启且按下 Ctrl+Shift+P：若不在命令作用域则直接切入 `>` 作用域而不关闭面板
      if (trigger === 'commands' && currentScopeRef.current !== 'commands') {
        event.preventDefault();
        event.stopPropagation();
        setQuery('>');
        setActiveIndex(0);
        setClearConfirmOpen(false);
        requestAnimationFrame(() => {
          inputRef.current?.focus({ cursor: 'end' });
        });
      }
    };

    window.addEventListener('keydown', onCaptureKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onCaptureKeyDown, { capture: true });
  }, [open]);

  // 打开初始化（聚焦输入框、默认历史或 Ctrl+Shift+P 命令作用域）与关闭归还焦点
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      skipFocusRestoreRef.current = false;

      if (!previousFocusRef.current) {
        previousFocusRef.current = getFocusableActiveElement();
      }

      const initialScope = pendingInitialScopeRef.current ?? 'history';
      pendingInitialScopeRef.current = null;

      setQuery(initialScope === 'commands' ? '>' : '');
      setModeFilter('all');
      setSourceFilter('all');
      setActiveIndex(0);
      setClearConfirmOpen(false);
      setOpenedAtMs(Date.now());

      requestAnimationFrame(() => {
        inputRef.current?.focus({ cursor: 'end' });
      });
      return;
    }

    if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      const shouldRestore = !skipFocusRestoreRef.current;
      skipFocusRestoreRef.current = false;
      const target = previousFocusRef.current;
      previousFocusRef.current = null;

      if (shouldRestore && target?.isConnected) {
        requestAnimationFrame(() => {
          target.focus();
        });
      }
    }
  }, [open]);

  // 面板打开时的键盘导航：Tab 切作用域 / ↑↓ 选行 / Enter 执行 / Esc 逐级关闭
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (clearConfirmOpen) {
          setClearConfirmOpen(false);
          inputRef.current?.focus();
          return;
        }
        handleDismiss();
        return;
      }

      if (event.key === 'Tab') {
        event.preventDefault();
        const nextScope = cyclePaletteScope(scope, event.shiftKey ? -1 : 1);
        setQuery(buildQueryForScope(nextScope, keyword));
        setActiveIndex(0);
        setClearConfirmOpen(false);
        requestAnimationFrame(() => {
          inputRef.current?.focus({ cursor: 'end' });
        });
        return;
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveIndex((prev) => moveActiveIndex(prev, 1, currentListCount));
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIndex((prev) => moveActiveIndex(prev, -1, currentListCount));
        return;
      }

      if (event.key === 'Enter' && !clearConfirmOpen) {
        const activeEl = document.activeElement;
        if (activeEl instanceof HTMLButtonElement) return;
        event.preventDefault();
        handleExecuteActive();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // 键盘移动激活项时同步滚入可视区
  useEffect(() => {
    if (!open || safeActiveIndex < 0) return;
    const optionEl = document.getElementById(`palette-option-${safeActiveIndex}`);
    optionEl?.scrollIntoView({ block: 'nearest' });
  }, [open, safeActiveIndex, scope]);

  // ⑦ 组件渲染
  if (!open) return null;

  return (
    <div
      data-testid="command-palette-overlay"
      className="no-drag fixed inset-0 z-[120] flex items-center justify-center p-4"
    >
      {/* 模态遮罩：rgba(20,20,19,0.36) + 4px 轻柔模糊（DESIGN.md §2） */}
      <button
        type="button"
        tabIndex={-1}
        aria-label={t`关闭命令面板`}
        data-testid="command-palette-backdrop"
        onClick={handleDismiss}
        className="no-drag absolute inset-0 bg-mask backdrop-blur-[4px] cursor-default"
      />

      {/* 居中 600×540 纸感命令面板主体 */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t`统一历史检索与命令面板`}
        data-testid="command-palette-dialog"
        data-scope={scope}
        style={{
          width: PALETTE_WIDTH,
          height: PALETTE_HEIGHT,
        }}
        className="no-drag relative flex max-w-[calc(100vw-32px)] max-h-[calc(100vh-32px)] flex-col overflow-hidden rounded-window border border-border bg-canvas shadow-modal"
      >
        {/* 顶部检索框：纯白纸面顶条 + 右侧可点击 Esc 键帽（原型 .cmd-input-row / .cmd-esc-btn） */}
        <div className="no-drag shrink-0 flex items-center gap-2.5 border-b border-split bg-paper px-4 py-3">
          <Input
            ref={inputRef}
            allowClear
            variant="borderless"
            data-testid="command-palette-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-listbox"
            aria-autocomplete="list"
            aria-activedescendant={
              safeActiveIndex >= 0 ? `palette-option-${safeActiveIndex}` : undefined
            }
            aria-label={t`检索翻译历史、生词或命令`}
            prefix={
              scope === 'commands' ? (
                <Icon glyph={Code} size="sm" className="text-primary-text mr-1.5" />
              ) : scope === 'vocabulary' ? (
                <Icon glyph={Book} size="sm" className="text-warning-icon mr-1.5" />
              ) : (
                <Icon glyph={Search} size="sm" className="text-foreground-muted mr-1.5" />
              )
            }
            placeholder={inputPlaceholder}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
              if (clearConfirmOpen) setClearConfirmOpen(false);
            }}
            className="no-drag flex-1 px-1 py-1 text-sm text-foreground"
          />

          <button
            type="button"
            data-testid="palette-esc-btn"
            onClick={handleDismiss}
            className="no-drag inline-flex shrink-0 items-center rounded-control border border-border bg-background-sunken px-2 py-1 font-mono text-xs font-medium text-foreground-secondary transition-[background-color,color] duration-150 hover:bg-background-hover hover:text-foreground cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            Esc
          </button>
        </div>

        {/* 三作用域切换栏（历史 / > 命令与设置 / # 生词本）：全圆角胶囊，激活带轻投影 */}
        <div
          role="tablist"
          aria-label={t`命令面板作用域`}
          className="no-drag shrink-0 flex items-center justify-between gap-2 border-b border-split bg-shell px-3.5 py-2"
        >
          <div className="flex items-center gap-1">
            {scopeTabs.map((tab) => {
              const isSelected = tab.key === scope;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-testid={`palette-scope-${tab.key}`}
                  data-active={isSelected ? 'true' : 'false'}
                  onClick={() => handleSwitchScope(tab.key)}
                  className={paletteScopeTabClass(isSelected)}
                >
                  {tab.prefix && (
                    <span className={paletteScopePrefixClass(isSelected)}>{tab.prefix}</span>
                  )}
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && tab.count > 0 && (
                    <span className={paletteScopeCountClass(isSelected)}>{tab.count}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* 作用域内容主体 */}
        {scope === 'history' ? (
          <HistoryScopeList
            items={filteredHistory}
            total={historyTotal}
            maxItems={historyMaxItems}
            loading={historyLoading}
            nowMs={openedAtMs}
            modeFilter={modeFilter}
            sourceFilter={sourceFilter}
            activeIndex={safeActiveIndex}
            clearConfirmOpen={clearConfirmOpen}
            clearing={clearingHistory}
            onModeFilterChange={(next) => {
              setModeFilter(next);
              setActiveIndex(0);
              inputRef.current?.focus();
            }}
            onSourceFilterChange={(next) => {
              setSourceFilter(next);
              setActiveIndex(0);
              inputRef.current?.focus();
            }}
            onRequestClear={() => setClearConfirmOpen(true)}
            onCancelClear={() => {
              setClearConfirmOpen(false);
              inputRef.current?.focus();
            }}
            onConfirmClear={handleConfirmClearHistory}
            onSelectItem={handleSelectHistory}
            onDeleteItem={handleDeleteHistory}
            onHoverIndex={setActiveIndex}
            pageItems={filteredPageItems}
            pageTotal={pageTotal}
            pageMaxItems={pageMaxItems}
            pageLoading={pageLoading}
            onOpenPageItem={openPageSource}
          />
        ) : scope === 'commands' ? (
          <CommandScopeList
            entries={filteredCommands}
            activeIndex={safeActiveIndex}
            pendingToggleKey={pendingToggleKey}
            onHoverIndex={setActiveIndex}
            onExecuteEntry={(entry) => entry.run()}
          />
        ) : (
          <VocabScopeList
            items={filteredVocab}
            total={vocabTotal}
            loading={vocabLoading}
            activeIndex={safeActiveIndex}
            onHoverIndex={setActiveIndex}
            onSelectWord={handleSelectVocab}
          />
        )}

        {/* 底部 6 组动态键帽提示栏（随作用域联动，原型 .cmd-footer） */}
        <footer
          data-testid="command-palette-footer"
          className="no-drag shrink-0 flex items-center justify-between gap-3 border-t border-split bg-background-sunken px-4 py-2 text-xs text-foreground-secondary select-none"
        >
          <div className="flex min-w-0 items-center gap-3 overflow-hidden">
            <span className="inline-flex shrink-0 items-center gap-1">
              <Keycap variant="weak">&gt;</Keycap>
              <span>{t`命令`}</span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1">
              <Keycap variant="weak">#</Keycap>
              <span>{t`生词本`}</span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1">
              <Keycap variant="weak">↑↓</Keycap>
              <span>{t`选择`}</span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1">
              <Keycap variant="weak">↵</Keycap>
              <span data-testid="palette-enter-hint">{enterHintLabel}</span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1">
              <Keycap variant="weak">Tab</Keycap>
              <span>{t`切换作用域`}</span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1">
              <Keycap variant="weak">Esc</Keycap>
              <span>{t`关闭`}</span>
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2 text-foreground-muted">
            {PALETTE_SCOPE_ORDER.filter((s) => s !== scope && SCOPE_PREFIX_BADGES[s]).map(
              (otherScope) => (
                <button
                  key={otherScope}
                  type="button"
                  onClick={() => handleSwitchScope(otherScope)}
                  className="no-drag inline-flex items-center gap-1 rounded-chip px-1 py-0.5 text-xs text-foreground-muted transition-[background-color,color] duration-150 hover:bg-background-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring cursor-pointer"
                >
                  <span className="font-mono text-xs">{SCOPE_PREFIX_BADGES[otherScope]}</span>
                  <span>{otherScope === 'commands' ? t`命令` : t`生词`}</span>
                </button>
              ),
            )}
          </div>
        </footer>
      </div>
    </div>
  );
};

// 4. Props 类型定义
export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

// 5. 导出与 Memo
export const CommandPalette = memo(_CommandPalette);
