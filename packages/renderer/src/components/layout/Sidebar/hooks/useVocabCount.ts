import { useEffect, useState } from 'react';
import { callIpc, subscribeIpc } from '@/lib/ipc';

/**
 * 生词本收藏总数订阅 hook：
 * 初次加载经 invoke 取真实计数，变更事件触发即时同步并在卸载时成对释放订阅。
 */
export function useVocabCount(): number {
  const [vocabCount, setVocabCount] = useState(0);

  useEffect(() => {
    let mounted = true;

    const refreshCount = () => {
      callIpc('vocabulary.getCount')
        .then((res) => {
          if (mounted && typeof res?.count === 'number') {
            setVocabCount(res.count);
          }
        })
        .catch(() => {});
    };

    refreshCount();

    const unbind = subscribeIpc('vocabulary.onChanged', (payload) => {
      if (!mounted) return;
      if (
        payload &&
        typeof payload === 'object' &&
        'count' in payload &&
        typeof (payload as { count: number }).count === 'number'
      ) {
        setVocabCount((payload as { count: number }).count);
      } else {
        refreshCount();
      }
    });

    return () => {
      mounted = false;
      unbind?.();
    };
  }, []);

  return vocabCount;
}
