import { SettingOutlined, WarningOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AppConfig, UpdateConfigInput } from '@shared/schemas/config';
import type { AutoLaunchStatus } from '@shared/types/system';
import { Button, Popconfirm, Select, Skeleton, Switch, Tooltip } from 'antd';
import { memo } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';

// 1. 私有常量
const ROW_CLASS =
  'flex flex-wrap items-center justify-between gap-3 bg-background-sunken p-3 rounded-control';
const POPUP_CLASS_NAMES = { root: 'no-drag' } as const;
const SELECT_POPUP_CLASS_NAMES = { popup: { root: 'no-drag' } } as const;

// 2. 可抽离的纯逻辑/子渲染函数
function resolveAutoLaunchHint(
  isAutoLaunchSupported: boolean,
  unsupportedReason?: AutoLaunchStatus['unsupportedReason'],
): string {
  if (isAutoLaunchSupported) {
    return t`登录 Windows 桌面后静默启动至托盘，保持全局划词可用`;
  }
  switch (unsupportedReason) {
    case 'source-run':
      return t`开发或预览模式不管理系统开机自启`;
    case 'unpacked-copy':
      return t`仅安装版支持开机自启，当前为免安装便携副本`;
    case 'platform':
      return t`当前平台不支持开机自启`;
    default:
      return t`当前平台不支持开机自启`;
  }
}

// 3. 组件本体
const _GeneralSettingsCard = (props: GeneralSettingsCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const { appConfig, autoLaunchStatus, isLoading, onUpdate, onReset } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const showSkeleton = isLoading && appConfig === null;
  const isAutoLaunchSupported = autoLaunchStatus?.isSupported !== false;
  const autoLaunchHint = resolveAutoLaunchHint(
    isAutoLaunchSupported,
    autoLaunchStatus?.unsupportedReason,
  );
  const languageOptions = [
    { label: t`跟随系统 (System)`, value: 'system' },
    { label: '简体中文 (zh-CN)', value: 'zh-CN' },
    { label: 'English (en-US)', value: 'en-US' },
  ];

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <section
      id="settings-section-general"
      data-settings-section="general"
      aria-labelledby="settings-heading-general"
      className="scroll-mt-4"
    >
      <AppCard
        title={
          <div id="settings-heading-general">
            <CardTitle
              icon={<SettingOutlined />}
              title={t`通用与语言`}
              subtitle={t`配置界面显示语言、系统托盘常驻与开机自启（v1.0 采用浅色单主题）`}
            />
          </div>
        }
      >
        {showSkeleton ? (
          <Skeleton paragraph={{ rows: 3 }} />
        ) : appConfig ? (
          <div className="flex flex-col gap-3 text-xs">
            {/* 界面语言（v1.0 浅色单主题，不设主题切换入口） */}
            <div className={ROW_CLASS}>
              <label htmlFor="lang-select" className="flex-1 min-w-44 pr-3 select-none">
                <span className="block text-13 font-semibold text-foreground">{t`界面语言`}</span>
                <span className="mt-0.5 block max-w-prose text-xs text-foreground-secondary">
                  {t`切换主窗口与翻译卡片的界面语言，保存后即时生效`}
                </span>
              </label>
              <Select
                id="lang-select"
                size="small"
                className="w-48 shrink-0"
                classNames={SELECT_POPUP_CLASS_NAMES}
                value={appConfig.language}
                options={languageOptions}
                onChange={(value) => onUpdate({ language: value as AppConfig['language'] })}
              />
            </div>

            {/* 关闭主窗口行为 */}
            <div className={ROW_CLASS}>
              <label
                htmlFor="tray-switch"
                className="flex-1 min-w-44 cursor-pointer pr-3 select-none"
              >
                <span className="block text-13 font-semibold text-foreground">
                  {t`关闭后保留在系统托盘`}
                </span>
                <span className="mt-0.5 block max-w-prose text-xs text-foreground-secondary">
                  {t`点击关闭按钮时最小化至右下角托盘图标，点击托盘可重新打开`}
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

            {/* 开机自启 */}
            <div className={ROW_CLASS}>
              <label
                htmlFor="open-at-login-switch"
                className={`flex-1 min-w-44 pr-3 select-none ${isAutoLaunchSupported ? 'cursor-pointer' : 'cursor-not-allowed'}`}
              >
                <span className="flex items-center gap-1.5 text-13 font-semibold text-foreground">
                  <span>{t`开机自动启动`}</span>
                  {isAutoLaunchSupported &&
                  appConfig.autoLaunch &&
                  autoLaunchStatus?.isBlockedBySystem ? (
                    <Tooltip
                      classNames={POPUP_CLASS_NAMES}
                      title={t`系统启动项已被禁用，请在任务管理器「启动应用」中重新启用`}
                    >
                      <WarningOutlined className="text-warning cursor-help" />
                    </Tooltip>
                  ) : null}
                </span>
                <span className="mt-0.5 block max-w-prose text-xs text-foreground-secondary">
                  {autoLaunchHint}
                </span>
              </label>
              <Switch
                id="open-at-login-switch"
                checked={isAutoLaunchSupported && appConfig.autoLaunch}
                disabled={!isAutoLaunchSupported}
                onChange={(checked) => onUpdate({ autoLaunch: checked })}
              />
            </div>

            {/* 恢复默认值（二次确认） */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-split px-3 py-2.5">
              <div className="flex-1 min-w-44">
                <span className="block text-13 font-semibold text-foreground">
                  {t`恢复默认偏好设置`}
                </span>
                <span className="mt-0.5 block max-w-prose text-xs text-foreground-secondary">
                  {t`重置语言、圆点、热键与模型接口配置（会清除已存 API Key），保留生词本、术语表与翻译角色`}
                </span>
              </div>
              <Popconfirm
                classNames={POPUP_CLASS_NAMES}
                title={t`确认恢复默认偏好设置？`}
                description={t`将重置常规偏好、圆点样式、热键与模型接口配置并清除本地 API Key，生词本与术语表会保留。`}
                okText={t`确认恢复`}
                cancelText={t`取消`}
                okButtonProps={{ size: 'small', danger: true }}
                cancelButtonProps={{ size: 'small' }}
                onConfirm={onReset}
              >
                <Button size="small" loading={isLoading}>
                  {t`恢复默认值`}
                </Button>
              </Popconfirm>
            </div>
          </div>
        ) : (
          <div className="p-4 text-xs text-foreground-secondary">{t`正在读取偏好设置...`}</div>
        )}
      </AppCard>
    </section>
  );
};

// 4. Props 类型定义
export interface GeneralSettingsCardProps {
  appConfig: AppConfig | null;
  autoLaunchStatus?: AutoLaunchStatus | null;
  isLoading: boolean;
  onUpdate: (partial: UpdateConfigInput) => void;
  onReset: () => void;
}

// 5. 导出与 Memo
export const GeneralSettingsCard = memo(_GeneralSettingsCard);
