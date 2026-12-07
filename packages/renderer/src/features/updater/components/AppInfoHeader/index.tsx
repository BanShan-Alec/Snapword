import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { APP_INFO } from '@shared/constants/app-info';
import { Tag } from 'antd';
import type React from 'react';
import { memo } from 'react';
import appIcon from '@/assets/logo.svg?url';
import { appTagline } from '@/lib/brand';

// 私有常量
/** 资源链接导航项（顺序即展示顺序，来源统一为 APP_INFO 单一真源）
 * 注意：文案在组件渲染期取词（见 resourceLinkLabel）——t 宏在模块顶层求值会先于
 * i18n.activate 执行，直接拖垮整个 updater 入口的挂载
 */
const RESOURCE_LINKS = [
  { key: 'repository', url: APP_INFO.repositoryUrl },
  { key: 'releases', url: APP_INFO.releasesUrl },
  { key: 'issues', url: APP_INFO.issuesUrl },
] as const;

type ResourceLinkKey = (typeof RESOURCE_LINKS)[number]['key'];

/** 外链统一样式（中性纸感悬停 + 主墨 2px 焦点环，符合 DESIGN.md §3.3 & §9） */
const LINK_CLASS =
  'no-drag rounded-control outline-none transition-colors duration-150 hover:bg-background-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:outline-offset-2';

/** 详情行内联链接：品牌深棕可点文字 */
const INLINE_LINK_CLASS =
  'no-drag rounded-chip font-medium text-primary-text outline-none hover:text-primary-active hover:underline hover:underline-offset-4 focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:outline-offset-2';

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
  const { license } = APP_INFO;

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
      className="shrink-0 border-b border-split bg-canvas px-6 pt-3.5 pb-2.5 select-none"
      aria-labelledby="updater-app-name"
    >
      <div className="flex items-start gap-4">
        {/* 完整版飞燕圆标 64×64（DESIGN.md §4.4） */}
        <img src={appIcon} alt="" draggable={false} className="size-16 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h2
              id="updater-app-name"
              className="m-0 text-xl font-bold leading-tight tracking-tight text-foreground"
            >
              {APP_INFO.name}
            </h2>
            {currentVersion && (
              <Tag className="m-0 border-border-accent bg-background-sunken font-mono text-xs font-medium tabular-nums text-foreground-secondary">
                {t`版本 v${currentVersion}`}
              </Tag>
            )}
            <Tag className="m-0 border-border-accent bg-background-sunken text-xs font-medium text-foreground-secondary">
              {t`${license} 许可证`}
            </Tag>
          </div>
          <p className="m-0 text-xs leading-relaxed text-foreground-secondary">{appTagline()}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-foreground-secondary">
            <span>
              {t`开发者`}{' '}
              <a
                href={APP_INFO.authorUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => handleOpen(event, APP_INFO.authorUrl)}
                className={INLINE_LINK_CLASS}
              >
                {APP_INFO.author}
              </a>
            </span>
            <a
              href={APP_INFO.repositoryUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => handleOpen(event, APP_INFO.repositoryUrl)}
              className={INLINE_LINK_CLASS}
            >
              {t`开源仓库`}
            </a>
          </div>
        </div>
      </div>

      {/* 分隔线归 nav（与内容列同宽），负边距只作用于链接行，避免把 border-t 一起左移压到窗口边 */}
      <nav aria-label={t`相关资源`} className="mt-2.5 border-t border-split pt-1">
        <div className="-mb-1 -ms-2 flex flex-wrap items-center gap-1">
          {RESOURCE_LINKS.map((link) => (
            <a
              key={link.key}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => handleOpen(event, link.url)}
              className={`${LINK_CLASS} px-2 py-1 text-xs font-medium text-foreground-secondary`}
            >
              {resourceLinkLabel(link.key)}
            </a>
          ))}
        </div>
      </nav>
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
