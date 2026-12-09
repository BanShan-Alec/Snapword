import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AppConfig } from '@shared/schemas/config';
import type { UpdateModelAssignmentsInput } from '@shared/schemas/model-providers';
import { App, Select } from 'antd';
import type { ReactNode } from 'react';
import { memo } from 'react';
import {
  buildAssignmentGroups,
  buildJudgeOptions,
  encodeModelRef,
  FOLLOW_PRIMARY_VALUE,
  parseAssignmentValue,
} from '../../lib/model-options';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数
function renderKeyStatus(source: 'saved' | 'env' | 'unset', masked: string) {
  if (source === 'env') {
    return <span className="text-xs text-foreground-secondary">环境变量 · {masked}</span>;
  }
  if (source === 'saved') {
    return <span className="text-xs text-foreground-secondary">已加密保存 · {masked}</span>;
  }
  return <span className="text-xs text-foreground-secondary">未配置密钥</span>;
}

function AssignmentRow({
  label,
  description,
  select,
  keyHint,
}: {
  label: string;
  description: string;
  select: {
    ariaLabel: string;
    value: string | undefined;
    options: Parameters<typeof Select>[0]['options'];
    placeholder: string;
    onChange: (value: string) => void;
  };
  keyHint?: ReactNode;
}) {
  return (
    <div className="no-drag flex flex-col gap-1.5 bg-background-sunken p-3 rounded-control">
      <span className="text-sm font-semibold text-foreground">{label}</span>
      <span className="text-xs text-foreground-secondary">{description}</span>
      <Select
        aria-label={select.ariaLabel}
        rootClassName="no-drag"
        value={select.value}
        options={select.options}
        placeholder={select.placeholder}
        onChange={select.onChange}
        className="text-sm"
      />
      {keyHint ? <span className="text-xs text-foreground-secondary">{keyHint}</span> : null}
    </div>
  );
}

// 3. 组件本体
/**
 * 顶部「当前模型指派」卡片（ADR-0011 / 工单 #67）：
 * 仅两行下拉——主翻译模型（能力过滤，排除仅 judge 的 TypeSafe）与
 * 阶段 2 语境决策模型（首项固定「跟随主翻译模型（默认）」）；改选即持久化，无保存按钮。
 */
const _ModelAssignmentCard = (props: ModelAssignmentCardProps) => {
  useLingui();
  const { message } = App.useApp();

  // ① 变量声明、解构
  const { appConfig, onUpdateAssignments } = props;

  // ④ 数据转换 / 派生
  const primaryValue = appConfig?.primaryModel ? encodeModelRef(appConfig.primaryModel) : undefined;
  const judgeValue = appConfig?.judgeModel
    ? encodeModelRef(appConfig.judgeModel)
    : FOLLOW_PRIMARY_VALUE;

  // ⑤ 逻辑处理函数（改选即持久化）：保存失败时提示，避免 unhandled rejection
  // 与「界面已改、配置未变」的静默不一致（受控下拉的值随 appConfig 重渲染自动回滚）
  const handlePrimaryChange = (value: string) => {
    void onUpdateAssignments({ primaryModel: parseAssignmentValue(value) }).catch(() => {
      message.error(t`主翻译模型指派保存失败，请重试`);
    });
  };
  const handleJudgeChange = (value: string) => {
    void onUpdateAssignments({ judgeModel: parseAssignmentValue(value) }).catch(() => {
      message.error(t`语境决策模型指派保存失败，请重试`);
    });
  };

  const primaryProvider = appConfig?.primaryModel
    ? (appConfig.providers.find((p) => p.id === appConfig.primaryModel?.providerId) ?? null)
    : null;
  const judgeProvider = appConfig?.judgeModel
    ? (appConfig.providers.find((p) => p.id === appConfig.judgeModel?.providerId) ?? null)
    : null;

  // ⑦ 组件渲染
  if (!appConfig) {
    return <div className="p-4 text-xs text-foreground-secondary">{t`正在读取模型配置...`}</div>;
  }

  return (
    <div className="flex flex-col gap-4 text-xs">
      {appConfig.providers.length === 0 ? (
        <div className="flex flex-col gap-2 rounded-control bg-background-sunken p-3">
          <span className="text-foreground-secondary">
            {t`尚未配置任何模型服务商，离线词典不受影响；触发远端翻译前请先在下方添加服务商并完成指派。`}
          </span>
        </div>
      ) : (
        <>
          <AssignmentRow
            label={t`主翻译模型`}
            description={t`负责句子翻译、纯大模型查词与本地词典未命中自动回退`}
            select={{
              ariaLabel: t`主翻译模型`,
              value: primaryValue,
              options: buildAssignmentGroups(appConfig.providers, 'translate'),
              placeholder: t`未选择 · 前往下方添加服务商`,
              onChange: handlePrimaryChange,
            }}
            keyHint={
              primaryProvider
                ? renderKeyStatus(
                    primaryProvider.apiKeyStatus.source,
                    primaryProvider.apiKeyStatus.masked,
                  )
                : undefined
            }
          />

          <AssignmentRow
            label={t`阶段 2 语境决策模型`}
            description={t`在两阶段单词查词中结合当前原句与翻译角色挑选最贴切的词典义项`}
            select={{
              ariaLabel: t`阶段 2 语境决策模型`,
              value: judgeValue,
              options: buildJudgeOptions(appConfig.providers, t`跟随主翻译模型（默认）`),
              placeholder: t`跟随主翻译模型（默认）`,
              onChange: handleJudgeChange,
            }}
            keyHint={
              judgeProvider
                ? renderKeyStatus(
                    judgeProvider.apiKeyStatus.source,
                    judgeProvider.apiKeyStatus.masked,
                  )
                : undefined
            }
          />
        </>
      )}
    </div>
  );
};

// 4. Props 类型定义
export interface ModelAssignmentCardProps {
  appConfig: AppConfig | null;
  onUpdateAssignments: (input: UpdateModelAssignmentsInput) => Promise<void>;
}

// 5. 导出与 Memo
export const ModelAssignmentCard = memo(_ModelAssignmentCard);
