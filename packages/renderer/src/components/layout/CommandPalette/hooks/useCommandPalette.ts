import { useEffect, useState } from 'react';

/**
 * 命令面板数据 hook：把已收藏单词拉取的 IPC 从展示组件中收敛于此。
 */
export function useCommandPaletteData(open: boolean) {
  const [words, setWords] = useState<string[]>([]);

  // 每次打开时拉取已收藏单词（最多 20 条）
  useEffect(() => {
    if (!open) return;
    let mounted = true;
    window.api?.vocabulary
      ?.list({})
      .then((res) => {
        if (mounted && res?.success) {
          setWords(res.data.items.map((item) => item.word).slice(0, 20));
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [open]);

  return { words };
}
