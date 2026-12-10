import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { memo } from 'react';
import type { UseAutoCheckSettingResult } from '../../hooks/useAutoCheckSetting';
import { HeaderActions } from '../HeaderActions';

// 私有常量

// 可抽离的逻辑处理函数/组件

const _UpdaterTopbar = (props: UpdaterTopbarProps) => {
  useLingui();

  // ① 变量声明、解构
  const { autoCheck, isDownloading, onClose } = props;

  // ② 组件状态

  // ③ 网络IO / 异步操作

  // ④ 数据转换 / 派生

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <header className="drag-region no-wco flex h-10.5 shrink-0 items-center justify-between border-b border-split bg-shell pl-4.5 pr-2.5 select-none">
      <span className="min-w-0 truncate text-13 font-semibold text-foreground">
        {t`关于与软件更新`}
      </span>
      <HeaderActions autoCheck={autoCheck} isDownloading={isDownloading} onClose={onClose} />
    </header>
  );
};

// 4. Props 类型定义
export interface UpdaterTopbarProps {
  /** 自动检查偏好（菜单项状态与切换） */
  autoCheck: UseAutoCheckSettingResult;
  /** 是否处于下载中：决定关闭要不要二次确认 */
  isDownloading: boolean;
  /** 关闭窗口（隐藏到后台，下载继续） */
  onClose: () => void;
}

// 5. 导出与 Memo
export const UpdaterTopbar = memo(_UpdaterTopbar);
