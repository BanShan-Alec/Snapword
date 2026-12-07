import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, type Page, test } from '@playwright/test';
import { WINDOW_SURFACE_COLORS } from '../packages/renderer/src/styles/design-tokens';
import { IPC_CHANNELS } from '../packages/shared/src/constants/ipc-channels';
import {
  CARD_WINDOW_HEIGHT,
  CARD_WINDOW_WIDTH,
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  UPDATER_WINDOW_HEIGHT,
  UPDATER_WINDOW_WIDTH,
} from '../packages/shared/src/constants/window-geometry';
import type { ElectronApi } from '../packages/shared/src/types/api';
import { type ElectronTestContext, launchElectronApp } from './helpers/electron';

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

function seedVocabularyRow(userDataDir: string, row: SeedVocabRow): void {
  const dbPath = path.join(userDataDir, 'vocab.db');
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      `INSERT OR REPLACE INTO vocabulary
        (word, word_norm, phonetic_us, phonetic_uk, context_sense, context_snippet, senses_json, source_title, source_domain, tags_json, created_at, updated_at, rev, deleted_at, deleted_batch, origin_device)
       VALUES (?, ?, '', NULL, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, NULL, 'e2e-visual-device')`,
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

async function preparePageForVisualCheck(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.evaluate(async () => {
    await document.fonts.ready;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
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

async function auditFocusVisibleRing(page: Page, selector: string, label: string): Promise<void> {
  const target = page.locator(selector).first();
  await expect(target).toBeVisible();
  // 通过 Tab/键盘触发 focus-visible 语义后再聚焦目标元素
  await page.keyboard.press('Tab');
  await target.evaluate((el) => {
    if (el instanceof HTMLElement) {
      el.focus();
    }
  });
  const ring = await target.evaluate((el): FocusRingAuditResult => {
    const style = getComputedStyle(el);
    const parseRgb = (raw: string): [number, number, number] => {
      const m = raw.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
      if (!m) return [20, 20, 19];
      return [Number.parseFloat(m[1]), Number.parseFloat(m[2]), Number.parseFloat(m[3])];
    };
    const lum = (rgb: [number, number, number]): number => {
      const ch = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const outlineRgb = parseRgb(style.outlineColor);
    const canvasRgb: [number, number, number] = [252, 252, 250];
    const l1 = lum(outlineRgb);
    const l2 = lum(canvasRgb);
    const contrast = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    return {
      outlineStyle: style.outlineStyle,
      outlineWidth: Number.parseFloat(style.outlineWidth) || 0,
      outlineColor: style.outlineColor,
      contrastRatio: Number(contrast.toFixed(2)),
    };
  });

  expect(ring.outlineStyle, `${label}: focus-visible 须存在实体焦点环`).not.toBe('none');
  // Windows 分数缩放（如 175% DPI）下 Chromium 会将 2px outline 对齐物理像素（实测 1.71px）
  expect(ring.outlineWidth, `${label}: focus-visible 宽度 >= 1.5px`).toBeGreaterThanOrEqual(1.5);
  expect(ring.contrastRatio, `${label}: 焦点环对比度 >= 3:1`).toBeGreaterThanOrEqual(3.0);
}

test.describe
  .serial('全仓视觉回归基线与运行时 WCAG 对比度审计（Issue #56）', () => {
    let ctx: ElectronTestContext;

    test.beforeAll(async () => {
      ctx = await launchElectronApp();
      await expect(ctx.page.locator('body')).toHaveClass(/app-startup-ready/, { timeout: 10_000 });
      await expect(ctx.page.locator('#loading')).toHaveCount(0, { timeout: 5_000 });
      await ctx.page.evaluate(async () => {
        const api = (window as unknown as WindowWithTestBridge).api;
        await api?.config?.update({ language: 'zh-CN' });
      });
      await expect(ctx.page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    });

    test.afterAll(async () => {
      await ctx?.cleanup();
    });

    test('主窗口 1280×800（翻译 / 生词本 / 设置 / Ctrl+P 命令面板）与最小 960×640 视觉基线及对比度审计', async () => {
      const { page, tempUserDataDir } = ctx;

      // 确保侧栏展开至 244px
      const sidebar = page.locator('[data-testid="app-sidebar"]');
      if ((await sidebar.getAttribute('data-collapsed')) === 'true') {
        await page.locator('[data-testid="sidebar-toggle"]').click();
      }
      await expect(sidebar).toHaveAttribute('data-collapsed', 'false');

      // 1. 主窗口 · 翻译工作台 (1280×800)
      await page.locator('[data-testid="nav-translation"]').click();
      await expect(page.locator('[data-testid="nav-translation"]')).toHaveAttribute(
        'data-active',
        'true',
      );
      await preparePageForVisualCheck(page, DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT);
      await auditRenderedContrast(page, '主窗口-翻译工作台');
      await auditFocusVisibleRing(page, '[data-testid="nav-translation"]', '主导航翻译按钮');
      await preparePageForVisualCheck(page, DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT);
      await expect(page).toHaveScreenshot('home-translate-1280x800.png', {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.01,
      });

      // 2. 主窗口 · 生词本 (1280×800)，注入确定性词条并遮罩本地时区时间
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
      await expect(page.locator('[data-testid="nav-vocabulary"]')).toHaveAttribute(
        'data-active',
        'true',
      );
      await expect(page.getByText('ephemeral').first()).toBeVisible();
      await preparePageForVisualCheck(page, DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT);
      await auditRenderedContrast(page, '主窗口-生词本');
      await expect(page).toHaveScreenshot('home-vocabulary-1280x800.png', {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.01,
      });

      // 3. 主窗口 · 设置中心 (1280×800)
      await page.locator('[data-testid="nav-settings"]').click();
      await expect(page.locator('[data-testid="nav-settings"]')).toHaveAttribute(
        'data-active',
        'true',
      );
      await expect(page.locator('[data-settings-section="general"]')).toBeVisible();
      await preparePageForVisualCheck(page, DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT);
      await auditRenderedContrast(page, '主窗口-设置中心');
      await expect(page).toHaveScreenshot('home-settings-1280x800.png', {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.01,
      });

      // 4. 主窗口 · Ctrl+P 统一命令面板 (`>` 命令与设置作用域，1280×800)
      await page.locator('[data-testid="nav-translation"]').click();
      await page.keyboard.press('Control+Shift+p');
      const paletteDialog = page.locator('[data-testid="command-palette-dialog"]');
      await expect(paletteDialog).toBeVisible();
      await expect(paletteDialog).toHaveAttribute('data-scope', 'commands');
      await preparePageForVisualCheck(page, DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT);
      await auditRenderedContrast(page, 'Ctrl+P 命令面板');
      await expect(page).toHaveScreenshot('home-command-palette-1280x800.png', {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.01,
      });
      await page.keyboard.press('Escape');
      await expect(paletteDialog).toHaveCount(0);

      // 5. 主窗口 · 最小尺寸 960×640
      await preparePageForVisualCheck(page, MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT);
      await auditRenderedContrast(page, '主窗口-最小尺寸 960×640');
      await expect(page).toHaveScreenshot('home-min-960x640.png', {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.01,
      });

      // 清理测试注入的生词，恢复默认 1280×800 视口
      await page.evaluate(async () => {
        const api = (window as unknown as WindowWithTestBridge).api;
        await api?.vocabulary?.clearAll();
      });
      await preparePageForVisualCheck(page, DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT);
    });

    test('翻译卡片 440×320 固定视口视觉基线、无边框 .no-drag 与对比度审计', async () => {
      const { electronApp } = ctx;

      // 构造真实 Card BrowserWindow（复用编译产物 entries/card/index.html 与 preload）
      const preloadPath = path.resolve(__dirname, '../packages/preload/dist/index.cjs');
      const [cardPage] = await Promise.all([
        electronApp.waitForEvent('window'),
        electronApp.evaluate(
          async ({ BrowserWindow }, opts) => {
            const homeWin = BrowserWindow.getAllWindows().find(
              (w) => !w.isDestroyed() && w.webContents.getURL().includes('entries/home'),
            );
            if (!homeWin) throw new Error('Home window not found');

            const cardUrl = homeWin.webContents
              .getURL()
              .replace('entries/home/index.html', 'entries/card/index.html');

            const win = new BrowserWindow({
              width: opts.width,
              height: opts.height,
              useContentSize: true,
              frame: false,
              transparent: false,
              hasShadow: true,
              resizable: false,
              show: true,
              backgroundColor: opts.backgroundColor,
              webPreferences: {
                nodeIntegration: false,
                contextIsolation: true,
                sandbox: true,
                webviewTag: false,
                preload: opts.preloadPath,
              },
            });
            await win.loadURL(cardUrl);
            win.webContents.send(opts.actionChannel, {
              action: 'translate',
              mode: 'word',
              text: 'ephemeral',
              context: 'Ephemeral pods terminate after completing jobs.',
            });
          },
          {
            width: CARD_WINDOW_WIDTH,
            height: CARD_WINDOW_HEIGHT,
            backgroundColor: WINDOW_SURFACE_COLORS.card,
            actionChannel: IPC_CHANNELS.CARD_EVENT_ACTION,
            preloadPath,
          },
        ),
      ]);
      await cardPage.waitForLoadState('domcontentloaded');
      await expect(cardPage.getByRole('heading', { name: 'ephemeral' })).toBeVisible({
        timeout: 10_000,
      });
      // 等待本地词典 / 阶段 2 状态落定，不再显示加载按钮
      await expect(cardPage.locator('[data-lookup-phase]')).toBeVisible({ timeout: 10_000 });

      // 校验卡片 .no-drag 与固定 440×320 视口
      const noDragAudit = await cardPage.evaluate(() => {
        const buttons = Array.from(
          document.querySelectorAll<HTMLElement>('header button, footer button'),
        );
        return buttons.map(
          (b) =>
            (getComputedStyle(b) as CSSStyleDeclaration & { webkitAppRegion?: string })
              .webkitAppRegion,
        );
      });
      expect(noDragAudit.length).toBeGreaterThan(0);
      for (const region of noDragAudit) {
        expect(region).toBe('no-drag');
      }

      await preparePageForVisualCheck(cardPage, CARD_WINDOW_WIDTH, CARD_WINDOW_HEIGHT);
      await auditRenderedContrast(cardPage, '翻译卡片 440×320');
      await expect(cardPage).toHaveScreenshot('card-word-440x320.png', {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.01,
      });

      await cardPage.close();
    });

    test('更新与关于窗口 700×460 视觉基线与对比度审计', async () => {
      const { page, electronApp } = ctx;

      await page.locator('[data-testid="nav-settings"]').click();
      const [updaterPage] = await Promise.all([
        electronApp.waitForEvent('window'),
        page.getByRole('button', { name: /检查更新|Check for updates/ }).click(),
      ]);
      await updaterPage.waitForLoadState('domcontentloaded');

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

      await preparePageForVisualCheck(updaterPage, UPDATER_WINDOW_WIDTH, UPDATER_WINDOW_HEIGHT);
      await auditRenderedContrast(updaterPage, '更新与关于窗口 700×460');
      await expect(updaterPage).toHaveScreenshot('updater-available-700x460.png', {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.01,
      });

      await updaterPage.close();
    });
  });
