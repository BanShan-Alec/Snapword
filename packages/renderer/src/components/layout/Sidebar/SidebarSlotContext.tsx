import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

interface SidebarSlotContextValue {
  slotElement: HTMLDivElement | null;
  setSlotElement: (el: HTMLDivElement | null) => void;
  portalCount: number;
  registerPortal: () => () => void;
}

const SidebarSlotContext = createContext<SidebarSlotContextValue | null>(null);

export interface SidebarSlotProviderProps {
  children: ReactNode;
}

/**
 * 左侧语境侧栏下半区槽位上下文：
 * 允许各业务 Feature（翻译 / 生词本 / 设置）在自身内部保持状态的同时，
 * 经 `<SidebarSlot>` 将语境内容无耦合挂载到左侧边栏下半区。
 */
export function SidebarSlotProvider({ children }: SidebarSlotProviderProps) {
  const [slotElement, setSlotElement] = useState<HTMLDivElement | null>(null);
  const [portalCount, setPortalCount] = useState(0);

  const registerPortal = () => {
    setPortalCount((count) => count + 1);
    return () => {
      setPortalCount((count) => Math.max(0, count - 1));
    };
  };

  return (
    <SidebarSlotContext.Provider
      value={{ slotElement, setSlotElement, portalCount, registerPortal }}
    >
      {children}
    </SidebarSlotContext.Provider>
  );
}

export function useSidebarSlotContext(): SidebarSlotContextValue {
  const ctx = useContext(SidebarSlotContext);
  if (!ctx) {
    throw new Error('useSidebarSlotContext must be used within SidebarSlotProvider');
  }
  return ctx;
}

export interface SidebarSlotProps {
  children: ReactNode;
}

/**
 * 供各视图 Feature 向主窗口左侧语境侧栏注入上下文内容的 Portal 组件。
 */
export function SidebarSlot({ children }: SidebarSlotProps) {
  const ctx = useContext(SidebarSlotContext);
  const registerPortal = ctx?.registerPortal;

  useEffect(() => {
    if (!registerPortal) return undefined;
    return registerPortal();
  }, [registerPortal]);

  if (!ctx?.slotElement) return null;
  return createPortal(children, ctx.slotElement);
}
