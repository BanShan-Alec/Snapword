// 发版期 changelog 内嵌生成器：从 CHANGELOG.md 提取目标版本小节，归一化成 Changelog 契约
// 形状后编码为 HTML 注释行，输出到 stdout 供 release.yml 组装进 release 正文。
// 运行端（updater.service.ts）优先消费该注释，免去运行时抓取与解析；存量 release 无此
// 注释，回落既有 markdown 管线（保留一个大版本后退役）。
import fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { APP_IDENTITY } from '../build/lib/app-identity.ts';
import { findRepoRoot } from '../build/lib/repo-paths.ts';
import { changelogSchema } from '../packages/shared/src/schemas/updater.ts';
import { encodeEmbeddedChangelog } from '../packages/shared/src/utils/changelog-codec.ts';
import { buildReleaseChangelog } from '../packages/shared/src/utils/changelog-parser.ts';

interface CliOptions {
  version: string;
  changelogPath: string;
  fullLogUrl: string;
}

function resolveOptions(argv: string[]): CliOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      version: { type: 'string' },
      changelog: { type: 'string' },
      'full-log-url': { type: 'string' },
    },
    strict: true,
    allowPositionals: false,
  });

  // 路径一律基于脚本自身位置推导，不依赖工作目录（桌面快捷方式等场景 cwd 会偏移）
  const scriptDir = fileURLToPath(new URL('.', import.meta.url));
  const repoRoot = findRepoRoot(scriptDir);

  // 版本优先级：命令行 > CI tag（GITHUB_REF_NAME，剥掉 v 前缀）> 根 package.json 身份真源
  const version =
    values.version ??
    (process.env.GITHUB_REF_NAME ? process.env.GITHUB_REF_NAME.replace(/^v/, '') : undefined) ??
    APP_IDENTITY.version;

  const changelogPath = values.changelog ?? resolve(repoRoot, 'CHANGELOG.md');

  // fullLogUrl 由 CI 环境坐标拼出；本地手跑缺省时置空（运行端对空串有兜底）
  const fullLogUrl =
    values['full-log-url'] ??
    (process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_REF_NAME
      ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/blob/${process.env.GITHUB_REF_NAME}/CHANGELOG.md`
      : '');

  return { version, changelogPath, fullLogUrl };
}

const options = resolveOptions(process.argv.slice(2));
const markdown = fs.readFileSync(options.changelogPath, 'utf8');
const changelog = buildReleaseChangelog({
  version: options.version,
  markdown,
  fullLogUrl: options.fullLogUrl,
});

if (!changelog) {
  console.error(`CHANGELOG.md 中没有 v${options.version} 的小节，无法生成内嵌 changelog`);
  process.exit(1);
}

// 契约自检：输出必须能过运行端同一份 Zod 契约，漂移在此阻断发版而不是打进安装包
changelogSchema.parse(changelog);
process.stdout.write(`${encodeEmbeddedChangelog(changelog)}\n`);
