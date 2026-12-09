import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AppConfig, TestConnectionResult } from '@shared/schemas/config';
import type {
  CreateProviderInput,
  DeleteProviderInput,
  FetchProviderModelsInput,
  ProviderConnectivityTestInput,
  SetProviderApiKeyInput,
  UpdateModelAssignmentsInput,
  UpdateProviderInput,
} from '@shared/schemas/model-providers';
import { Divider } from 'antd';
import { memo } from 'react';
import { ModelAssignmentCard } from '../ModelAssignmentCard';
import { ProviderPoolCard } from '../ProviderPoolCard';

// 3. 组件本体
/**
 * 「模型与接口」上下两段式（ADR-0011 / 工单 #67）：
 * 顶部「当前模型指派」卡片（两行下拉、改选即持久化）+ 下方「模型服务商」管理区。
 * 零调参模型（ADR-0011）生效后，原高级调参控件已整体移除。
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

  // ⑦ 组件渲染
  return (
    <div className="flex flex-col gap-4 no-drag" data-settings-section="models">
      <div className="flex flex-col gap-2">
        <span className="text-sm font-semibold text-foreground">{t`当前模型指派`}</span>
        <span className="text-xs text-foreground-secondary">
          {t`主翻译模型与阶段 2 语境决策模型在此即时切换，改选即持久化，无需保存按钮`}
        </span>
        <ModelAssignmentCard
          appConfig={appConfig}
          onUpdateAssignments={(input) =>
            onUpdateAssignments(input satisfies UpdateModelAssignmentsInput)
          }
        />
      </div>

      <Divider className="my-1 border-border/50" />

      <ProviderPoolCard
        appConfig={appConfig}
        isTestingConnection={isTestingConnection}
        onCreateProvider={(input) => onCreateProvider(input satisfies CreateProviderInput)}
        onUpdateProvider={(input) => onUpdateProvider(input satisfies UpdateProviderInput)}
        onDeleteProvider={(input) => onDeleteProvider(input satisfies DeleteProviderInput)}
        onSetProviderApiKey={(input) => onSetProviderApiKey(input satisfies SetProviderApiKeyInput)}
        onFetchModels={(input) => onFetchModels(input satisfies FetchProviderModelsInput)}
        onTestConnection={(input) =>
          onTestConnection(input satisfies ProviderConnectivityTestInput)
        }
      />
    </div>
  );
};

// 4. Props 类型定义
export interface ModelConfigCardProps {
  appConfig: AppConfig | null;
  isTestingConnection: boolean;
  onUpdateAssignments: (input: UpdateModelAssignmentsInput) => Promise<void>;
  onCreateProvider: (input: CreateProviderInput) => Promise<void>;
  onUpdateProvider: (input: UpdateProviderInput) => Promise<void>;
  onDeleteProvider: (input: DeleteProviderInput) => Promise<void>;
  onSetProviderApiKey: (input: SetProviderApiKeyInput) => Promise<void>;
  onFetchModels: (input: FetchProviderModelsInput) => Promise<string[] | null>;
  onTestConnection: (input: ProviderConnectivityTestInput) => Promise<TestConnectionResult | null>;
}

// 5. 导出与 Memo
export const ModelConfigCard = memo(_ModelConfigCard);
