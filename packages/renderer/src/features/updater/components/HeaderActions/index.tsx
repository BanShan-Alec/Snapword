import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { App, Button, Switch } from 'antd';
import { Ellipsis, X } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import type { UseAutoCheckSettingResult } from '../../hooks/useAutoCheckSetting';

// 私有常量
/** 头部工具条按钮共用样式：必须显式挂 .no-drag 防止 42px 顶栏拖拽区吞掉悬停/点击 */
const TOOL_BUTTON_BASE_CLASS =
  'no-drag flex h-7 w-7 items-center justify-center rounded-control text-foreground-secondary transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:outline-offset-2';

const MORE_BUTTON_CLASS = `${TOOL_BUTTON_BASE_CLASS} hover:bg-background-hover hover:text-foreground`;

const CLOSE_BUTTON_CLASS = `${TOOL_BUTTON_BASE_CLASS} hover:bg-[var(--color-win-close-hover)] hover:text-on-primary`;

// 可抽离的逻辑处理函数/组件

const _HeaderActions = (props: HeaderActionsProps) => {
  useLingui();

  // ① 变量声明、解构
  const { autoCheck, isDownloading, onClose } = props;
  const { message, modal } = App.useApp();

  // ② 组件状态
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  // ③ 网络IO / 异步操作（无通信 Hook：偏好读写封装在 useAutoCheckSetting 内）

  // ④ 数据转换 / 派生
  const autoCheckLabel = t`启动时自动检查更新`;

  // ⑤ 逻辑处理函数
  const handleToggleAutoCheck = async () => {
    const saved = await autoCheck.handleChange(!autoCheck.checked);
    if (!saved) {
      message.error(t`无法保存此设置`);
    }
  };

  /** 关闭：下载中先确认（用户可能误以为会中断），其余状态直接关 */
  const handleClose = () => {
    if (!isDownloading) {
      onClose();
      return;
    }
    modal.confirm({
      title: t`关闭更新窗口？`,
      // 只承诺「不取消下载」这一确定事实：是否留在后台还取决于托盘常驻设置
      content: t`下载不会被取消，重新打开本窗口即可查看进度。`,
      okText: t`关闭窗口`,
      cancelText: t`继续下载`,
      onOk: onClose,
    });
  };

  // ⑥ 组件 Effect
  // 气泡落在顶栏拖拽区内：点外部关闭 + Esc 收起，避免它挡住关闭按钮
  useEffect(() => {
    if (!moreOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (moreRef.current && !moreRef.current.contains(target)) {
        setMoreOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [moreOpen]);

  // ⑦ 组件渲染
  return (
    <div className="no-drag flex shrink-0 items-center gap-1">
      <div ref={moreRef} className="relative no-drag">
        <Button
          type="text"
          size="small"
          aria-label={t`更多`}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          icon={<Icon glyph={Ellipsis} size="sm" />}
          onClick={() => setMoreOpen((prev) => !prev)}
          className={MORE_BUTTON_CLASS}
        />
        {moreOpen && (
          // 轻巧纸面气泡（原型 .about-more-menu：224px / padding 10×12 / 1px 描边 / shadow-popover）：
          // 落在拖拽区矩形内，`no-drag` 必须挂 popup 根节点，否则真窗点不到（DESIGN.md §7 / AGENTS §5.3）
          <div
            role="dialog"
            aria-label={t`更多`}
            className="no-drag absolute top-[calc(100%+6px)] right-0 z-30 flex w-56 flex-col gap-2 rounded-card border border-border bg-canvas p-2.5 shadow-popover"
          >
            <div className="no-drag flex items-center justify-between gap-3">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-13 font-medium text-foreground">{autoCheckLabel}</span>
                <span className="text-xs leading-snug text-foreground-secondary">
                  {t`仅请求 GitHub Releases 元数据，不上传本地内容`}
                </span>
              </span>
              {/* 配置尚未拉回时不放行，避免默认值被当成用户真实偏好写回 */}
              <Switch
                size="small"
                className="no-drag shrink-0"
                checked={autoCheck.checked}
                disabled={!autoCheck.ready}
                aria-label={autoCheckLabel}
                onChange={() => {
                  void handleToggleAutoCheck();
                }}
              />
            </div>
          </div>
        )}
      </div>

      <Button
        type="text"
        size="small"
        aria-label={t`关闭`}
        icon={<Icon glyph={X} size="sm" />}
        onClick={handleClose}
        className={CLOSE_BUTTON_CLASS}
      />
    </div>
  );
};

// 4. Props 类型定义
export interface HeaderActionsProps {
  /** 自动检查偏好（气泡内开关的状态与切换） */
  autoCheck: UseAutoCheckSettingResult;
  /** 是否处于下载中：决定关闭要不要二次确认 */
  isDownloading: boolean;
  /** 关闭窗口（隐藏到后台，下载继续） */
  onClose: () => void;
}

// 5. 导出与 Memo
export const HeaderActions = memo(_HeaderActions);
