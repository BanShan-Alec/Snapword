import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * @app/capture-service 自有原生产物落位脚本。
 * 将包内 Cargo 编译产物（native/target/{release,debug}/uia_probe_addon.dll）复制为
 * 本包 dist 目录下的 `uia-probe.node`，供开发态与打包态（electron-builder **\/*.node 解包）统一消费。
 *
 * 无 Rust 工具链环境下优雅跳过（返回 false），绝不阻断全仓构建与 CI。
 */
// tsx 以 ESM 执行本脚本，统一用 import.meta.url 推导包根（OCR 评审：避免 __dirname 在 ESM 下的不可用风险）
const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(PKG_ROOT, 'dist');
const DEST_FILE = path.join(DIST_DIR, 'uia-probe.node');

const SOURCES = [
  path.join(PKG_ROOT, 'native', 'target', 'release', 'uia_probe_addon.dll'),
  path.join(PKG_ROOT, 'native', 'target', 'debug', 'uia_probe_addon.dll'),
];

export function copyNativeAddon(): boolean {
  const srcFile = SOURCES.find((src) => fs.existsSync(src));
  if (!srcFile) {
    console.warn(
      '⚠️ [@app/capture-service] 未找到 cargo 编译产物（native/target/**/uia_probe_addon.dll），跳过落位，运行时将回落 MockNativeAdapter。',
    );
    return false;
  }

  // 目标已存在且不旧于源文件（mtime + size 一致）时跳过整文件拷贝，避免 dev watch 每次重建都搬运数 MB 二进制
  if (fs.existsSync(DEST_FILE)) {
    const srcStat = fs.statSync(srcFile);
    const destStat = fs.statSync(DEST_FILE);
    if (destStat.size === srcStat.size && destStat.mtimeMs >= srcStat.mtimeMs) {
      return true;
    }
  }

  if (!fs.existsSync(DIST_DIR)) {
    fs.mkdirSync(DIST_DIR, { recursive: true });
  }

  fs.copyFileSync(srcFile, DEST_FILE);
  console.log(`✅ [@app/capture-service] ${srcFile} -> ${DEST_FILE}`);
  return true;
}

if (process.argv[1]?.endsWith('copy-native.ts')) {
  copyNativeAddon();
}
