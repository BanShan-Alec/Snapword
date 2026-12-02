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
    throw new AppError(`Malformed external URL: ${urlString}`, ErrorCode.INVALID_ARGUMENT);
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new AppError(
      `Invalid URL protocol (${parsedUrl.protocol}). Only http: and https: are allowed: ${urlString}`,
      ErrorCode.INVALID_PROTOCOL,
    );
  }

  if (!allowedOrigins.has(parsedUrl.origin)) {
    throw new AppError(`Disallowed external URL: ${urlString}`, ErrorCode.INVALID_ARGUMENT);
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
