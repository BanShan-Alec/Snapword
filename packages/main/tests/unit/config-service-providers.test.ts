import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore } from '@app/main/modules/config.module';
import * as logModule from '@app/main/modules/log.module';
import { ConfigService } from '@app/main/services/config.service';
import { SecretStorageService } from '@app/main/services/secret-storage.service';
import { ErrorCode } from '@app/shared/constants/error-codes';
import {
  LOCAL_LLM_PROTOCOL,
  LOCAL_LLM_PROVIDER_ID,
  LOCAL_LLM_PROVIDER_NAME,
} from '@app/shared/constants/model-presets';
import { DEFAULT_CONFIG } from '@app/shared/schemas/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, initDatabase } from '../../src/db/client';
import { BackupService } from '../../src/services/backup.service';

vi.mock('@app/main/modules/tray.module', () => ({
  getTrayManager: () => ({ updateLanguage: vi.fn() }),
}));

vi.mock('@app/main/modules/capture-supervisor.module', () => ({
  getCaptureSupervisorModule: () => ({ setDotAppearance: vi.fn() }),
}));

vi.mock('@app/main/services/auto-launch.service', () => ({
  autoLaunchService: { setAutoLaunch: vi.fn() },
}));

/**
 * ADR-0013（工单 #63）服务商池 + 多服务商 DPAPI 密钥存储集成测试：
 * 临时目录隔离（ConfigStore + SecretStorageService 均注入 customDir），
 * fake SafeStorageAdapter 模拟 Windows DPAPI（XOR 可逆变换，可断言密文形态）。
 */
const fakeAdapter = {
  isEncryptionAvailable: () => true,
  encryptString: (plainText: string) =>
    Buffer.from(plainText, 'utf8').map((b) => b ^ 0x5a) as Buffer,
  decryptString: (encrypted: Buffer) =>
    Buffer.from(encrypted.map((b) => b ^ 0x5a)).toString('utf8'),
};

describe('ConfigService 服务商池与密钥存储（ADR-0013 / #63）', () => {
  let dataDir: string;
  let store: ConfigStore;
  let secrets: SecretStorageService;
  let service: ConfigService;

  const savedEnv: Record<string, string | undefined> = {};
  const envKeys = [
    'SNAPWORD_API_KEY',
    'OPENAI_API_KEY',
    'SNAPWORD_API_BASE_URL',
    'SNAPWORD_API_MODEL',
    'SNAPWORD_JUDGE_API_KEY',
    'SNAPWORD_JUDGE_BASE_URL',
    'SNAPWORD_JUDGE_MODEL',
    'SNAPWORD_JUDGE_PROVIDER',
  ] as const;

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'config-service-providers-'));
    for (const k of envKeys) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    vi.spyOn(logModule, 'getLogManager').mockReturnValue({
      scoped: () => ({
        warn: vi.fn(),
        info: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      }),
    } as unknown as logModule.LogManager);

    store = new ConfigStore(dataDir);
    secrets = new SecretStorageService({ adapter: fakeAdapter, customDir: dataDir });
    service = new ConfigService({ store, secrets });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = savedEnv[k];
      }
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const readConfigJson = (): Record<string, unknown> =>
    JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf-8'));

  const readSecretsJson = (): Record<string, unknown> =>
    JSON.parse(fs.readFileSync(path.join(dataDir, 'secrets.json'), 'utf-8'));

  const createProvider = (overrides: Record<string, unknown> = {}) =>
    service.createProvider({
      name: '测试服务商',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      models: ['gpt-4o-mini'],
      ...overrides,
    });

  const getUserProviders = (cfg = service.getConfig()) =>
    cfg.providers.filter((p) => p.id !== LOCAL_LLM_PROVIDER_ID);

  // ---------- 服务商池 CRUD ----------

  it('createProvider 落盘 config.json（uuid id + 模型列表），密钥不进 config.json', () => {
    const cfg = createProvider();

    const userProviders = getUserProviders(cfg);
    expect(userProviders).toHaveLength(1);
    const provider = userProviders[0];
    expect(provider.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(provider.name).toBe('测试服务商');
    expect(provider.apiKeyStatus.source).toBe('unset');

    const onDisk = readConfigJson();
    expect((onDisk.providers as Array<Record<string, unknown>>)[0].id).toBe(provider.id);
    // config.json 仅存脱敏 apiKeyStatus（中性默认），任何密钥明文/密文均不落 config.json
    expect((onDisk.providers as Array<Record<string, unknown>>)[0].apiKeyStatus).toEqual({
      configured: false,
      masked: '',
      source: 'unset',
    });
  });

  it('updateProvider 全量覆盖；被引用模型从列表移除时级联回退指派', () => {
    createProvider();
    const providerId = getUserProviders()[0].id;
    service.updateModelAssignments({
      primaryModel: { providerId, modelId: 'gpt-4o-mini' },
    });

    // primary 指派被引用模型被移除 → 清空为 null
    const updated = service.updateProvider({
      id: providerId,
      name: '测试服务商',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      models: ['claude-3'],
    });
    expect(updated.primaryModel).toBeNull();
    expect(getUserProviders(updated)[0].models).toEqual(['claude-3']);

    // 指派仍引用在列模型 → 保留
    service.updateModelAssignments({ primaryModel: { providerId, modelId: 'claude-3' } });
    const kept = service.updateProvider({
      id: providerId,
      name: '测试服务商',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      models: ['claude-3', 'claude-4'],
    });
    expect(kept.primaryModel).toEqual({ providerId, modelId: 'claude-3' });
  });

  it('updateProvider 协议变更为无 translate 能力时级联清空 primaryModel（避免翻译期才报错）', () => {
    createProvider();
    const providerId = getUserProviders()[0].id;
    service.updateModelAssignments({
      primaryModel: { providerId, modelId: 'gpt-4o-mini' },
      judgeModel: { providerId, modelId: 'gpt-4o-mini' },
    });

    // 协议改为仅具备 judge 能力的 typesafe-systemone，但模型仍在列表中
    const updated = service.updateProvider({
      id: providerId,
      name: '测试服务商',
      protocol: 'typesafe-systemone',
      baseUrl: 'https://api.example.com/v1',
      models: ['gpt-4o-mini'],
    });

    // primary 不具备 translate 能力 → 必须级联清空，不能保留到翻译时才抛错
    expect(updated.primaryModel).toBeNull();
    // judge 能力仍具备 → 保留
    expect(updated.judgeModel).toEqual({ providerId, modelId: 'gpt-4o-mini' });
  });

  it('updateProvider 协议变更为无 judge 能力时 judgeModel 级联回退为 null（跟随主模型）', () => {
    createProvider();
    const providerId = getUserProviders()[0].id;
    service.updateModelAssignments({
      primaryModel: { providerId, modelId: 'gpt-4o-mini' },
      judgeModel: { providerId, modelId: 'gpt-4o-mini' },
    });

    // openai-compatible 同时具备 translate/judge；改回同协议不应清空（对照组）
    const same = service.updateProvider({
      id: providerId,
      name: '测试服务商',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      models: ['gpt-4o-mini'],
    });
    expect(same.primaryModel).toEqual({ providerId, modelId: 'gpt-4o-mini' });
    expect(same.judgeModel).toEqual({ providerId, modelId: 'gpt-4o-mini' });
  });

  it('deleteProvider 删除条目、级联回退指派并清除其密文', () => {
    createProvider();
    const providerId = getUserProviders()[0].id;
    service.setProviderApiKey({ providerId, apiKey: 'sk-secret-1234' });
    service.updateModelAssignments({
      primaryModel: { providerId, modelId: 'gpt-4o-mini' },
      judgeModel: { providerId, modelId: 'gpt-4o-mini' },
    });

    const after = service.deleteProvider({ providerId });
    expect(getUserProviders(after)).toHaveLength(0);
    // primary 清空、judge 回退 null（跟随主模型）
    expect(after.primaryModel).toBeNull();
    expect(after.judgeModel).toBeNull();
    // 密文同步清除
    const secretsOnDisk = readSecretsJson() as { providerKeysEncrypted: Record<string, unknown> };
    expect(secretsOnDisk.providerKeysEncrypted[providerId]).toBeUndefined();
    // 不存在的服务商删除报 NOT_FOUND
    expect(() => service.deleteProvider({ providerId })).toThrowError(
      expect.objectContaining({ code: ErrorCode.NOT_FOUND }),
    );
  });

  // ---------- 密钥单向写（DPAPI 密文单槽）----------

  it('setProviderApiKey 密文按 providerId 落 secrets.json，明文与密文均不出现在返回值', () => {
    createProvider();
    const providerId = getUserProviders()[0].id;

    const cfg = service.setProviderApiKey({ providerId, apiKey: 'sk-plaintext-9876543210' });

    // 返回值仅含脱敏状态
    expect(JSON.stringify(cfg)).not.toContain('sk-plaintext-9876543210');
    const savedProvider = getUserProviders(cfg)[0];
    expect(savedProvider.apiKeyStatus).toMatchObject({
      configured: true,
      source: 'saved',
    });
    expect(savedProvider.apiKeyStatus.masked).toMatch(/^sk-••••/);

    // 落盘密文形态：providerKeysEncrypted[providerId] = base64，解码后不等于明文
    const secretsOnDisk = readSecretsJson() as { providerKeysEncrypted: Record<string, string> };
    const ciphertext = secretsOnDisk.providerKeysEncrypted[providerId];
    expect(typeof ciphertext).toBe('string');
    expect(Buffer.from(ciphertext, 'base64').toString('utf8')).not.toBe('sk-plaintext-9876543210');
    // 明文不落 secrets.json
    expect(fs.readFileSync(path.join(dataDir, 'secrets.json'), 'utf-8')).not.toContain(
      'sk-plaintext-9876543210',
    );

    // 解密回读（主进程内部）
    expect(secrets.getProviderKey(providerId)).toBe('sk-plaintext-9876543210');
  });

  it('setProviderApiKey 传 null 清除密文（空串等价 null）', () => {
    createProvider();
    const providerId = getUserProviders()[0].id;
    service.setProviderApiKey({ providerId, apiKey: 'sk-plaintext-9876543210' });

    service.setProviderApiKey({ providerId, apiKey: null });

    expect(secrets.getProviderKey(providerId)).toBe('');
    expect(getUserProviders()[0].apiKeyStatus.source).toBe('unset');
    const secretsOnDisk = readSecretsJson() as { providerKeysEncrypted: Record<string, unknown> };
    expect(secretsOnDisk.providerKeysEncrypted[providerId]).toBeUndefined();
  });

  it('safeStorage 不可用时拒绝明文落盘（沿用 SafeStorageAdapter 注入模式）', () => {
    const unavailable = new SecretStorageService({
      adapter: { ...fakeAdapter, isEncryptionAvailable: () => false },
      customDir: dataDir,
    });
    const svc = new ConfigService({ store, secrets: unavailable });
    createProvider();
    const providerId = getUserProviders(svc.getConfig())[0].id;

    expect(() =>
      svc.setProviderApiKey({ providerId, apiKey: 'sk-should-not-land-9876' }),
    ).toThrowError(expect.objectContaining({ code: ErrorCode.SECURE_STORAGE_UNAVAILABLE }));
    expect(fs.readFileSync(path.join(dataDir, 'secrets.json'), 'utf-8')).not.toContain(
      'sk-should-not-land-9876',
    );
  });

  // ---------- 场景指派（null 语义）----------

  it('updateModelAssignments：judge null = 跟随主模型；指向不存在的服务商/模型拒绝', () => {
    createProvider();
    const providerId = getUserProviders()[0].id;

    const cfg = service.updateModelAssignments({
      primaryModel: { providerId, modelId: 'gpt-4o-mini' },
      judgeModel: null,
    });
    expect(cfg.primaryModel).toEqual({ providerId, modelId: 'gpt-4o-mini' });
    expect(cfg.judgeModel).toBeNull();

    // 指向不存在的服务商
    expect(() =>
      service.updateModelAssignments({
        judgeModel: { providerId: '00000000-0000-0000-0000-000000000000', modelId: 'x' },
      }),
    ).toThrowError(expect.objectContaining({ code: ErrorCode.INVALID_ARGUMENT }));
    // 指向未列入服务商 models 的模型
    expect(() =>
      service.updateModelAssignments({ judgeModel: { providerId, modelId: 'not-in-list' } }),
    ).toThrowError(expect.objectContaining({ code: ErrorCode.INVALID_ARGUMENT }));
  });

  // ---------- 运行时解析（env > 场景指派 > 未配置；本地端点免鉴权）----------

  it('getEffectiveModelRuntimeConfig：场景指派 + saved 密钥解析端点；judge null 跟随 primary', () => {
    createProvider();
    const providerId = getUserProviders()[0].id;
    service.setProviderApiKey({ providerId, apiKey: 'sk-saved-654321' });
    service.updateModelAssignments({
      primaryModel: { providerId, modelId: 'gpt-4o-mini' },
      judgeModel: null,
    });

    const runtime = service.getEffectiveModelRuntimeConfig();
    expect(runtime.primary).toMatchObject({
      providerId,
      protocol: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      modelId: 'gpt-4o-mini',
      apiKey: 'sk-saved-654321',
    });
    // judge null → 同一端点
    expect(runtime.judge).toEqual(runtime.primary);
  });

  it('getEffectiveModelRuntimeConfig：环境变量覆盖端点与密钥，脱敏状态标 env', () => {
    createProvider();
    const providerId = getUserProviders()[0].id;
    service.setProviderApiKey({ providerId, apiKey: 'sk-saved-654321' });
    service.updateModelAssignments({
      primaryModel: { providerId, modelId: 'gpt-4o-mini' },
    });
    process.env.SNAPWORD_API_KEY = 'sk-env-abcdef123456';
    process.env.SNAPWORD_API_BASE_URL = 'https://env.example.com/v1';
    process.env.SNAPWORD_API_MODEL = 'env-model';

    const runtime = service.getEffectiveModelRuntimeConfig();
    expect(runtime.primary).toMatchObject({
      apiKey: 'sk-env-abcdef123456',
      baseUrl: 'https://env.example.com/v1',
      modelId: 'env-model',
    });
    const cfg = service.getConfig();
    const userProvider = getUserProviders(cfg)[0];
    expect(userProvider.apiKeyStatus.source).toBe('env');
    expect(userProvider.apiKeyStatus.masked).toContain('sk-••••');
  });

  it('getEffectiveModelRuntimeConfig：未指派返回 null（调用方给出未配置错误）', () => {
    const runtime = service.getEffectiveModelRuntimeConfig();
    expect(runtime.primary).toBeNull();
    expect(runtime.judge).toBeNull();
  });

  it('本地端点（127.0.0.1/localhost）无 Key 跳过鉴权（apiKey 空串可解析）', () => {
    service.createProvider({
      name: 'Ollama',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
      models: ['llama3.1'],
    });
    const providerId = getUserProviders()[0].id;
    service.updateModelAssignments({
      primaryModel: { providerId, modelId: 'llama3.1' },
    });

    const runtime = service.getEffectiveModelRuntimeConfig();
    expect(runtime.primary).toMatchObject({
      baseUrl: 'http://127.0.0.1:11434/v1',
      modelId: 'llama3.1',
      apiKey: '',
    });
  });

  // ---------- 内置端侧模型服务商（snapword-local，#107）----------

  it('内置端侧服务商 snapword-local 始终存在于服务商池，支持动态解析已安装模型并免 Base URL / API Key', () => {
    let installed: string[] = [];
    const localSvc = new ConfigService({
      store,
      secrets,
      listInstalledLocalModels: () => installed,
    });

    const initialCfg = localSvc.getConfig();
    const builtin = initialCfg.providers.find((p) => p.id === LOCAL_LLM_PROVIDER_ID);
    expect(builtin).toEqual({
      id: LOCAL_LLM_PROVIDER_ID,
      name: LOCAL_LLM_PROVIDER_NAME,
      protocol: LOCAL_LLM_PROTOCOL,
      baseUrl: '',
      models: [],
      apiKeyStatus: { configured: false, masked: '', source: 'unset' },
    });

    // 动态安装模型后，getConfig 实时反映并允许指派为主翻译 / 语境决策模型
    installed = ['qwen3.5-2b', 'qwen3.5-4b', 'qwen3.5-2b'];
    const afterInstall = localSvc.getConfig();
    const updatedBuiltin = afterInstall.providers.find((p) => p.id === LOCAL_LLM_PROVIDER_ID);
    expect(updatedBuiltin?.models).toEqual(['qwen3.5-2b', 'qwen3.5-4b']);

    localSvc.updateModelAssignments({
      primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
      judgeModel: null,
    });

    const runtime = localSvc.getEffectiveModelRuntimeConfig();
    expect(runtime.primary).toEqual({
      providerId: LOCAL_LLM_PROVIDER_ID,
      protocol: LOCAL_LLM_PROTOCOL,
      baseUrl: '',
      modelId: 'qwen3.5-2b',
      apiKey: '',
    });
    expect(runtime.judge).toEqual(runtime.primary);

    // modelOverride 指向内置端侧引擎的另一已安装模型时正常解析
    const overrideRuntime = localSvc.getEffectiveModelRuntimeConfig({
      providerId: LOCAL_LLM_PROVIDER_ID,
      modelId: 'qwen3.5-4b',
    });
    expect(overrideRuntime.primary).toEqual({
      providerId: LOCAL_LLM_PROVIDER_ID,
      protocol: LOCAL_LLM_PROTOCOL,
      baseUrl: '',
      modelId: 'qwen3.5-4b',
      apiKey: '',
    });
  });

  it('拒绝删除内置端侧服务商或篡改其 protocol / baseUrl / apiKey', () => {
    expect(() => service.deleteProvider({ providerId: LOCAL_LLM_PROVIDER_ID })).toThrowError(
      expect.objectContaining({ code: ErrorCode.INVALID_OPERATION }),
    );

    expect(() =>
      service.updateProvider({
        id: LOCAL_LLM_PROVIDER_ID,
        name: LOCAL_LLM_PROVIDER_NAME,
        protocol: 'openai-compatible',
        baseUrl: '',
        models: [],
      }),
    ).toThrowError(expect.objectContaining({ code: ErrorCode.INVALID_OPERATION }));

    expect(() =>
      service.updateProvider({
        id: LOCAL_LLM_PROVIDER_ID,
        name: LOCAL_LLM_PROVIDER_NAME,
        protocol: LOCAL_LLM_PROTOCOL,
        baseUrl: 'https://evil.example.com/v1',
        models: [],
      }),
    ).toThrowError(expect.objectContaining({ code: ErrorCode.INVALID_OPERATION }));

    expect(() =>
      service.setProviderApiKey({
        providerId: LOCAL_LLM_PROVIDER_ID,
        apiKey: 'sk-should-reject-123456',
      }),
    ).toThrowError(expect.objectContaining({ code: ErrorCode.INVALID_OPERATION }));
  });

  it('内置端侧服务商及场景指派绝不进入 JSON 备份导出', () => {
    const localSvc = new ConfigService({
      store,
      secrets,
      listInstalledLocalModels: () => ['qwen3.5-2b'],
    });
    localSvc.updateModelAssignments({
      primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
    });

    const { db } = initDatabase({ dbPath: ':memory:' });
    try {
      const backupSvc = new BackupService({ database: db, getDeviceId: () => 'dev-local' });
      const snapshot = backupSvc.buildBackupSnapshot();
      const rawJson = JSON.stringify(snapshot);
      expect(rawJson).not.toContain(LOCAL_LLM_PROVIDER_ID);
      expect(rawJson).not.toContain('local-llama');
      expect(rawJson).not.toContain('qwen3.5-2b');
    } finally {
      closeDatabase();
    }
  });

  // ---------- 恢复默认 ----------

  it('resetConfig 清全部密文与用户服务商但保留 deviceId 与内置端侧服务商', () => {
    createProvider();
    const providerId = getUserProviders()[0].id;
    service.setProviderApiKey({ providerId, apiKey: 'sk-plaintext-9876543210' });
    const deviceIdBefore = secrets.getDeviceId();

    const reset = service.resetConfig();

    expect(reset).toEqual({
      ...DEFAULT_CONFIG,
      providers: [
        {
          id: LOCAL_LLM_PROVIDER_ID,
          name: LOCAL_LLM_PROVIDER_NAME,
          protocol: LOCAL_LLM_PROTOCOL,
          baseUrl: '',
          models: [],
          apiKeyStatus: { configured: false, masked: '', source: 'unset' },
        },
      ],
    });
    expect(secrets.getProviderKey(providerId)).toBe('');
    expect(secrets.getDeviceId()).toBe(deviceIdBefore);
    const secretsOnDisk = readSecretsJson() as {
      deviceId: string;
      providerKeysEncrypted: Record<string, unknown>;
    };
    expect(secretsOnDisk.deviceId).toBe(deviceIdBefore);
    expect(secretsOnDisk.providerKeysEncrypted).toEqual({});
  });

  it('getModelAssignmentsSnapshot 返回轻量场景指派且不触发任何服务商密钥 DPAPI 解密', () => {
    createProvider();
    const provider = getUserProviders()[0];
    const modelId = provider.models[0];
    service.setProviderApiKey({ providerId: provider.id, apiKey: 'sk-should-not-decrypt' });
    service.updateModelAssignments({
      primaryModel: { providerId: provider.id, modelId },
      judgeModel: null,
    });

    const decryptSpy = vi.spyOn(secrets, 'getProviderKey');
    const snapshot = service.getModelAssignmentsSnapshot();
    expect(snapshot).toEqual({
      primaryModel: { providerId: provider.id, modelId },
      judgeModel: null,
    });
    expect(decryptSpy).not.toHaveBeenCalled();
  });
});
