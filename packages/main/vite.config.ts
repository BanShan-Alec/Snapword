import { createMainViteConfig } from './vite.shared.config.ts';

// 主进程入口。capture-service 由 vite.capture.config.ts 单独构建（见 vite.shared.config.ts 说明）。
export default createMainViteConfig({ entry: { name: 'index', file: 'src/index.ts' } });
