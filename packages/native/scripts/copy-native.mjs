import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * @app/native 原生产物落位脚本（无 Node 依赖，仅用内置模块）。
 *
 * 将 Cargo workspace 编译产物复制到固定产物目录 `packages/native/dist/`：
 * - uia_probe_addon.dll -> dist/uia-probe.node（由 @app/capture-service 消费）
 * - snapword-bridge.exe -> dist/snapword-bridge.exe（由主进程启动时落位到固定用户目录）
 *
 * 缺少 Rust 工具链或产物时优雅跳过，绝不阻断全仓构建与 CI。
 */
const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(PKG_ROOT, 'dist');

const bridgeSuffix = process.platform === 'win32' ? '.exe' : '';

const ARTIFACTS = [
  {
    label: 'uia-probe.node',
    sources: [
      path.join(PKG_ROOT, 'target', 'release', 'uia_probe_addon.dll'),
      path.join(PKG_ROOT, 'target', 'debug', 'uia_probe_addon.dll'),
    ],
    dest: path.join(DIST_DIR, 'uia-probe.node'),
  },
  {
    label: `snapword-bridge${bridgeSuffix}`,
    sources: [
      path.join(PKG_ROOT, 'target', 'release', `snapword-bridge${bridgeSuffix}`),
      path.join(PKG_ROOT, 'target', 'debug', `snapword-bridge${bridgeSuffix}`),
    ],
    dest: path.join(DIST_DIR, `snapword-bridge${bridgeSuffix}`),
  },
];

// 仅以 size + mtimeMs 判定是否需要复制，服务于 dev watch 与显式 native:build；
// 跨机器同步或 mtime 精度丢失场景可能误判为无需复制，必要时可加内容哈希强校验。
function copyIfNewer(srcFile, destFile) {
  if (fs.existsSync(destFile)) {
    const srcStat = fs.statSync(srcFile);
    const destStat = fs.statSync(destFile);
    if (destStat.size === srcStat.size && destStat.mtimeMs >= srcStat.mtimeMs) {
      return false;
    }
  }
  fs.mkdirSync(DIST_DIR, { recursive: true });
  fs.copyFileSync(srcFile, destFile);
  return true;
}

let copied = 0;
for (const artifact of ARTIFACTS) {
  const srcFile = artifact.sources.find((src) => fs.existsSync(src));
  if (!srcFile) {
    console.warn(`⚠️ [@app/native] 未找到 cargo 产物 ${artifact.label}，跳过落位`);
    continue;
  }
  const changed = copyIfNewer(srcFile, artifact.dest);
  if (changed) {
    copied += 1;
  }
  console.log(`✅ [@app/native] ${srcFile} -> ${artifact.dest}${changed ? '' : ' (未变更跳过)'}`);
}

if (copied === 0) {
  console.log('ℹ️ [@app/native] 所有原生产物均为最新或不存在，无需复制');
}
