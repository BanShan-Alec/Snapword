import { LOCAL_LLM_PROVIDER_ID } from '@shared/constants/model-presets';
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
import { memo, useState } from 'react';
import type { UseLocalModelsResult } from '../../hooks/useLocalModels';
import { LocalEngineCard } from '../LocalEngineCard';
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
 * 「模型与接口」分组正文（ADR-0013：服务商池 + 场景指派）：
 * - 两张平级纯白纸卡：「当前模型指派」（改选即持久化）+「模型服务商」（含唯一主按钮）；
 * - 页头标题/描述与 settings-group-models 锚点由设置页单页骨架（#80）统一提供；
 * - 配置与添加收敛至 3 步 ProviderWizardModal（连接信息 → 密钥与验证 → 模型列表）。
 */
const _ModelConfigCard = (props: ModelConfigCardProps) => {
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
    localModels,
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
    if (providerId === LOCAL_LLM_PROVIDER_ID) return;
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
    <div className="no-drag flex flex-col gap-4">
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

      {localModels ? (
        <LocalEngineCard
          appConfig={appConfig}
          snapshot={localModels.snapshot}
          isLoading={localModels.isLoading}
          progressById={localModels.progressById}
          errorById={localModels.errorById}
          deletingModelId={localModels.deletingModelId}
          cancellingModelId={localModels.cancellingModelId}
          runtimeStatus={localModels.runtimeStatus}
          isReleasingRuntime={localModels.isReleasingRuntime}
          onReleaseRuntime={localModels.handleReleaseRuntime}
          onDownload={localModels.handleDownload}
          onCancel={localModels.handleCancel}
          onDelete={localModels.handleDelete}
          onUpdateAssignments={(input) =>
            onUpdateAssignments(input satisfies UpdateModelAssignmentsInput)
          }
        />
      ) : null}

      <ProviderPoolCard
        appConfig={appConfig}
        testingProviderId={testingProviderId}
        testResults={testResults}
        onOpenCreateModal={handleOpenCreateModal}
        onOpenEditProvider={handleOpenEditProvider}
        onTestProvider={handleQuickTestProvider}
      />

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
    </div>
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
  localModels?: UseLocalModelsResult;
}

// 5. 导出与 Memo
export const ModelConfigCard = memo(_ModelConfigCard);
