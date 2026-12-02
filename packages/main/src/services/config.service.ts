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
import { getCaptureSupervisorModule } from '../modules/capture-supervisor.module';
import { getAppConfigStore } from '../modules/config.module';
import { getLogManager } from '../modules/log.module';
import { applyNativeThemeSource } from '../modules/native-theme.module';
import { getTrayManager } from '../modules/tray.module';
import { autoLaunchService } from './auto-launch.service';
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
    // 生效优先级：环境变量 > 用户设置页保存 > 未配置（ADR-0007）
    const fromEnv = slot === 'api' ? getEnvPrimaryApiKey() : getEnvJudgeApiKey();
    if (fromEnv) {
      return {
        configured: true,
        masked: maskSecretValue(fromEnv),
        source: 'env',
      };
    }

    const saved = secretStorageService.getSecret(slot);
    if (saved) {
      return {
        configured: true,
        masked: maskSecretValue(saved),
        source: 'saved',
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
   * 主进程内部专用：返回合并优先级（环境变量 > 设置页 > 默认值，ADR-0007）后的模型运行态配置
   * 严禁通过 IPC 返回给渲染进程
   */
  getEffectiveModelRuntimeConfig(): EffectiveModelRuntimeConfig {
    const cfg = getAppConfigStore().getAll();

    const apiKey = getEnvPrimaryApiKey() || secretStorageService.getSecret('api');
    const apiBaseUrl =
      readEnvDefault('SNAPWORD_API_BASE_URL') ||
      cfg.apiBaseUrl.trim() ||
      'https://token.sensenova.cn/v1';
    const apiModel =
      readEnvDefault('SNAPWORD_API_MODEL') || cfg.apiModel.trim() || 'sensenova-6.8-flash-lite';

    const judgeApiKey = getEnvJudgeApiKey() || secretStorageService.getSecret('judge');
    const judgeBaseUrl =
      readEnvDefault('SNAPWORD_JUDGE_BASE_URL') ||
      cfg.judgeBaseUrl.trim() ||
      'https://api.typesafe.ai';
    const judgeModel =
      readEnvDefault('SNAPWORD_JUDGE_MODEL') || cfg.judgeModel.trim() || 'jev-latest';

    const envJudgeProvider = readEnvDefault('SNAPWORD_JUDGE_PROVIDER');
    const judgeProvider: JudgeProviderMode =
      envJudgeProvider === 'openai' || envJudgeProvider === 'typesafe'
        ? envJudgeProvider
        : cfg.judgeProvider || DEFAULT_JUDGE_PROVIDER;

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

    // 1. 开机自启变更优先同步底层操作系统；失败直接阻断落盘并由 Controller 向上抛出
    if (plainPatch.autoLaunch !== undefined) {
      autoLaunchService.setAutoLaunch(plainPatch.autoLaunch);
    }

    // 2. 敏感凭据优先落入 safeStorage（不可用时直接抛错阻断，绝不写明文）
    if (apiKey !== undefined) {
      secretStorageService.setSecret('api', apiKey);
    }
    if (judgeApiKey !== undefined) {
      secretStorageService.setSecret('judge', judgeApiKey);
    }

    // 3. 更新 ConfigStore
    const updated =
      Object.keys(plainPatch).length > 0
        ? getAppConfigStore().set(plainPatch)
        : getAppConfigStore().getAll();

    // 4. 将可同步字段写入 vocab.db setting 表（带 rev/updated_at/origin_device）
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
      // 主题偏好变更即时同步系统级主题（nativeTheme），无需重启即原生 UI 生效
      applyNativeThemeSource(plainPatch.theme);
    }
    if (plainPatch.language !== undefined) {
      // 语言偏好变更即时同步托盘菜单文案
      getTrayManager().updateLanguage(plainPatch.language);
    }
    this.pushDotAppearance(updated);

    // 日志严格脱敏：绝不记录 apiKey / judgeApiKey
    this.logger.info('App config updated:', {
      ...plainPatch,
      apiKeyUpdated: apiKey !== undefined,
      judgeApiKeyUpdated: judgeApiKey !== undefined,
    });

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
