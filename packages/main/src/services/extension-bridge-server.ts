import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import type {
  BridgeConnectionLike,
  BridgeLogger,
  ExtensionBridgeHandlerDeps,
} from './extension-bridge-handler';
import { ExtensionBridgeHandler } from './extension-bridge-handler';

const EMPTY_LOGGER: BridgeLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

export interface ExtensionBridgeServerOptions {
  /** 缺省按当前用户 SID/UID 推导固定管道路径（B-13 §2）；测试可显式注入。 */
  pipePath?: string;
  createHandlerDeps: () => ExtensionBridgeHandlerDeps;
  appVersion?: string;
  logger?: BridgeLogger;
}

export interface ResolvePipePathOptions {
  platform?: NodeJS.Platform;
  userId?: string;
}

/** 解析 whoami /user /fo csv /nh 输出中的当前用户 SID（与 snapword-bridge Rust 侧同口径）。 */
export function parseWhoamiSidCsv(output: string): string | null {
  const line = output
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item.length > 0);
  if (!line) return null;

  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index];
    if (ch === '"') {
      if (inQuotes && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());

  for (let index = fields.length - 1; index >= 0; index -= 1) {
    const candidate = fields[index]?.trim();
    if (candidate && candidate.startsWith('S-') && candidate.length > 2) {
      return candidate;
    }
  }
  return null;
}

export function resolveCurrentUserIdentifier(): string {
  if (process.platform === 'win32') {
    try {
      const output = execFileSync('whoami', ['/user', '/fo', 'csv', '/nh'], {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const sid = parseWhoamiSidCsv(output);
      if (sid) return sid;
    } catch {
      // 降级到环境变量用户名
    }
    return process.env.USERNAME?.trim() || process.env.USER?.trim() || 'default';
  }

  if (typeof process.getuid === 'function') {
    try {
      return String(process.getuid());
    } catch {
      // 降级
    }
  }
  try {
    const uid = execFileSync('id', ['-u'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (uid) return uid;
  } catch {
    // 降级
  }
  return process.env.USER?.trim() || process.env.USERNAME?.trim() || '1000';
}

export function resolveExtensionBridgePipePath(options: ResolvePipePathOptions = {}): string {
  const override = process.env.SNAPWORD_BRIDGE_ENDPOINT?.trim();
  if (override) return override;
  const platform = options.platform ?? process.platform;
  const userId = options.userId ?? resolveCurrentUserIdentifier();
  return platform === 'win32'
    ? `\\\\.\\pipe\\snapword-ext-${userId}`
    : `/tmp/snapword-ext-${userId}.sock`;
}

class SocketBridgeConnection implements BridgeConnectionLike {
  constructor(private readonly socket: net.Socket) {}

  on(event: 'data', listener: (chunk: Buffer | Uint8Array | string) => void): this;
  on(event: 'close' | 'end' | 'drain', listener: () => void): this;
  on(event: 'error', listener: (err: Error) => void): this;
  on(
    event: 'data' | 'close' | 'end' | 'drain' | 'error',
    listener:
      | ((chunk: Buffer | Uint8Array | string) => void)
      | (() => void)
      | ((err: Error) => void),
  ): this {
    if (event === 'data') {
      const onData = listener as (chunk: Buffer) => void;
      this.socket.on('data', (chunk: Buffer) => onData(chunk));
    } else if (event === 'close') {
      const onClose = listener as () => void;
      this.socket.on('close', () => onClose());
    } else if (event === 'end') {
      const onEnd = listener as () => void;
      this.socket.on('end', () => onEnd());
    } else if (event === 'drain') {
      const onDrain = listener as () => void;
      this.socket.on('drain', () => onDrain());
    } else {
      const onError = listener as (err: Error) => void;
      this.socket.on('error', (err: Error) => onError(err));
    }
    return this;
  }

  write(chunk: Uint8Array): boolean {
    return this.socket.write(chunk);
  }

  end(): void {
    this.socket.end();
  }

  destroy(): void {
    this.socket.destroy();
  }
}

/**
 * 限定当前用户权限的本机命名管道服务端（不监听任何网络端口）。
 * Windows 监听 `\\.\pipe\snapword-ext-<userSid>`，POSIX 以 0600 Unix domain socket 监听。
 */
export class ExtensionBridgeServer {
  private readonly pipePath: string;
  private readonly createHandlerDeps: () => ExtensionBridgeHandlerDeps;
  private readonly appVersion?: string;
  private readonly logger: BridgeLogger;
  private readonly handlers = new Set<ExtensionBridgeHandler>();
  private server: net.Server | null = null;
  private listening = false;

  constructor(options: ExtensionBridgeServerOptions) {
    this.pipePath = options.pipePath ?? resolveExtensionBridgePipePath();
    this.createHandlerDeps = options.createHandlerDeps;
    this.appVersion = options.appVersion;
    this.logger = options.logger ?? EMPTY_LOGGER;
  }

  get endpoint(): string {
    return this.pipePath;
  }

  isListening(): boolean {
    return this.listening;
  }

  async start(): Promise<string> {
    if (this.listening) return this.pipePath;

    if (process.platform !== 'win32') {
      try {
        if (fs.existsSync(this.pipePath)) {
          fs.unlinkSync(this.pipePath);
        }
      } catch {
        // 忽略陈旧 socket 清理失败，交由 listen 报错
      }
    }

    await new Promise<void>((resolve, reject) => {
      const server = net.createServer((socket) => this.handleConnection(socket));
      const onError = (err: Error) => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        this.server = server;
        this.listening = true;
        server.on('error', (err) => {
          this.logger.warn('[ExtensionBridge] 管道服务端错误:', err.message);
        });
        if (process.platform !== 'win32') {
          try {
            fs.chmodSync(this.pipePath, 0o600);
          } catch {
            // chmod 失败不阻断服务端运行
          }
        }
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(this.pipePath);
    });

    this.logger.info(`[ExtensionBridge] 命名管道服务端已启动: ${this.pipePath}`);
    return this.pipePath;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.listening = false;

    for (const handler of this.handlers) {
      handler.close();
    }
    this.handlers.clear();

    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }

    if (process.platform !== 'win32') {
      try {
        if (fs.existsSync(this.pipePath)) {
          fs.unlinkSync(this.pipePath);
        }
      } catch {
        // 忽略清理失败
      }
    }
  }

  private handleConnection(socket: net.Socket): void {
    const deps = this.createHandlerDeps();
    const handler = new ExtensionBridgeHandler(socket as unknown as BridgeConnectionLike, deps, {
      appVersion: this.appVersion ?? deps.appVersion,
    });
    this.handlers.add(handler);
    socket.once('close', () => {
      this.handlers.delete(handler);
    });
    handler.start();
  }
}
