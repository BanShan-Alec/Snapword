import {
  LOCAL_LLM_PROTOCOL,
  type ModelCapability,
  type ModelProtocol,
} from '@shared/constants/model-presets';
import type { ModelProviderDto, ModelRef } from '@shared/schemas/model-providers';
import { protocolSupportsCapability } from '@/lib/model-capability';

/**
 * 场景指派下拉选项构建（ADR-0013 / 工单 #67）：
 * - 按服务商分组（optgroup），仅保留具备目标能力（translate / judge）的服务商；
 * - typesafe-systemone 仅具备 judge 能力，在主翻译与重译下拉中被自动过滤；
 * - 值编码 `providerId::modelId`，语境决策「跟随主翻译模型」用空串哨兵承载 null 语义。
 */

/** 语境决策「跟随主翻译模型（默认）」哨兵值（对应 judgeModel = null） */
export const FOLLOW_PRIMARY_VALUE = '';

export interface AssignmentOption {
  label: string;
  value: string;
}

export interface AssignmentOptionGroup {
  label: string;
  options: AssignmentOption[];
}

const MODEL_REF_SEPARATOR = '::';

/** 编码模型指派为下拉值 `providerId::modelId`（与 parseAssignmentValue 互逆） */
export const encodeModelRef = (ref: ModelRef): string =>
  `${ref.providerId}${MODEL_REF_SEPARATOR}${ref.modelId}`;

/** 解码下拉值；空串（跟随主翻译）或非法形态返回 null */
export function parseAssignmentValue(value: string): ModelRef | null {
  if (!value) return null;
  const sep = value.indexOf(MODEL_REF_SEPARATOR);
  // 显式处理无分隔符（indexOf 返回 -1）与前导/尾随分隔符的非法形态
  if (sep === -1 || sep === 0 || sep === value.length - MODEL_REF_SEPARATOR.length) return null;
  return {
    providerId: value.slice(0, sep),
    modelId: value.slice(sep + MODEL_REF_SEPARATOR.length),
  };
}

/** 场景指派下拉选项：按服务商分组，仅保留具备目标能力的服务商与模型 */
export function buildAssignmentGroups(
  providers: readonly ModelProviderDto[],
  capability: ModelCapability,
): AssignmentOptionGroup[] {
  return providers
    .filter(
      (provider) =>
        provider.models.length > 0 && protocolSupportsCapability(provider.protocol, capability),
    )
    .map((provider) => ({
      label: provider.name,
      options: provider.models.map((modelId) => ({
        label: modelId,
        value: encodeModelRef({ providerId: provider.id, modelId }),
      })),
    }));
}

/**
 * 语境决策下拉选项：首项固定「跟随主翻译模型（默认）」，其后按服务商分组全量列出。
 * @param followLabel 首项文案，由调用方以 lingui `t` 传入已翻译文案（纯 lib 不直接依赖 i18n）
 */
export function buildJudgeOptions(
  providers: readonly ModelProviderDto[],
  followLabel = '跟随主翻译模型（默认）',
): Array<AssignmentOption | AssignmentOptionGroup> {
  const followPrimary: AssignmentOption = {
    label: followLabel,
    value: FOLLOW_PRIMARY_VALUE,
  };
  return [followPrimary, ...buildAssignmentGroups(providers, 'judge')];
}

/** 展平语境决策选项（测试与赋值回显用） */
export function flattenJudgeOptions(
  options: Array<AssignmentOption | AssignmentOptionGroup>,
): AssignmentOption[] {
  return options.flatMap((option) => ('options' in option ? option.options : [option]));
}

/** 连通性测试结果三分类（成功毫秒数 / 401-403 认证失败 / 网络不可达） */
export function classifyTestConnectionResult(result: {
  ok: boolean;
  latencyMs: number;
  message: string;
}): { tone: 'success' | 'error' | 'warning'; text: string } {
  if (result.ok) {
    return { tone: 'success', text: `连接成功 · ${result.latencyMs} ms` };
  }
  if (/认证失败|401|403/i.test(result.message)) {
    return {
      tone: 'error',
      text: `认证失败（401/403）· ${result.message.replace(/^认证失败\s*[·]?\s*/, '')}`,
    };
  }
  if (/无法连接接口|请求超时|ENOTFOUND|ECONNREFUSED/i.test(result.message)) {
    return { tone: 'warning', text: '网络不可达 · 请检查 Base URL' };
  }
  return { tone: 'warning', text: result.message };
}

/**
 * 本机环回端点与凭据就绪判据已收敛到 `@/lib/model-capability`（与翻译工作台空态、
 * 诊断自检共用同一口径）；设置页请直接从该模块导入，此处不再转出口。
 */

/**
 * 预览实际请求端点（与主进程 protocol-adapter.service 拼装口径完全一致），
 * 减少配置中转站时误填/漏填 `/v1` 或尾部斜杠的试错。
 */
export function previewProviderEndpoint(baseUrl: string, protocol: ModelProtocol): string {
  if (protocol === LOCAL_LLM_PROTOCOL) return '';
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (protocol === 'typesafe-systemone') {
    if (trimmed.endsWith('/v1/systemone')) return `POST ${trimmed}`;
    if (trimmed.endsWith('/v1')) return `POST ${trimmed}/systemone`;
    return `POST ${trimmed}/v1/systemone`;
  }
  if (trimmed.endsWith('/chat/completions')) return `POST ${trimmed}`;
  return `POST ${trimmed}/chat/completions`;
}

/** 服务商在池中的服役角色（主翻译 / 语境 / 两者 / 未指派） */
export type ProviderServiceRole = 'primary' | 'judge' | 'primaryAndJudge' | 'unassigned';

export interface ProviderServiceBadges {
  role: ProviderServiceRole;
  /** 仅具备语境能力的专有协议（typesafe-systemone），列表里需要额外提示 */
  protocolOnly: boolean;
}

/**
 * 服务商单行服役标签派生（Issue #82）：把「主翻译 / 语境 / 仅语境协议」三枚并排 Tag
 * 收敛为「一个角色 + 可选协议提示」最多两枚胶囊，避免单行标签堆叠。
 */
export function resolveProviderServiceBadges(
  provider: ModelProviderDto,
  assignment: {
    primaryProviderId: string | null;
    judgeProviderId: string | null;
  },
): ProviderServiceBadges {
  const isPrimary = assignment.primaryProviderId === provider.id;
  const isJudge = assignment.judgeProviderId === provider.id;
  const role: ProviderServiceRole =
    isPrimary && isJudge
      ? 'primaryAndJudge'
      : isPrimary
        ? 'primary'
        : isJudge
          ? 'judge'
          : 'unassigned';
  return { role, protocolOnly: provider.protocol === 'typesafe-systemone' };
}

/** 提取服务商 2 字短徽标文本（用于列表微标） */
export function getProviderMonogram(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '');
  if (!cleaned) return 'AI';
  return cleaned.slice(0, 2).toUpperCase();
}

/** 对比创建前后的服务商列表，定位刚新建的服务商 ID */
export function resolveCreatedProviderId(
  beforeIds: readonly string[],
  afterProviders: readonly ModelProviderDto[],
): string | null {
  const beforeSet = new Set(beforeIds);
  const created = afterProviders.find((provider) => !beforeSet.has(provider.id));
  return created?.id ?? afterProviders.at(-1)?.id ?? null;
}

/** 分步配置弹窗每一步的前进校验（Step 0: 名称与 Base URL 必填；Step 1/2 可直接下一步或保存） */
export function canProceedProviderWizardStep(
  step: number,
  draft: { name: string; baseUrl: string },
): boolean {
  if (step === 0) {
    return draft.name.trim().length > 0 && draft.baseUrl.trim().length > 0;
  }
  return true;
}
