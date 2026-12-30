import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, type Page } from '@playwright/test';
import { APP_IDENTITY } from '../build/lib/app-identity.ts';
import { ensureRepoEnv } from '../build/lib/env.ts';
import { getDistDir, REPO_ROOT } from '../build/lib/repo-paths.ts';

/** electron-updater 打包态读取的发布配置文件（与 electron-builder 生成物同名） */
const APP_UPDATE_CONFIG_FILE = 'app-update.yml';

/**
 * 默认 app.asar 体积门禁上限（MB）。
 * ADR-0019 引入外置 `node-llama-cpp` 后，其纯 JS 传递依赖与 unpacked 元数据头使
 * app.asar 基线由 ~9.2 MB 增至 ~13.6 MB；上限设为 16 MB 既留出合理余量，仍可拦截误打入二进制/权重/SourceMap。
 */
export const DEFAULT_MAX_ASAR_SIZE_MB = 16;

const FORBIDDEN_CUDA_PACKAGE_PATTERN = /-cuda(-ext)?$/i;

/**
 * 构造用于 Playwright 启动打包 Electron 产物的环境变量。
 * ADR-0019 放开 `electronFuses.runAsNode: true` 后，若宿主终端（如 Electron 系 IDE/Agent）
 * 透传了 `ELECTRON_RUN_AS_NODE=1`，`Snapword.exe` 会被当作纯 Node 启动并拒绝 Chromium 参数；
 * 显式剔除该变量以确保始终按完整 Electron 应用启动。
 */
export function buildElectronLaunchEnv(
  sourceEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (key === 'ELECTRON_RUN_AS_NODE' || value === undefined) {
      continue;
    }
    result[key] = value;
  }
  return result;
}

function readAsarHeader(asarPath: string): AsarEntry {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const sizeBuf = Buffer.alloc(16);
    fs.readSync(fd, sizeBuf, 0, 16, 0);
    const headerSize = sizeBuf.readUInt32LE(12);
    const headerBuf = Buffer.alloc(headerSize);
    fs.readSync(fd, headerBuf, 0, headerSize, 16);
    return JSON.parse(headerBuf.toString('utf8')) as AsarEntry;
  } finally {
    fs.closeSync(fd);
  }
}

export interface LocalLlmPackagedCheckResult {
  errors: string[];
  unpackedPlatforms: string[];
}

/**
 * 校验打包后的 app.asar 与 app.asar.unpacked 中 `@app/local-llm-service` 与 `@node-llama-cpp` 完整性：
 * 1. `app.asar` 内必须包含 `node_modules/@app/local-llm-service/dist/index.cjs`；
 * 2. `app.asar.unpacked` 内必须包含 `node_modules/node-llama-cpp` 与非空的 `node_modules/@node-llama-cpp`；
 * 3. `app.asar` 与 `app.asar.unpacked` 中严禁混入任何 `*-cuda-ext` 或 `*-cuda` 体积膨胀包（ADR-0019）。
 */
export function verifyLocalLlmPackagedArtifacts(asarPath: string): LocalLlmPackagedCheckResult {
  const errors: string[] = [];
  const header = readAsarHeader(asarPath);

  const localLlmEntry =
    header.files?.node_modules?.files?.['@app']?.files?.['local-llm-service']?.files?.dist?.files?.[
      'index.cjs'
    ];
  if (!localLlmEntry || typeof localLlmEntry.size !== 'number') {
    errors.push('app.asar 缺少 @app/local-llm-service 运行时入口（dist/index.cjs）');
  }

  const asarLlamaScope = header.files?.node_modules?.files?.['@node-llama-cpp']?.files;
  if (asarLlamaScope) {
    for (const pkgDirName of Object.keys(asarLlamaScope)) {
      if (FORBIDDEN_CUDA_PACKAGE_PATTERN.test(pkgDirName)) {
        errors.push(`app.asar 混入被禁用的 CUDA 运行时包: @node-llama-cpp/${pkgDirName}`);
      }
    }
  }

  const unpackedRoot = `${asarPath}.unpacked`;
  const unpackedNodeLlamaDir = path.join(unpackedRoot, 'node_modules', 'node-llama-cpp');
  if (!fs.existsSync(unpackedNodeLlamaDir)) {
    errors.push(`app.asar.unpacked 缺少 node-llama-cpp 解包目录: ${unpackedNodeLlamaDir}`);
  }

  const unpackedScopeDir = path.join(unpackedRoot, 'node_modules', '@node-llama-cpp');
  const unpackedPlatforms: string[] = [];
  if (!fs.existsSync(unpackedScopeDir)) {
    errors.push(`app.asar.unpacked 缺少 @node-llama-cpp 预编译二进制目录: ${unpackedScopeDir}`);
  } else {
    const entries = fs.readdirSync(unpackedScopeDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (FORBIDDEN_CUDA_PACKAGE_PATTERN.test(entry.name)) {
        errors.push(`app.asar.unpacked 混入被禁用的 CUDA 运行时包: @node-llama-cpp/${entry.name}`);
      } else {
        unpackedPlatforms.push(entry.name);
      }
    }
    unpackedPlatforms.sort();
    if (unpackedPlatforms.length === 0) {
      errors.push(`app.asar.unpacked/@node-llama-cpp 未包含任何目标平台预编译二进制目录`);
    }
  }

  return { errors, unpackedPlatforms };
}

interface PostbuildVerificationOptions {
  /**
   * asar 体积阈值（MB），超过则判定为防劣化门禁失败
   * 默认 16MB（可通过环境变量 MAX_ASAR_SIZE_MB 覆盖）
   */
  maxAsarSizeMb?: number;
  /**
   * 自定义 dist 目录路径（默认根目录 dist）
   */
  distDir?: string;
}

interface DetectedArtifact {
  executablePath: string;
  asarPath: string;
  platform: 'win32' | 'darwin' | 'linux';
}

/**
 * 自动跨平台发现 dist 下解包出来的目标二进制与 app.asar
 */
function detectUnpackedArtifact(distDir: string): DetectedArtifact | null {
  if (!fs.existsSync(distDir)) {
    return null;
  }

  // 1. Windows 检测 (dist/win-unpacked/)
  const winUnpackedDir = path.join(distDir, 'win-unpacked');
  if (fs.existsSync(winUnpackedDir)) {
    const files = fs.readdirSync(winUnpackedDir);
    const exeName = files.find(
      (f: string) => f.endsWith('.exe') && !f.toLowerCase().includes('uninstall'),
    );
    const asarPath = path.join(winUnpackedDir, 'resources', 'app.asar');
    if (exeName && fs.existsSync(asarPath)) {
      return {
        executablePath: path.join(winUnpackedDir, exeName),
        asarPath,
        platform: 'win32',
      };
    }
  }

  // 2. macOS 检测 (dist/mac/ 或 dist/mac-arm64/)
  for (const macDirName of ['mac', 'mac-arm64']) {
    const macDir = path.join(distDir, macDirName);
    if (fs.existsSync(macDir)) {
      const appFolder = fs.readdirSync(macDir).find((f: string) => f.endsWith('.app'));
      if (appFolder) {
        const macOSDir = path.join(macDir, appFolder, 'Contents', 'MacOS');
        const asarPath = path.join(macDir, appFolder, 'Contents', 'Resources', 'app.asar');
        if (fs.existsSync(macOSDir) && fs.existsSync(asarPath)) {
          const binaryName = fs.readdirSync(macOSDir)[0];
          if (binaryName) {
            return {
              executablePath: path.join(macOSDir, binaryName),
              asarPath,
              platform: 'darwin',
            };
          }
        }
      }
    }
  }

  // 3. Linux 检测 (dist/linux-unpacked/)
  const linuxUnpackedDir = path.join(distDir, 'linux-unpacked');
  if (fs.existsSync(linuxUnpackedDir)) {
    const asarPath = path.join(linuxUnpackedDir, 'resources', 'app.asar');
    if (fs.existsSync(asarPath)) {
      const files = fs.readdirSync(linuxUnpackedDir);
      const ignoredBinaries = new Set(['chrome-sandbox', 'chrome_crashpad_handler']);
      const binaryName = files.find((f: string) => {
        if (ignoredBinaries.has(f)) return false;
        const fullPath = path.join(linuxUnpackedDir, f);
        try {
          const stat = fs.statSync(fullPath);
          return stat.isFile() && !f.includes('.') && Boolean(stat.mode & 0o111);
        } catch {
          return false;
        }
      });
      if (binaryName) {
        return {
          executablePath: path.join(linuxUnpackedDir, binaryName),
          asarPath,
          platform: 'linux',
        };
      }
    }
  }

  return null;
}

interface AsarEntry {
  size?: number;
  offset?: string;
  files?: Record<string, AsarEntry>;
}

/**
 * 读取并分析 app.asar 归档内部模块体积分布
 */
function analyzeAsarSize(asarPath: string): void {
  try {
    const header = readAsarHeader(asarPath);

    // 统计各顶层/主要模块和单文件体积
    const fileList: Array<{ path: string; size: number }> = [];
    const moduleSizes: Record<string, number> = {};

    function traverse(node: AsarEntry, curPath: string) {
      if (typeof node.size === 'number') {
        fileList.push({ path: curPath, size: node.size });

        // 提取主要模块归属（如 @app/main, @app/renderer, 第三方 node_modules 等）
        let category = 'other';
        if (curPath.startsWith('node_modules/@app/')) {
          const parts = curPath.split('/');
          category = `${parts[1]}/${parts[2]}`;
        } else if (curPath.startsWith('node_modules/')) {
          const parts = curPath.split('/');
          category = `node_modules/${parts[1]}`;
        } else if (curPath.startsWith('dist/')) {
          category = 'dist';
        }
        moduleSizes[category] = (moduleSizes[category] || 0) + node.size;
        return;
      }
      if (node.files) {
        for (const [name, child] of Object.entries(node.files)) {
          traverse(child, curPath ? `${curPath}/${name}` : name);
        }
      }
    }

    traverse(header, '');

    console.log('\n📈 [verify-postbuild] ====== asar 体积构成分析 ======');
    console.log('📌 核心模块体积占比:');
    const sortedModules = Object.entries(moduleSizes).sort((a, b) => b[1] - a[1]);
    for (const [mod, size] of sortedModules) {
      const sizeKb = (size / 1024).toFixed(1);
      const sizeMb = (size / (1024 * 1024)).toFixed(2);
      console.log(`   - ${mod.padEnd(30)}: ${sizeMb.padStart(5)} MB (${sizeKb.padStart(7)} KB)`);
    }

    console.log('\n📌 TOP 5 最大产物文件:');
    fileList.sort((a, b) => b.size - a.size);
    for (const item of fileList.slice(0, 5)) {
      const sizeKb = (item.size / 1024).toFixed(1);
      console.log(`   - ${`${sizeKb} KB`.padEnd(12)} ${item.path}`);
    }
    console.log('====================================================\n');
  } catch (err) {
    console.warn('⚠️ [verify-postbuild] 无法读取 asar 内部结构详情:', err);
  }
}

/**
 * 打包构建后置验真（Post-build Verification）
 *
 * 核心职责：在打包完成后验证物理产物完整性与可用性
 * 0. 发布配置 app-update.yml 完整性（仓库已声明发布源时硬门禁）
 * 1. 跨平台自动发现解包产物与 asar 归档
 * 2. asar 体积防劣化硬门禁与构成透视分析（<10MB）
 * 3. 真实拉起已打包程序执行 Playwright Smoke 烟雾健康检查（验证 body.app-startup-ready 揭幕与无未捕获异常）
 */
async function verifyPostbuild(options: PostbuildVerificationOptions = {}): Promise<void> {
  ensureRepoEnv('production');
  const rootDir = REPO_ROOT;
  const distDir = options.distDir ? path.resolve(rootDir, options.distDir) : getDistDir(rootDir);
  const maxAsarSizeMb =
    options.maxAsarSizeMb ?? Number(process.env.MAX_ASAR_SIZE_MB || DEFAULT_MAX_ASAR_SIZE_MB);

  console.log('\n🔍 [verify-postbuild] 开始打包产物 Smoke 自动化验证...');

  const artifact = detectUnpackedArtifact(distDir);
  if (!artifact) {
    throw new Error(
      `[verify-postbuild] 未在 ${distDir} 找到解包产物（支持 win-unpacked / mac / linux-unpacked）。请先完成打包构建。`,
    );
  }

  console.log(`📦 [verify-postbuild] 发现解包产物: ${artifact.executablePath}`);
  console.log(`📄 [verify-postbuild] 发现 asar 归档: ${artifact.asarPath}`);

  // 0. 发布配置完整性：已打包形态下 electron-updater 只认 resources/app-update.yml，
  //    目录构建（--dir）不含 nsis target，需由 build/electron-builder.ts 的 afterPack 补齐；
  //    缺失时用户点击「检查更新」会直接拿到 ENOENT。仓库已声明发布源时按硬门禁校验。
  const appUpdateConfigPath = path.join(path.dirname(artifact.asarPath), APP_UPDATE_CONFIG_FILE);
  if (APP_IDENTITY.repositoryOwner && APP_IDENTITY.repositoryName) {
    if (!fs.existsSync(appUpdateConfigPath)) {
      throw new Error(
        `❌ [verify-postbuild] 缺少 ${appUpdateConfigPath}，打包后的应用将无法检查更新（检查更新报 ENOENT）。`,
      );
    }
    console.log(`✅ [verify-postbuild] 发布配置 ${APP_UPDATE_CONFIG_FILE} 已就位！`);
  } else {
    console.warn(
      `⚠️ [verify-postbuild] 仓库未声明发布源（repository.url），跳过 ${APP_UPDATE_CONFIG_FILE} 完整性校验。`,
    );
  }

  // 1. asar 体积门禁校验与详细监控
  const asarStat = fs.statSync(artifact.asarPath);
  const asarSizeMb = asarStat.size / (1024 * 1024);
  console.log(
    `📊 [verify-postbuild] asar 总体积: ${asarSizeMb.toFixed(2)} MB (${asarStat.size.toLocaleString()} bytes) [阈值上限: ${maxAsarSizeMb.toFixed(2)} MB]`,
  );

  analyzeAsarSize(artifact.asarPath);

  if (asarSizeMb > maxAsarSizeMb) {
    throw new Error(
      `❌ [verify-postbuild] asar 体积超过门禁上限 (${asarSizeMb.toFixed(2)} MB > ${maxAsarSizeMb.toFixed(2)} MB)，发生体积异常膨胀防劣化失败！`,
    );
  }
  console.log('✅ [verify-postbuild] asar 体积门禁检查通过！');

  // 1.5 端侧推理包与预编译二进制解包/裁剪验真（ADR-0019）
  const localLlmCheck = verifyLocalLlmPackagedArtifacts(artifact.asarPath);
  if (localLlmCheck.errors.length > 0) {
    throw new Error(
      `❌ [verify-postbuild] 端侧推理打包校验失败:\n${localLlmCheck.errors.map((e) => `  - ${e}`).join('\n')}`,
    );
  }
  console.log(
    `✅ [verify-postbuild] 端侧推理打包校验通过（已打入 @app/local-llm-service，解包平台：${localLlmCheck.unpackedPlatforms.join(', ')}，零 *-cuda-ext / *-cuda 混入）！`,
  );

  // 2. 跨平台宿主兼容性守卫：若当前环境无法直接拉起目标二进制（例如 Linux 交叉编译构建了 Windows exe），安全跳过运行时测试
  if (process.platform !== artifact.platform) {
    console.warn(
      `⚠️ [verify-postbuild] 目标平台 (${artifact.platform}) 与当前宿主平台 (${process.platform}) 不一致，跳过真实进程启动测试。`,
    );
    return;
  }

  // 无显示服务环境守卫（如无 Xvfb 的 Linux 纯命令行服务器或容器）
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    console.warn(
      '⚠️ [verify-postbuild] 检测到当前 Linux 环境无可用 DISPLAY/WAYLAND 桌面显示服务，跳过运行时进程拉起测试。',
    );
    return;
  }

  // 3. 真实启动打包二进制进行 Smoke 校验
  console.log('🚀 [verify-postbuild] 启动已打包程序执行运行时健康检查...');
  const tempUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'electron-smoke-test-'));

  try {
    const app = await electron.launch({
      executablePath: artifact.executablePath,
      args: [
        `--user-data-dir=${tempUserDataDir}`,
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
      ],
      env: buildElectronLaunchEnv(),
      timeout: 30000,
    });

    try {
      console.log('⏳ [verify-postbuild] 等待主窗口就绪...');
      const pageErrors: Error[] = [];
      const errorFingerprints = new Set<string>();
      const attachedPages = new WeakSet<Page>();

      const recordPageError = (err: Error) => {
        const fingerprint = `${err.name}:${err.message}\n${err.stack ?? ''}`;
        if (errorFingerprints.has(fingerprint)) return;
        errorFingerprints.add(fingerprint);
        pageErrors.push(err);
        console.error('❌ [verify-postbuild] 捕获到页面未处理异常 (pageerror):', err);
      };

      const attachPage = (p: Page) => {
        if (attachedPages.has(p)) return;
        attachedPages.add(p);
        p.on('pageerror', recordPageError);
      };

      app.on('window', attachPage);

      const page = await app.firstWindow();
      attachPage(page);

      const title = await page.title();
      console.log(`🪟 [verify-postbuild] 主窗口捕获成功: title="${title}"`);

      console.log('⏳ [verify-postbuild] 校验启动就绪揭幕 (body.app-startup-ready)...');
      try {
        await page.waitForSelector('body.app-startup-ready', { timeout: 15000 });
        console.log('✅ [verify-postbuild] 启动协调器已揭幕就绪 (body.app-startup-ready)！');
      } catch (waitErr) {
        if (pageErrors.length > 0) {
          throw new Error(
            `[verify-postbuild] 等待启动就绪揭幕超时或失败，且捕获到 ${pageErrors.length} 个未处理页面异常:\n` +
              pageErrors.map((e) => `  - ${e.message}\n${e.stack ?? ''}`).join('\n'),
            { cause: waitErr },
          );
        }
        throw waitErr;
      }

      if (pageErrors.length > 0) {
        throw new Error(
          `[verify-postbuild] 启动阶段捕获到 ${pageErrors.length} 个未处理页面异常:\n` +
            pageErrors.map((e) => `  - ${e.message}\n${e.stack ?? ''}`).join('\n'),
        );
      }

      // 4. 打包态验证主进程可按包名解析并 fork @app/local-llm-service 完成握手（ADR-0019）
      console.log('⏳ [verify-postbuild] 校验打包态定位并 fork @app/local-llm-service...');
      const forkProbe = await app.evaluate(async ({ utilityProcess }) => {
        const nodeModule = process.getBuiltinModule('node:module') as typeof import('node:module');
        const req = nodeModule.createRequire(`${process.resourcesPath}/app.asar/package.json`);
        const resolved = req.resolve('@app/local-llm-service');
        return await new Promise<{ ok: boolean; resolved: string; detail?: string }>((resolve) => {
          const cleanEnv: Record<string, string> = {};
          for (const [key, value] of Object.entries(process.env)) {
            if (key === 'ELECTRON_RUN_AS_NODE' || value === undefined) continue;
            cleanEnv[key] = value;
          }
          cleanEnv.SNAPWORD_LOCAL_LLM_MOCK = '1';

          const child = utilityProcess.fork(resolved, [], {
            serviceName: 'snapword-local-llm-postbuild-probe',
            stdio: 'pipe',
            env: cleanEnv,
          });
          let stderr = '';
          let settled = false;
          let readyReceived = false;
          let killTimer: ReturnType<typeof setTimeout> | null = null;
          const finish = (result: { ok: boolean; resolved: string; detail?: string }) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (killTimer) {
              clearTimeout(killTimer);
              killTimer = null;
            }
            resolve(result);
          };

          child.stderr?.on('data', (chunk) => {
            stderr += String(chunk);
          });
          const timer = setTimeout(() => {
            try {
              child.kill();
            } catch {
              // ignore
            }
            finish({ ok: false, resolved, detail: `握手超时${stderr ? `: ${stderr}` : ''}` });
          }, 10000);
          child.on('message', (msg: { type?: string; message?: string }) => {
            if (msg?.type === 'hello') {
              child.postMessage({
                type: 'hello_ack',
                protocolVersion: 1,
                sentAt: new Date().toISOString(),
              });
            } else if (msg?.type === 'ready') {
              readyReceived = true;
              child.postMessage({
                type: 'shutdown',
                protocolVersion: 1,
                sentAt: new Date().toISOString(),
                requestId: 'postbuild-probe',
              });
              killTimer = setTimeout(() => {
                try {
                  child.kill();
                } catch {
                  // ignore
                }
                finish({ ok: true, resolved });
              }, 200);
            } else if (msg?.type === 'shutdown_ack') {
              finish({ ok: true, resolved });
            } else if (msg?.type === 'error') {
              try {
                child.kill();
              } catch {
                // ignore
              }
              finish({
                ok: false,
                resolved,
                detail: `子进程返回错误: ${msg.message ?? 'unknown'}${stderr ? ` (${stderr})` : ''}`,
              });
            }
          });
          child.on('exit', (code) => {
            // message 与 exit 事件投递顺序不作保证：握手已 ready 后子进程 shutdown 的 code=0 退出视为成功
            const ok = readyReceived && code === 0;
            finish({
              ok,
              resolved,
              ...(ok
                ? {}
                : { detail: `子进程提前退出 (code=${code})${stderr ? `: ${stderr}` : ''}` }),
            });
          });
        });
      });

      if (!forkProbe.ok) {
        throw new Error(
          `❌ [verify-postbuild] 打包态定位或 fork @app/local-llm-service 失败 (${forkProbe.resolved}): ${forkProbe.detail ?? '未知原因'}`,
        );
      }
      console.log(
        `✅ [verify-postbuild] 打包态成功定位并 fork @app/local-llm-service 完成握手 (${forkProbe.resolved})！`,
      );
    } finally {
      await app.close();
      console.log('🛑 [verify-postbuild] 应用程序已正常优雅退出。');
    }
  } finally {
    try {
      fs.rmSync(tempUserDataDir, { recursive: true, force: true });
    } catch {
      // 忽略临时目录清理异常
    }
  }

  console.log('🎉 [verify-postbuild] 打包产物直接运行验证全部通过！\n');
}

export { detectUnpackedArtifact, verifyPostbuild };

// 支持直接作为 CLI 执行
if (
  import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('verify-postbuild.ts')
) {
  verifyPostbuild().catch((err) => {
    console.error('❌ [verify-postbuild] 校验失败:', err);
    process.exit(1);
  });
}
