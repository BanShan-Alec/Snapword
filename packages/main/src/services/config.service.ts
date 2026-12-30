import crypto from 'node:crypto';
import { ErrorCode } from '@app/shared/constants/error-codes';
import {
  BUILTIN_LOCAL_PROVIDER_BASE,
  LOCAL_LLM_PROTOCOL,
  LOCAL_LLM_PROVIDER_ID,
  MODEL_PROTOCOL_CAPABILITIES,
  type ModelCapability,
  type ModelProtocol,
} from '@app/shared/constants/model-presets';
import {
  DEFAULT_PERSONA_ID,
  SYNCABLE_SETTING_KEYS,
  type WordLookupMode,
} from '@app/shared/constants/preferences';
import { type AppConfig, DEFAULT_CONFIG, type UpdateConfigInput } from '@app/shared/schemas/config';
import type {
  CreateProviderInput,
  DeleteProviderInput,
  ModelProviderDto,
  ModelRef,
  SetProviderApiKeyInput,
  UpdateModelAssignmentsInput,
  UpdateProviderInput,
} from '@app/shared/schemas/model-providers';
import type { SecretKeyStatus } from '@app/shared/schemas/secret-key-status';
import { SettingRepository } from '../db/repository';
import type { JsonValue } from '../db/schema';
import { AppError } from '../errors/app-error';
import { getCaptureSupervisorModule } from '../modules/capture-supervisor.module';
import { type ConfigStore, getAppConfigStore } from '../modules/config.module';
import { getLogManager } from '../modules/log.module';
import { getTrayManager } from '../modules/tray.module';
import { autoLaunchService } from './auto-launch.service';
import { assertProtocolCapability } from './protocol-adapter.service';
import {
  maskSecretValue,
  type SecretStorageService,
  secretStorageService,
} from './secret-storage.service';

/**
 * 解析完成的模型运行端点（主进程内部专用，严禁经 IPC 返回渲染进程）：
 * - `providerId` null 表示端点仅来自环境变量 / 测试注入，不指向服务商池条目；
 * - `apiKey` 空串 = 未配置凭据（本地端点可免鉴权直连，远端端点将报「未配置 Key」）。
 */
export interface ModelRuntimeEndpoint {
  providerId: string | null;
  protocol: ModelProtocol;
  baseUrl: string;
  modelId: string;
  apiKey: string;
}

export interface EffectiveModelRuntimeConfig {
  /** null = 主翻译模型未配置（触发远端翻译时必须给出明确「未配置」错误） */
  primary: ModelRuntimeEndpoint | null;
  /** null = 未配置（judgeModel null 跟随主模型；主模型也未配置时为 null） */
  judge: ModelRuntimeEndpoint | null;
  wordLookupMode: WordLookupMode;
}

/**
 * 本机回环端点（Ollama 等）：无 Key 时跳过鉴权（ADR-0013 §1）。
 * 仅限回环地址，刻意不包含局域网私有网段（192.168/10/172.16-31）：
 * 免鉴权直连意味着明文请求无凭据，限定回环可避免把任意内网主机误判为可信本地服务。
 */
export function isLocalEndpoint(baseUrl: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(baseUrl.trim());
}

/** 中性密钥状态：服务商落盘与读取重建前的默认脱敏形态（未配置） */
const NEUTRAL_KEY_STATUS: SecretKeyStatus = {
  configured: false,
  masked: '',
  source: 'unset',
};

/**
 * judgeModel null = 跟随主翻译模型（ADR-0013 §1）：解析语境决策模型引用。
 * 主进程运行时端点解析与诊断自检共用（消除两处 `judgeModel ?? primaryModel` 重复）。
 */
export function resolveJudgeRef(
  cfg: Pick<AppConfig, 'primaryModel' | 'judgeModel'>,
): ModelRef | null {
  return cfg.judgeModel ?? cfg.primaryModel ?? null;
}

/** 可同步字段（SQLite setting 表白名单，ADR-0013：模型域已全部移出） */
type SyncableField = 'theme' | 'language' | 'wordLookupMode' | 'defaultPersonaId';
const SYNCABLE_FIELD_MAP: ReadonlyArray<{
  field: SyncableField;
  settingKey: string;
}> = [
  { field: 'theme', settingKey: SYNCABLE_SETTING_KEYS.UI_THEME },
  { field: 'language', settingKey: SYNCABLE_SETTING_KEYS.UI_LANGUAGE },
  { field: 'wordLookupMode', settingKey: SYNCABLE_SETTING_KEYS.LOOKUP_MODE },
  {
    field: 'defaultPersonaId',
    settingKey: SYNCABLE_SETTING_KEYS.PERSONA_DEFAULT_ID,
  },
];

function readEnvDefault(key: string): string {
  const fromProcess = process.env[key];
  if (typeof fromProcess === 'string' && fromProcess.trim()) {
    return fromProcess.trim();
  }
  return '';
}

function getEnvPrimaryApiKey(): string {
  return readEnvDefault('SNAPWORD_API_KEY') || readEnvDefault('OPENAI_API_KEY');
}

function getEnvJudgeApiKey(): string {
  return readEnvDefault('SNAPWORD_JUDGE_API_KEY');
}

function getEnvJudgeProtocol(): ModelProtocol | null {
  const raw = readEnvDefault('SNAPWORD_JUDGE_PROVIDER');
  if (raw === 'typesafe') return 'typesafe-systemone';
  if (raw === 'openai') return 'openai-compatible';
  return null;
}

/** ConfigService 依赖的密钥存储子集（非可选项，测试可注入 mock） */
export type SecretStoreLike = Pick<
  SecretStorageService,
  | 'getDeviceId'
  | 'isSettingMigrated'
  | 'markSettingMigrated'
  | 'getProviderKey'
  | 'setProviderKey'
  | 'clearProviderKey'
  | 'clearAllSecrets'
>;

/** 已安装端侧模型 ID 列表解析器（#107 预留接缝，#108 接入真实下载目录） */
export type LocalModelsResolver = () => readonly string[];

/** ConfigService 可注入依赖（测试隔离：临时目录 store + mock 密钥存储 + 端侧已安装模型解析器） */
export interface ConfigServiceDeps {
  settingRepo?: SettingRepository;
  store?: Pick<ConfigStore, 'getAll' | 'set' | 'reset'>;
  secrets?: SecretStoreLike;
  listInstalledLocalModels?: LocalModelsResolver;
}

/**
 * 运行时解析优先级（ADR-0013 §3 / ADR-0007）：
 * 环境变量 > modelOverride（测试注入） > 场景指派（judgeModel null 回退 primary）> 未配置。
 */
export class ConfigService {
  private readonly logger = getLogManager().scoped(this);
  private readonly settingRepo: SettingRepository;
  private readonly customStore?: Pick<ConfigStore, 'getAll' | 'set' | 'reset'>;
  private readonly customSecrets?: SecretStoreLike;
  private localModelsResolver: LocalModelsResolver;

  constructor(deps: ConfigServiceDeps = {}) {
    this.settingRepo = deps.settingRepo ?? new SettingRepository();
    this.customStore = deps.store;
    this.customSecrets = deps.secrets;
    this.localModelsResolver = deps.listInstalledLocalModels ?? (() => []);
  }

  /** 注册或替换本机已安装端侧模型解析器（供 #108 本地模型管理器在启动期挂载） */
  setLocalModelsResolver(resolver: LocalModelsResolver): void {
    this.localModelsResolver = resolver;
  }

  private resolveInstalledLocalModels(): string[] {
    let raw: readonly string[];
    try {
      raw = this.localModelsResolver();
    } catch {
      return [];
    }
    const seen = new Set<string>();
    const models: string[] = [];
    for (const item of raw) {
      const id = typeof item === 'string' ? item.trim() : '';
      if (id && !seen.has(id) && models.length < 100) {
        seen.add(id);
        models.push(id);
      }
    }
    return models;
  }

  /** 构造系统内置端侧模型服务商（不可删除、免 Base URL 与 API Key、模型列表动态反映本机已安装权重） */
  private buildBuiltinLocalProvider(): ModelProviderDto {
    return {
      ...BUILTIN_LOCAL_PROVIDER_BASE,
      models: this.resolveInstalledLocalModels(),
      apiKeyStatus: NEUTRAL_KEY_STATUS,
    };
  }

  /** 合并系统内置端侧服务商与用户服务商（去重防御磁盘手改残留） */
  private mergeProvidersWithoutSecrets(cfg: AppConfig): ModelProviderDto[] {
    const userProviders = cfg.providers.filter((provider) => provider.id !== LOCAL_LLM_PROVIDER_ID);
    return [this.buildBuiltinLocalProvider(), ...userProviders];
  }

  private get store(): Pick<ConfigStore, 'getAll' | 'set' | 'reset'> {
    return this.customStore ?? getAppConfigStore();
  }

  private get secrets(): SecretStoreLike {
    return this.customSecrets ?? secretStorageService;
  }

  /**
   * 数据库就绪后调用：
   * 1. 若旧版 config.json 存在非默认可同步项且尚未迁移，一次性写入 vocab.db 的 setting 表
   * 2. 以 setting 表为权威真相回填 ConfigStore，确保多端/导入恢复后的设置立即生效
   */
  syncFromDatabase(): void {
    const store = this.store;
    const deviceId = this.secrets.getDeviceId();
    const current = store.getAll();

    try {
      if (!this.secrets.isSettingMigrated()) {
        for (const { field, settingKey } of SYNCABLE_FIELD_MAP) {
          const existing = this.settingRepo.getSetting(settingKey);
          const localVal = current[field];
          const defaultVal = DEFAULT_CONFIG[field];
          if (!existing && localVal !== defaultVal) {
            this.settingRepo.setSetting(settingKey, localVal as JsonValue, deviceId);
          }
        }
        this.secrets.markSettingMigrated();
      }

      const dbSettings = this.settingRepo.getAllSettings();
      if (dbSettings.length === 0) return;

      const byKey = new Map(dbSettings.map((s) => [s.key, s.value]));
      const patch: Partial<AppConfig> = {};

      for (const { field, settingKey } of SYNCABLE_FIELD_MAP) {
        if (byKey.has(settingKey)) {
          (patch as Record<string, unknown>)[field] = byKey.get(settingKey);
        }
      }

      if (Object.keys(patch).length > 0) {
        const updated = store.set(patch);
        getTrayManager().updateLanguage(updated.language);
      }
    } catch (err) {
      this.logger.warn('Failed to sync settings with SQLite setting table:', err);
    }
  }

  /**
   * 配置读取（含渲染进程可见形态）：
   * providers 逐条重建脱敏 apiKeyStatus（环境变量覆盖时来源标 env，
   * 供设置页展示「当前生效凭据来自环境变量」），永不含明文或密文。
   * 各服务商密钥一次性批量解密建 Map，避免逐条跨进程 DPAPI 解密（N+1）。
   */
  getConfig(): AppConfig {
    const base = this.store.getAll();
    const userProviders = base.providers.filter(
      (provider) => provider.id !== LOCAL_LLM_PROVIDER_ID,
    );
    const keysById = new Map(
      userProviders.map((provider) => [provider.id, this.secrets.getProviderKey(provider.id)]),
    );
    return {
      ...base,
      providers: [
        this.buildBuiltinLocalProvider(),
        ...userProviders.map((provider) => ({
          ...provider,
          apiKeyStatus: this.buildProviderKeyStatus(provider.id, base, keysById),
        })),
      ],
    };
  }

  /**
   * 轻量读取当前场景模型指派快照（不触发服务商池 DPAPI 解密，供划词圆点投机预热等热路径消费）。
   */
  getModelAssignmentsSnapshot(): Pick<AppConfig, 'primaryModel' | 'judgeModel'> {
    const base = this.store.getAll();
    return {
      primaryModel: base.primaryModel,
      judgeModel: base.judgeModel,
    };
  }

  private buildProviderKeyStatus(
    providerId: string,
    cfg: AppConfig,
    keysById: ReadonlyMap<string, string>,
  ): SecretKeyStatus {
    if (providerId === LOCAL_LLM_PROVIDER_ID) {
      return NEUTRAL_KEY_STATUS;
    }
    // 环境变量优先（ADR-0007）：仅覆盖「当前被场景指派引用」的服务商槽位
    const envPrimary = getEnvPrimaryApiKey();
    const envJudge = getEnvJudgeApiKey();
    const primaryRefId = cfg.primaryModel?.providerId ?? null;
    // judgeModel null = 跟随主模型，凭据覆盖同样跟随
    const judgeRefId = cfg.judgeModel?.providerId ?? primaryRefId;

    if (envPrimary && providerId === primaryRefId) {
      return {
        configured: true,
        masked: maskSecretValue(envPrimary),
        source: 'env',
      };
    }
    if (envJudge && providerId === judgeRefId) {
      return {
        configured: true,
        masked: maskSecretValue(envJudge),
        source: 'env',
      };
    }

    const saved = keysById.get(providerId);
    if (saved) {
      return {
        configured: true,
        masked: maskSecretValue(saved),
        source: 'saved',
      };
    }

    return NEUTRAL_KEY_STATUS;
  }

  /**
   * 主进程内部专用：返回运行时解析后的模型端点（含明文密钥），
   * 严禁通过 IPC 返回给渲染进程。
   * 解析失败（无指派 / 指向不存在的服务商）返回 null，由调用方给出「未配置」错误。
   *
   * translateOverride（modelOverride，ADR-0013 §3 / 工单 #64）：仅本次主翻译请求，
   * 优先级 env（Base URL / 模型目标）> override > 场景指派；不写回持久化指派。
   * 指向不存在的服务商/模型或协议无 translate 能力时抛校验错误（INVALID_ARGUMENT）。
   */
  getEffectiveModelRuntimeConfig(translateOverride?: ModelRef): EffectiveModelRuntimeConfig {
    const cfg = this.store.getAll();
    const providersById = this.buildProvidersById(cfg);

    const primaryRef = cfg.primaryModel ?? null;
    // env 目标（Base URL / 模型）激活时 modelOverride 让位（env 优先）
    const envPrimaryTargetActive =
      readEnvDefault('SNAPWORD_API_BASE_URL') || readEnvDefault('SNAPWORD_API_MODEL');
    const primary =
      translateOverride && !envPrimaryTargetActive
        ? this.resolveOverrideEndpoint(translateOverride, providersById)
        : this.resolveEndpoint({
            ref: primaryRef,
            provider: primaryRef ? (providersById.get(primaryRef.providerId) ?? null) : null,
            baseUrlEnv: readEnvDefault('SNAPWORD_API_BASE_URL'),
            modelEnv: readEnvDefault('SNAPWORD_API_MODEL'),
            apiKeyEnv: getEnvPrimaryApiKey(),
            protocolEnv: null,
            fallbackProtocol: 'openai-compatible',
          });

    const judgeRef = resolveJudgeRef(cfg);
    const judge = this.resolveEndpoint({
      ref: judgeRef,
      provider: judgeRef ? (providersById.get(judgeRef.providerId) ?? null) : null,
      baseUrlEnv: readEnvDefault('SNAPWORD_JUDGE_BASE_URL'),
      modelEnv: readEnvDefault('SNAPWORD_JUDGE_MODEL'),
      apiKeyEnv: getEnvJudgeApiKey(),
      protocolEnv: getEnvJudgeProtocol(),
      fallbackProtocol: 'openai-compatible',
    });

    return { primary, judge, wordLookupMode: cfg.wordLookupMode };
  }

  /** 服务商池 → id 索引 Map（运行时端点解析与指派校验共用，包含内置端侧引擎并避免重复构建） */
  private buildProvidersById(cfg: AppConfig): Map<string, ModelProviderDto> {
    return new Map(
      this.mergeProvidersWithoutSecrets(cfg).map((provider) => [provider.id, provider]),
    );
  }

  /** 服务商存在性校验：不存在即抛 NOT_FOUND（服务商池写链路统一入口） */
  private requireProvider(cfg: AppConfig, providerId: string): ModelProviderDto {
    const provider = cfg.providers.find((item) => item.id === providerId);
    if (!provider) {
      throw new AppError(`服务商不存在：${providerId}`, ErrorCode.NOT_FOUND);
    }
    return provider;
  }

  /**
   * 解析 modelOverride 指定的主翻译端点（仅本次请求生效，不写回持久化指派）：
   * 指向不存在的服务商/模型或协议无 translate 能力（typesafe-systemone）时拒绝。
   */
  private resolveOverrideEndpoint(
    ref: ModelRef,
    providersById: Map<
      string,
      { id: string; protocol: ModelProtocol; baseUrl: string; models: string[] }
    >,
  ): ModelRuntimeEndpoint | null {
    const provider = providersById.get(ref.providerId);
    if (!provider) {
      throw new AppError(`重译模型所指服务商不存在：${ref.providerId}`, ErrorCode.INVALID_ARGUMENT);
    }
    if (!provider.models.includes(ref.modelId)) {
      throw new AppError(
        `重译模型不在该服务商的模型列表中：${ref.modelId}`,
        ErrorCode.INVALID_ARGUMENT,
      );
    }
    assertProtocolCapability(provider.protocol, 'translate', '主翻译模型');
    const modelId = ref.modelId.trim();
    if (!modelId) return null;
    if (provider.protocol === LOCAL_LLM_PROTOCOL) {
      return {
        providerId: provider.id,
        protocol: LOCAL_LLM_PROTOCOL,
        baseUrl: '',
        modelId,
        apiKey: '',
      };
    }
    const baseUrl = provider.baseUrl.trim();
    if (!baseUrl) return null;
    return {
      providerId: provider.id,
      protocol: provider.protocol,
      baseUrl,
      modelId,
      // env 凭据优先（ADR-0007），否则用该服务商已保存密钥
      apiKey: getEnvPrimaryApiKey() || this.secrets.getProviderKey(provider.id),
    };
  }

  private resolveEndpoint(args: {
    ref: ModelRef | null;
    provider: { id: string; protocol: ModelProtocol; baseUrl: string } | null;
    baseUrlEnv: string;
    modelEnv: string;
    apiKeyEnv: string;
    protocolEnv: ModelProtocol | null;
    fallbackProtocol: ModelProtocol;
  }): ModelRuntimeEndpoint | null {
    const protocol =
      args.protocolEnv ??
      (args.baseUrlEnv ? args.fallbackProtocol : args.provider?.protocol) ??
      args.fallbackProtocol;
    const modelId = (args.modelEnv || args.ref?.modelId || '').trim();
    if (!modelId) return null;

    if (protocol === LOCAL_LLM_PROTOCOL) {
      return {
        providerId: args.provider?.id ?? LOCAL_LLM_PROVIDER_ID,
        protocol: LOCAL_LLM_PROTOCOL,
        baseUrl: '',
        modelId,
        apiKey: '',
      };
    }

    const baseUrl = (args.baseUrlEnv || args.provider?.baseUrl || '').trim();
    if (!baseUrl) return null;

    const apiKey =
      args.apiKeyEnv || (args.provider ? this.secrets.getProviderKey(args.provider.id) : '');

    return {
      providerId: args.provider?.id ?? null,
      protocol,
      baseUrl,
      modelId,
      apiKey,
    };
  }

  /**
   * 主进程内部专用：读取服务商已保存密钥明文（解密失败/未保存返回空串）。
   * 仅供连通性测试等主进程内场景使用，严禁经 IPC 外泄。
   */
  getProviderApiKey(providerId: string): string {
    return this.resolveProviderApiKey(this.store.getAll(), providerId);
  }

  /**
   * 按运行态口径仲裁服务商密钥：env > 已保存密文。
   * env 仅覆盖「当前被场景指派引用」的服务商槽位（与 buildProviderKeyStatus 脱敏状态判定一致），
   * 保证设置页「测试连接 / 拉取模型」与实际翻译请求使用同一把密钥。
   */
  private resolveProviderApiKey(cfg: AppConfig, providerId: string): string {
    if (providerId === LOCAL_LLM_PROVIDER_ID) return '';
    const envPrimary = getEnvPrimaryApiKey();
    const envJudge = getEnvJudgeApiKey();
    const primaryRefId = cfg.primaryModel?.providerId ?? null;
    const judgeRefId = cfg.judgeModel?.providerId ?? primaryRefId;
    if (envPrimary && providerId === primaryRefId) return envPrimary;
    if (envJudge && providerId === judgeRefId) return envJudge;
    return this.secrets.getProviderKey(providerId);
  }

  // ---------- 服务商池（ADR-0013 §5）：本机 config.json 单一归口 ----------

  /**
   * 新增服务商：id 由主进程生成；密钥随后经 set-api-key 通道单独写入。
   */
  createProvider(input: CreateProviderInput): AppConfig {
    const store = this.store;
    const cfg = store.getAll();
    // 信任 crypto.randomUUID() 唯一性：不做不可达的冲突检查（碰撞概率工程上可忽略）
    const id = crypto.randomUUID();
    // 落盘仅存服务商本体（apiKeyStatus 恒为中性默认，读取时由 getConfig 重建脱敏状态）
    store.set({
      providers: [...cfg.providers, { ...input, id, apiKeyStatus: NEUTRAL_KEY_STATUS }],
    });
    this.logger.info('Model provider created:', {
      providerId: id,
      name: input.name,
    });
    return this.getConfig();
  }

  /**
   * 更新服务商（按 id 全量覆盖名称/协议/Base URL/模型列表）：
   * 被引用模型从列表中移除时级联回退 —— primary 指派清空为 null，
   * judge 指派回退 null（跟随主模型）。
   */
  updateProvider(input: UpdateProviderInput): AppConfig {
    if (input.id === LOCAL_LLM_PROVIDER_ID) {
      throw new AppError(
        '内置端侧引擎服务商不可修改协议、地址或模型列表',
        ErrorCode.INVALID_OPERATION,
      );
    }
    const store = this.store;
    const cfg = store.getAll();
    this.requireProvider(cfg, input.id);

    const patch: Partial<AppConfig> = {
      providers: cfg.providers.map((p) =>
        p.id === input.id ? { ...input, apiKeyStatus: NEUTRAL_KEY_STATUS } : p,
      ),
    };
    // 级联回退：模型被移除，或协议变更后不再具备该场景能力（否则会留到翻译期才抛错）
    const capabilities = MODEL_PROTOCOL_CAPABILITIES[input.protocol];
    if (
      cfg.primaryModel?.providerId === input.id &&
      (!input.models.includes(cfg.primaryModel.modelId) || !capabilities.includes('translate'))
    ) {
      patch.primaryModel = null;
    }
    if (
      cfg.judgeModel?.providerId === input.id &&
      (!input.models.includes(cfg.judgeModel.modelId) || !capabilities.includes('judge'))
    ) {
      patch.judgeModel = null;
    }
    store.set(patch);
    this.logger.info('Model provider updated:', { providerId: input.id });
    return this.getConfig();
  }

  /**
   * 删除服务商：联动清除其加密密文并级联回退场景指派（primary 清空、judge 跟随主模型）。
   */
  deleteProvider(input: DeleteProviderInput): AppConfig {
    if (input.providerId === LOCAL_LLM_PROVIDER_ID) {
      throw new AppError('内置端侧引擎服务商不可删除', ErrorCode.INVALID_OPERATION);
    }
    const store = this.store;
    const cfg = store.getAll();
    this.requireProvider(cfg, input.providerId);

    const patch: Partial<AppConfig> = {
      providers: cfg.providers.filter((p) => p.id !== input.providerId),
    };
    if (cfg.primaryModel?.providerId === input.providerId) patch.primaryModel = null;
    if (cfg.judgeModel?.providerId === input.providerId) patch.judgeModel = null;
    store.set(patch);
    this.secrets.clearProviderKey(input.providerId);
    this.logger.info('Model provider deleted:', {
      providerId: input.providerId,
    });
    return this.getConfig();
  }

  /**
   * 按 providerId 单向写入 / 清除 API Key（null 或空串 = 清除）：
   * 密文只进 secrets.json，永不回传明文或密文给渲染进程。
   */
  setProviderApiKey(input: SetProviderApiKeyInput): AppConfig {
    if (input.providerId === LOCAL_LLM_PROVIDER_ID) {
      throw new AppError('内置端侧引擎无需配置 API Key', ErrorCode.INVALID_OPERATION);
    }
    const cfg = this.store.getAll();
    this.requireProvider(cfg, input.providerId);
    this.secrets.setProviderKey(input.providerId, input.apiKey);
    this.logger.info('Provider API key updated:', {
      providerId: input.providerId,
      apiKeyCleared: input.apiKey == null,
    });
    return this.getConfig();
  }

  /**
   * 更新场景模型指派（primaryModel / judgeModel）：
   * null 语义 —— primaryModel null = 未选择；judgeModel null = 跟随主模型。
   * 指派必须指向服务商池中真实存在的模型，否则拒绝。
   */
  updateModelAssignments(input: UpdateModelAssignmentsInput): AppConfig {
    const store = this.store;
    const cfg = store.getAll();
    const providersById = this.buildProvidersById(cfg);

    const patch: Partial<AppConfig> = {};
    if (input.primaryModel !== undefined) {
      if (input.primaryModel !== null) {
        this.assertModelRefValid(input.primaryModel, providersById, '主翻译模型', 'translate');
      }
      patch.primaryModel = input.primaryModel;
    }
    if (input.judgeModel !== undefined) {
      if (input.judgeModel !== null) {
        this.assertModelRefValid(input.judgeModel, providersById, '语境决策模型', 'judge');
      }
      patch.judgeModel = input.judgeModel;
    }
    store.set(patch);
    this.logger.info('Model assignments updated:', {
      primaryModel: patch.primaryModel ? patch.primaryModel.modelId : undefined,
      judgeModel: patch.judgeModel === null ? '(follow primary)' : patch.judgeModel?.modelId,
    });
    return this.getConfig();
  }

  /**
   * 端侧模型删除后的场景指派级联回退（#108）：
   * - 若主翻译指派指向被删端侧模型，安全回退为 null（未选择）；
   * - 若语境决策指派指向被删端侧模型，安全回退为 null（跟随主翻译模型）；
   * - 返回最新完整 AppConfig（内置 snapword-local.models 同步反映剩余已安装模型）。
   */
  reconcileRemovedLocalModel(modelId: string): AppConfig {
    const store = this.store;
    const cfg = store.getAll();
    const patch: Partial<AppConfig> = {};

    if (
      cfg.primaryModel?.providerId === LOCAL_LLM_PROVIDER_ID &&
      cfg.primaryModel.modelId === modelId
    ) {
      patch.primaryModel = null;
    }
    if (
      cfg.judgeModel?.providerId === LOCAL_LLM_PROVIDER_ID &&
      cfg.judgeModel.modelId === modelId
    ) {
      patch.judgeModel = null;
    }

    if (Object.keys(patch).length > 0) {
      store.set(patch);
      this.logger.info('Cascaded local model removal to assignments:', {
        modelId,
        resetPrimary: patch.primaryModel === null,
        resetJudge: patch.judgeModel === null,
      });
    }
    return this.getConfig();
  }

  private assertModelRefValid(
    ref: ModelRef,
    providersById: Map<string, { protocol: ModelProtocol; models: string[] }>,
    label: string,
    requiredCapability: ModelCapability,
  ): void {
    const provider = providersById.get(ref.providerId);
    if (!provider) {
      throw new AppError(
        `${label}指派无效：服务商 ${ref.providerId} 不存在`,
        ErrorCode.INVALID_ARGUMENT,
      );
    }
    if (!provider.models.includes(ref.modelId)) {
      throw new AppError(
        `${label}指派无效：模型 ${ref.modelId} 不在服务商模型列表中`,
        ErrorCode.INVALID_ARGUMENT,
      );
    }
    // 协议能力表校验（ADR-0013 / 工单 #64）：如 typesafe-systemone 不可被指派为主翻译模型
    assertProtocolCapability(provider.protocol, requiredCapability, label);
  }

  updateConfig(input: UpdateConfigInput): AppConfig {
    // 1. 开机自启变更优先同步底层操作系统；失败直接阻断落盘并由 Controller 向上抛出
    if (input.autoLaunch !== undefined) {
      autoLaunchService.setAutoLaunch(input.autoLaunch);
    }

    // 2. 更新 ConfigStore（服务商池 / 场景指派 / 密钥均不经本通道，见对应专用方法）
    const updated = Object.keys(input).length > 0 ? this.store.set(input) : this.store.getAll();

    // 3. 将可同步字段写入 vocab.db setting 表（带 rev/updated_at/origin_device）
    const deviceId = this.secrets.getDeviceId();
    for (const { field, settingKey } of SYNCABLE_FIELD_MAP) {
      if (field in input && input[field] !== undefined) {
        try {
          this.settingRepo.setSetting(settingKey, updated[field] as JsonValue, deviceId);
        } catch (err) {
          this.logger.warn(`Failed to persist syncable setting "${settingKey}" to DB:`, err);
        }
      }
    }

    if (input.language !== undefined) {
      // 语言偏好变更即时同步托盘菜单文案
      getTrayManager().updateLanguage(input.language);
    }
    this.pushDotAppearance(updated);

    this.logger.info('App config updated:', input);
    return this.getConfig();
  }

  resetConfig(): AppConfig {
    // 恢复默认配置时联动清除底层操作系统自启项；
    // 与 updateConfig 不同，重置的目标是「尽力回到可用状态」，
    // 系统调用失败只降级告警，不能中断后续的配置/主题/托盘恢复
    try {
      autoLaunchService.setAutoLaunch(false);
    } catch (err) {
      this.logger.warn('Failed to clear OS login item during reset; continuing:', err);
    }
    const reset = this.store.reset();
    // 清空全部服务商密文（deviceId 保留，见 secret-storage 语义说明）
    this.secrets.clearAllSecrets();

    // 按 data-model.md §6.4：恢复默认显式写入 setting 表以传播给未来多端同步
    const deviceId = this.secrets.getDeviceId();
    for (const { field, settingKey } of SYNCABLE_FIELD_MAP) {
      try {
        const val = field === 'defaultPersonaId' ? DEFAULT_PERSONA_ID : reset[field];
        this.settingRepo.setSetting(settingKey, val as JsonValue, deviceId);
      } catch {
        // DB 未就绪时静默
      }
    }

    getTrayManager().updateLanguage(reset.language);
    this.pushDotAppearance(reset);
    this.logger.info('App config reset to defaults');
    return this.getConfig();
  }

  /**
   * 圆点外观（显示 Logo / 反色）变更即时推送到原生圆点，下一拍出现即生效，无需重启。
   * 取词子进程尚未就绪时静默忽略，待其握手完成后由 capture-supervisor 从配置读取并补推。
   */
  private pushDotAppearance(config: AppConfig): void {
    try {
      getCaptureSupervisorModule().setDotAppearance(config.dotShowLogo, config.dotInverted);
    } catch {
      // 取词服务尚未初始化时忽略
    }
  }
}

export const configService = new ConfigService();
