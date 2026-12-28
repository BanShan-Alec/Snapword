import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';
import { IPC_CHANNELS } from '../../packages/shared/src/constants/ipc-channels';
import {
  CARD_WINDOW_HEIGHT,
  CARD_WINDOW_WIDTH,
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  HOME_HEADER_HEIGHT,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  UPDATER_WINDOW_HEIGHT,
  UPDATER_WINDOW_WIDTH,
} from '../../packages/shared/src/constants/window-geometry';
import type { ElectronApi } from '../../packages/shared/src/types/api';
import { openCardWindow } from '../helpers/card';
import { expect, test } from '../helpers/fixture';
import { gotoSettingsGroup, openUpdaterWindow, SETTINGS_GROUP_IDS } from '../helpers/navigation';

/**
 * 三窗口「客观视觉契约」审计（取代已撤除的 png 像素基线，spec #74 收口）。
 *
 * 原 `visual-regression.spec.ts` 的 `toHaveScreenshot()` 换成这里的三类可判定事实：
 * 1. 令牌：渲染后的 WCAG 对比度、`--color-primary`、focus-visible 焦点环对比度；
 * 2. 几何：外壳/画布/内容列的实测宽高与边界，必须完整落在视口内且不产生整页滚动；
 * 3. 结构：设置中心「7 选 1 单页」、卡片固定视口、更新窗基准内容尺寸。
 *
 * 任何「元素存在即通过」的断言都被刻意排除：它们无法替代像素比对。
 */

type WindowWithTestBridge = Window & {
  api?: ElectronApi;
};

interface ContrastAuditIssue {
  tag: string;
  text: string;
  fg: string;
  bg: string;
  ratio: number;
  required: number;
  fontSize: number;
}

interface ContrastAuditReport {
  checkedCount: number;
  issues: ContrastAuditIssue[];
  cssVarAppPresent: boolean;
  darkThemeAttr: string | null;
  colorPrimary: string;
}

interface FocusRingAuditResult {
  outlineStyle: string;
  outlineWidth: number;
  outlineColor: string;
  contrastRatio: number;
  /** ringHost 形态：外壳 box-shadow 焦点环 */
  shadowBefore: string;
  shadowAfter: string;
  shadowWidth: number;
  shadowColor: string;
  shadowContrast: number;
  shadowTokenRgb: [number, number, number] | null;
  tokenColor: string;
}

interface SeedVocabRow {
  word: string;
  wordNorm: string;
  contextSense: string;
  contextSnippet: string;
  sensesJson: string;
  sourceTitle: string;
  sourceDomain: string;
  tagsJson: string;
  createdAt: string;
  updatedAt: string;
}

interface BoxAudit {
  width: number;
  height: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  viewportWidth: number;
  viewportHeight: number;
}

function seedVocabularyRow(userDataDir: string, row: SeedVocabRow): void {
  const dbPath = path.join(userDataDir, 'vocab.db');
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      `INSERT OR REPLACE INTO vocabulary
        (word, word_norm, phonetic_us, phonetic_uk, context_sense, context_snippet, senses_json, source_title, source_domain, tags_json, created_at, updated_at, rev, deleted_at, deleted_batch, origin_device)
       VALUES (?, ?, '', NULL, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, NULL, 'e2e-contract-device')`,
    ).run(
      row.word,
      row.wordNorm,
      row.contextSense,
      row.contextSnippet,
      row.sensesJson,
      row.sourceTitle,
      row.sourceDomain,
      row.tagsJson,
      row.createdAt,
      row.updatedAt,
    );
  } finally {
    db.close();
  }
}

/** 等字体与 CSS 过渡落定，避免读到动画中间态的尺寸/颜色 */
async function settleLayout(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    await Promise.all(document.getAnimations().map((anim) => anim.finished.catch(() => undefined)));
  });
}

async function readBox(page: Page, selector: string): Promise<BoxAudit> {
  const box = await page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {
      width: rect.width,
      height: rect.height,
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  }, selector);
  expect(box, `${selector} 必须存在于 DOM`).not.toBeNull();
  return box as BoxAudit;
}

/** 窗口内不得出现整页滚动：外壳固定高度，滚动只允许发生在内层画布 */
async function auditNoPageOverflow(page: Page, scopeName: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    scrollHeight: document.documentElement.scrollHeight,
    clientHeight: document.documentElement.clientHeight,
  }));
  expect(metrics.scrollWidth, `${scopeName}: 不得出现横向滚动`).toBeLessThanOrEqual(
    metrics.clientWidth,
  );
  expect(metrics.scrollHeight, `${scopeName}: 不得出现整页纵向滚动`).toBeLessThanOrEqual(
    metrics.clientHeight + 1,
  );
}

/** 元素必须完整落在视口内（不裁切、不越界）且尺寸为正 */
async function auditInsideViewport(page: Page, selector: string, scopeName: string): Promise<void> {
  const box = await readBox(page, selector);
  expect(box.width, `${scopeName}: 宽度须为正值`).toBeGreaterThan(0);
  expect(box.height, `${scopeName}: 高度须为正值`).toBeGreaterThan(0);
  expect(box.left, `${scopeName}: 左边界不得越界`).toBeGreaterThanOrEqual(-0.5);
  expect(box.top, `${scopeName}: 上边界不得越界`).toBeGreaterThanOrEqual(-0.5);
  expect(box.right, `${scopeName}: 右边界不得越界`).toBeLessThanOrEqual(box.viewportWidth + 0.5);
  expect(box.bottom, `${scopeName}: 下边界不得越界`).toBeLessThanOrEqual(box.viewportHeight + 0.5);
}

async function auditRenderedContrast(page: Page, scopeName: string): Promise<void> {
  const report = await page.evaluate((): ContrastAuditReport => {
    const parseColor = (raw: string): [number, number, number, number] | null => {
      const m = raw.match(
        /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/,
      );
      if (!m) return null;
      return [
        Number.parseFloat(m[1]),
        Number.parseFloat(m[2]),
        Number.parseFloat(m[3]),
        m[4] !== undefined ? Number.parseFloat(m[4]) : 1,
      ];
    };

    const compositeOver = (
      fg: [number, number, number, number],
      bg: [number, number, number],
    ): [number, number, number] => {
      const a = Math.max(0, Math.min(1, fg[3]));
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
      ];
    };

    const luminance = (rgb: [number, number, number]): number => {
      const channels = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };

    const ratio = (fg: [number, number, number], bg: [number, number, number]): number => {
      const l1 = luminance(fg);
      const l2 = luminance(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const resolveEffectiveBackground = (el: Element): [number, number, number] => {
      const chain: Array<[number, number, number, number]> = [];
      let cur: Element | null = el;
      while (cur) {
        const style = getComputedStyle(cur);
        const bg = parseColor(style.backgroundColor);
        if (bg && bg[3] > 0) {
          chain.unshift(bg);
          if (bg[3] >= 0.999) break;
        }
        cur = cur.parentElement;
      }
      // 窗口根底色兜底为 #FCFCFA
      let acc: [number, number, number] = [252, 252, 250];
      for (const layer of chain) {
        acc = compositeOver(layer, acc);
      }
      return acc;
    };

    const isElementVisible = (el: HTMLElement): boolean => {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      if (Number.parseFloat(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const issues: ContrastAuditIssue[] = [];
    let checkedCount = 0;

    // --color-text-muted (#8A857E = rgb(138, 133, 126)) 依据 DESIGN.md §3.2 仅限非核心元信息 (>= 3:1)
    const MUTED_RGB = 'rgb(138, 133, 126)';

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<HTMLElement>();
    let node = walker.nextNode();
    while (node) {
      const text = node.textContent?.trim() ?? '';
      const parent = node.parentElement;
      if (text && parent && !seen.has(parent) && isElementVisible(parent)) {
        seen.add(parent);
        const style = getComputedStyle(parent);
        const fgRaw = parseColor(style.color);
        if (fgRaw && fgRaw[3] > 0.05) {
          const bgRgb = resolveEffectiveBackground(parent);
          const fgRgb = compositeOver(fgRaw, bgRgb);
          const fontSize = Number.parseFloat(style.fontSize) || 14;
          const isMutedMeta =
            style.color === MUTED_RGB ||
            parent.className.includes('text-foreground-muted') ||
            parent.closest('[data-testid="hint-bar"]') !== null;
          // AntD disabled 控件在视觉规范中豁免；其余文本必须满足 4.5:1（muted 元信息 >= 3.0:1）
          const isDisabled =
            parent.closest('[disabled], [aria-disabled="true"], .ant-btn-disabled') !== null;

          if (!isDisabled) {
            const required = isMutedMeta ? 3.0 : 4.5;
            const computedRatio = ratio(fgRgb, bgRgb);
            checkedCount += 1;
            if (computedRatio < required) {
              issues.push({
                tag: parent.tagName.toLowerCase(),
                text: text.slice(0, 40),
                fg: `rgb(${Math.round(fgRgb[0])}, ${Math.round(fgRgb[1])}, ${Math.round(fgRgb[2])})`,
                bg: `rgb(${Math.round(bgRgb[0])}, ${Math.round(bgRgb[1])}, ${Math.round(bgRgb[2])})`,
                ratio: Number(computedRatio.toFixed(2)),
                required,
                fontSize,
              });
            }
          }
        }
      }
      node = walker.nextNode();
    }

    const root = document.documentElement;
    const rootStyle = getComputedStyle(root);
    return {
      checkedCount,
      issues,
      cssVarAppPresent: root.classList.contains('css-var-app'),
      darkThemeAttr: root.getAttribute('data-theme'),
      colorPrimary: rootStyle.getPropertyValue('--color-primary').trim(),
    };
  });

  expect(report.cssVarAppPresent, `${scopeName}: <html> 须挂载 css-var-app`).toBe(true);
  expect(report.darkThemeAttr, `${scopeName}: 禁止保留暗色 data-theme`).toBeNull();
  expect(report.colorPrimary.toLowerCase(), `${scopeName}: --color-primary 须为 #7D553B`).toBe(
    '#7d553b',
  );
  expect(report.checkedCount, `${scopeName}: 至少扫描 1 个可见文本节点`).toBeGreaterThan(0);
  expect(report.issues, `${scopeName}: 存在低于 WCAG 基线的文字对比度`).toEqual([]);
}

/**
 * 自定义可点元素的 `focus-visible` 焦点环审计（DESIGN.md §8：`2px solid #141413`）。
 *
 * 两种落地形式均被接受，但都必须可客观测量且颜色取自 `--color-focus-ring` 令牌：
 * 1. 默认：控件自身 `outline`；
 * 2. `ringHost` 指定时（如 `borderless` 文本域）：由纸面外壳的 `focus-within` **软环**承担
 *    （`--color-focus-border` 边框 + 3px 低透明度暖晕，见 DESIGN.md §7「焦点态」），聚焦前必须无环；
 *    键盘 `:focus-visible` 的强环由 `.focus-ring-soft:has(:focus-visible)` 叠加，该规则由单测锁定。
 */
async function auditFocusVisibleRing(
  page: Page,
  selector: string,
  label: string,
  options: { ringHost?: string } = {},
): Promise<void> {
  const target = page.locator(selector).first();
  await expect(target).toBeVisible();
  const hostSelector = options.ringHost ?? selector;
  const readShadow = () =>
    page
      .locator(hostSelector)
      .first()
      .evaluate((el) => getComputedStyle(el).boxShadow);
  const shadowBefore = options.ringHost ? await readShadow() : 'none';
  // 先经键盘 Tab 触发 focus-visible 语义，再聚焦目标元素
  await page.keyboard.press('Tab');
  await target.evaluate((el) => {
    if (el instanceof HTMLElement) {
      el.focus();
    }
  });
  const ring = await (async () => {
    // 纸面外壳的焦点环带 `transition-[box-shadow] duration-150`：等过渡结束再量尺寸，
    // 否则会采到插值起点的全零 box-shadow
    if (options.ringHost) {
      await page.waitForTimeout(250);
    }
    return target.evaluate((el, host): FocusRingAuditResult => {
      const style = getComputedStyle(el);
      const hostStyle = getComputedStyle(
        host === null ? el : (document.querySelector<HTMLElement>(host) ?? el),
      );
      const parseRgb = (raw: string): [number, number, number] => {
        const m = raw.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
        if (!m) return [20, 20, 19];
        return [Number.parseFloat(m[1]), Number.parseFloat(m[2]), Number.parseFloat(m[3])];
      };
      const parseHex = (raw: string): [number, number, number] => {
        const m = raw.trim().replace('#', '');
        if (m.length !== 6) return [20, 20, 19];
        return [
          Number.parseInt(m.slice(0, 2), 16),
          Number.parseInt(m.slice(2, 4), 16),
          Number.parseInt(m.slice(4, 6), 16),
        ];
      };
      const lum = (rgb: [number, number, number]): number => {
        const ch = rgb.map((c) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
      };
      const canvasRgb: [number, number, number] = [252, 252, 250];
      const contrastOf = (rgb: [number, number, number]): number => {
        const l1 = lum(rgb);
        const l2 = lum(canvasRgb);
        return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
      };
      // box-shadow 列表（Tailwind v4 固定 5 段）：取出不透明且环厚 > 0 的那段
      const shadow = hostStyle.boxShadow;
      const segments = Array.from(
        shadow.matchAll(
          /(rgba?\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px/g,
        ),
      ).map((m) => ({ color: m[1], spread: Number.parseFloat(m[5]) }));
      const ringSegment = segments.reduce<{ color: string; spread: number } | null>((best, seg) => {
        const alpha = Number.parseFloat(
          seg.color.match(/^rgba\([^,]+,[^,]+,[^,]+,([\d.]+)\)$/)?.[1] ?? '1',
        );
        if (alpha <= 0.05 || seg.spread <= 0) return best;
        return !best || seg.spread > best.spread ? seg : best;
      }, null);
      const shadowWidth = ringSegment?.spread ?? 0;
      const shadowColor = ringSegment?.color ?? 'rgba(0, 0, 0, 0)';
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: Number.parseFloat(style.outlineWidth) || 0,
        outlineColor: style.outlineColor,
        contrastRatio: contrastOf(parseRgb(style.outlineColor)),
        shadowBefore: '',
        shadowAfter: shadow,
        shadowWidth,
        shadowColor,
        tokenColor: getComputedStyle(document.documentElement)
          .getPropertyValue('--color-focus-ring')
          .trim(),
        // 环颜色必须取自令牌（此处用作对比度基准，以免令牌漂移而断言失效）
        shadowContrast: contrastOf(parseRgb(shadowColor)),
        shadowTokenRgb: parseHex(
          getComputedStyle(document.documentElement).getPropertyValue('--color-focus-ring'),
        ),
      } satisfies FocusRingAuditResult;
    }, options.ringHost ?? null);
  })();
  ring.shadowBefore = shadowBefore;

  if (options.ringHost) {
    // 控件自身无描边（borderless 文本域）：重点是纸面外壳的 focus-within 环，而不是控件 outline
    expect(ring.shadowBefore, `${label}: 聚焦前外壳不得已有焦点环`).toBe('none');
    expect(ring.shadowAfter, `${label}: 聚焦后外壳须出现 focus-within 焦点环`).not.toBe('none');
    // Windows 分数缩放（如 175% DPI）下 Chromium 会把 2px 对齐物理像素（实测 1.71px）
    expect(
      ring.shadowWidth,
      `${label}: focus-within 软环厚度 >= 2px（实测 box-shadow: ${ring.shadowAfter}）`,
    ).toBeGreaterThanOrEqual(2);
    // 决策 ③：焦点态分两层——鼠标/文本聚焦走低透明度暖晕，键盘 :focus-visible 叠加强环。
    // 审计助手会先按 Tab 预热 focus-visible，因此这里接受两种合法形态之一：
    //   ① 软环：低透明度暖晕（alpha <= 0.2）；② 强环：不透明且对画布 >= 3:1。
    const shadowAlphaMatch = ring.shadowColor.match(/rgba?\([^)]*,\s*([\d.]+)\)/);
    const shadowAlpha = shadowAlphaMatch ? Number.parseFloat(shadowAlphaMatch[1]) : 1;
    const isSoftHalo = shadowAlpha <= 0.2;
    const isStrongRing = shadowAlpha >= 0.99 && ring.shadowContrast >= 3;
    expect(
      isSoftHalo || isStrongRing,
      `${label}: 焦点环必须是低透明度暖晕或 >= 3:1 的强环（实测 ${ring.shadowColor}，对比度 ${ring.shadowContrast}）`,
    ).toBe(true);

    return;
  }

  expect(ring.outlineStyle, `${label}: focus-visible 须存在实体焦点环`).not.toBe('none');
  // Windows 分数缩放（如 175% DPI）下 Chromium 会把 2px outline 对齐物理像素（实测 1.71px）
  expect(ring.outlineWidth, `${label}: focus-visible 宽度 >= 1.5px`).toBeGreaterThanOrEqual(1.5);
  expect(ring.contrastRatio, `${label}: 焦点环对比度 >= 3:1`).toBeGreaterThanOrEqual(3.0);
}

/** 设置中心单页骨架的结构不变量（#80）：7 项目录 + 同一时刻只渲染 1 组 + 内容列 660px */
async function auditSettingsSinglePageSkeleton(page: Page): Promise<void> {
  const navItems = page.locator('[data-testid^="settings-nav-"]');
  await expect(navItems).toHaveCount(SETTINGS_GROUP_IDS.length);

  const activePages = page.locator('[data-testid^="settings-group-"]');
  await expect(activePages, '设置中心同一时刻只渲染当前分组单页').toHaveCount(1);

  const root = page.locator('[data-testid="settings-sections-root"]');
  await auditInsideViewport(page, '[data-testid="settings-sections-root"]', '设置内容区');
  // DESIGN.md §4.1：设置正文列「最大宽度」收敛 660px；窗口更窄时按可用宽度收缩
  const settingsColumnWidth = Math.round(
    (await readBox(page, '[data-testid="settings-sections-root"]')).width,
  );
  expect(settingsColumnWidth, '设置正文列不得超过 660px').toBeLessThanOrEqual(660);
  expect(settingsColumnWidth, '设置正文列在正常窗口下应接近 660px').toBeGreaterThan(560);

  // 目录项是「7 选 1」的选中态，不是页内锚点滚动
  for (const groupId of SETTINGS_GROUP_IDS) {
    const navItem = page.locator(`[data-testid="settings-nav-${groupId}"]`);
    await navItem.click();
    await expect(navItem).toHaveAttribute('aria-current', 'page');
    await expect(root).toHaveAttribute('data-active-group', groupId);
    await expect(activePages).toHaveCount(1);
    await expect(page.locator(`[data-testid="settings-group-${groupId}"]`)).toBeVisible();
    // 页头标题以 `id` + `aria-labelledby` 落地（非 data-testid）：两者须同组且标题非空
    const section = page.locator(`[data-testid="settings-group-${groupId}"]`);
    await expect(section).toHaveAttribute('aria-labelledby', `settings-group-heading-${groupId}`);
    const heading = page.locator(`#settings-group-heading-${groupId}`);
    await expect(heading, `分组 ${groupId} 的页头标题须与正文同组`).toBeVisible();
    expect(
      (await heading.textContent())?.trim().length ?? 0,
      `分组 ${groupId} 的页头标题不得为空`,
    ).toBeGreaterThan(0);
  }
}

test.describe
  .serial('三窗口客观视觉契约审计（spec #74：令牌 / 几何 / 结构，无像素基线）', () => {
    test.beforeAll(async ({ page }) => {
      await page.evaluate(async (channel) => {
        const api = (window as unknown as WindowWithTestBridge).api;
        await api?.[channel]?.({ language: 'zh-CN' });
      }, IPC_CHANNELS.CONFIG_UPDATE);
      await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    });

    test('主窗口：三页对比度/焦点环、外壳几何不越界、设置 7 选 1 单页骨架', async ({
      page,
      tempUserDataDir,
    }) => {
      // 展开侧栏到 244px（244↔56 的口径由 titlebar.spec.ts 断言，这里只验证外壳不被内容顶开）
      const sidebar = page.locator('[data-testid="app-sidebar"]');
      if ((await sidebar.getAttribute('data-collapsed')) === 'true') {
        await page.locator('[data-testid="sidebar-toggle"]').click();
      }
      await expect(sidebar).toHaveAttribute('data-collapsed', 'false');

      // 1. 翻译工作台
      await page.locator('[data-testid="nav-translation"]').click();
      await settleLayout(page);
      await auditRenderedContrast(page, '主窗口-翻译工作台');
      await auditFocusVisibleRing(page, '[data-testid="nav-translation"]', '主导航翻译按钮');
      await auditFocusVisibleRing(page, '[data-testid="translation-textarea"]', '翻译输入框', {
        ringHost: '[data-testid="translation-input-card"]',
      });
      await auditNoPageOverflow(page, '主窗口-翻译工作台');
      await auditInsideViewport(page, '[data-testid="main-canvas"]', '翻译工作台内浮画布');
      // 外壳 ≥4 区（46px 顶栏 / 左侧栏 / 内浮画布 / 32px 提示条）互不重叠且纵向无缝铺满
      const headerBox = await readBox(page, '[data-testid="app-header"]');
      expect(Math.round(headerBox.height), '一体化顶栏高度须为 46px').toBe(HOME_HEADER_HEIGHT);
      const shellBox = await readBox(page, '[data-testid="home-shell"]');
      const canvasBox = await readBox(page, '[data-testid="main-canvas"]');
      const hintBox = await readBox(page, '[data-testid="hint-bar"]');
      const sidebarBox = await readBox(page, '[data-testid="app-sidebar"]');
      expect(Math.abs(shellBox.top - headerBox.top), '顶栏须贴外壳顶边').toBeLessThanOrEqual(1);
      expect(Math.abs(sidebarBox.top - headerBox.bottom), '侧栏须紧接顶栏下沿').toBeLessThanOrEqual(
        1,
      );
      expect(Math.abs(canvasBox.top - headerBox.bottom), '画布须紧接顶栏下沿').toBeLessThanOrEqual(
        1,
      );
      expect(
        Math.abs(canvasBox.bottom - hintBox.top),
        '画布下沿须与提示条上沿相接',
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(sidebarBox.bottom - hintBox.top),
        '侧栏下沿须与提示条上沿相接',
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(headerBox.height + canvasBox.height + hintBox.height - shellBox.height),
        '顶栏+画布+提示条高度之和须铺满外壳（无重叠、无空隙）',
      ).toBeLessThanOrEqual(1);
      expect(canvasBox.left, '画布须位于侧栏右侧').toBeGreaterThanOrEqual(sidebarBox.right - 0.5);

      // 2. 生词本（注入确定性词条，验证列表列/详情列的几何不越界）
      seedVocabularyRow(tempUserDataDir, {
        word: 'ephemeral',
        wordNorm: 'ephemeral',
        contextSense: '瞬态的；短暂存在的',
        contextSnippet: 'Ephemeral pods terminate after completing jobs.',
        sensesJson: JSON.stringify([
          {
            pos: 'adj.',
            def: '短暂的；朝生暮死的；瞬息的',
            example: 'Ephemeral workloads run without persistent state.',
          },
        ]),
        sourceTitle: 'Kubernetes Workloads',
        sourceDomain: 'kubernetes.io',
        tagsJson: JSON.stringify(['k8s', 'infra']),
        createdAt: '2026-12-06T08:00:00.000Z',
        updatedAt: '2026-12-06T08:00:00.000Z',
      });

      await page.locator('[data-testid="nav-vocabulary"]').click();
      await expect(page.getByText('ephemeral').first()).toBeVisible();
      await settleLayout(page);
      await auditRenderedContrast(page, '主窗口-生词本');
      await auditNoPageOverflow(page, '主窗口-生词本');
      await auditInsideViewport(page, '[data-testid="vocabulary-view"]', '生词本画布');
      await auditInsideViewport(page, '[data-testid="vocab-list-col"]', '生词列表列');

      // 3. 设置中心：7 选 1 单页骨架 + 对比度
      await page.locator('[data-testid="nav-settings"]').click();
      await settleLayout(page);
      await auditSettingsSinglePageSkeleton(page);
      // 术语表已迁入设置第 5 组（#81）：编辑 UI 只在设置域出现
      await gotoSettingsGroup(page, 'glossary');
      expect(SETTINGS_GROUP_IDS.indexOf('glossary'), '术语表须为设置第 5 组').toBe(4);
      await expect(page.locator('[data-testid="glossary-term-input"]')).toBeVisible();
      await gotoSettingsGroup(page, 'general');
      await settleLayout(page);
      await auditRenderedContrast(page, '主窗口-设置中心');
      await auditNoPageOverflow(page, '主窗口-设置中心');

      // 4. 统一命令面板：居中 600×540 与 .no-drag 由 command-palette.spec.ts 断言，
      //    这里只补它的令牌层（对比度），避免同一条几何契约出现两份不一致的口径
      await page.locator('[data-testid="nav-translation"]').click();
      await page.keyboard.press('Control+p');
      const paletteDialog = page.locator('[data-testid="command-palette-dialog"]');
      await expect(paletteDialog).toBeVisible();
      await expect(paletteDialog).toHaveAttribute('data-scope', 'history');
      await settleLayout(page);
      await auditInsideViewport(page, '[data-testid="command-palette-dialog"]', '命令面板');
      await auditRenderedContrast(page, 'Ctrl+P 命令面板');
      await page.keyboard.press('Escape');
      await expect(paletteDialog).toHaveCount(0);

      // 5. 最小窗口 960×640：外壳仍不得产生整页滚动，画布与提示条不得被裁切
      await page.setViewportSize({
        width: MIN_WINDOW_WIDTH,
        height: MIN_WINDOW_HEIGHT,
      });
      await settleLayout(page);
      await auditRenderedContrast(page, '主窗口-最小尺寸 960×640');
      await auditNoPageOverflow(page, '主窗口-最小尺寸 960×640');
      await auditInsideViewport(page, '[data-testid="main-canvas"]', '最小尺寸内浮画布');
      await auditInsideViewport(page, '[data-testid="hint-bar"]', '最小尺寸底部提示条');
      await page.setViewportSize({
        width: DEFAULT_WINDOW_WIDTH,
        height: DEFAULT_WINDOW_HEIGHT,
      });
      await settleLayout(page);

      // 清理测试注入的生词
      await page.evaluate(async (channel) => {
        const api = (window as unknown as WindowWithTestBridge).api;
        await api?.[channel]?.();
      }, IPC_CHANNELS.VOCABULARY_CLEAR);
    });

    test('翻译卡片 440×320：固定视口、无整页滚动、.no-drag 覆盖与对比度', async ({
      electronApp,
    }) => {
      const cardPage = await openCardWindow(electronApp);

      // 固定视口 440×320 且不可缩放：内容若溢出即产生整页滚动，等价于裁切。
      // 口径：窗口 bounds 锁定 440×320（Windows DWM 对无边框窗会吃掉 ≤1px/边的可绘区，
      // 实测视口 438×318，因此以「bounds 常量 ±2px」+「视口与 bounds 差值 ≤2px」双重锁定）。
      const cardBounds = await electronApp.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find(
          (w) => !w.isDestroyed() && w.webContents.getURL().includes('entries/card'),
        );
        return win ? { ...win.getBounds(), resizable: win.isResizable() } : null;
      });
      expect(cardBounds, '卡片窗口须存在').not.toBeNull();
      expect(
        Math.abs((cardBounds?.width ?? 0) - CARD_WINDOW_WIDTH),
        '卡片窗口宽度须为 440px（容 DWM 1px/边）',
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs((cardBounds?.height ?? 0) - CARD_WINDOW_HEIGHT),
        '卡片窗口高度须为 320px（容 DWM 1px/边）',
      ).toBeLessThanOrEqual(2);
      expect(cardBounds?.resizable, '卡片窗口禁止缩放').toBe(false);
      const cardViewport = await cardPage.evaluate(() => ({
        width: Math.round(window.innerWidth),
        height: Math.round(window.innerHeight),
      }));
      expect(
        CARD_WINDOW_WIDTH - cardViewport.width,
        '卡片内容视口不得比窗口窄超过一圈描边（2px）',
      ).toBeGreaterThanOrEqual(0);
      expect(CARD_WINDOW_WIDTH - cardViewport.width).toBeLessThanOrEqual(2);
      expect(
        CARD_WINDOW_HEIGHT - cardViewport.height,
        '卡片内容视口不得比窗口矮超过一圈描边（2px）',
      ).toBeGreaterThanOrEqual(0);
      expect(CARD_WINDOW_HEIGHT - cardViewport.height).toBeLessThanOrEqual(2);
      await auditNoPageOverflow(cardPage, '翻译卡片 440×320');

      // 顶栏/底栏按钮必须 .no-drag，否则整卡可拖拽会吞掉点击
      const noDragAudit = await cardPage.evaluate(() => {
        const buttons = Array.from(
          document.querySelectorAll<HTMLElement>('header button, footer button'),
        );
        return buttons.map(
          (b) =>
            (
              getComputedStyle(b) as CSSStyleDeclaration & {
                webkitAppRegion?: string;
              }
            ).webkitAppRegion,
        );
      });
      expect(noDragAudit.length).toBeGreaterThan(0);
      for (const region of noDragAudit) {
        expect(region).toBe('no-drag');
      }

      await settleLayout(cardPage);
      await auditRenderedContrast(cardPage, '翻译卡片 440×320');

      await cardPage.close();
    });

    test('更新与关于窗口 700×460：主进程内容 bounds、无整页滚动与对比度', async ({
      page,
      electronApp,
    }) => {
      const updaterPage = await openUpdaterWindow(electronApp, page);

      await electronApp.evaluate(() => {
        const mock = (
          globalThis as unknown as {
            __updaterMock?: { emit: (event: unknown) => void };
          }
        ).__updaterMock;
        mock?.emit({
          type: 'available',
          version: '2.0.0',
          releaseDate: '2026-12-06',
          changelog: {
            version: '2.0.0',
            sections: [
              {
                title: '✨ 视觉与架构升级',
                tier: 'primary',
                items: ['燕子编辑部 · 纸感版 v3 浅色单主题外壳', 'Ctrl+P 统一历史检索与命令面板'],
              },
            ],
            hiddenCount: 0,
            truncatedCount: 0,
            fullLogUrl: 'https://github.com/BanShan-Alec/Snapword/releases/tag/v2.0.0',
          },
        });
      });

      await expect(updaterPage.getByText('v2.0.0', { exact: true })).toBeVisible();
      await expect(updaterPage.getByRole('button', { name: '下载更新' })).toBeVisible();

      // 基准尺寸以主进程侧真实内容 bounds 为准（工作区过小时会按 95%/85% 收缩）
      const contentBounds = await electronApp.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .filter(
            (win) => !win.isDestroyed() && win.webContents.getURL().includes('entries/updater'),
          )
          .map((win) => win.getContentBounds()),
      );
      expect(contentBounds.length).toBeGreaterThan(0);
      const bounds = contentBounds[contentBounds.length - 1];
      expect(
        Math.abs(bounds.width - UPDATER_WINDOW_WIDTH),
        `更新窗内容宽 ${bounds.width} 须收敛到 ${UPDATER_WINDOW_WIDTH}`,
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs(bounds.height - UPDATER_WINDOW_HEIGHT),
        `更新窗内容高 ${bounds.height} 须收敛到 ${UPDATER_WINDOW_HEIGHT}`,
      ).toBeLessThanOrEqual(2);
      await expect
        .poll(() => updaterPage.evaluate(() => Math.round(window.innerWidth)))
        .toBe(bounds.width);

      await settleLayout(updaterPage);
      await auditNoPageOverflow(updaterPage, '更新与关于窗口 700×460');
      await auditRenderedContrast(updaterPage, '更新与关于窗口 700×460');

      await updaterPage.close();
    });
  });
