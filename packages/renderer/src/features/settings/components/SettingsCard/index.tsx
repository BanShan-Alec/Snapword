import {
  AppstoreOutlined,
  CloudDownloadOutlined,
  FireOutlined,
  InfoCircleOutlined,
  SettingOutlined,
  SkinOutlined,
  WarningOutlined,
  WindowsOutlined,
} from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AppConfig, UpdateConfigInput } from '@shared/schemas/config';
import type { AutoLaunchStatus } from '@shared/types/system';
import { App, Button, Input, Select, Skeleton, Switch, Tooltip } from 'antd';
import { type KeyboardEvent, memo, useState } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';
import { callIpc } from '@/lib/ipc';

// 私有常量
const TOGGLE_ROW_CLASS =
  'settings-toggle-row flex flex-wrap items-center justify-between gap-y-2 bg-background-sunken p-3 rounded-control';
const FIELD_BOX_CLASS = 'flex flex-col gap-1.5 bg-background-sunken p-3 rounded-control';

// 可抽离的逻辑处理函数/组件

const HotkeyWhitelistGroup = (props: {
  appConfig: AppConfig | null;
  onUpdate: (partial: UpdateConfigInput) => void;
}) => {
  useLingui();
  const { appConfig, onUpdate } = props;
  const [hotkey, setHotkey] = useState(appConfig?.hotkey ?? 'Alt+W');
  const [recording, setRecording] = useState(false);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const key = e.key;
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) {
      setRecording(true);
      return;
    }
    const mods: string[] = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Super');
    if (mods.length === 0) return;
    const special: Record<string, string> = {
      ' ': 'Space',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      Enter: 'Enter',
      Escape: 'Escape',
      Tab: 'Tab',
    };
    const k = special[key] ?? (key.length === 1 ? key.toUpperCase() : key);
    setHotkey([...mods, k].join('+'));
    setRecording(false);
  };

  return (
    <AppCard title={<CardTitle icon={<FireOutlined />} title={t`热键与白名单`} />}>
      <div className="flex flex-col gap-3 text-xs">
        <div className={FIELD_BOX_CLASS}>
          <label htmlFor="hotkey-input" className="text-foreground-secondary font-semibold">
            {t`全局划词热键`}
          </label>
          <Input
            id="hotkey-input"
            size="small"
            readOnly
            value={recording ? t`请按下新的快捷键…` : hotkey}
            onKeyDown={handleKeyDown}
            onFocus={() => setRecording(true)}
            onBlur={() => setRecording(false)}
            placeholder={t`点击后按下组合键`}
          />
          <span className="max-w-prose text-foreground-muted">
            {t`点击输入框后按下新的组合键（需含 Ctrl/Alt/Shift 之一），保存后即时生效`}
          </span>
        </div>
        <div className="flex items-start gap-2 max-w-prose rounded-control border border-dashed border-border/60 p-2.5 text-foreground-secondary">
          <InfoCircleOutlined className="mt-0.5 shrink-0 text-foreground-muted" />
          <span>{t`白名单过滤已暂时解除（当前所有程序均可划词）；可配置白名单待后续版本恢复。`}</span>
        </div>
        <div className="flex justify-end">
          <Button size="small" type="primary" onClick={() => onUpdate({ hotkey: hotkey.trim() })}>
            {t`保存热键`}
          </Button>
        </div>
      </div>
    </AppCard>
  );
};

const _SettingsCard = (props: SettingsCardProps) => {
  useLingui();
  const { message } = App.useApp();
  // 变量声明、解构
  const { appConfig, autoLaunchStatus, onUpdate, onReset, isLoading } = props;

  // 组件状态

  // 网络IO

  // 数据转换
  const showSkeleton = isLoading && appConfig === null;
  // 乐观判定：状态未到达前按支持渲染，到达后若明确不支持再禁用并切换文案
  const isAutoLaunchSupported = autoLaunchStatus?.isSupported !== false;
  const autoLaunchHint = (() => {
    if (isAutoLaunchSupported) return t`开机后自动在后台启动运行`;
    // 与 AutoLaunchUnsupportedReason 一一对应，新增原因时 TypeScript 会在此暴露未覆盖分支
    switch (autoLaunchStatus?.unsupportedReason) {
      case 'source-run':
        // 从源码运行没有稳定的安装位置，注册项无法与后续构建对齐
        return t`开发或预览模式不管理系统开机自启`;
      case 'unpacked-copy':
        // 免安装副本与安装版共用同一启动项，写入会互相覆盖，因此只开放给安装版
        return t`仅安装版支持开机自启，当前为免安装副本`;
      case 'platform':
        return t`当前平台不支持开机自启`;
      default:
        // 状态未到达或原因未知时，保守地归到平台不支持
        return t`当前平台不支持开机自启`;
    }
  })();
  const themeOptions = [
    { label: t`跟随系统 (System)`, value: 'system' },
    { label: t`浅色模式 (Light)`, value: 'light' },
    { label: t`深色模式 (Dark)`, value: 'dark' },
  ];
  const languageOptions = [
    { label: t`跟随系统 (System)`, value: 'system' },
    { label: '简体中文 (zh-CN)', value: 'zh-CN' },
    { label: 'English (en-US)', value: 'en-US' },
  ];
  const wordLookupModeOptions = [
    { label: t`两阶段极速查词（本地词典 + 语境决策）`, value: 'two-phase' },
    { label: t`传统纯大模型查词（word-v1）`, value: 'legacy-llm' },
  ];

  // 逻辑处理函数

  // 组件Effect

  // 组件渲染
  return (
    <div className="flex flex-col gap-4">
      {/* 页头：标题 + 恢复默认值 */}
      <div className="flex items-center justify-between gap-3">
        <CardTitle
          icon={<SettingOutlined />}
          title={t`应用偏好设置`}
          subtitle={t`类型安全主进程本地持久化存储与动态生效`}
        />
        <Button size="small" loading={isLoading} onClick={onReset}>
          {t`恢复默认值`}
        </Button>
      </div>

      {showSkeleton ? (
        <AppCard>
          <Skeleton active paragraph={{ rows: 3 }} />
        </AppCard>
      ) : appConfig ? (
        <>
          {/* 分组 1：外观与语言 */}
          <AppCard title={<CardTitle icon={<SkinOutlined />} title={t`外观与语言`} />}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className={FIELD_BOX_CLASS}>
                <label htmlFor="theme-select" className="text-foreground-secondary font-semibold">
                  {t`外观主题 (Theme)`}
                </label>
                <Select
                  id="theme-select"
                  size="small"
                  value={appConfig.theme}
                  options={themeOptions}
                  onChange={(value) => onUpdate({ theme: value as AppConfig['theme'] })}
                />
              </div>
              <div className={FIELD_BOX_CLASS}>
                <label htmlFor="lang-select" className="text-foreground-secondary font-semibold">
                  {t`界面语言 (Language)`}
                </label>
                <Select
                  id="lang-select"
                  size="small"
                  value={appConfig.language}
                  options={languageOptions}
                  onChange={(value) => onUpdate({ language: value as AppConfig['language'] })}
                />
              </div>
            </div>
          </AppCard>

          {/* 分组 2：取词与圆点外观 */}
          <AppCard
            title={<CardTitle icon={<AppstoreOutlined />} title={t`取词与圆点外观`} />}
            extra={
              <div className="flex flex-col items-center gap-1" aria-hidden="true">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-background-container border border-dashed border-border">
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${
                      appConfig.dotInverted
                        ? 'bg-background-container border-primary'
                        : 'bg-primary border-on-primary'
                    }`}
                  >
                    {appConfig.dotShowLogo && (
                      <span
                        className={`block h-1.5 w-1.5 rounded-full ${
                          appConfig.dotInverted ? 'bg-primary' : 'bg-on-primary'
                        }`}
                      />
                    )}
                  </span>
                </div>
                <span className="text-xs text-foreground-muted">{t`实时预览`}</span>
              </div>
            }
          >
            <div className="flex flex-col gap-2.5 text-xs">
              <div className={TOGGLE_ROW_CLASS}>
                <label htmlFor="dot-logo-switch" className="cursor-pointer select-none flex-1 pr-3">
                  <span className="text-foreground font-semibold block">{t`圆点内显示 Logo`}</span>
                  <span className="max-w-prose text-xs text-foreground-secondary block mt-0.5">
                    {t`在圆点中心叠放极简微标，更易辨认`}
                  </span>
                </label>
                <Switch
                  id="dot-logo-switch"
                  checked={appConfig.dotShowLogo}
                  onChange={(checked) => onUpdate({ dotShowLogo: checked })}
                />
              </div>
              <div className={TOGGLE_ROW_CLASS}>
                <label
                  htmlFor="dot-invert-switch"
                  className="cursor-pointer select-none flex-1 pr-3"
                >
                  <span className="text-foreground font-semibold block">{t`圆点反色模式`}</span>
                  <span className="max-w-prose text-xs text-foreground-secondary block mt-0.5">
                    {t`高对比容器底与品牌色描边，适合接近品牌色的背景`}
                  </span>
                </label>
                <Switch
                  id="dot-invert-switch"
                  checked={appConfig.dotInverted}
                  onChange={(checked) => onUpdate({ dotInverted: checked })}
                />
              </div>

              {/* 单词查词链路 */}
              <div className={FIELD_BOX_CLASS}>
                <label
                  htmlFor="word-lookup-mode-select"
                  className="text-foreground-secondary font-semibold"
                >
                  {t`单词查词链路 (Word Lookup)`}
                </label>
                <Select
                  id="word-lookup-mode-select"
                  size="small"
                  value={appConfig.wordLookupMode}
                  options={wordLookupModeOptions}
                  onChange={(value) =>
                    onUpdate({ wordLookupMode: value as AppConfig['wordLookupMode'] })
                  }
                />
                <span className="max-w-prose text-xs text-foreground-secondary">
                  {appConfig.wordLookupMode === 'two-phase'
                    ? t`本地词典 0ms 秒开音标与释义，决策模型异步补全语境义（未收录词自动回退至大模型）`
                    : t`沿用原有纯大模型端到端链路（word-v1），完整生成音标、语境义与英文例句`}
                </span>
              </div>
            </div>
          </AppCard>

          {/* 分组：热键与白名单 */}
          <HotkeyWhitelistGroup key={appConfig.hotkey} appConfig={appConfig} onUpdate={onUpdate} />

          {/* 分组 3：托盘与窗口 */}
          <AppCard title={<CardTitle icon={<WindowsOutlined />} title={t`托盘与窗口`} />}>
            <div className="flex flex-col gap-2.5 text-xs">
              <div className={TOGGLE_ROW_CLASS}>
                <label htmlFor="tray-switch" className="cursor-pointer select-none flex-1 pr-3">
                  <span className="text-foreground font-semibold block">{t`关闭后保留在托盘`}</span>
                  <span className="max-w-prose text-xs text-foreground-secondary block mt-0.5">
                    {t`点击托盘图标可重新打开`}
                  </span>
                </label>
                <Switch
                  id="tray-switch"
                  checked={appConfig.minimizeToTray}
                  onChange={(checked) =>
                    onUpdate({
                      minimizeToTray: checked,
                      closeBehaviorConfirmed: true,
                    })
                  }
                />
              </div>

              <div className={TOGGLE_ROW_CLASS}>
                <label
                  htmlFor="open-at-login-switch"
                  className={`select-none flex-1 pr-3 ${isAutoLaunchSupported ? 'cursor-pointer' : 'cursor-not-allowed'}`}
                >
                  <span className="text-foreground font-semibold flex items-center gap-1.5">
                    <span>{t`开机自动启动`}</span>
                    {isAutoLaunchSupported &&
                    appConfig.autoLaunch &&
                    autoLaunchStatus?.isBlockedBySystem ? (
                      <Tooltip title={t`系统启动项已被禁用，开机自启可能无法生效`}>
                        <WarningOutlined className="text-warning cursor-help" />
                      </Tooltip>
                    ) : null}
                  </span>
                  <span className="max-w-prose text-xs text-foreground-secondary block mt-0.5">
                    {autoLaunchHint}
                  </span>
                </label>
                <Switch
                  id="open-at-login-switch"
                  // 不支持的平台上归一为未选中：残留的配置值既不可操作也不应显示为「已开启」
                  checked={isAutoLaunchSupported && appConfig.autoLaunch}
                  disabled={!isAutoLaunchSupported}
                  onChange={(checked) => onUpdate({ autoLaunch: checked })}
                />
              </div>
            </div>
          </AppCard>

          {/* 分组 4：软件更新 */}
          <AppCard title={<CardTitle icon={<CloudDownloadOutlined />} title={t`软件更新`} />}>
            <div className="text-xs">
              <div className={TOGGLE_ROW_CLASS}>
                <div className="flex-1 pr-3">
                  <span className="text-foreground font-semibold block">{t`软件更新 (Updater)`}</span>
                  <span className="max-w-prose text-xs text-foreground-secondary block mt-0.5">
                    {t`检查最新版本与下载安装`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="small"
                    onClick={() => {
                      // 检查动作内聚在 updater 窗口（开窗即查），此处只负责唤起窗口
                      void callIpc('updater.openWindow').catch(() => {
                        message.error(t`打开更新窗口失败`);
                      });
                    }}
                  >
                    {t`检查更新`}
                  </Button>
                </div>
              </div>
            </div>
          </AppCard>
        </>
      ) : (
        <AppCard>
          <div className="flex items-center justify-center p-6 text-foreground-secondary text-xs">
            {t`正在读取偏好设置...`}
          </div>
        </AppCard>
      )}
    </div>
  );
};

// props 类型定义
export interface SettingsCardProps {
  appConfig: AppConfig | null;
  autoLaunchStatus?: AutoLaunchStatus | null;
  onUpdate: (partial: UpdateConfigInput) => void;
  onReset: () => void;
  isLoading: boolean;
}

export const SettingsCard = memo(_SettingsCard);
