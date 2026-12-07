import { URL } from 'node:url';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { ALLOWED_EXTERNAL_URLS } from '@app/shared/constants/security';
import { shell } from 'electron';
import type { AppModule } from '../../AppModule';
import { AppError } from '../../errors/AppError';
import type { ModuleContext } from '../../ModuleContext';
import { getLogManager } from '../log.module';

const DEFAULT_ALLOWED_EXTERNAL_ORIGINS: ReadonlySet<string> = new Set(ALLOWED_EXTERNAL_URLS);

export interface OpenExternalUrlDeps {
  allowedOrigins?: ReadonlySet<string>;
  openExternal?: (url: string) => Promise<void>;
}

function assertAllowedExternalUrl(
  urlString: string,
  allowedOrigins: ReadonlySet<string> = DEFAULT_ALLOWED_EXTERNAL_ORIGINS,
): URL {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(urlString);
  } catch {
    // 不回传原始 urlString，避免把可能含查询 token / 凭据的畸形字符串写进错误消息与日志
    throw new AppError('Malformed external URL', ErrorCode.INVALID_ARGUMENT);
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    // 错误消息只带 protocol：完整 URL 可能含查询参数中的敏感信息，且会随错误上抛进用户可见的提示与日志
    throw new AppError(
      `Invalid URL protocol (${parsedUrl.protocol}). Only http: and https: are allowed.`,
      ErrorCode.INVALID_PROTOCOL,
    );
  }

  if (!allowedOrigins.has(parsedUrl.origin)) {
    // 仅暴露 origin（scheme + host + port），剥离 path/query/hash，防止把外部跳转参数或敏感信息带入日志与弹窗
    throw new AppError(
      `Disallowed external URL origin (${parsedUrl.origin})`,
      ErrorCode.INVALID_ARGUMENT,
    );
  }

  return parsedUrl;
}

export function isAllowedExternalUrl(
  urlString: string,
  allowedOrigins: ReadonlySet<string> = DEFAULT_ALLOWED_EXTERNAL_ORIGINS,
): boolean {
  try {
    assertAllowedExternalUrl(urlString, allowedOrigins);
    return true;
  } catch {
    return false;
  }
}

export async function openExternalUrl(
  urlString: string,
  deps: OpenExternalUrlDeps = {},
): Promise<void> {
  assertAllowedExternalUrl(urlString, deps.allowedOrigins);
  const opener = deps.openExternal ?? ((url) => shell.openExternal(url));
  await opener(urlString);
}

export class ExternalUrls implements AppModule {
  private readonly externalUrls: ReadonlySet<string>;

  constructor(externalUrls: ReadonlySet<string> = DEFAULT_ALLOWED_EXTERNAL_ORIGINS) {
    this.externalUrls = externalUrls;
  }

  enable({ app }: ModuleContext): Promise<void> | void {
    const logger = getLogManager().scoped(this);
    app.on('web-contents-created', (_, contents) => {
      contents.setWindowOpenHandler(({ url }) => {
        openExternalUrl(url, { allowedOrigins: this.externalUrls }).catch((err) => {
          if (err instanceof AppError) {
            logger.warn(err.message);
          } else {
            logger.error('Failed to open external URL:', err);
          }
        });

        // Prevent creating a new window.
        return { action: 'deny' };
      });
    });
  }
}

export function allowExternalUrls(...args: ConstructorParameters<typeof ExternalUrls>) {
  return new ExternalUrls(...args);
}
