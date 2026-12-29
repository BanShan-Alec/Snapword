import path from 'node:path';
import { URL } from 'node:url';
import { CUSTOM_PROTOCOL_SCHEME } from '@app/shared/constants/custom-protocol';
import { MAX_TRANSLATABLE_CHARS } from '@app/shared/constants/preferences';
import { SETTINGS_SECTION_IDS, type SettingsSectionId } from '@app/shared/constants/settings';
import { type DeepLinkAction, deepLinkActionSchema } from '@app/shared/schemas/deep-link';
import type { AppModule } from '../runtime/app-module';
import type { ModuleContext } from '../runtime/module-context';
import { getLogManager, type IScopedLogger } from './log.module';

export const REGISTER_DEV_PROTOCOL_ENV = 'SNAPWORD_REGISTER_DEV_PROTOCOL';

const CUSTOM_PROTOCOL_PREFIX = `${CUSTOM_PROTOCOL_SCHEME}:`;
const SETTINGS_SECTION_SET: ReadonlySet<string> = new Set(SETTINGS_SECTION_IDS);

export interface CustomProtocolModuleOptions {
  isPackaged?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  defaultApp?: boolean;
  execPath?: string;
  argv?: readonly string[];
  focusHomeWindow?: () => Promise<void> | void;
  dispatchDeepLinkAction?: (action: DeepLinkAction) => Promise<void> | void;
  logger?: IScopedLogger;
}

type ParsedCustomProtocolUrl =
  | { kind: 'open' }
  | {
      kind: 'action';
      action: DeepLinkAction;
      route: DeepLinkAction['type'];
      textLength?: number;
      truncated?: boolean;
      invalidSection?: boolean;
    }
  | { kind: 'unknown'; hasQuery: boolean }
  | { kind: 'malformed'; length: number };

function isCustomProtocolUrl(value: string): boolean {
  return value.trim().toLowerCase().startsWith(CUSTOM_PROTOCOL_PREFIX);
}

function extractCustomProtocolUrl(argv: readonly string[] | undefined): string | null {
  if (!Array.isArray(argv) || argv.length <= 1) {
    return null;
  }

  for (let i = 1; i < argv.length; i += 1) {
    const candidate = argv[i];
    if (typeof candidate === 'string' && isCustomProtocolUrl(candidate)) {
      return candidate.trim();
    }
  }

  return null;
}

/**
 * Check whether command-line arguments (excluding argv[0] executable path) contain
 * a `snapword:` custom protocol URL so HomeWindowModule can avoid duplicate reactivation.
 */
export function hasCustomProtocolArg(argv: readonly string[] | undefined): boolean {
  return extractCustomProtocolUrl(argv) !== null;
}

function truncatePreservingSurrogates(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  let end = maxChars;
  if (end > 0) {
    const lastUnit = text.charCodeAt(end - 1);
    const nextUnit = text.charCodeAt(end);
    if (lastUnit >= 0xd800 && lastUnit <= 0xdbff && nextUnit >= 0xdc00 && nextUnit <= 0xdfff) {
      end -= 1;
    }
  }
  return text.slice(0, end);
}

/**
 * Custom protocol (`snapword://`) lifecycle module:
 * 1) Registers the OS default protocol handler idempotently when packaged
 *    (or when explicitly opted in via SNAPWORD_REGISTER_DEV_PROTOCOL=1 during development).
 * 2) Unifies cold-start argv, second-instance commandLine, and macOS open-url
 *    (buffering early events until app.whenReady() and cold-start flush finish).
 * 3) Routes `open`, `translate`, `vocabulary`, and `settings` with strict serialization;
 *    degrades unknown or malformed URLs to focusing the home window with redacted warn logs.
 */
export class CustomProtocolModule implements AppModule {
  private readonly options: CustomProtocolModuleOptions;
  private readonly pendingUrls: string[] = [];
  private dispatchChain: Promise<void> = Promise.resolve();
  private isReady = false;
  private listenersAttached = false;
  private logger: IScopedLogger | null = null;

  constructor(options: CustomProtocolModuleOptions = {}) {
    this.options = options;
  }

  async enable({ app: electronApp }: ModuleContext): Promise<void> {
    const logger = this.options.logger ?? getLogManager().scoped(this);
    this.logger = logger;

    this.registerProtocol(electronApp, logger);
    this.attachListeners(electronApp);

    await electronApp.whenReady();

    const coldStartUrl = extractCustomProtocolUrl(this.options.argv ?? process.argv);
    if (coldStartUrl) {
      await this.enqueueDispatch(coldStartUrl);
    }

    while (this.pendingUrls.length > 0) {
      const queued = this.pendingUrls.splice(0, this.pendingUrls.length);
      for (const url of queued) {
        await this.enqueueDispatch(url);
      }
    }

    this.isReady = true;
  }

  private registerProtocol(electronApp: Electron.App, logger: IScopedLogger): void {
    const isPackaged = this.options.isPackaged ?? Boolean(electronApp.isPackaged);
    const env = this.options.env ?? process.env;
    const allowDevRegistration = env[REGISTER_DEV_PROTOCOL_ENV] === '1';

    if (!isPackaged && !allowDevRegistration) {
      logger.debug('Skipped custom protocol registration in development mode');
      return;
    }

    try {
      const defaultApp = this.options.defaultApp ?? Boolean(process.defaultApp);
      const argv = this.options.argv ?? process.argv;
      let registered: boolean;

      if (!isPackaged && defaultApp) {
        if (argv.length < 2) {
          logger.warn('Skipped dev custom protocol registration: missing app entry argument');
          return;
        }
        const execPath = this.options.execPath ?? process.execPath;
        registered = electronApp.setAsDefaultProtocolClient(CUSTOM_PROTOCOL_SCHEME, execPath, [
          path.resolve(argv[1]),
        ]);
      } else {
        registered = electronApp.setAsDefaultProtocolClient(CUSTOM_PROTOCOL_SCHEME);
      }

      if (registered === false) {
        logger.warn('Failed to register custom protocol handler');
        return;
      }

      logger.info('Registered custom protocol handler');
    } catch (err) {
      logger.warn('Failed to register custom protocol handler:', err);
    }
  }

  private attachListeners(electronApp: Electron.App): void {
    if (this.listenersAttached || typeof electronApp.on !== 'function') {
      return;
    }
    this.listenersAttached = true;

    electronApp.on('open-url', (event, url) => {
      if (typeof url !== 'string' || !isCustomProtocolUrl(url)) {
        return;
      }
      event.preventDefault();
      this.enqueueOrHandle(url.trim());
    });

    electronApp.on('second-instance', (_event, commandLine) => {
      const url = extractCustomProtocolUrl(commandLine);
      if (!url) {
        return;
      }
      this.enqueueOrHandle(url);
    });
  }

  private enqueueOrHandle(url: string): void {
    if (!this.isReady) {
      this.pendingUrls.push(url);
      return;
    }
    void this.enqueueDispatch(url);
  }

  private enqueueDispatch(url: string): Promise<void> {
    const next = this.dispatchChain.then(
      () => this.handleIncomingUrl(url),
      () => this.handleIncomingUrl(url),
    );
    this.dispatchChain = next;
    return next;
  }

  private parseIncomingUrl(rawUrl: string): ParsedCustomProtocolUrl {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return { kind: 'malformed', length: rawUrl.length };
    }

    if (parsed.protocol !== CUSTOM_PROTOCOL_PREFIX) {
      return { kind: 'malformed', length: rawUrl.length };
    }

    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
    const route = host ? (pathname ? `${host}/${pathname}` : host) : pathname;

    if (route === '' || route === 'open') {
      return { kind: 'open' };
    }

    if (route === 'vocabulary') {
      return { kind: 'action', action: { type: 'vocabulary' }, route: 'vocabulary' };
    }

    if (route === 'settings') {
      const rawSection = parsed.searchParams.get('section');
      const normalizedSection = rawSection?.trim().toLowerCase() ?? '';
      if (normalizedSection && SETTINGS_SECTION_SET.has(normalizedSection)) {
        return {
          kind: 'action',
          action: { type: 'settings', section: normalizedSection as SettingsSectionId },
          route: 'settings',
        };
      }
      return {
        kind: 'action',
        action: { type: 'settings' },
        route: 'settings',
        invalidSection: normalizedSection.length > 0,
      };
    }

    if (route === 'translate') {
      const rawText = parsed.searchParams.get('text') ?? '';
      if (rawText.trim().length === 0) {
        return {
          kind: 'action',
          action: { type: 'translate', text: '' },
          route: 'translate',
          textLength: 0,
          truncated: false,
        };
      }
      if (rawText.length > MAX_TRANSLATABLE_CHARS) {
        return {
          kind: 'action',
          action: {
            type: 'translate',
            text: truncatePreservingSurrogates(rawText, MAX_TRANSLATABLE_CHARS),
            truncated: true,
          },
          route: 'translate',
          textLength: rawText.length,
          truncated: true,
        };
      }
      return {
        kind: 'action',
        action: { type: 'translate', text: rawText },
        route: 'translate',
        textLength: rawText.length,
        truncated: false,
      };
    }

    return { kind: 'unknown', hasQuery: parsed.search.length > 0 };
  }

  private async handleIncomingUrl(rawUrl: string): Promise<void> {
    const logger = this.logger ?? this.options.logger ?? getLogManager().scoped(this);
    const parsed = this.parseIncomingUrl(rawUrl);

    if (parsed.kind === 'malformed') {
      logger.warn('Ignored malformed custom protocol URL; focusing home window', {
        reason: 'malformed_url',
        length: parsed.length,
      });
      await this.focusHomeWindow(logger);
      return;
    }

    if (parsed.kind === 'unknown') {
      logger.warn('Ignored unknown custom protocol route; focusing home window', {
        reason: 'unknown_route',
        hasQuery: parsed.hasQuery,
      });
      await this.focusHomeWindow(logger);
      return;
    }

    if (parsed.kind === 'open') {
      logger.info('Handling custom protocol open request');
      await this.focusHomeWindow(logger);
      return;
    }

    if (parsed.route === 'translate') {
      if (parsed.truncated) {
        logger.warn('Custom protocol translate text truncated to max limit', {
          route: 'translate',
          textLength: parsed.textLength,
          limit: MAX_TRANSLATABLE_CHARS,
        });
      } else {
        logger.info('Handling custom protocol route', {
          route: 'translate',
          textLength: parsed.textLength,
          truncated: false,
        });
      }
    } else if (parsed.route === 'settings' && parsed.invalidSection) {
      logger.warn('Ignored invalid settings section in custom protocol URL', {
        route: 'settings',
        reason: 'invalid_section',
      });
    } else {
      logger.info('Handling custom protocol route', { route: parsed.route });
    }

    const validated = deepLinkActionSchema.safeParse(parsed.action);
    if (!validated.success) {
      logger.warn('Skipped invalid custom protocol action payload', {
        route: parsed.route,
        reason: 'schema_validation_failed',
      });
      await this.focusHomeWindow(logger);
      return;
    }

    await this.focusHomeWindow(logger);
    await this.dispatchDeepLinkAction(validated.data, logger);
  }

  private async dispatchDeepLinkAction(
    action: DeepLinkAction,
    logger: IScopedLogger,
  ): Promise<void> {
    if (!this.options.dispatchDeepLinkAction) {
      return;
    }
    try {
      await this.options.dispatchDeepLinkAction(action);
    } catch {
      logger.warn('Failed to dispatch custom protocol action', {
        route: action.type,
        reason: 'dispatch_failed',
      });
    }
  }

  private async focusHomeWindow(logger: IScopedLogger): Promise<void> {
    if (!this.options.focusHomeWindow) {
      logger.warn('Home window focus handler is unavailable for custom protocol request');
      return;
    }
    try {
      await this.options.focusHomeWindow();
    } catch (err) {
      logger.warn('Failed to focus home window for custom protocol request:', err);
    }
  }
}

export function createCustomProtocolModule(
  options: CustomProtocolModuleOptions = {},
): CustomProtocolModule {
  return new CustomProtocolModule(options);
}
