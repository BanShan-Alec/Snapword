import { type ChildProcess, execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import electronPath from 'electron';
import { build, createServer, type Plugin, type ViteDevServer } from 'vite';
import { ensureRepoEnv } from '../build/lib/env.ts';
import { REPO_ROOT } from '../build/lib/repo-paths.ts';
import { copyNativeAddon } from '../packages/capture-service/scripts/copy-native.ts';
import { ensureNoAppInstanceRunning } from './instance-guard.ts';
import { ensurePortsAvailable, killProcessTree } from './port-guard.ts';

// 统一从 build/lib/env.ts 幂等注入根 .env 到 process.env（外部注入优先），仓库根由 REPO_ROOT 锚定
ensureRepoEnv();
const ROOT_DIR = REPO_ROOT;

// MODE 由 package.json 脚本经 cross-env 注入(dev=development / preview=production)。
// 未注入时归一为 production:主进程的 isDev / isProd 与窗口加载路径统一按生产语义,
// 不再出现「开发语义 + 加载 dist」的混合态。
if (!process.env.MODE) {
  console.warn(
    '[dev] MODE not injected (expected via package.json cross-env), normalized to production',
  );
  process.env.MODE = 'production';
}

// 与主进程 devServerUrl 的判定同源（见 packages/main/src/env/runtime-env.ts）：
// 只有 MODE=development 才会消费 renderer dev server，其余形态一律加载 dist 产物
const isDevSession = process.env.MODE === 'development';
const LOG_PREFIX = isDevSession ? '[dev]' : '[preview]';

// Windows 平台下将控制台代码页切换为 UTF-8 (65001)，解决 Git Bash 等终端日志中文乱码问题
if (process.platform === 'win32') {
  try {
    execSync('chcp 65001', { stdio: 'ignore' });
  } catch {
    // 忽略异常，降级保持原有行为
  }
}

/** 从环境变量解析可选端口；未配置或留空返回 undefined，非法值打警告后忽略。 */
function parseOptionalPort(key: string): number | undefined {
  const raw = (process.env[key] ?? '').trim();
  if (!raw) return undefined;
  const port = Number(raw);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    console.warn(`[dev] 环境变量 ${key}="${raw}" 不是合法端口（需为 1-65535 整数），已忽略。`);
    return undefined;
  }
  return port;
}

/**
 * 开发态编排配置（端口从根 .env / 外部环境变量读取，外部注入优先）。
 * DEV_MAIN_INSPECT_PORT / DEV_RENDERER_CDP_PORT 为可选开关：
 * 在 .env 中注释或留空即关闭对应能力，相关命令行参数、日志与端口预检同步跳过。
 */
const config: {
  mode: string;
  rendererPort: number;
  mainInspectPort?: number;
  rendererCdpPort?: number;
} = {
  mode: process.env.MODE ?? 'production',
  rendererPort: parseOptionalPort('DEV_RENDERER_PORT') ?? 5173,
  mainInspectPort: parseOptionalPort('DEV_MAIN_INSPECT_PORT'),
  rendererCdpPort: parseOptionalPort('DEV_RENDERER_CDP_PORT'),
};

/** 组装 Electron 启动参数;对应端口被注释掉时自动跳过并关闭日志。 */
function buildElectronArgs(): string[] {
  const args: string[] = [];

  if (config.mainInspectPort) {
    args.push(`--inspect-brk=${config.mainInspectPort}`);
    console.log(
      `${LOG_PREFIX} main break inspect endpoint: http://127.0.0.1:${config.mainInspectPort}`,
    );
  }

  if (config.rendererCdpPort) {
    args.push(`--remote-debugging-port=${config.rendererCdpPort}`);
    console.log(`${LOG_PREFIX} renderer CDP endpoint: http://127.0.0.1:${config.rendererCdpPort}`);
  }

  return args;
}

/** preload 重载插件:preload 重新构建后通知渲染进程全量刷新。 */
function createPreloadReloaderPlugin(server: ViteDevServer): Plugin {
  return {
    name: '[dev]preload-dev-reloader',
    writeBundle() {
      // 冷启动时 watch 的首轮构建早于窗口连上 HMR，此时广播等于对着空气发一条
      // full-reload：页面刚连上就收到，会立刻整页重载，启动壳的入场动画被重播一遍。
      // 没有客户端时直接跳过；语义上也确实没有需要重载的页面。
      if (server.ws.clients.size === 0) {
        return;
      }
      server.ws.send({
        type: 'full-reload',
      });
    },
  };
}

/** 终端退出信号:连带强杀 Electron 子进程树,防止僵尸进程退到后台托盘。 */
function attachExitCleanup(getPid: () => number | undefined): void {
  const handleExitSignal = async () => {
    const pid = getPid();
    if (pid) {
      await killProcessTree(pid);
    }
    process.exit(0);
  };
  process.once('SIGINT', handleExitSignal);
  process.once('SIGTERM', handleExitSignal);
}

/** Electron 启动插件:主进程重新构建后重启 Electron;内部自持进程句柄。 */
function createElectronLauncherPlugin(): Plugin {
  let electronApp: ChildProcess | null = null;

  attachExitCleanup(() => electronApp?.pid);

  return {
    name: '[dev]main-electron-launcher',
    async writeBundle() {
      // 保证 @app/capture-service 构建产物目录中存在原生 Addon (uia-probe.node)
      copyNativeAddon();

      /** Kill electron if a process already exists */
      if (electronApp !== null) {
        electronApp.removeListener('exit', process.exit);
        if (electronApp.pid) {
          await killProcessTree(electronApp.pid);
        } else {
          electronApp.kill('SIGINT');
        }
        electronApp = null;
      }

      /** Spawn a new electron process */
      const args = buildElectronArgs();

      // --remote-debugging-port 暴露 renderer CDP，供外部 CDP 客户端连接驱动
      // cwd 固定仓库根:'.' 作为 app 路径按进程 cwd 解析,避免从其他目录调用时加载错应用
      electronApp = spawn(String(electronPath), [...args, '.'], {
        stdio: 'inherit',
        cwd: ROOT_DIR,
      });

      /** Stops the watch script when the application has been quit */
      electronApp?.addListener('exit', process.exit);
    },
  };
}

/** 创建并启动渲染进程 dev server，并向 process.env 注入 VITE_DEV_SERVER_URL。 */
async function startRendererDevServer(): Promise<ViteDevServer> {
  const server = await createServer({
    mode: config.mode,
    server: {
      port: config.rendererPort,
    },
    root: path.join(ROOT_DIR, 'packages', 'renderer'),
    configLoader: 'bundle',
  });

  await server.listen();

  // 透传给主进程，设置渲染进程 dev-server 的 URL
  if (server.resolvedUrls?.local?.[0]) {
    process.env.VITE_DEV_SERVER_URL = server.resolvedUrls.local[0];
  }

  return server;
}

/** 开发入口:编排渲染进程服务器与两个 watch 构建,副作用只发生在此。 */
async function startDevServer(): Promise<void> {
  console.log(`${LOG_PREFIX} mode=development: Vite dev server + preload/main watch`);

  // 0. 单实例排查：打包版托盘常驻 / 旧 dev 实例持有单实例锁会让新实例直接退出，
  //    交互确认后终止；置于端口排查之前，dev-vs-dev 场景下对端 electron 被杀会连带
  //    其 dev 会话自行退出并释放端口，一次确认解决两件事
  await ensureNoAppInstanceRunning(ROOT_DIR);

  // 1. 启动前端口排查与定向释放
  await ensurePortsAvailable([
    { port: config.rendererPort, desc: 'Vite Renderer' },
    { port: config.rendererCdpPort, desc: 'Renderer CDP Debugging' },
    { port: config.mainInspectPort, desc: 'Main Inspect Break' },
  ]);

  // 2. Create and start Vite dev server for the renderer
  const rendererWatchServer = await startRendererDevServer();

  // 3. Build independent plugins from factories
  const preloadReloaderPlugin = createPreloadReloaderPlugin(rendererWatchServer);
  const electronLauncherPlugin = createElectronLauncherPlugin();

  // 4. 先构建 @app/capture-service 与 @app/local-llm-service（独立 utilityProcess 子进程包，
  //    主进程运行时按包名解析它们），再 watch 构建 preload/main；顺序是硬约束
  await build({
    mode: config.mode,
    root: path.join(ROOT_DIR, 'packages', 'capture-service'),
  });
  await build({
    mode: config.mode,
    root: path.join(ROOT_DIR, 'packages', 'local-llm-service'),
  });
  await build({
    mode: config.mode,
    root: path.join(ROOT_DIR, 'packages', 'preload'),
    plugins: [preloadReloaderPlugin],
    build: {
      watch: {},
    },
  });
  // 5. 主进程单入口 watch 构建（index.cjs）；取词子进程已由步骤 4 独立构建。
  //    两份构建互不共享构建图，不存在把主进程 bootstrap 折进子进程入口的风险。
  await build({
    mode: config.mode,
    root: path.join(ROOT_DIR, 'packages', 'main'),
    plugins: [electronLauncherPlugin],
    build: { watch: {} },
  });
}

/** preview 专属参数:`pnpm preview -- --skip-build` 跳过构建,直接启动现有产物。 */
function parsePreviewArgs(): { skipBuild: boolean } {
  // pnpm 会把 `--` 分隔符原样带进 argv,parseArgs 视其为 positional 起点、
  // 之后的选项全部失效,所以先剔除
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const { values } = parseArgs({
    args,
    options: {
      'skip-build': { type: 'boolean', default: false },
    },
    strict: true,
    allowPositionals: false,
  });
  return { skipBuild: Boolean(values['skip-build']) };
}

/**
 * 生产预览入口:一次性构建 → 启动 Electron → 应用退出即命令退出。
 * 不起 renderer dev server,也不做端口预检——窗口加载的是 dist 产物,没有服务需要占用端口。
 */
async function runPreview(): Promise<void> {
  const { skipBuild } = parsePreviewArgs();

  // 旧实例持有单实例锁会让新进程直接退出,窗口不出现也没有解释
  await ensureNoAppInstanceRunning(ROOT_DIR);

  if (!skipBuild) {
    console.log(
      `${LOG_PREFIX} 📦 Building workspace packages (capture-service / local-llm-service / main / preload / renderer)...`,
    );
    // 只构建应用运行所需的五包:pnpm build 会遍历全部工作区包,预览用不到
    execSync(
      'pnpm -r --filter @app/capture-service --filter @app/local-llm-service --filter @app/main --filter @app/preload --filter @app/renderer run build',
      { stdio: 'inherit', cwd: ROOT_DIR },
    );
  } else {
    // 检查核心产物完整性，缺失直接退出并输出清晰指引，杜绝启动僵尸进程
    const mainArtifact = path.join(ROOT_DIR, 'packages', 'main', 'dist', 'index.cjs');
    const captureArtifact = path.join(ROOT_DIR, 'packages', 'capture-service', 'dist', 'index.cjs');
    const localLlmArtifact = path.join(
      ROOT_DIR,
      'packages',
      'local-llm-service',
      'dist',
      'index.cjs',
    );
    const rendererArtifact = path.join(
      ROOT_DIR,
      'packages',
      'renderer',
      'dist',
      'src',
      'entries',
      'home',
      'index.html',
    );
    if (
      !fs.existsSync(mainArtifact) ||
      !fs.existsSync(captureArtifact) ||
      !fs.existsSync(localLlmArtifact) ||
      !fs.existsSync(rendererArtifact)
    ) {
      console.error(
        `${LOG_PREFIX} ❌ --skip-build 失败: 运行所需构建产物缺失。\n` +
          `  - 主进程产物: ${fs.existsSync(mainArtifact) ? '✅ 存在' : `❌ 缺失 (${mainArtifact})`}\n` +
          `  - 取词子进程产物: ${fs.existsSync(captureArtifact) ? '✅ 存在' : `❌ 缺失 (${captureArtifact})`}\n` +
          `  - 端侧推理子进程产物: ${fs.existsSync(localLlmArtifact) ? '✅ 存在' : `❌ 缺失 (${localLlmArtifact})`}\n` +
          `  - 渲染层产物: ${fs.existsSync(rendererArtifact) ? '✅ 存在' : `❌ 缺失 (${rendererArtifact})`}\n` +
          `  请先执行 \`pnpm preview\` (自动触发构建) 或 \`pnpm build\` 生成产物。`,
      );
      process.exit(1);
    }
  }

  console.log(
    `${LOG_PREFIX} mode=${config.mode}: skip renderer dev server, loading dist artifacts`,
  );

  const electronApp = spawn(String(electronPath), [...buildElectronArgs(), '.'], {
    stdio: 'inherit',
    cwd: ROOT_DIR,
  });

  attachExitCleanup(() => electronApp.pid);

  // 用户正常退出应用时,preview 命令跟着结束
  electronApp.on('exit', (code) => process.exit(code ?? 0));
}

async function main(): Promise<void> {
  if (isDevSession) {
    await startDevServer();
  } else {
    await runPreview();
  }
}

main().catch((err) => {
  console.error(`${LOG_PREFIX} Failed to start:`, err);
  process.exit(1);
});
