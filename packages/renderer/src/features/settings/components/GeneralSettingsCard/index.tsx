import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AppConfig, UpdateConfigInput } from '@shared/schemas/config';
import type { AutoLaunchStatus } from '@shared/types/system';
import { Button, Popconfirm, Select, Skeleton, Switch, Tooltip } from 'antd';
import { TriangleAlert } from 'lucide-react';
import { memo } from 'react';
import { HairlineRow } from '@/components/ui/HairlineRow';
import { Icon } from '@/components/ui/Icon';
import { PaperCard } from '@/components/ui/PaperCard';
import {
  SETTINGS_POPUP_CLASS_NAMES,
  SETTINGS_ROW_DESC_CLASS,
  SETTINGS_ROW_LABEL_STATIC_CLASS,
  SETTINGS_ROW_TITLE_CLASS,
  SETTINGS_SELECT_POPUP_CLASS_NAMES,
} from '../../lib/surface-style';

// 1. 私有常量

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
  // ① 变量声明、解构
  const { appConfig, error, autoLaunchStatus, isLoading, onUpdate, onReset } = props;
  useLingui();

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const showSkeleton = appConfig === null && !error;
  const isAutoLaunchSupported = autoLaunchStatus?.isSupported !== false;
  const autoLaunchHint = resolveAutoLaunchHint(
    isAutoLaunchSupported,
    autoLaunchStatus?.unsupportedReason,
  );
  const languageOptions = [
    { label: t`跟随系统`, value: 'system' },
    { label: t`简体中文`, value: 'zh-CN' },
    { label: 'English', value: 'en-US' },
  ];

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  if (showSkeleton) {
    return (
      <PaperCard>
        <Skeleton paragraph={{ rows: 3 }} />
      </PaperCard>
    );
  }

  if (!appConfig) {
    return (
      <PaperCard>
        <p className="text-13 text-foreground-secondary">{t`读取偏好设置失败，请稍后重试`}</p>
      </PaperCard>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <PaperCard flush>
        {/* 界面语言：浅色单主题，不设主题切换入口 */}
        <HairlineRow first>
          <label
            htmlFor="lang-select"
            className={`${SETTINGS_ROW_LABEL_STATIC_CLASS} cursor-pointer`}
          >
            <span className={SETTINGS_ROW_TITLE_CLASS}>{t`界面语言`}</span>
            <span className={SETTINGS_ROW_DESC_CLASS}>
              {t`主窗口、翻译卡片与设置页同步切换，选好即时生效`}
            </span>
          </label>
          <Select
            id="lang-select"
            className="w-48 shrink-0"
            classNames={SETTINGS_SELECT_POPUP_CLASS_NAMES}
            value={appConfig.language}
            options={languageOptions}
            onChange={(value) => onUpdate({ language: value as AppConfig['language'] })}
          />
        </HairlineRow>

        {/* 关闭主窗口行为 */}
        <HairlineRow>
          <label
            htmlFor="tray-switch"
            className={`${SETTINGS_ROW_LABEL_STATIC_CLASS} cursor-pointer`}
          >
            <span className={SETTINGS_ROW_TITLE_CLASS}>{t`关闭后保留在系统托盘`}</span>
            <span className={SETTINGS_ROW_DESC_CLASS}>
              {t`点关闭按钮时收进右下角托盘，点托盘图标可重新打开`}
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
        </HairlineRow>

        {/* 开机自启 */}
        <HairlineRow>
          <label
            htmlFor="open-at-login-switch"
            className={`${SETTINGS_ROW_LABEL_STATIC_CLASS} ${isAutoLaunchSupported ? 'cursor-pointer' : 'cursor-not-allowed'}`}
          >
            <span className={`${SETTINGS_ROW_TITLE_CLASS} flex items-center gap-1.5`}>
              <span>{t`开机自动启动`}</span>
              {isAutoLaunchSupported &&
              appConfig.autoLaunch &&
              autoLaunchStatus?.isBlockedBySystem ? (
                <Tooltip
                  classNames={SETTINGS_POPUP_CLASS_NAMES}
                  title={t`系统启动项已被禁用，请在任务管理器「启动应用」中重新启用`}
                >
                  <Icon glyph={TriangleAlert} size="sm" className="text-warning cursor-help" />
                </Tooltip>
              ) : null}
            </span>
            <span className={SETTINGS_ROW_DESC_CLASS}>{autoLaunchHint}</span>
          </label>
          <Switch
            id="open-at-login-switch"
            checked={isAutoLaunchSupported && appConfig.autoLaunch}
            disabled={!isAutoLaunchSupported}
            onChange={(checked) => onUpdate({ autoLaunch: checked })}
          />
        </HairlineRow>
      </PaperCard>

      {/* 恢复默认值（二次确认） */}
      <PaperCard flush>
        <HairlineRow first>
          <div className={SETTINGS_ROW_LABEL_STATIC_CLASS}>
            <span className={SETTINGS_ROW_TITLE_CLASS}>{t`恢复默认偏好设置`}</span>
            <span className={SETTINGS_ROW_DESC_CLASS}>
              {t`重置语言、圆点、热键与模型接口配置（会清除已存 API Key），生词本、术语表与翻译角色保留`}
            </span>
          </div>
          <Popconfirm
            classNames={SETTINGS_POPUP_CLASS_NAMES}
            title={t`确认恢复默认偏好设置？`}
            description={t`将重置常规偏好、圆点样式、热键与模型接口配置并清除本地 API Key，生词本与术语表会保留。`}
            okText={t`确认恢复`}
            cancelText={t`取消`}
            okButtonProps={{ danger: true }}
            onConfirm={onReset}
          >
            <Button loading={isLoading}>{t`恢复默认值`}</Button>
          </Popconfirm>
        </HairlineRow>
      </PaperCard>
    </div>
  );
};

// 4. Props 类型定义
export interface GeneralSettingsCardProps {
  appConfig: AppConfig | null;
  error?: Error | undefined;
  autoLaunchStatus?: AutoLaunchStatus | null;
  isLoading: boolean;
  onUpdate: (partial: UpdateConfigInput) => void;
  onReset: () => void;
}

// 5. 导出与 Memo
export const GeneralSettingsCard = memo(_GeneralSettingsCard);
