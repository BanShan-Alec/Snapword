import {
  DEFAULT_JUDGE_PROVIDER,
  DEFAULT_PERSONA_ID,
  type JudgeProviderMode,
  SYNCABLE_SETTING_KEYS,
  type WordLookupMode,
} from '@app/shared/constants/preferences';
import {
  type AppConfig,
  DEFAULT_CONFIG,
  type SecretKeyStatus,
  type UpdateConfigInput,
} from '@app/shared/schemas/config';
import { SettingRepository } from '../db/repository';
import type { JsonValue } from '../db/schema';
import { getAppConfigStore } from '../modules/config.module';
import { getLogManager } from '../modules/log.module';
import { applyNativeThemeSource } from '../modules/native-theme.module';
import { getTrayManager } from '../modules/tray.module';
import { maskSecretValue, secretStorageService } from './secret-storage.service';

export interface EffectiveModelRuntimeConfig {
  apiBaseUrl: string;
  apiKey: string;
  apiModel: string;
  apiTemperature: number;
  apiTimeoutMs: number;
  judgeProvider: JudgeProviderMode;
  judgeBaseUrl: string;
  judgeApiKey: string;
  judgeModel: string;
  wordLookupMode: WordLookupMode;
}

const SYNCABLE_FIELD_MAP: ReadonlyArray<{
  field: keyof AppConfig;
  settingKey: string;
}> = [
  { field: 'theme', settingKey: SYNCABLE_SETTING_KEYS.UI_THEME },
  { field: 'language', settingKey: SYNCABLE_SETTING_KEYS.UI_LANGUAGE },
  { field: 'wordLookupMode', settingKey: SYNCABLE_SETTING_KEYS.LOOKUP_MODE },
  { field: 'apiModel', settingKey: SYNCABLE_SETTING_KEYS.API_MODEL },
  { field: 'apiTemperature', settingKey: SYNCABLE_SETTING_KEYS.API_TEMPERATURE },
  { field: 'apiTimeoutMs', settingKey: SYNCABLE_SETTING_KEYS.API_TIMEOUT_MS },
  { field: 'judgeProvider', settingKey: SYNCABLE_SETTING_KEYS.JUDGE_PROVIDER },
  { field: 'judgeModel', settingKey: SYNCABLE_SETTING_KEYS.JUDGE_MODEL },
  { field: 'defaultPersonaId', settingKey: SYNCABLE_SETTING_KEYS.PERSONA_DEFAULT_ID },
];

function readEnvDefault(key: string): string {
  const fromProcess = process.env[key];
  if (typeof fromProcess === 'string' && fromProcess.trim()) {
    return fromProcess.trim();
  }
  if (typeof __ENV_DEFAULTS__ !== 'undefined') {
    const val = __ENV_DEFAULTS__[key as keyof typeof __ENV_DEFAULTS__];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

function getEnvPrimaryApiKey(): string {
  return readEnvDefault('SNAPWORD_API_KEY') || readEnvDefault('OPENAI_API_KEY');
}

function getEnvJudgeApiKey(): string {
  return readEnvDefault('SNAPWORD_JUDGE_API_KEY');
}

export class ConfigService {
  private readonly logger = getLogManager().scoped(this);
  private readonly settingRepo: SettingRepository;

  constructor(settingRepo: SettingRepository = new SettingRepository()) {
    this.settingRepo = settingRepo;
  }

  private buildKeyStatus(slot: 'api' | 'judge'): SecretKeyStatus {
    const saved = secretStorageService.getSecret(slot);
    if (saved) {
      return {
        configured: true,
        masked: maskSecretValue(saved),
        source: 'saved',
      };
    }

    const fromEnv = slot === 'api' ? getEnvPrimaryApiKey() : getEnvJudgeApiKey();
    if (fromEnv) {
      return {
        configured: true,
        masked: maskSecretValue(fromEnv),
        source: 'env',
      };
    }

    return {
      configured: false,
      masked: '',
      source: 'unset',
    };
  }

  /**
   * 数据库就绪后调用：
   * 1. 若旧版 config.json 存在非默认可同步项且尚未迁移，一次性写入 vocab.db 的 setting 表
   * 2. 以 setting 表为权威真相回填 ConfigStore，确保多端/导入恢复后的设置立即生效
   */
  syncFromDatabase(): void {
    const store = getAppConfigStore();
    const deviceId = secretStorageService.getDeviceId();
    const current = store.getAll();

    try {
      if (!secretStorageService.isSettingMigrated()) {
        for (const { field, settingKey } of SYNCABLE_FIELD_MAP) {
          const existing = this.settingRepo.getSetting(settingKey);
          const localVal = current[field];
          const defaultVal = DEFAULT_CONFIG[field];
          if (!existing && localVal !== defaultVal) {
            this.settingRepo.setSetting(settingKey, localVal as JsonValue, deviceId);
          }
        }
        secretStorageService.markSettingMigrated();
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
        applyNativeThemeSource(updated.theme);
        getTrayManager().updateLanguage(updated.language);
      }
    } catch (err) {
      this.logger.warn('Failed to sync settings with SQLite setting table:', err);
    }
  }

  getConfig(): AppConfig {
    const base = getAppConfigStore().getAll();
    return {
      ...base,
      apiKeyStatus: this.buildKeyStatus('api'),
      judgeKeyStatus: this.buildKeyStatus('judge'),
    };
  }

  /**
   * 主进程内部专用：返回合并优先级（设置页 > 环境变量 > 默认值）后的模型运行态配置
   * 严禁通过 IPC 返回给渲染进程
   */
  getEffectiveModelRuntimeConfig(): EffectiveModelRuntimeConfig {
    const cfg = getAppConfigStore().getAll();

    const apiKey = secretStorageService.getSecret('api') || getEnvPrimaryApiKey();
    const apiBaseUrl =
      cfg.apiBaseUrl.trim() ||
      readEnvDefault('SNAPWORD_API_BASE_URL') ||
      'https://token.sensenova.cn/v1';
    const apiModel =
      cfg.apiModel.trim() || readEnvDefault('SNAPWORD_API_MODEL') || 'sensenova-6.8-flash-lite';

    const judgeApiKey = secretStorageService.getSecret('judge') || getEnvJudgeApiKey();
    const judgeBaseUrl =
      cfg.judgeBaseUrl.trim() ||
      readEnvDefault('SNAPWORD_JUDGE_BASE_URL') ||
      'https://api.typesafe.ai';
    const judgeModel =
      cfg.judgeModel.trim() || readEnvDefault('SNAPWORD_JUDGE_MODEL') || 'jev-latest';

    const envJudgeProvider = readEnvDefault('SNAPWORD_JUDGE_PROVIDER');
    const judgeProvider: JudgeProviderMode =
      cfg.judgeProvider ||
      (envJudgeProvider === 'openai' || envJudgeProvider === 'typesafe'
        ? envJudgeProvider
        : DEFAULT_JUDGE_PROVIDER);

    return {
      apiBaseUrl,
      apiKey,
      apiModel,
      apiTemperature: cfg.apiTemperature,
      apiTimeoutMs: cfg.apiTimeoutMs,
      judgeProvider,
      judgeBaseUrl,
      judgeApiKey,
      judgeModel,
      wordLookupMode: cfg.wordLookupMode,
    };
  }

  updateConfig(input: UpdateConfigInput): AppConfig {
    const { apiKey, judgeApiKey, ...plainPatch } = input;

    // 1. 敏感凭据优先落入 safeStorage（不可用时直接抛错阻断，绝不写明文）
    if (apiKey !== undefined) {
      secretStorageService.setSecret('api', apiKey);
    }
    if (judgeApiKey !== undefined) {
      secretStorageService.setSecret('judge', judgeApiKey);
    }

    // 2. 更新 ConfigStore
    const updated =
      Object.keys(plainPatch).length > 0
        ? getAppConfigStore().set(plainPatch)
        : getAppConfigStore().getAll();

    // 3. 将可同步字段写入 vocab.db setting 表（带 rev/updated_at/origin_device）
    const deviceId = secretStorageService.getDeviceId();
    for (const { field, settingKey } of SYNCABLE_FIELD_MAP) {
      if (field in plainPatch && plainPatch[field as keyof typeof plainPatch] !== undefined) {
        try {
          this.settingRepo.setSetting(settingKey, updated[field] as JsonValue, deviceId);
        } catch (err) {
          this.logger.warn(`Failed to persist syncable setting "${settingKey}" to DB:`, err);
        }
      }
    }

    if (plainPatch.theme !== undefined) {
      applyNativeThemeSource(plainPatch.theme);
    }
    if (plainPatch.language !== undefined) {
      getTrayManager().updateLanguage(plainPatch.language);
    }

    // 日志严格脱敏：绝不记录 apiKey / judgeApiKey
    this.logger.info('App config updated:', {
      ...plainPatch,
      apiKeyUpdated: apiKey !== undefined,
      judgeApiKeyUpdated: judgeApiKey !== undefined,
    });

    return this.getConfig();
  }

  resetConfig(): AppConfig {
    const reset = getAppConfigStore().reset();
    secretStorageService.clearAllSecrets();

    // 按 data-model.md §6.4：恢复默认显式写入 setting 表以传播给未来多端同步
    const deviceId = secretStorageService.getDeviceId();
    for (const { field, settingKey } of SYNCABLE_FIELD_MAP) {
      try {
        const val = field === 'defaultPersonaId' ? DEFAULT_PERSONA_ID : reset[field];
        this.settingRepo.setSetting(settingKey, val as JsonValue, deviceId);
      } catch {
        // DB 未就绪时静默
      }
    }

    applyNativeThemeSource(reset.theme);
    getTrayManager().updateLanguage(reset.language);
    this.logger.info('App config reset to defaults');
    return this.getConfig();
  }
}

export const configService = new ConfigService();
