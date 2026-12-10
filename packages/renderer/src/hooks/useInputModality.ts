import { useEffect } from 'react';

/** 输入模态：决定「键盘焦点环」是否升级为强环（鼠标/触摸只走软环） */
export type InputModality = 'pointer' | 'keyboard';

/** <html> 上的模态属性名（CSS 通过它选择强环规则） */
export const INPUT_MODALITY_ATTRIBUTE = 'data-input-modality';

/**
 * 判定一次键盘事件是否属于「用键盘在界面里移动焦点」。
 * 只认 Tab / Shift+Tab / 方向键：文本框里的普通字母按键不代表键盘导航意图。
 */
export function shouldSwitchToKeyboardModality(event: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  return event.key === 'Tab' || event.key.startsWith('Arrow');
}

/** 把模态写回 <html>（幂等；同一模态重复写不触发样式抖动） */
export function applyInputModality(modality: InputModality): void {
  const root = document.documentElement;
  if (root.getAttribute(INPUT_MODALITY_ATTRIBUTE) === modality) {
    return;
  }
  root.setAttribute(INPUT_MODALITY_ATTRIBUTE, modality);
}

/**
 * 全局输入模态跟踪：指针按下 → pointer；键盘导航按键 → keyboard。
 *
 * 用途：`.focus-ring-soft` 在指针聚焦时只显示低透明度暖晕（产品选定的 A 方案），
 * 键盘进入时才升级为可定位的强环。不能依赖 `:focus-visible`——文本框点击同样会命中它。
 */
export function useInputModality(): void {
  useEffect(() => {
    const onPointerDown = () => applyInputModality('pointer');
    const onKeyDown = (event: KeyboardEvent) => {
      if (shouldSwitchToKeyboardModality(event)) {
        applyInputModality('keyboard');
      }
    };

    // 首帧默认按指针模态（避免用户一进界面就看到强环）
    applyInputModality('pointer');
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
}
