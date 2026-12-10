import type { Changelog, ChangelogSection } from '@app/shared/types/updater';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button } from 'antd';
import type React from 'react';
import { memo, useState } from 'react';
import { StatusTag } from '@/components/ui/StatusTag';

// 私有常量

const SECTION_HEADING_CLASS = 'font-medium text-foreground';

function formatInlineMarkdown(
  text: string,
  onOpenExternal: (url: string) => void,
): React.ReactNode[] {
  const tokens = text.split(/(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+\*\*|https?:\/\/[^\s]+)/g);
  let counter = 0;
  return tokens.map((token) => {
    const key = `token-${counter++}`;
    const mdLinkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (mdLinkMatch) {
      const [, label, url] = mdLinkMatch;
      return (
        <a
          key={key}
          href={url}
          onClick={(e) => {
            e.preventDefault();
            onOpenExternal(url);
          }}
          className="text-primary-text hover:text-primary-active hover:underline cursor-pointer"
        >
          {label}
        </a>
      );
    }
    const boldMatch = token.match(/^\*\*([^*]+)\*\*$/);
    if (boldMatch) {
      return (
        <strong key={key} className="font-semibold text-foreground">
          {boldMatch[1]}
        </strong>
      );
    }
    if (/^https?:\/\/[^\s]+$/.test(token)) {
      return (
        <a
          key={key}
          href={token}
          onClick={(e) => {
            e.preventDefault();
            onOpenExternal(token);
          }}
          className="text-primary-text hover:text-primary-active hover:underline cursor-pointer"
        >
          {token}
        </a>
      );
    }
    return token;
  });
}

interface ChangelogSectionListProps {
  section: ChangelogSection;
  onOpenExternal: (url: string) => void;
}

/** 单个分类：标题 + 条目列表。主/次分类共用同一排版，靠缩进与色阶区分层级 */
function ChangelogSectionList(props: ChangelogSectionListProps) {
  const { section, onOpenExternal } = props;
  return (
    <div className="space-y-1">
      {section.title && (
        <h4 className={SECTION_HEADING_CLASS}>
          {formatInlineMarkdown(section.title, onOpenExternal)}
        </h4>
      )}
      <ul className="list-disc space-y-1 pl-4">
        {section.items.map((item, index) => (
          <li key={`${section.title}-${index}`} className="leading-relaxed break-words">
            {formatInlineMarkdown(item, onOpenExternal)}
          </li>
        ))}
      </ul>
    </div>
  );
}

const _ChangelogCard = (props: ChangelogCardProps) => {
  const { i18n } = useLingui();

  // ① 变量声明、解构
  const { version, releaseDate, changelog, onOpenExternal } = props;

  // ② 组件状态
  const [secondaryExpanded, setSecondaryExpanded] = useState(false);

  // ③ 网络IO / 异步操作

  // ④ 数据转换 / 派生
  const formattedDate = releaseDate
    ? new Date(releaseDate).toLocaleDateString(i18n.locale)
    : undefined;

  const primarySections = (changelog?.sections ?? []).filter((s) => s.tier === 'primary');
  const secondarySections = (changelog?.sections ?? []).filter((s) => s.tier === 'secondary');
  const hasContent = primarySections.length > 0 || secondarySections.length > 0;
  // null 是「正在抓取」，undefined 是「两源都不可用」——两者文案不同
  const isLoading = changelog === null;
  const hiddenCount = changelog?.hiddenCount ?? 0;

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    // 纯灰日志盒（原型 .changelog-box）：不套卡片容器——卡片是滚动区里的分区手段，
    // 这里只需要一个安静的凹槽面把变更条目聚起来
    <section className="rounded-card border border-border bg-background-sunken px-4 py-3.5">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-semibold text-foreground">{t`更新日志`}</span>
          {version && (
            <StatusTag tone="neutral">
              <span className="font-mono tabular-nums text-primary-text">{`v${version}`}</span>
            </StatusTag>
          )}
        </div>
        {formattedDate && (
          <span className="font-mono text-xs tabular-nums text-foreground-secondary">
            {formattedDate}
          </span>
        )}
      </header>

      {/* 盒子跟着内容长，滚动只由外层内容区承担（DESIGN §4：链上恰好一个 overflow-auto）。
          盒内再开一个滚动区会与页面滚动竞争，且内容会在盒的下沿被横切成半个字 —— 那看起来像 bug */}
      <div className="mt-2 flex flex-col gap-3 text-xs text-foreground-secondary select-text">
        <div>
          {isLoading ? (
            <p className="text-foreground-secondary italic">{t`正在获取更新日志…`}</p>
          ) : hasContent ? (
            <div className="space-y-3">
              {primarySections.map((section, index) => (
                <ChangelogSectionList
                  key={`${section.tier}-${section.title}-${index}`}
                  section={section}
                  onOpenExternal={onOpenExternal}
                />
              ))}

              {/* 文档/重构/CI 等工程噪音折叠成一行，避免把开发日志排在用户关心的变更前面 */}
              {secondarySections.length > 0 && (
                <div className="space-y-2">
                  <Button
                    type="link"
                    size="small"
                    className="h-auto! p-0! text-xs! text-foreground-secondary! hover:text-foreground!"
                    onClick={() => setSecondaryExpanded((prev) => !prev)}
                  >
                    {t`另有 ${hiddenCount} 项文档与重构变更`}
                  </Button>
                  {/* 次分类靠已有的 secondary 文字色降级，不用 opacity 给文字造灰（§2） */}
                  {secondaryExpanded && (
                    <div className="space-y-3">
                      {secondarySections.map((section, index) => (
                        <ChangelogSectionList
                          key={`${section.tier}-${section.title}-${index}`}
                          section={section}
                          onOpenExternal={onOpenExternal}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {changelog && changelog.truncatedCount > 0 && (
                <p className="text-foreground-secondary italic">
                  {t`另有 ${changelog.truncatedCount} 项未在此显示。`}
                </p>
              )}
            </div>
          ) : (
            <p className="text-foreground-secondary italic">{t`包含常规稳定性改进与性能优化。`}</p>
          )}
        </div>

        {changelog?.fullLogUrl && (
          <Button
            type="link"
            size="small"
            className="h-auto! w-fit shrink-0 p-0! text-xs! text-primary-text!"
            onClick={() => onOpenExternal(changelog.fullLogUrl)}
          >
            {t`在 GitHub 查看完整日志`}
          </Button>
        )}
      </div>
    </section>
  );
};

// 4. Props 类型定义
export interface ChangelogCardProps {
  version?: string;
  releaseDate?: string;
  /** null = 抓取中；undefined = 不可用（渲染兜底文案） */
  changelog?: Changelog | null;
  /** 外链打开回调（经主进程白名单出口） */
  onOpenExternal: (url: string) => void;
}

// 5. 导出与 Memo
export const ChangelogCard = memo(_ChangelogCard);
