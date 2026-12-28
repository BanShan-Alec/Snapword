import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { CloseBehaviorChoice } from '@app/shared/schemas/close-behavior';
import { t } from '@lingui/core/macro';
import { App, Button } from 'antd';
import { memo, useEffect, useRef } from 'react';
import { callIpc, subscribeIpc } from '@/lib/ipc';

// 私有常量

/**
 * 纸感弹窗外壳（DESIGN.md §2 / 原型 `.modal-card`）：
 * 440px 卡片 + 14px 圆角（antd-theme Modal.borderRadiusLG）+ 1px 强描边 + 毛玻璃遮罩。
 * 遮罩 blur 只能经语义 classNames 落地，antd 无对应主题令牌。
 */
const MODAL_CLASS_NAMES = {
  mask: 'backdrop-blur-[4px]',
  container: 'border border-border',
} as const;

/** 原型内边距 22px 24px，只能用 styles 逐层覆盖，主题层无此 token */
const MODAL_STYLES = { body: { padding: '22px 24px' } };

// 可抽离的纯逻辑/子渲染函数

/**
 * 首次关闭确认弹窗：无右上角关闭叉，正文内嵌 `Alt+W` 行内快捷键胶囊，
 * 底部三按钮顺序固定「取消 → 退出应用 → 留在托盘（唯一主动作，自动聚焦）」。
 */
const _CloseBehaviorDialog = (_props: CloseBehaviorDialogProps) => {
  const { message, modal } = App.useApp();
  const trayActionRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let currentModal: ReturnType<typeof modal.confirm> | null = null;

    const respond = async (choice: CloseBehaviorChoice) => {
      currentModal?.destroy();
      currentModal = null;
      try {
        await callIpc(IPC_CHANNELS.WINDOW_CLOSE_RESPOND, choice);
      } catch (error) {
        logger.warn('Failed to submit close behavior choice:', error);
        message.error(t`提交关闭选择失败`);
        showPrompt();
      }
    };

    const showPrompt = () => {
      if (currentModal) return;
      currentModal = modal.confirm({
        title: <span className="text-base font-bold text-foreground">{t`关闭主窗口时的操作`}</span>,
        content: (
          <div className="flex flex-col gap-2 text-sm leading-relaxed text-foreground-secondary">
            <p>{t`关闭后应用留在托盘，点击图标可重新打开。`}</p>
            <p>
              {t`随时按`} <span className="code-token">Alt+W</span>{' '}
              {t`唤回窗口；默认行为可在「设置 · 通用与语言」中随时调整。`}
            </p>
          </div>
        ),
        icon: null,
        centered: true,
        width: 440,
        closable: false,
        classNames: MODAL_CLASS_NAMES,
        styles: MODAL_STYLES,
        mask: { enabled: true, closable: false },
        keyboard: false,
        okCancel: false,
        focusable: { autoFocusButton: null },
        afterOpenChange: (open) => {
          if (open) {
            trayActionRef.current?.focus();
          }
        },
        onCancel: () => {
          void respond('cancel');
        },
        footer: () => (
          <div className="flex justify-end gap-2 pt-1">
            <Button type="text" onClick={() => void respond('cancel')}>{t`取消`}</Button>
            <Button onClick={() => void respond('quit')}>{t`退出应用`}</Button>
            <Button
              ref={trayActionRef}
              autoFocus
              type="primary"
              onClick={() => void respond('window')}
            >
              {t`留在托盘`}
            </Button>
          </div>
        ),
      });
      requestAnimationFrame(() => trayActionRef.current?.focus());
    };

    const unsubscribe = subscribeIpc(IPC_CHANNELS.WINDOW_CLOSE_REQUESTED, showPrompt);
    void callIpc(IPC_CHANNELS.WINDOW_CLOSE_READY).catch((error) => {
      logger.warn('Failed to register close prompt handler:', error);
    });

    return () => {
      unsubscribe();
      currentModal?.destroy();
    };
  }, [message, modal]);

  return null;
};

export type CloseBehaviorDialogProps = Record<string, never>;

export const CloseBehaviorDialog = memo(_CloseBehaviorDialog);
