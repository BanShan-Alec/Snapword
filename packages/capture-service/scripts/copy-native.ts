import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * @app/capture-service 原生产物落位脚本。
 * 从统一原生工作区 @app/native 的产物目录（packages/native/dist/uia-probe.node）复制到
 * 本包 dist 目录下的 `uia-probe.node`，供开发态与打包态（electron-builder **\/*.node 解包）统一消费。
 *
 * 本包不再内嵌 Cargo 工作区；无 Rust 工具链或未生成原生产物时优雅跳过，绝不阻断全仓构建与 CI。
 */
const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(PKG_ROOT, 'dist');
const DEST_FILE = path.join(DIST_DIR, 'uia-probe.node');

const SOURCES = [path.join(PKG_ROOT, '..', 'native', 'dist', 'uia-probe.node')];

export function copyNativeAddon(): boolean {
  const srcFile = SOURCES.find((src) => fs.existsSync(src));
  if (!srcFile) {
    console.warn(
      '⚠️ [@app/capture-service] 未找到 @app/native 产物（packages/native/dist/uia-probe.node），跳过落位，运行时将回落 MockNativeAdapter。请先执行 pnpm native:build。',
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
