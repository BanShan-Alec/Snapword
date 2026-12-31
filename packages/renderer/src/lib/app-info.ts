import type { AppDisplayInfo } from '@app/shared/types/env';

/**
 * 应用展示元数据解析器（更新窗口「关于」区与设置页应用信息消费）。
 *
 * - 身份字段单一读取来源为 `window.__APP_ENV__.appInfo`：构建期由根 `package.json`
 *   经主进程 define 定型，随 AppRuntimeEnv 快照注入，渲染层不再持有独立编译期常量；
 * - 仓库子路径（releases / issues）在此派生，同样随注入值变化；
 * - 版本号不在此处：主进程 `app.getVersion()` 才是运行时真值（经快照透传）；
 * - `appInfo` 缺失（preload 解包失败 / 旧产物）时降级为安全兜底：仓库与派生链接
 *   为空串，消费方按空串隐藏可点元素，不产生死链。
 */
export interface AppInfo extends AppDisplayInfo {
  releasesUrl: string;
  issuesUrl: string;
}

/** 解包失败等退化形态下的兜底展示元数据：仅保证渲染不炸，展示名与根 package.json productName 一致 */
const FALLBACK_APP_INFO: AppDisplayInfo = {
  name: 'Snapword',
  author: '',
  authorUrl: '',
  license: '',
  repositoryUrl: '',
};

/** 从运行时快照解析展示元数据并派生资源链接；省略入参时安全读取 window.__APP_ENV__?.appInfo */
export function resolveAppInfo(
  display: AppDisplayInfo | undefined = typeof window === 'undefined'
    ? undefined
    : window.__APP_ENV__?.appInfo,
): AppInfo {
  const base = display ?? FALLBACK_APP_INFO;
  return {
    ...base,
    releasesUrl: base.repositoryUrl ? `${base.repositoryUrl}/releases` : '',
    issuesUrl: base.repositoryUrl ? `${base.repositoryUrl}/issues` : '',
  };
}
