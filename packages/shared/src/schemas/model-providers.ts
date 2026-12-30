import { z } from 'zod';
import { MODEL_PROTOCOLS } from '../constants/model-presets';
import { secretKeyStatusSchema } from './secret-key-status';

/**
 * 场景模型指派（ModelRef）：指向服务商池中某个服务商下的具体模型。
 * 主翻译模型（primaryModel）与语境决策模型（judgeModel）共用该结构。
 */
export const modelRefSchema = z.object({
  providerId: z.string().min(1).max(64),
  modelId: z.string().min(1).max(200),
});
export type ModelRef = z.infer<typeof modelRefSchema>;

/**
 * 模型服务商（ModelProvider）：服务商池条目（不含任何密钥信息）。
 * id 由主进程在创建时生成；models 为用户勾选拉取或手动输入的模型 ID 列表。
 */
export const modelProviderSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(100),
  protocol: z.enum(MODEL_PROTOCOLS),
  baseUrl: z.string().max(500),
  models: z.array(z.string().min(1).max(200)).max(100),
});
export type ModelProvider = z.infer<typeof modelProviderSchema>;

/**
 * 服务商对外暴露形态（渲染进程唯一可见形态）：
 * 附带脱敏 apiKeyStatus（configured / masked / source），永不含明文或密文。
 */
export const modelProviderDtoSchema = modelProviderSchema.extend({
  apiKeyStatus: secretKeyStatusSchema.default({
    configured: false,
    masked: '',
    source: 'unset',
  }),
});
export type ModelProviderDto = z.infer<typeof modelProviderDtoSchema>;

/** 新增服务商入参：id 由主进程生成 */
export const createProviderInputSchema = modelProviderSchema.omit({ id: true });
export type CreateProviderInput = z.infer<typeof createProviderInputSchema>;

/** 更新服务商入参：按 id 全量覆盖（名称 / 协议 / Base URL / 模型列表） */
export const updateProviderInputSchema = modelProviderSchema;
export type UpdateProviderInput = z.infer<typeof updateProviderInputSchema>;

/** 删除服务商入参：主进程联动清理其加密 API Key 并级联回退场景指派 */
export const deleteProviderInputSchema = z.object({
  providerId: z.string().min(1).max(64),
});
export type DeleteProviderInput = z.infer<typeof deleteProviderInputSchema>;

/**
 * 按 providerId 单向写入 / 清除 API Key：
 * null（或空串 ''）表示清除已保存密钥；主进程单向写、永不回读明文或密文。
 */
export const setProviderApiKeyInputSchema = z.object({
  providerId: z.string().min(1).max(64),
  apiKey: z.preprocess(
    (val) => (val === '' ? null : val),
    z
      .string()
      .max(512)
      .refine((val) => val.trim().length > 0, '请勿传入纯空白字符串')
      .nullable(),
  ),
});
export type SetProviderApiKeyInput = z.infer<typeof setProviderApiKeyInputSchema>;

/**
 * 场景指派更新入参：primaryModel / judgeModel 均可部分更新；
 * null 表示「跟随主翻译模型」（judgeModel）或「未选择」（primaryModel）。
 */
export const updateModelAssignmentsInputSchema = z
  .object({
    primaryModel: modelRefSchema.nullable().optional(),
    judgeModel: modelRefSchema.nullable().optional(),
  })
  .refine((data) => data.primaryModel !== undefined || data.judgeModel !== undefined, {
    message: '至少更新一项场景指派',
  });
export type UpdateModelAssignmentsInput = z.infer<typeof updateModelAssignmentsInputSchema>;

/**
 * 面向服务商的连通性测试入参：
 * 传 providerId 时使用已保存服务商（含其加密 Key）；或直接传未保存草稿
 * （protocol / baseUrl / apiKey / modelId）测试后再决定是否保存。
 */
export const providerConnectivityTestInputSchema = z
  .object({
    providerId: z.string().min(1).max(64).optional(),
    protocol: z.enum(MODEL_PROTOCOLS).optional(),
    baseUrl: z.string().max(500).optional(),
    apiKey: z.string().max(512).optional(),
    modelId: z.string().max(200).optional(),
  })
  .refine(
    (data) =>
      data.providerId !== undefined ||
      data.baseUrl !== undefined ||
      data.protocol === 'local-llama',
    {
      message: '必须提供 providerId 或草稿 baseUrl',
    },
  );
export type ProviderConnectivityTestInput = z.infer<typeof providerConnectivityTestInputSchema>;

/** 拉取上游模型列表入参：与连通性测试同构（providerId 或未保存草稿） */
export const fetchProviderModelsInputSchema = z
  .object({
    providerId: z.string().min(1).max(64).optional(),
    protocol: z.enum(MODEL_PROTOCOLS).optional(),
    baseUrl: z.string().max(500).optional(),
    apiKey: z.string().max(512).optional(),
  })
  .refine(
    (data) =>
      data.providerId !== undefined ||
      data.baseUrl !== undefined ||
      data.protocol === 'local-llama',
    {
      message: '必须提供 providerId 或草稿 baseUrl',
    },
  );
export type FetchProviderModelsInput = z.infer<typeof fetchProviderModelsInputSchema>;
