import type { ReactNode } from 'react';

/**
 * 命令面板条目（纯数据结构，无 lingui/antd 运行时依赖，便于单元测试）。
 */
export interface PaletteEntry {
  key: string;
  label: string;
  group: string;
  keywords?: string;
  icon?: ReactNode;
  run: () => void;
}

/**
 * 命令面板过滤纯函数（随输入过滤页面 / 主题切换 / 已收藏单词）。
 * 无输入返回全部；否则按 label + keywords 做不区分大小写的包含匹配。
 */
export function filterPaletteEntries(entries: PaletteEntry[], query: string): PaletteEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  return entries.filter((entry) =>
    `${entry.label} ${entry.keywords ?? ''}`.toLowerCase().includes(q),
  );
}
