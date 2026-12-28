import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { IPC_CHANNELS } from '../../packages/shared/src/constants/ipc-channels';
import type { ElectronApi } from '../../packages/shared/src/types/api';
import { expect, test } from '../helpers/fixture';

type WindowWithElectronApi = Window & {
  api?: ElectronApi;
  __lastSettingsSection?: string;
  __lastSettingsSectionStorage?: string | null;
  __restoreSettingsStorageSpy?: () => void;
  __lastVocabFocus?: { id: number; word: string };
  __lastVocabFocusStorage?: string | null;
  __restoreVocabStorageSpy?: () => void;
};

interface SeedHistoryRow {
  id: string;
  source: 'card' | 'home';
  mode: 'word' | 'sentence';
  text: string;
  context: string | null;
  personaId: string | null;
  personaName: string | null;
  resultJson: string;
  createdAt: string;
}

function seedHistoryRows(userDataDir: string, rows: SeedHistoryRow[]): void {
  const dbPath = path.join(userDataDir, 'vocab.db');
  const db = new DatabaseSync(dbPath);
  try {
    const stmt = db.prepare(
      `INSERT OR REPLACE INTO translation_history
        (id, source, mode, text, context, persona_id, persona_name, result_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of rows) {
      stmt.run(
        row.id,
        row.source,
        row.mode,
        row.text,
        row.context,
        row.personaId,
        row.personaName,
        row.resultJson,
        row.createdAt,
      );
    }
  } finally {
    db.close();
  }
}

test.describe('Ctrl+P 统一历史检索与命令面板（600×540）E2E 验证', () => {
  test.beforeEach(async ({ page }) => {
    // 清理可能残留的打开态浮层，确保用例从干净的翻译页开始
    const dialog = page.locator('[data-testid="command-palette-dialog"]');
    if ((await dialog.count()) > 0) {
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    }
    await page.locator('[data-testid="nav-translation"]').click();
    await expect(page.locator('[data-testid="nav-translation"]')).toHaveAttribute(
      'data-active',
      'true',
    );
  });

  test('Ctrl+P 打开居中 600×540 历史作用域，Ctrl+K/H 不触发，.no-drag 全覆盖且 Esc 归还焦点', async ({
    page,
  }) => {
    const trigger = page.locator('[data-testid="command-palette-trigger"]');
    await trigger.focus();
    await expect(trigger).toBeFocused();

    // Ctrl+K 与 Ctrl+H 均不得触发任何浮层
    await page.keyboard.press('Control+k');
    await expect(page.locator('[data-testid="command-palette-dialog"]')).toHaveCount(0);
    await page.keyboard.press('Control+h');
    await expect(page.locator('[data-testid="command-palette-dialog"]')).toHaveCount(0);

    // Ctrl+P 打开居中 600×540 统一浮层并默认聚焦历史作用域
    await page.keyboard.press('Control+p');
    const dialog = page.locator('[data-testid="command-palette-dialog"]');
    const input = page.locator('[data-testid="command-palette-input"]');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('data-scope', 'history');
    await expect(input).toBeFocused();

    // 校验 600×540 几何尺寸、视口居中与全浮层 .no-drag
    const geometry = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid="command-palette-dialog"]');
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const readRegion = (selector: string) => {
        const node = document.querySelector<HTMLElement>(selector);
        if (!node) return null;
        return (getComputedStyle(node) as CSSStyleDeclaration & { webkitAppRegion?: string })
          .webkitAppRegion;
      };
      return {
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        centerDeltaX: Math.abs(rect.left + rect.width / 2 - window.innerWidth / 2),
        centerDeltaY: Math.abs(rect.top + rect.height / 2 - window.innerHeight / 2),
        overlayRegion: readRegion('[data-testid="command-palette-overlay"]'),
        backdropRegion: readRegion('[data-testid="command-palette-backdrop"]'),
        dialogRegion: readRegion('[data-testid="command-palette-dialog"]'),
        inputRegion: readRegion('[data-testid="command-palette-input"]'),
        footerRegion: readRegion('[data-testid="command-palette-footer"]'),
      };
    });

    expect(geometry).not.toBeNull();
    expect(geometry?.width).toBe(600);
    expect(geometry?.height).toBe(540);
    expect(geometry?.centerDeltaX).toBeLessThanOrEqual(4);
    expect(geometry?.centerDeltaY).toBeLessThanOrEqual(4);
    expect(geometry?.overlayRegion).toBe('no-drag');
    expect(geometry?.backdropRegion).toBe('no-drag');
    expect(geometry?.dialogRegion).toBe('no-drag');
    expect(geometry?.inputRegion).toBe('no-drag');
    expect(geometry?.footerRegion).toBe('no-drag');

    // Esc 关闭浮层并将焦点归还至触发按钮
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test('历史作用域支持关键词检索、词/句与划词/手动筛选、500 条统计、清空二次确认及回填工作台', async ({
    page,
    tempUserDataDir,
  }) => {
    const nowIso = new Date().toISOString();
    const earlierIso = new Date(Date.now() - 60_000).toISOString();

    seedHistoryRows(tempUserDataDir, [
      {
        id: 'e2e-hist-word-1',
        source: 'card',
        mode: 'word',
        text: 'ephemeral',
        context: 'Ephemeral pods terminate after completing jobs.',
        personaId: 'sys-default',
        personaName: '通用技术',
        resultJson: JSON.stringify({
          mode: 'word',
          data: {
            word: 'ephemeral',
            phonetic_us: '',
            phonetic_uk: null,
            context_sense: '瞬态的；短暂存在的',
            senses: [{ pos: 'adj.', def: '短暂的；瞬息的' }],
            source: 'local_dict',
          },
        }),
        createdAt: nowIso,
      },
      {
        id: 'e2e-hist-sentence-1',
        source: 'home',
        mode: 'sentence',
        text: 'Retry with exponential backoff.',
        context: null,
        personaId: 'sys-default',
        personaName: '通用技术',
        resultJson: JSON.stringify({
          mode: 'sentence',
          data: {
            text: '使用指数退避策略进行重试。',
          },
        }),
        createdAt: earlierIso,
      },
    ]);

    try {
      await page.keyboard.press('Control+p');
      const dialog = page.locator('[data-testid="command-palette-dialog"]');
      const input = page.locator('[data-testid="command-palette-input"]');
      await expect(dialog).toBeVisible();
      await expect(page.locator('[data-testid="history-stats"]')).toContainText('2 / 500');
      await expect(page.locator('[data-testid="palette-history-item"]')).toHaveCount(2);

      // 词/句筛选
      await page.locator('[data-testid="history-filter-mode-sentence"]').click();
      await expect(page.locator('[data-testid="palette-history-item"]')).toHaveCount(1);
      await expect(page.locator('[data-testid="palette-history-item"]').first()).toContainText(
        'exponential backoff',
      );

      // 划词来源筛选（与句子重置回全部类型组合）
      await page.locator('[data-testid="history-filter-mode-all"]').click();
      await page.locator('[data-testid="history-filter-source-card"]').click();
      await expect(page.locator('[data-testid="palette-history-item"]')).toHaveCount(1);
      await expect(page.locator('[data-testid="palette-history-item"]').first()).toContainText(
        'ephemeral',
      );

      // 关键词检索并回车回填翻译工作台
      await page.locator('[data-testid="history-filter-source-all"]').click();
      await input.fill('指数退避');
      await expect(page.locator('[data-testid="palette-history-item"]')).toHaveCount(1);
      await page.keyboard.press('Enter');
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('main textarea').first()).toHaveValue(
        'Retry with exponential backoff.',
      );

      // 再次打开：清空二次确认，先按 Esc 仅撤销确认条，再真正确认清空
      await page.keyboard.press('Control+p');
      await expect(dialog).toBeVisible();
      await page.locator('[data-testid="history-clear-btn"]').click();
      const confirmBar = page.locator('[data-testid="history-clear-confirm"]');
      await expect(confirmBar).toBeVisible();

      // 第一次 Esc 收起确认条，面板保持打开
      await page.keyboard.press('Escape');
      await expect(confirmBar).toHaveCount(0);
      await expect(dialog).toBeVisible();

      // 确认清空全部历史
      await page.locator('[data-testid="history-clear-btn"]').click();
      await page.locator('[data-testid="history-clear-confirm-btn"]').click();
      await expect(page.locator('[data-testid="palette-history-item"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="history-toolbar"]')).toHaveCount(0);

      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    } finally {
      await page.evaluate(async (channel) => {
        const api = (window as unknown as WindowWithElectronApi).api;
        await api?.[channel]?.();
      }, IPC_CHANNELS.HISTORY_CLEAR);
    }
  });

  test('Ctrl+Shift+P 与 > 进入命令与设置作用域：实时开关保持面板打开、切换默认角色并直达设置分组', async ({
    page,
  }) => {
    const initialDotShowLogo = await page.evaluate(async (channel) => {
      const api = (window as unknown as WindowWithElectronApi).api;
      const res = await api?.[channel]?.();
      return res?.success ? res.data.dotShowLogo : false;
    }, IPC_CHANNELS.CONFIG_GET);

    const customPersonaId = await page.evaluate(async (channel) => {
      const api = (window as unknown as WindowWithElectronApi).api;
      const res = await api?.[channel]?.({
        name: '学术审校',
        prompt: '专注学术论文润色与术语准确表达',
      });
      return res?.success ? res.data.id : null;
    }, IPC_CHANNELS.PERSONAS_SAVE);

    try {
      // 隐藏别名 Ctrl+Shift+P 直接打开 `>` 命令与设置作用域
      await page.keyboard.press('Control+Shift+p');
      const dialog = page.locator('[data-testid="command-palette-dialog"]');
      const input = page.locator('[data-testid="command-palette-input"]');
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute('data-scope', 'commands');
      await expect(input).toHaveValue('>');

      // 过滤到实时开关并通过键盘 Enter 翻转，确认浮层保持开启且主进程配置已持久化
      await input.fill('> 圆点内显示 Logo');
      const toggleRow = page.locator('[data-testid="palette-command-toggle-dot-logo"]');
      const toggleSwitch = page.locator('[data-testid="palette-switch-toggle-dot-logo"]');
      await expect(toggleRow).toBeVisible();
      await expect(toggleSwitch).toHaveAttribute(
        'aria-checked',
        initialDotShowLogo ? 'true' : 'false',
      );

      await page.keyboard.press('Enter');
      await expect(dialog).toBeVisible();
      await expect(toggleSwitch).toHaveAttribute(
        'aria-checked',
        initialDotShowLogo ? 'false' : 'true',
      );

      const persistedAfterFlip = await page.evaluate(async (channel) => {
        const api = (window as unknown as WindowWithElectronApi).api;
        const res = await api?.[channel]?.();
        return res?.success ? res.data.dotShowLogo : null;
      }, IPC_CHANNELS.CONFIG_GET);
      expect(persistedAfterFlip).toBe(!initialDotShowLogo);

      // 切换默认翻译角色（在面板内生效并更新默认徽标）
      if (customPersonaId) {
        await input.fill('> 学术审校');
        const customRow = page.locator(
          `[data-testid="palette-command-persona-${customPersonaId}"]`,
        );
        await expect(customRow).toBeVisible();
        await customRow.click();
        await expect(dialog).toBeVisible();
        await expect(
          customRow.locator('[data-testid="palette-persona-default-badge"]'),
        ).toBeVisible();
      }

      // 直达设置分组（校验 #37/#38 深链事件与 sessionStorage 写入；兼容目标页挂载即消费清理）
      await page.evaluate(() => {
        const w = window as unknown as WindowWithElectronApi;
        w.__lastSettingsSection = undefined;
        w.__lastSettingsSectionStorage = null;
        const origSetItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key: string, value: string) {
          if (this === window.sessionStorage && key === 'snapword:settings-section') {
            w.__lastSettingsSectionStorage = value;
          }
          return origSetItem.call(this, key, value);
        };
        w.__restoreSettingsStorageSpy = () => {
          Storage.prototype.setItem = origSetItem;
          w.__restoreSettingsStorageSpy = undefined;
        };
        window.addEventListener(
          'snapword:navigate-settings-section',
          (ev) => {
            w.__lastSettingsSection = (ev as CustomEvent<string>).detail;
          },
          { once: true },
        );
      });

      await input.fill('> 模型与接口');
      await expect(page.locator('[data-testid="palette-command-settings-models"]')).toBeVisible();
      await page.keyboard.press('Enter');
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('[data-testid="nav-settings"]')).toHaveAttribute(
        'data-active',
        'true',
      );

      const sectionHandoff = await page.evaluate(() => {
        const w = window as unknown as WindowWithElectronApi;
        return {
          eventDetail: w.__lastSettingsSection,
          writtenStorageValue: w.__lastSettingsSectionStorage,
        };
      });
      expect(sectionHandoff.eventDetail).toBe('models');
      expect(sectionHandoff.writtenStorageValue).toBe('models');
    } finally {
      await page.evaluate(
        async ({ dotShowLogo, personaId, updateChannel, setDefaultChannel, deleteChannel }) => {
          const w = window as unknown as WindowWithElectronApi;
          w.__restoreSettingsStorageSpy?.();
          const api = w.api;
          await api?.[updateChannel]?.({ dotShowLogo });
          await api?.[setDefaultChannel]?.({ id: 'sys-default' });
          if (personaId) {
            await api?.[deleteChannel]?.({ id: personaId });
          }
          window.sessionStorage.removeItem('snapword:settings-section');
        },
        {
          dotShowLogo: initialDotShowLogo,
          personaId: customPersonaId,
          updateChannel: IPC_CHANNELS.CONFIG_UPDATE,
          setDefaultChannel: IPC_CHANNELS.PERSONAS_SET_DEFAULT,
          deleteChannel: IPC_CHANNELS.PERSONAS_DELETE,
        } as const,
      );
    }
  });

  test('# 进入生词本作用域，Tab 循环切换作用域，方向键选择并回车直达生词定位', async ({ page }) => {
    const savedId = await page.evaluate(async (channel) => {
      const api = (window as unknown as WindowWithElectronApi).api;
      const res = await api?.[channel]?.({
        word: 'idempotent',
        contextSense: '幂等的；多次执行结果一致',
        senses: [{ pos: 'adj.', def: '幂等的' }],
        tags: ['api', 'distributed'],
      });
      return res?.success ? res.data.record.id : null;
    }, IPC_CHANNELS.VOCABULARY_SAVE);

    try {
      await page.keyboard.press('Control+p');
      const dialog = page.locator('[data-testid="command-palette-dialog"]');
      const input = page.locator('[data-testid="command-palette-input"]');
      await expect(dialog).toHaveAttribute('data-scope', 'history');

      // Tab 循环切换：history → commands → vocabulary → history，Shift+Tab 反向切回 vocabulary
      await page.keyboard.press('Tab');
      await expect(dialog).toHaveAttribute('data-scope', 'commands');
      await page.keyboard.press('Tab');
      await expect(dialog).toHaveAttribute('data-scope', 'vocabulary');
      await page.keyboard.press('Tab');
      await expect(dialog).toHaveAttribute('data-scope', 'history');
      await page.keyboard.press('Shift+Tab');
      await expect(dialog).toHaveAttribute('data-scope', 'vocabulary');

      // 输入 `>` 显式切到命令作用域。先等「作用域已切」与「首项已渲染」两个中间状态就绪，再断言
      // 派生的 aria-activedescendant：命令列表依赖异步加载的设置项/角色/模型，直接断言派生属性
      // 会在 CI 负载下撞竞态（list 计数为 0 时 activeIndex 被 clamp 成 -1 → 属性为 null）。
      await input.fill('>');
      await expect(dialog).toHaveAttribute('data-scope', 'commands');
      await expect(page.locator('#palette-option-0')).toBeVisible();
      await expect(input).toHaveAttribute('aria-activedescendant', 'palette-option-0');
      await page.keyboard.press('ArrowDown');
      await expect(input).toHaveAttribute('aria-activedescendant', 'palette-option-1');
      await page.keyboard.press('ArrowUp');
      await expect(input).toHaveAttribute('aria-activedescendant', 'palette-option-0');

      // 监听 #38 生词定位事件与 sessionStorage 写入（兼容目标页挂载即消费清理），输入 # idempotent 回车直达生词本
      await page.evaluate(() => {
        const w = window as unknown as WindowWithElectronApi;
        w.__lastVocabFocus = undefined;
        w.__lastVocabFocusStorage = null;
        const origSetItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key: string, value: string) {
          if (this === window.sessionStorage && key === 'snapword:vocab-focus') {
            w.__lastVocabFocusStorage = value;
          }
          return origSetItem.call(this, key, value);
        };
        w.__restoreVocabStorageSpy = () => {
          Storage.prototype.setItem = origSetItem;
          w.__restoreVocabStorageSpy = undefined;
        };
        window.addEventListener(
          'snapword:navigate-vocab-focus',
          (ev) => {
            w.__lastVocabFocus = (ev as CustomEvent<{ id: number; word: string }>).detail;
          },
          { once: true },
        );
      });

      await input.fill('# idempotent');
      const vocabItem = page.locator('[data-testid="palette-vocab-item"][data-word="idempotent"]');
      await expect(vocabItem).toBeVisible();
      await page.keyboard.press('Enter');

      await expect(dialog).toHaveCount(0);
      await expect(page.locator('[data-testid="nav-vocabulary"]')).toHaveAttribute(
        'data-active',
        'true',
      );

      const vocabHandoff = await page.evaluate(() => {
        const w = window as unknown as WindowWithElectronApi;
        return {
          eventDetail: w.__lastVocabFocus,
          writtenStorageRaw: w.__lastVocabFocusStorage,
        };
      });
      expect(vocabHandoff.eventDetail?.word).toBe('idempotent');
      expect(vocabHandoff.writtenStorageRaw).toContain('idempotent');
    } finally {
      await page.evaluate(
        async ({ wordId, channel }) => {
          const w = window as unknown as WindowWithElectronApi;
          w.__restoreVocabStorageSpy?.();
          const api = w.api;
          if (typeof wordId === 'number') {
            await api?.[channel]?.({ id: wordId });
          }
          window.sessionStorage.removeItem('snapword:vocab-focus');
        },
        { wordId: savedId, channel: IPC_CHANNELS.VOCABULARY_DELETE } as const,
      );
    }
  });
});
