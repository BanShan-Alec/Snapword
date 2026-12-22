import fs from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { findRepoRoot } from '../build/lib/repo-paths.ts';

interface VerificationResult {
  valid: boolean;
  errors: string[];
}

// 设计系统门禁：字号不进任意值；hex 颜色只允许出现在品牌种子里
const RENDERER_SRC_DIR = 'packages/renderer/src';
const HEX_ALLOWLIST = new Set([`${RENDERER_SRC_DIR}/styles/design-tokens.ts`]);

function lineOf(content: string, index = 0): number {
  return content.slice(0, index).split('\n').length;
}

function listSourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      return listSourceFiles(fullPath);
    }
    return /\.(ts|tsx)$/.test(entry.name) ? [fullPath] : [];
  });
}

function verifyDesignSystem(rootDir: string): string[] {
  const problems: string[] = [];
  const files = listSourceFiles(join(rootDir, RENDERER_SRC_DIR));

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const relativePath = relative(rootDir, file).replace(/\\/g, '/');

    for (const match of content.matchAll(/text-\[[^\]\n]*\d+(?:\.\d+)?px[^\]\n]*\]/g)) {
      problems.push(
        `[字号离阶] ${relativePath}:${lineOf(content, match.index)} "${match[0]}"，改用 12/13/14/16/18/22/28 阶`,
      );
    }

    for (const match of content.matchAll(/var\(\s*--ant-[a-z0-9-]+(?:\s*,[^)]*)?\)/g)) {
      problems.push(
        `[antd 变量越界] ${relativePath}:${lineOf(content, match.index)} "${match[0]}"，请走项目语义别名（--color-*）或 Tailwind 类`,
      );
    }

    if (HEX_ALLOWLIST.has(relativePath)) {
      continue;
    }
    for (const match of content.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
      problems.push(
        `[硬编码颜色] ${relativePath}:${lineOf(content, match.index)} "${match[0]}"，改用 var(--color-*) 或语义类`,
      );
    }
  }

  return problems;
}

const CAPTURE_SERVICE_DIR = 'packages/capture-service';
const LOCAL_LLM_SERVICE_DIR = 'packages/local-llm-service';
const FORBIDDEN_DEPENDENCY = '@app/main';
const FORBIDDEN_ELECTRON_DEPENDENCY = 'electron';
const EXPECTED_SERVICE_ENTRY = './dist/index.cjs';
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies'] as const;

interface ForbiddenDependencyRule {
  name: string;
  pkgViolationMessage: (pkgRelPath: string, field: string) => string;
  importViolationMessage: (relativePath: string, line: number, specifier: string) => string;
}

interface UtilityServiceBoundaryOptions {
  packageRelDir: string;
  serviceLabel: string;
  adrRef: string;
  forbiddenDeps: readonly ForbiddenDependencyRule[];
}

/**
 * 通用 utilityProcess 独立服务包依赖方向扫描辅助函数（ADR-0012 / ADR-0014）：
 * 1. 扫描 package.json 全部依赖段，拦截声明禁止依赖；
 * 2. 扫描 src/** 全部 import / require，拦截引用禁止依赖或相对路径越过本包边界。
 */
function scanUtilityServiceBoundary(
  rootDir: string,
  options: UtilityServiceBoundaryOptions,
  parsedPkg?: Record<string, Record<string, unknown> | undefined>,
): string[] {
  const problems: string[] = [];
  const pkgRelPath = `${options.packageRelDir}/package.json`;
  const pkgPath = join(rootDir, pkgRelPath);
  const pkg =
    parsedPkg ?? (fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : null);

  if (pkg) {
    for (const field of DEPENDENCY_FIELDS) {
      for (const rule of options.forbiddenDeps) {
        if (pkg[field]?.[rule.name]) {
          problems.push(rule.pkgViolationMessage(pkgRelPath, field));
        }
      }
    }
  }

  const packageDir = resolve(rootDir, options.packageRelDir);
  for (const file of listSourceFiles(join(rootDir, `${options.packageRelDir}/src`))) {
    const content = fs.readFileSync(file, 'utf8');
    const relativePath = relative(rootDir, file).replace(/\\/g, '/');

    for (const match of content.matchAll(/(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      const line = lineOf(content, match.index);

      const matchedRule = options.forbiddenDeps.find(
        (rule) => specifier === rule.name || specifier.startsWith(`${rule.name}/`),
      );
      if (matchedRule) {
        problems.push(matchedRule.importViolationMessage(relativePath, line, specifier));
        continue;
      }

      if (specifier.startsWith('.')) {
        const target = resolve(file, '..', specifier);
        if (target !== packageDir && !target.startsWith(`${packageDir}${sep}`)) {
          problems.push(
            `[${options.serviceLabel}依赖方向违规] ${relativePath}:${line} 相对路径越过本包边界: "${specifier}"，` +
              `${options.serviceLabel}只能引用包内模块（${options.adrRef}）`,
          );
        }
      }
    }
  }

  return problems;
}

/**
 * 取词服务依赖方向门禁：`@app/capture-service` 是 utilityProcess 里独立运行的包，
 * 一旦它（直接或间接）引到主进程模块，打包器就会把主进程 bootstrap 内联进子进程产物，
 * 运行时会把整段 `app.whenReady` 在 utilityProcess 里再执行一遍而崩溃（见 ADR-0012）。
 *
 * 抓两类入口：① package.json 声明 `@app/main`（pnpm 严格解析会放行已声明依赖）；
 * ② 源码 import 裸包名或相对路径越界（相对路径 import 不需要声明依赖，靠 tsconfig 拦不住）。
 */
function verifyCaptureServiceBoundary(rootDir: string): string[] {
  return scanUtilityServiceBoundary(rootDir, {
    packageRelDir: CAPTURE_SERVICE_DIR,
    serviceLabel: '取词服务',
    adrRef: 'ADR-0012',
    forbiddenDeps: [
      {
        name: FORBIDDEN_DEPENDENCY,
        pkgViolationMessage: (pkgRelPath, field) =>
          `[取词服务依赖方向违规] ${pkgRelPath} 的 ${field} 声明了 ${FORBIDDEN_DEPENDENCY}。\n` +
          `  -> 规范要求: 依赖方向只能是 @app/main → @app/capture-service。反向依赖会把主进程 bootstrap 拖进 utilityProcess 产物（ADR-0012）。`,
        importViolationMessage: (relativePath, line, specifier) =>
          `[取词服务依赖方向违规] ${relativePath}:${line} import "${specifier}"，取词服务不得引用主进程（ADR-0012）`,
      },
    ],
  });
}

/**
 * 端侧推理服务边界门禁（ADR-0012 / ADR-0017）：
 * `@app/local-llm-service` 运行在独立 Electron utilityProcess 中，必须满足：
 * 1. 单一产物入口 `main` 与 `exports["."].default` 均为 `./dist/index.cjs`；
 * 2. 声明 `node-llama-cpp` 为运行时外部依赖并在 vite.config.ts 保持 external（禁止内联打包）；
 * 3. `package.json` 与 `src/**` 严禁声明或引用 `@app/main` 与 `electron`，相对路径不得越出本包边界。
 */
export function verifyLocalLlmServiceBoundary(rootDir: string): string[] {
  const problems: string[] = [];
  const pkgPath = join(rootDir, LOCAL_LLM_SERVICE_DIR, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    problems.push(`[端侧推理包缺失] 未找到 ${LOCAL_LLM_SERVICE_DIR}/package.json（ADR-0017）`);
    return problems;
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  if (pkg.main !== EXPECTED_SERVICE_ENTRY) {
    problems.push(
      `[端侧推理入口违规] ${LOCAL_LLM_SERVICE_DIR}/package.json 的 main 必须为 "${EXPECTED_SERVICE_ENTRY}"（当前: "${pkg.main}"）`,
    );
  }
  const defaultExport = pkg.exports?.['.']?.default;
  if (defaultExport !== EXPECTED_SERVICE_ENTRY) {
    problems.push(
      `[端侧推理入口违规] ${LOCAL_LLM_SERVICE_DIR}/package.json 的 exports["."].default 必须为 "${EXPECTED_SERVICE_ENTRY}"（当前: "${defaultExport}"）`,
    );
  }
  const nodeLlamaVersion = pkg.dependencies?.['node-llama-cpp'];
  if (
    typeof nodeLlamaVersion !== 'string' ||
    !nodeLlamaVersion.trim() ||
    nodeLlamaVersion.trim() === '*' ||
    nodeLlamaVersion.trim() === 'latest'
  ) {
    problems.push(
      `[端侧推理依赖违规] ${LOCAL_LLM_SERVICE_DIR}/package.json 的 dependencies 必须声明明确版本的 node-llama-cpp（不得为空或通配符）以便运行时动态加载并保留原生二进制结构（ADR-0017）`,
    );
  }

  const viteConfigPath = join(rootDir, LOCAL_LLM_SERVICE_DIR, 'vite.config.ts');
  if (!fs.existsSync(viteConfigPath)) {
    problems.push(`[端侧推理构建违规] 未找到 ${LOCAL_LLM_SERVICE_DIR}/vite.config.ts`);
  } else {
    const viteConfig = fs.readFileSync(viteConfigPath, 'utf8');
    if (!viteConfig.includes('node-llama-cpp')) {
      problems.push(
        `[端侧推理构建违规] ${LOCAL_LLM_SERVICE_DIR}/vite.config.ts 必须显式将 node-llama-cpp 保持为 external`,
      );
    }
    if (!viteConfig.includes("entryFileNames: 'index.cjs'")) {
      problems.push(
        `[端侧推理构建违规] ${LOCAL_LLM_SERVICE_DIR}/vite.config.ts 必须保持单一产物 dist/index.cjs`,
      );
    }
  }

  problems.push(
    ...scanUtilityServiceBoundary(
      rootDir,
      {
        packageRelDir: LOCAL_LLM_SERVICE_DIR,
        serviceLabel: '端侧推理服务',
        adrRef: 'ADR-0017',
        forbiddenDeps: [
          {
            name: FORBIDDEN_DEPENDENCY,
            pkgViolationMessage: (pkgRelPath, field) =>
              `[端侧推理依赖方向违规] ${pkgRelPath} 的 ${field} 声明了 ${FORBIDDEN_DEPENDENCY}。\n` +
              `  -> 规范要求: 依赖方向只能是 @app/main → @app/local-llm-service（ADR-0012 / ADR-0017）。`,
            importViolationMessage: (relativePath, line, specifier) =>
              `[端侧推理依赖方向违规] ${relativePath}:${line} import "${specifier}"，端侧推理服务不得引用主进程（ADR-0017）`,
          },
          {
            name: FORBIDDEN_ELECTRON_DEPENDENCY,
            pkgViolationMessage: (pkgRelPath, field) =>
              `[端侧推理依赖违规] ${pkgRelPath} 的 ${field} 不得声明 ${FORBIDDEN_ELECTRON_DEPENDENCY}（utilityProcess 内无主进程 Electron 模块）。`,
            importViolationMessage: (relativePath, line, specifier) =>
              `[端侧推理模块违规] ${relativePath}:${line} import "${specifier}"，utilityProcess 子进程禁止引入 electron 主进程模块（ADR-0017）`,
          },
        ],
      },
      pkg,
    ),
  );

  return problems;
}

/**
 * 端侧推理打包裁剪与熔丝静态断言（ADR-0017）：
 * 1. `@app/main` 的 dependencies 声明 `@app/local-llm-service`；
 * 2. `build/electron-builder.ts` 收集 `local-llm-service` 产物、解包 `node-llama-cpp` / `@node-llama-cpp` 原生二进制；
 * 3. `build/electron-builder.ts` 显式排除 `*-cuda-ext`，防止百 MB 级 CUDA 扩展运行时打入安装包；
 * 4. 仅放开 `runAsNode: true`，其余三项安全熔丝保持锁定。
 */
export function verifyLocalLlmPackagingRules(rootDir: string): string[] {
  const problems: string[] = [];
  const mainPkgPath = join(rootDir, 'packages/main/package.json');
  if (fs.existsSync(mainPkgPath)) {
    const mainPkg = JSON.parse(fs.readFileSync(mainPkgPath, 'utf8'));
    if (!mainPkg.dependencies?.['@app/local-llm-service']) {
      problems.push(
        `[端侧推理打包违规] packages/main/package.json 的 dependencies 缺少 "@app/local-llm-service"（ADR-0017）`,
      );
    }
  }

  const builderConfigPath = join(rootDir, 'build/electron-builder.ts');
  if (!fs.existsSync(builderConfigPath)) {
    problems.push('[端侧推理打包违规] 未找到 build/electron-builder.ts');
    return problems;
  }

  const builderContent = fs.readFileSync(builderConfigPath, 'utf8');

  if (!/['"]local-llm-service['"]/.test(builderContent)) {
    problems.push(
      '[端侧推理打包违规] build/electron-builder.ts 未在 workspace 打包名单中包含 "local-llm-service"',
    );
  }
  const asarUnpackBlockMatch = /\basarUnpack\s*:\s*\[([\s\S]*?)\]/.exec(builderContent);
  const asarUnpackBlock = asarUnpackBlockMatch?.[1] ?? '';
  if (!asarUnpackBlock.includes('node_modules/@node-llama-cpp/**')) {
    problems.push(
      '[端侧推理打包违规] build/electron-builder.ts 的 asarUnpack 未包含 "**/node_modules/@node-llama-cpp/**"',
    );
  }
  if (!/!.*node_modules\/@node-llama-cpp\/\*?-cuda-ext/.test(builderContent)) {
    problems.push(
      '[端侧推理打包违规] build/electron-builder.ts 的 files 未显式排除 *-cuda-ext（禁止百 MB 级 CUDA 扩展进入安装包，ADR-0017）',
    );
  }
  const fusesBlockMatch = /\belectronFuses\s*:\s*\{([\s\S]*?)\}/.exec(builderContent);
  const fusesBlock = fusesBlockMatch?.[1] ?? '';
  if (!/\brunAsNode\s*:\s*true\b/.test(fusesBlock)) {
    problems.push(
      '[端侧推理熔丝违规] build/electron-builder.ts 需按 ADR-0017 将 electronFuses.runAsNode 设为 true 以兼容 utilityProcess 内二进制自检',
    );
  }
  if (!/\benableNodeOptionsEnvironmentVariable\s*:\s*false\b/.test(fusesBlock)) {
    problems.push(
      '[端侧推理熔丝违规] build/electron-builder.ts 必须保持 enableNodeOptionsEnvironmentVariable: false',
    );
  }
  if (!/\bonlyLoadAppFromAsar\s*:\s*true\b/.test(fusesBlock)) {
    problems.push(
      '[端侧推理熔丝违规] build/electron-builder.ts 必须保持 onlyLoadAppFromAsar: true',
    );
  }
  if (!/\benableEmbeddedAsarIntegrityValidation\s*:\s*true\b/.test(fusesBlock)) {
    problems.push(
      '[端侧推理熔丝违规] build/electron-builder.ts 必须保持 enableEmbeddedAsarIntegrityValidation: true',
    );
  }

  return problems;
}

/**
 * 原生件工作区边界门禁（ADR-0014 §2）：
 * `@app/native` 只承载 Rust 原生件与产物，不得新增 TypeScript 运行时入口或 Node 依赖；
 * 既有取词原生工作区也必须已从 `@app/capture-service` 迁出，避免双轨 Cargo 工作区。
 */
function verifyNativeWorkspaceBoundary(rootDir: string): string[] {
  const adrRef = 'ADR-0014 §2';
  const problems: string[] = [];
  const nativeDir = join(rootDir, 'packages/native');
  const pkgPath = join(nativeDir, 'package.json');

  if (!fs.existsSync(pkgPath)) {
    problems.push(
      `[原生件工作区违规] 缺少 packages/native/package.json：@app/native 必须作为独立原生二进制工作区存在（${adrRef}）`,
    );
  } else {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
    for (const forbidden of ['main', 'module', 'exports', 'browser']) {
      if (pkg[forbidden] !== undefined) {
        problems.push(
          `[原生件工作区违规] packages/native/package.json 声明了 ${forbidden}：@app/native 不得包含任何 TypeScript 运行时入口（${adrRef}）`,
        );
      }
    }
    for (const field of [
      'dependencies',
      'peerDependencies',
      'optionalDependencies',
      'devDependencies',
    ]) {
      const value = pkg[field];
      if (value && typeof value === 'object' && Object.keys(value).length > 0) {
        problems.push(
          `[原生件工作区违规] packages/native/package.json 的 ${field} 非空：@app/native 不得携带 Node 依赖（${adrRef}）`,
        );
      }
    }
  }

  const nativeRuntimeSources = listSourceFiles(join(nativeDir, 'src'));
  if (nativeRuntimeSources.length > 0) {
    problems.push(
      `[原生件工作区违规] packages/native/src 下存在 TypeScript 运行时文件：${nativeRuntimeSources
        .map((file) => relative(rootDir, file).replace(/\\/g, '/'))
        .join(', ')}（${adrRef}）`,
    );
  }

  if (fs.existsSync(join(rootDir, 'packages/capture-service/native'))) {
    problems.push(
      `[原生件工作区违规] packages/capture-service/native 仍存在：既有取词原生 crates 必须统一收敛到 packages/native（${adrRef}）`,
    );
  }

  const cargoToml = join(nativeDir, 'Cargo.toml');
  if (!fs.existsSync(cargoToml)) {
    problems.push(
      '[原生件工作区违规] 缺少 packages/native/Cargo.toml：@app/native 必须建立统一 Cargo workspace',
    );
  } else {
    const cargoText = fs.readFileSync(cargoToml, 'utf8');
    const membersMatch = cargoText.match(/\[workspace\][\s\S]*?members\s*=\s*\[([\s\S]*?)\]/);
    if (!membersMatch) {
      problems.push(
        '[原生件工作区违规] packages/native/Cargo.toml 未声明 [workspace].members：无法确认原生 crates 收敛关系',
      );
    } else {
      const members = Array.from(membersMatch[1].matchAll(/"([^"]+)"/g))
        .map((match) => match[1])
        .filter((member): member is string => Boolean(member));
      if (members.length === 0) {
        problems.push('[原生件工作区违规] packages/native/Cargo.toml 的 [workspace].members 为空');
      }
      for (const member of members) {
        if (!fs.existsSync(join(nativeDir, member, 'Cargo.toml'))) {
          problems.push(
            `[原生件工作区违规] packages/native/Cargo.toml 声明的成员 "${member}" 缺少 Cargo.toml`,
          );
        }
      }
    }
  }

  return problems;
}

/**
 * 打包构建前置门禁（Pre-build Verification）
 *
 * 核心职责：在打包开始前（0 毫秒）执行静态拦截，防止配置违规导致的构建失败、体积膨胀或生产崩溃。
 * 1. 根目录 package.json name 规范校验（全小写无空格，杜绝 OTA 404 隐患）
 * 2. 根目录 package.json dependencies 边界校验（仅限 @app/main，防止 node_modules 卷入 asar 体积膨胀）
 * 3. renderer 样式门禁：禁止 text-[Npx] 离阶字号、--ant-* 越界与种子之外的 hex 颜色
 * 4. 取词服务依赖方向门禁：@app/capture-service 不得声明/引用 @app/main（ADR-0012）
 *
 * 主进程 external 由 package.json dependencies 自动提取 + 固定 electron（见 packages/main/vite.config.ts
 * 的 rolldownOptions.external）；新增运行时依赖需进 dependencies 自动外置，纯 JS 内联依赖进 devDependencies。
 */
export async function verifyPrebuild(): Promise<VerificationResult> {
  const rootDir = findRepoRoot(__dirname);
  const errors: string[] = [];

  console.log('🔍 [verify-prebuild] 开始执行打包前置静态门禁校验...');

  const rootPkgPath = join(rootDir, 'package.json');
  if (!fs.existsSync(rootPkgPath)) {
    throw new Error(`找不到根目录 package.json: ${rootPkgPath}`);
  }

  const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'));

  // 1. 根目录 package.json name 命名规范校验（彻底杜绝 OTA 404 与非法文件名）
  if (typeof rootPkg.name !== 'string' || !/^[a-z0-9-_]+$/.test(rootPkg.name)) {
    errors.push(
      `[根目录 name 违规] 根 package.json 的 "name" 字段 ("${rootPkg.name}") 不符合规范。\n` +
        `  -> 规范要求: 必须为纯小写字母、数字、中划线或下划线组合 (/^[a-z0-9-_]+$/)，绝对禁止空格、大写字母与特殊字符（如 @ 或 /），` +
        `以确保 electron-builder 生成的产物文件名与 latest.yml 索引在网络发布与 OTA 自动更新时 100% 寻址成功。`,
    );
  } else {
    console.log(`  ✅ 根目录 package.json name 规范校验通过: "${rootPkg.name}"`);
  }

  // 2. 根目录 package.json dependencies 边界校验（防退化门禁）
  const rootDeps = Object.keys(rootPkg.dependencies || {});
  const allowedRootDeps = ['@app/main'];

  const illegalRootDeps = rootDeps.filter((dep) => !allowedRootDeps.includes(dep));
  if (illegalRootDeps.length > 0) {
    errors.push(
      `[根目录依赖违规] 根 package.json 的 dependencies 中检测到非法依赖: ${JSON.stringify(illegalRootDeps)}。\n` +
        `  -> 规范要求: 根目录 dependencies 严格仅允许 ['@app/main']，` +
        `任何其他子包（如 @app/renderer, @app/preload）或第三方依赖必须置于 devDependencies，` +
        `以防止 electron-builder 扫描依赖树时将非主进程模块卷入 app.asar 导致体积膨胀。`,
    );
  } else {
    console.log('  ✅ 根目录 dependencies 边界校验通过 (严格仅限 @app/main)');
  }

  // 3. renderer 样式门禁（详见 DESIGN.md §2 §8）
  const designProblems = verifyDesignSystem(rootDir);
  if (designProblems.length > 0) {
    errors.push(...designProblems);
  } else {
    console.log('  ✅ renderer 样式规范校验通过 (字号阶 / 颜色令牌)');
  }

  // 4. 取词服务依赖方向门禁（ADR-0012：一包一产物，禁止反向依赖主进程）
  const captureBoundaryProblems = verifyCaptureServiceBoundary(rootDir);
  if (captureBoundaryProblems.length > 0) {
    errors.push(...captureBoundaryProblems);
  } else {
    console.log('  ✅ 取词服务依赖方向校验通过 (不引用 @app/main)');
  }

  // 5. 端侧推理服务边界与打包裁剪门禁（ADR-0017）
  const localLlmBoundaryProblems = verifyLocalLlmServiceBoundary(rootDir);
  if (localLlmBoundaryProblems.length > 0) {
    errors.push(...localLlmBoundaryProblems);
  } else {
    console.log(
      '  ✅ 端侧推理服务边界校验通过 (单一产物 dist/index.cjs、不引用 @app/main 与 electron)',
    );
  }

  const localLlmPackagingProblems = verifyLocalLlmPackagingRules(rootDir);
  if (localLlmPackagingProblems.length > 0) {
    errors.push(...localLlmPackagingProblems);
  } else {
    console.log(
      '  ✅ 端侧推理打包裁剪与熔丝校验通过 (已解包 @node-llama-cpp、排除 *-cuda-ext、仅放开 runAsNode)',
    );
  }

  // 6. 原生件工作区边界门禁（ADR-0014 §2：@app/native 只装原生件，无 TS 运行时入口/Node 依赖）
  const nativeBoundaryProblems = verifyNativeWorkspaceBoundary(rootDir);
  if (nativeBoundaryProblems.length > 0) {
    errors.push(...nativeBoundaryProblems);
  } else {
    console.log('  ✅ 原生件工作区边界校验通过 (@app/native 无 TS 运行时入口与 Node 依赖)');
  }

  // en-US 词条门禁不在此处：缺译/空译由 CI 的 `pnpm i18n:check`（lingui check missing）负责

  const valid = errors.length === 0;
  if (!valid) {
    console.error('\n❌ [verify-prebuild] 前置规范校验失败:');
    for (const error of errors) {
      console.error(`\n• ${error}`);
    }
  } else {
    console.log('🎉 [verify-prebuild] 打包前置门禁检查全部通过！准备进入打包阶段...\n');
  }

  return { valid, errors };
}

// CLI 直启入口
if (
  import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('verify-prebuild.ts')
) {
  verifyPrebuild()
    .then(({ valid }) => {
      if (!valid) {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('❌ [verify-prebuild] 执行异常:', err);
      process.exit(1);
    });
}
