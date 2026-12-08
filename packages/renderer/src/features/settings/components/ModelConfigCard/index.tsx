import { ApiOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AppConfig, TestConnectionResult, UpdateConfigInput } from '@shared/schemas/config';
import type { ProviderConnectivityTestInput } from '@shared/schemas/model-providers';
import type { SecretKeyStatus } from '@shared/schemas/secret-key-status';
import { Divider, Flex, Tag } from 'antd';
import { memo } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';
import { StatusTag } from '@/components/ui/StatusTag';

// 2. 可抽离的纯逻辑/子渲染函数
function renderKeyStatusTag(status?: SecretKeyStatus) {
  if (!status || status.source === 'unset') {
    return <Tag>{t`未配置`}</Tag>;
  }
  const sourceLabel = status.source === 'saved' ? t`已加密保存` : t`环境变量`;
  const tone = status.source === 'saved' ? 'success' : 'info';
  return (
    <StatusTag tone={tone}>
      {sourceLabel} · {status.masked}
    </StatusTag>
  );
}

/** 单行模型指派摘要（服务商 · 模型 · 脱敏密钥状态） */
function AssignmentRow({
  label,
  description,
  providerName,
  modelId,
  keyStatus,
}: {
  label: string;
  description: string;
  providerName: string | null;
  modelId: string | null;
  keyStatus?: SecretKeyStatus;
}) {
  return (
    <div className="no-drag flex flex-col gap-1.5 bg-background-sunken p-3 rounded-control">
      <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
        <span className="text-sm font-semibold text-foreground">{label}</span>
        {renderKeyStatusTag(keyStatus)}
      </Flex>
      <span className="text-xs text-foreground-secondary">{description}</span>
      <span className="font-mono text-xs text-foreground break-all">
        {providerName && modelId ? `${providerName} · ${modelId}` : providerName || t`未指派`}
      </span>
    </div>
  );
}

// 3. 组件本体
// ⚠️ #63 最小类型适配：旧扁平双槽表单随主进程配置归口（ADR-0011）一并下线；
// 服务商池 / 场景指派 / 密钥管理 UI 属 #67 设置页迁移，本卡片暂时只读展示脱敏状态。
const _ModelConfigCard = (props: ModelConfigCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const { appConfig } = props;

  // ④ 数据转换 / 派生（ADR-0011：judgeModel null = 跟随主模型）
  const primaryProvider = appConfig?.primaryModel
    ? (appConfig.providers.find((p) => p.id === appConfig.primaryModel?.providerId) ?? null)
    : null;
  const judgeRef = appConfig ? (appConfig.judgeModel ?? appConfig.primaryModel) : null;
  const judgeProvider = judgeRef
    ? (appConfig?.providers.find((p) => p.id === judgeRef?.providerId) ?? null)
    : null;

  // ⑦ 组件渲染
  return (
    <section
      id="settings-section-models"
      data-settings-section="models"
      aria-labelledby="settings-heading-models"
      className="scroll-mt-4"
    >
      <AppCard
        title={
          <div id="settings-heading-models">
            <CardTitle
              icon={<ApiOutlined />}
              title={t`模型与接口`}
              subtitle={t`API Key 经 Windows DPAPI 加密落盘（环境变量可覆盖），绝不回传明文给界面`}
            />
          </div>
        }
      >
        {!appConfig ? (
          <div className="p-4 text-xs text-foreground-secondary">{t`正在读取模型配置...`}</div>
        ) : (
          <div className="flex flex-col gap-4 text-xs">
            {/* 区块 1：场景指派状态（只读） */}
            <AssignmentRow
              label={t`主翻译模型`}
              description={t`负责句子翻译、纯大模型查词与本地词典未命中自动回退`}
              providerName={primaryProvider?.name ?? null}
              modelId={appConfig.primaryModel?.modelId ?? null}
              keyStatus={primaryProvider?.apiKeyStatus}
            />

            <AssignmentRow
              label={t`阶段 2 语境决策模型`}
              description={t`在两阶段单词查词中结合当前原句与翻译角色挑选最贴切的词典义项`}
              providerName={judgeProvider?.name ?? null}
              modelId={judgeRef?.modelId ?? null}
              keyStatus={judgeProvider?.apiKeyStatus}
            />

            <Divider className="my-1" />

            {/* 区块 2：服务商池清单（只读脱敏状态） */}
            {appConfig.providers.length === 0 ? (
              <div className="flex flex-col gap-2">
                <span className="text-foreground-secondary">
                  {t`尚未配置任何模型服务商，离线词典不受影响；运行时优先读取 SNAPWORD_API_* / OPENAI_API_KEY 环境变量。`}
                </span>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                <span className="text-foreground-secondary font-semibold">{t`已配置服务商`}</span>
                {appConfig.providers.map((provider) => (
                  <Flex
                    key={provider.id}
                    justify="space-between"
                    align="center"
                    wrap="wrap"
                    gap={8}
                    className="bg-background-sunken p-2 rounded-control"
                  >
                    <span className="font-mono break-all">
                      {provider.name} · {provider.protocol}
                      {primaryProvider?.id === provider.id ? ` · ${t`主模型`}` : ''}
                      {judgeProvider?.id === provider.id && appConfig.judgeModel
                        ? ` · ${t`决策`}`
                        : ''}
                    </span>
                    {renderKeyStatusTag(provider.apiKeyStatus)}
                  </Flex>
                ))}
              </div>
            )}

            <div className="text-xs text-foreground-secondary">
              {t`服务商与模型指派的编辑界面将在设置页改版中提供（#67）；当前可通过导入 config.json 完成迁移。`}
            </div>
          </div>
        )}
      </AppCard>
    </section>
  );
};

// 4. Props 类型定义
export interface ModelConfigCardProps {
  appConfig: AppConfig | null;
  isLoading: boolean;
  isTestingConnection: boolean;
  onUpdate: (partial: UpdateConfigInput) => Promise<void>;
  onTestConnection: (input: ProviderConnectivityTestInput) => Promise<TestConnectionResult | null>;
}

// 5. 导出与 Memo
export const ModelConfigCard = memo(_ModelConfigCard);
