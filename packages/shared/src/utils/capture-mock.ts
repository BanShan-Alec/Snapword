export const SNAPWORD_NATIVE_MOCK_ENV = 'SNAPWORD_NATIVE_MOCK' as const;

/**
 * 判断运行环境是否通过环境变量显式开启 Mock 取词模式。
 */
export function isExplicitCaptureMockEnv(env: Record<string, string | undefined>): boolean {
  return env[SNAPWORD_NATIVE_MOCK_ENV] === '1';
}

/**
 * 推导取词插件是否处于 Mock 模式：
 * 优先采用显式 `isMock`；其次依据 `addonVersion` 的 `-mock` 后缀判断；
 * 两者均缺失（或为占位 `-`）时返回 `undefined`，区分「明确非 Mock」与「信息缺失」。
 */
export function resolveCaptureAddonIsMock(
  isMock?: boolean,
  addonVersion?: string,
): boolean | undefined {
  if (typeof isMock === 'boolean') {
    return isMock;
  }
  if (typeof addonVersion === 'string' && addonVersion.length > 0 && addonVersion !== '-') {
    return addonVersion.endsWith('-mock');
  }
  return undefined;
}

/**
 * 判定取词插件是否确认处于 Mock 模式。
 */
export function isCaptureMockAddon(isMock?: boolean, addonVersion?: string): boolean {
  return resolveCaptureAddonIsMock(isMock, addonVersion) === true;
}
