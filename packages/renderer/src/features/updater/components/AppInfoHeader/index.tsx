import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type React from 'react';
import { memo } from 'react';
import appIcon from '@/assets/logo.svg?url';
import { StatusTag } from '@/components/ui/StatusTag';
import { resolveAppInfo } from '@/lib/app-info';
import { appTagline } from '@/lib/brand';

// 私有常量
/**
 * 单行外链条目键（顺序即展示顺序，URL 统一由 window.__APP_ENV__.appInfo 快照派生）
 * 注意：文案在组件渲染期取词（见 resourceLinkLabel）——t 宏在模块顶层求值会先于
 * i18n.activate 执行，直接拖垮整个 updater 入口的挂载
 *
 * 同一 URL 只登记一次：早期实现把仓库 URL 同时放进「信息行内联链接」与「资源导航」，
 * 导致 700px 窗口里出现两条指向同一地址的入口（#85 验收项「无重复外链」）。
 */
const RESOURCE_LINK_KEYS = ['repository', 'releases', 'issues'] as const;

type ResourceLinkKey = (typeof RESOURCE_LINK_KEYS)[number];

/** 外链统一样式（品牌栗棕文字链 + 主墨 2px 焦点环，符合 DESIGN.md §3.3 & §9）
 * 顶栏拖拽区邻近元素必须显式 `.no-drag`，否则真窗点不到
 */
const LINK_CLASS =
  'no-drag rounded-chip font-semibold text-primary-text outline-none transition-colors duration-150 hover:text-primary-active hover:underline hover:underline-offset-4 focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:outline-offset-2';

// 可抽离的逻辑处理函数/组件

/** 资源链接文案：仅在渲染期调用（此时 locale 已激活） */
function resourceLinkLabel(key: ResourceLinkKey): React.ReactNode {
  switch (key) {
    case 'repository':
      return t`仓库`;
    case 'releases':
      return t`更新日志`;
    case 'issues':
      return t`问题反馈`;
  }
}

const _AppInfoHeader = (props: AppInfoHeaderProps) => {
  useLingui();

  // ① 变量声明、解构
  const { currentVersion, onOpenExternal } = props;

  // ② 组件状态

  // ③ 网络IO / 异步操作

  // ④ 数据转换 / 派生
  const appInfo = resolveAppInfo(
    typeof window === 'undefined' ? undefined : window.__APP_ENV__?.appInfo,
  );
  const { license } = appInfo;
  const resourceLinks = RESOURCE_LINK_KEYS.map((key) => ({
    key,
    url: appInfo[`${key}Url`],
  })).filter((link) => Boolean(link.url));

  // ⑤ 逻辑处理函数
  /** 外链统一走主进程白名单出口：拒绝 default 导航把渲染进程整页带走 */
  const handleOpen = (event: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    event.preventDefault();
    onOpenExternal(url);
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <section
      className="shrink-0 border-b border-split bg-canvas px-8 pt-6.5 pb-5.5 select-none"
      aria-labelledby="updater-app-name"
    >
      <div className="flex items-start gap-4">
        {/* 完整版飞燕圆标 64×64（DESIGN.md §4.4） */}
        <img src={appIcon} alt="" draggable={false} className="size-16 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h2
              id="updater-app-name"
              className="m-0 text-xl font-bold leading-tight tracking-tight text-foreground"
            >
              {appInfo.name}
            </h2>
            {currentVersion && (
              <StatusTag tone="neutral">
                <span className="font-mono tabular-nums">{t`版本 v${currentVersion}`}</span>
              </StatusTag>
            )}
            {license && <StatusTag tone="neutral">{t`${license} 许可证`}</StatusTag>}
          </div>
          <p className="m-0 text-sm leading-relaxed text-foreground-secondary">{appTagline()}</p>

          {/* 单行外链：开发者 + 仓库 / 更新日志 / 问题反馈（每个 URL 只出现一次） */}
          <nav
            aria-label={t`相关资源`}
            className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-foreground-secondary"
          >
            {appInfo.author && (
              <span>
                {t`开发者`}{' '}
                {appInfo.authorUrl ? (
                  <a
                    href={appInfo.authorUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(event) => handleOpen(event, appInfo.authorUrl)}
                    className={LINK_CLASS}
                  >
                    {appInfo.author}
                  </a>
                ) : (
                  appInfo.author
                )}
              </span>
            )}
            {resourceLinks.map((link) => (
              <a
                key={link.key}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => handleOpen(event, link.url)}
                className={LINK_CLASS}
              >
                {resourceLinkLabel(link.key)}
              </a>
            ))}
          </nav>
        </div>
      </div>
    </section>
  );
};

// 4. Props 类型定义
export interface AppInfoHeaderProps {
  /** 当前运行版本：来自主进程快照，缺失时不渲染版本行 */
  currentVersion?: string;
  /** 外链打开回调（经主进程白名单出口） */
  onOpenExternal: (url: string) => void;
}

// 5. 导出与 Memo
export const AppInfoHeader = memo(_AppInfoHeader);
