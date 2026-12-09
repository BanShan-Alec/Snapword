import { ApiOutlined, PlusOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AppConfig, TestConnectionResult } from '@shared/schemas/config';
import type {
  CreateProviderInput,
  DeleteProviderInput,
  FetchProviderModelsInput,
  ModelProviderDto,
  ProviderConnectivityTestInput,
  SetProviderApiKeyInput,
  UpdateModelAssignmentsInput,
  UpdateProviderInput,
} from '@shared/schemas/model-providers';
import { Button } from 'antd';
import { memo, useState } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';
import { ModelAssignmentCard } from '../ModelAssignmentCard';
import { ProviderPoolCard } from '../ProviderPoolCard';
import { ProviderWizardModal } from '../ProviderWizardModal';

// 1. 私有常量
type WizardSession =
  | { mode: 'create'; key: number }
  | { mode: 'edit'; providerId: string; initialStep: number; key: number };

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
/**
 * 「模型与接口」设置卡片（方案 A · Magpie 路由表 + 分步 Modal 向导）：
 * - 顶部统一 AppCard 头部 + 唯一主按钮「添加服务商」；
 * - 上半区：场景路由表（主翻译模型 + 阶段 2 语境决策模型，改选即持久化）；
 * - 下半区：已接入服务商单行列表；
 * - 配置与添加收敛至 3 步 ProviderWizardModal（连接信息 → 密钥与验证 → 模型列表）。
 */
const _ModelConfigCard = (props: ModelConfigCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const {
    appConfig,
    isTestingConnection,
    onUpdateAssignments,
    onCreateProvider,
    onUpdateProvider,
    onDeleteProvider,
    onSetProviderApiKey,
    onFetchModels,
    onTestConnection,
  } = props;

  // ② 组件状态
  const [wizard, setWizard] = useState<WizardSession | null>(null);
  const [sessionSeq, setSessionSeq] = useState(0);
  const [testingProviderId, setTestingProviderId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestConnectionResult>>({});

  // ④ 数据转换 / 派生
  const editingProvider =
    wizard?.mode === 'edit'
      ? (appConfig?.providers.find((provider) => provider.id === wizard.providerId) ?? null)
      : null;

  // ⑤ 逻辑处理函数
  const handleOpenCreateModal = () => {
    const nextKey = sessionSeq + 1;
    setSessionSeq(nextKey);
    setWizard({ mode: 'create', key: nextKey });
  };

  const handleOpenEditProvider = (providerId: string, initialStep = 0) => {
    const nextKey = sessionSeq + 1;
    setSessionSeq(nextKey);
    setWizard({ mode: 'edit', providerId, initialStep, key: nextKey });
  };

  const handleCloseWizard = () => {
    setWizard(null);
  };

  const handleRecordTestResult = (providerId: string, result: TestConnectionResult) => {
    setTestResults((prev) => ({ ...prev, [providerId]: result }));
  };

  const handleQuickTestProvider = async (provider: ModelProviderDto) => {
    setTestingProviderId(provider.id);
    try {
      const result = await onTestConnection({
        providerId: provider.id,
      } satisfies ProviderConnectivityTestInput);
      if (result) {
        handleRecordTestResult(provider.id, result);
      }
    } finally {
      setTestingProviderId((prev) => (prev === provider.id ? null : prev));
    }
  };

  // ⑦ 组件渲染
  return (
    <section
      id="settings-section-models"
      data-settings-section="models"
      aria-labelledby="settings-heading-models"
      className="scroll-mt-4 no-drag"
    >
      <AppCard
        title={
          <div id="settings-heading-models">
            <CardTitle
              icon={<ApiOutlined />}
              title={t`模型与接口`}
              subtitle={t`上方指派各翻译场景使用的模型，下方管理服务商连接与密钥`}
            />
          </div>
        }
        extra={
          <Button
            type="primary"
            size="small"
            icon={<PlusOutlined />}
            data-action="add-provider"
            onClick={handleOpenCreateModal}
          >
            {t`添加服务商`}
          </Button>
        }
      >
        <div className="flex flex-col gap-5">
          <ModelAssignmentCard
            appConfig={appConfig}
            testingProviderId={testingProviderId}
            testResults={testResults}
            onUpdateAssignments={(input) =>
              onUpdateAssignments(input satisfies UpdateModelAssignmentsInput)
            }
            onTestProvider={handleQuickTestProvider}
            onOpenCreateModal={handleOpenCreateModal}
            onOpenEditProvider={handleOpenEditProvider}
          />

          <ProviderPoolCard
            appConfig={appConfig}
            testingProviderId={testingProviderId}
            testResults={testResults}
            onOpenCreateModal={handleOpenCreateModal}
            onOpenEditProvider={handleOpenEditProvider}
            onTestProvider={handleQuickTestProvider}
          />
        </div>
      </AppCard>

      {wizard ? (
        <ProviderWizardModal
          key={wizard.key}
          open
          mode={wizard.mode}
          initialStep={wizard.mode === 'edit' ? wizard.initialStep : 0}
          initialProvider={editingProvider}
          existingProviders={appConfig?.providers ?? []}
          primaryModel={appConfig?.primaryModel ?? null}
          judgeModel={appConfig?.judgeModel ?? null}
          isTestingConnection={isTestingConnection}
          onClose={handleCloseWizard}
          onCreateProvider={(input) => onCreateProvider(input satisfies CreateProviderInput)}
          onUpdateProvider={(input) => onUpdateProvider(input satisfies UpdateProviderInput)}
          onDeleteProvider={(input) => onDeleteProvider(input satisfies DeleteProviderInput)}
          onSetProviderApiKey={(input) =>
            onSetProviderApiKey(input satisfies SetProviderApiKeyInput)
          }
          onUpdateAssignments={(input) =>
            onUpdateAssignments(input satisfies UpdateModelAssignmentsInput)
          }
          onFetchModels={(input) => onFetchModels(input satisfies FetchProviderModelsInput)}
          onTestConnection={(input) =>
            onTestConnection(input satisfies ProviderConnectivityTestInput)
          }
          onRecordTestResult={handleRecordTestResult}
        />
      ) : null}
    </section>
  );
};

// 4. Props 类型定义
export interface ModelConfigCardProps {
  appConfig: AppConfig | null;
  isTestingConnection: boolean;
  onUpdateAssignments: (input: UpdateModelAssignmentsInput) => Promise<AppConfig>;
  onCreateProvider: (input: CreateProviderInput) => Promise<AppConfig>;
  onUpdateProvider: (input: UpdateProviderInput) => Promise<AppConfig>;
  onDeleteProvider: (input: DeleteProviderInput) => Promise<AppConfig>;
  onSetProviderApiKey: (input: SetProviderApiKeyInput) => Promise<AppConfig>;
  onFetchModels: (input: FetchProviderModelsInput) => Promise<string[]>;
  onTestConnection: (input: ProviderConnectivityTestInput) => Promise<TestConnectionResult | null>;
}

// 5. 导出与 Memo
export const ModelConfigCard = memo(_ModelConfigCard);
