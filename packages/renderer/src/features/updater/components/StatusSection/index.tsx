import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { UpdaterSnapshot } from '@shared/types/updater';
import { memo } from 'react';
import { StatusTag } from '@/components/ui/StatusTag';
import { getStatusDescription, getStatusHeader, showsCompactStatus } from '../../status-mapping';

// 私有常量

// 可抽离的逻辑处理函数/组件

/**
 * 状态舞台的上半段：结论区（DESIGN.md §4.4）。
 *
 * 四态共用「一句结论 + 一句说明」的信息架构，只换容器：
 * - 检查失败：三段式红框（语义标题 / 语义描述 / 可选中复制的原始报文）；
 * - 已是最新：左对齐暖灰提示块，安静地给出结论与上次检查结论；
 * - 其余态：无框文字块，卡片交给下方的进度条与日志盒。
 * 动作按钮不在这里——它们统一沉到舞台右下角（见 StageFooter）。
 */
const _StatusSection = (props: StatusSectionProps) => {
  useLingui();

  // ① 变量声明、解构
  const { snapshot } = props;

  // ② 组件状态

  // ③ 网络IO / 异步操作

  // ④ 数据转换 / 派生
  const { title, subtitle } = getStatusHeader(snapshot);
  // 语义结论进面板主文案，原始报文降级为末行（DESIGN §5：错误原文必须可选中复制）
  const errorDescription = getStatusDescription(snapshot);
  const rawError = snapshot.error;
  // 无进度卡与日志卡时状态块就是整窗唯一内容：标题可以放大一档承担层级
  const compact = showsCompactStatus(snapshot);

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <section aria-label={t`应用更新`} aria-live="polite" className="shrink-0">
      {snapshot.state === 'error' ? (
        <div className="flex flex-col gap-1.5 rounded-card border border-danger-border bg-danger-soft px-4 py-3.5">
          <h3 className="m-0 text-sm leading-tight font-bold tracking-tight text-danger">
            {title}
          </h3>
          {errorDescription && (
            <p className="m-0 text-13 leading-relaxed text-danger-text">{errorDescription}</p>
          )}
          {rawError && (
            <span className="font-mono text-xs leading-relaxed break-all text-danger-text select-text">
              {rawError}
            </span>
          )}
        </div>
      ) : snapshot.state === 'up-to-date' ? (
        <div className="flex flex-col items-start gap-1.5 rounded-card border border-border bg-background-sunken px-5 py-4 text-left">
          <StatusTag tone="success">{t`检查完成`}</StatusTag>
          <h3 className="m-0 mt-0.5 text-sm leading-tight font-semibold tracking-tight text-foreground">
            {title}
          </h3>
          <p className="m-0 text-13 leading-relaxed text-foreground-secondary">{subtitle}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-baseline gap-2">
            <h3
              className={
                compact
                  ? 'm-0 text-lg leading-tight font-semibold tracking-tight text-foreground'
                  : 'm-0 text-base leading-tight font-semibold tracking-tight text-foreground'
              }
            >
              {title}
            </h3>
            {snapshot.state === 'downloaded' && (
              <StatusTag tone="success">{t`校验通过 · 可安装`}</StatusTag>
            )}
          </div>
          <p className="m-0 text-xs leading-relaxed text-foreground-secondary">{subtitle}</p>
          {/* 检查中只剩一个无字 spinner（动作行），补一句预期时长，免得转圈看起来像卡住了 */}
          {snapshot.state === 'checking' && (
            <p className="m-0 text-xs text-foreground-secondary">{t`通常几秒内完成`}</p>
          )}
        </div>
      )}
    </section>
  );
};

// 4. Props 类型定义
export interface StatusSectionProps {
  /** 更新器状态快照（含 currentVersion） */
  snapshot: UpdaterSnapshot;
}

// 5. 导出与 Memo
export const StatusSection = memo(_StatusSection);
