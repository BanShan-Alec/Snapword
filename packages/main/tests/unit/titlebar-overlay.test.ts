import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { HOME_HEADER_HEIGHT } from '@app/shared/constants/window-geometry';
import { WINDOW_IDS } from '@app/shared/constants/windows';
import { describe, expect, it } from 'vitest';
import {
  getTitleBarOverlayOptions,
  getWindowBackgroundColor,
  WINDOW_BACKGROUND_COLORS,
} from '../../src/modules/window/titlebar-overlay';

const rendererTokensCss = readFileSync(
  fileURLToPath(new URL('../../../renderer/src/styles/tokens.css', import.meta.url)),
  'utf8',
);

function readCssVar(css: string, name: string): string {
  const match = css.match(new RegExp(`${name}:\\s*([^;]+);`));
  expect(match, `missing CSS variable ${name} in tokens.css`).not.toBeNull();
  return match?.[1].trim() ?? '';
}

describe('WCO / 窗口首帧底色（纸感版 v3 浅色单主题同源校验）', () => {
  it('主窗口首帧底色与 WCO 原生标题栏底色、46px 高度对齐统一外壳暖灰 #F7F7F4', () => {
    expect(getWindowBackgroundColor()).toBe('#F7F7F4');
    expect(getWindowBackgroundColor(WINDOW_IDS.HOME)).toBe('#F7F7F4');
    expect(getTitleBarOverlayOptions()).toEqual({
      color: '#F7F7F4',
      symbolColor: '#232221',
      height: HOME_HEADER_HEIGHT,
    });
    expect(getTitleBarOverlayOptions().height).toBe(46);
  });

  it('翻译卡片与更新/关于窗口首帧底色对齐内浮纸面 #FCFCFA', () => {
    expect(getWindowBackgroundColor(WINDOW_IDS.CARD)).toBe('#FCFCFA');
    expect(getWindowBackgroundColor(WINDOW_IDS.UPDATER)).toBe('#FCFCFA');
    expect(WINDOW_BACKGROUND_COLORS).toEqual({
      home: '#F7F7F4',
      card: '#FCFCFA',
      updater: '#FCFCFA',
    });
  });

  it('主进程窗口底色与渲染层 tokens.css 首帧画布变量严格一致', () => {
    const windowBg = readCssVar(rendererTokensCss, '--window-bg');
    const windowCanvasBg = readCssVar(rendererTokensCss, '--window-canvas-bg');
    const windowFg = readCssVar(rendererTokensCss, '--window-fg');

    expect(getWindowBackgroundColor(WINDOW_IDS.HOME).toLowerCase()).toBe(windowBg.toLowerCase());
    expect(getTitleBarOverlayOptions().color.toLowerCase()).toBe(windowBg.toLowerCase());
    expect(getTitleBarOverlayOptions().symbolColor.toLowerCase()).toBe(windowFg.toLowerCase());
    expect(getWindowBackgroundColor(WINDOW_IDS.CARD).toLowerCase()).toBe(
      windowCanvasBg.toLowerCase(),
    );
    expect(getWindowBackgroundColor(WINDOW_IDS.UPDATER).toLowerCase()).toBe(
      windowCanvasBg.toLowerCase(),
    );
  });
});
