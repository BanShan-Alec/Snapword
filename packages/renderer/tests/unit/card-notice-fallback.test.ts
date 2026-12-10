import { readFileSync } from 'node:fs';
import type { ClipboardFallbackSnapshot } from '@app/shared/types/card';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

vi.mock('@lingui/react', () => ({
  useLingui: () => ({}),
}));

import { CardNotice } from '@/features/card/components/CardNotice';

const noticeSource = readFileSync(
  'packages/renderer/src/features/card/components/CardNotice/index.tsx',
  'utf-8',
);

function render(props: Record<string, unknown>): string {
  return renderToStaticMarkup(
    createElement(CardNotice, {
      notice: null,
      error: null,
      text: '',
      onClose: vi.fn(),
      ...props,
    } as never),
  );
}

/** 主按钮（实心栗棕）在 antd v6 静态渲染里的类名标记 */
function primaryButtonCount(html: string): number {
  return (html.match(/ant-btn-primary/g) ?? []).length;
}

const READY_CLIPBOARD: ClipboardFallbackSnapshot = {
  status: 'ready_preview',
  text: 'The quick brown fox jumps over the lazy dog.',
  preview: 'The quick brown fox jumps over the lazy dog.',
  charCount: 48,
};

describe('CardNotice 划词失效兜底引导态（spec #93 §6 / #98）', () => {
  describe('① PasswordField 安全硬拦截态：零剪贴板 / 零 OCR 入口', () => {
    it('只呈现跳过提示与关闭按钮，绝不出现任何剪贴板或 OCR 入口', () => {
      const html = render({
        notice: '未获取到选中文本',
        failureCode: 'PasswordField',
        clipboardFallback: READY_CLIPBOARD,
        onRetry: vi.fn(),
        onTranslateClipboard: vi.fn(),
        onReadClipboard: vi.fn(),
      });

      expect(html).toContain('data-testid="card-notice-password"');
      // 主文案由原因码决定，不依赖主进程下发的 notice 字符串
      expect(html).toContain('密码输入框已跳过');
      expect(html).toContain('不会读取密码框内容');
      // 全态只剩一个可操作按钮（关闭），无任何次级入口
      expect((html.match(/<button/g) ?? []).length).toBe(1);

      // 零剪贴板入口：即使主进程误带可用快照也不得渲染预览盒、读取按钮与剪刀图标
      expect(html).not.toContain('card-notice-clipboard-preview');
      expect(html).not.toContain('card-notice-clipboard-empty');
      expect(html).not.toContain('翻译剪贴板内容');
      expect(html).not.toContain('lucide-clipboard-paste');

      // 零 OCR 入口
      expect(html).not.toContain('card-notice-ocr-wrapper');
      expect(html).not.toContain('lucide-scan-text');
    });
  });

  describe('② 划词失效兜底引导态', () => {
    it('剪贴板有可用英文时展示预览盒、字数、唯一栗棕主按钮与 OCR 置灰占位', () => {
      const html = render({
        notice: '当前区域不支持直接取词',
        failureCode: 'TextPatternNotSupported',
        clipboardFallback: READY_CLIPBOARD,
        onTranslateClipboard: vi.fn(),
        onReadClipboard: vi.fn(),
      });

      expect(html).toContain('data-testid="card-notice-fallback"');
      expect(html).toContain('当前区域不支持直接取词');
      expect(html).toContain('data-testid="card-notice-clipboard-preview"');
      expect(html).toContain('剪贴板预览 · 48 字');
      expect(html).toContain('The quick brown fox jumps over the lazy dog.');
      expect(html).toContain('翻译剪贴板内容');
      // 有可用预览时「读取剪贴板」退为次级动作，避免第二个实心栗棕主按钮
      expect(html).toContain('重新读取剪贴板');
      expect(primaryButtonCount(html)).toBe(1);

      // OCR 占位：置灰禁用按钮外包 span（禁用按钮自身不产生 hover 事件）
      expect(html).toContain('data-testid="card-notice-ocr-wrapper"');
      expect(html).toContain('截图 OCR 取词');
      expect(html).toMatch(/data-testid="card-notice-ocr-wrapper"[^>]*>\s*<button[^>]*disabled/);
    });

    it('剪贴板为空 / 非英文 / 超长时回落单行引导，「读取剪贴板」升为唯一栗棕主按钮', () => {
      for (const status of ['empty', 'non_english', 'too_long'] as const) {
        const html = render({
          notice: '未检测到选中文字',
          failureCode: 'EmptySelection',
          clipboardFallback: { status, charCount: 0 },
          onTranslateClipboard: vi.fn(),
          onReadClipboard: vi.fn(),
        });

        expect(html, status).toContain('data-testid="card-notice-clipboard-empty"');
        expect(html, status).not.toContain('card-notice-clipboard-preview');
        expect(html, status).not.toContain('翻译剪贴板内容');
        expect(primaryButtonCount(html), status).toBe(1);
        // OCR 占位与读取入口并列常在
        expect(html, status).toContain('data-testid="card-notice-ocr-wrapper"');
      }
    });

    it('兜底引导行按 clipboardFallback.status 差异化，首次引导态就能看到真实原因（F4）', () => {
      const empty = render({
        failureCode: 'EmptySelection',
        clipboardFallback: { status: 'empty', charCount: 0 },
        onReadClipboard: vi.fn(),
      });
      const nonEnglish = render({
        failureCode: 'TextPatternNotSupported',
        clipboardFallback: { status: 'non_english', charCount: 12 },
        onReadClipboard: vi.fn(),
      });
      const tooLong = render({
        failureCode: 'TextPatternNotSupported',
        clipboardFallback: { status: 'too_long', charCount: 30_000 },
        onReadClipboard: vi.fn(),
      });

      expect(empty).toContain('剪贴板为空');
      expect(nonEnglish).toContain('剪贴板里没有可翻译的英文');
      // 超长是唯一需要用户「重新复制较短片段」的状态：文案必须带出 20,000 字上限
      expect(tooLong).toContain('超过 20,000 字');
      expect(tooLong).toContain('重新复制');
      expect(tooLong).not.toBe(nonEnglish);
      expect(empty).not.toBe(nonEnglish);
    });

    it('主进程不再下发剪贴板引导文案：notice 缺失时引导行仍按状态产出（F9）', () => {
      const html = render({
        notice: null,
        failureCode: 'TextPatternNotSupported',
        clipboardFallback: { status: 'too_long', charCount: 30_000 },
        onReadClipboard: vi.fn(),
      });

      expect(html).toContain('data-testid="card-notice-fallback"');
      expect(html).toContain('当前区域不支持直接取词');
      expect(html).toContain('超过 20,000 字');
    });

    it('按失败原因码呈现差异化主文案（不支持取词 / 未选中 / 取词服务不可用）', () => {
      const unsupported = render({ failureCode: 'TextPatternNotSupported' });
      const empty = render({ failureCode: 'EmptySelection' });
      const unavailable = render({ failureCode: 'Timeout' });
      const comError = render({ failureCode: 'ComError' });

      expect(unsupported).toContain('当前区域不支持直接取词');
      expect(empty).toContain('未检测到选中文字');
      expect(unavailable).toContain('取词超时或取词服务暂不可用');
      // Timeout / ComError / NoForegroundWindow / ServiceNotReady 归并同一类
      expect(comError).toContain('取词超时或取词服务暂不可用');
      expect(unsupported).not.toBe(empty);
    });

    it('自动开译因长度防呆回落预览时给出轻量原因说明（工单 #100 B3）', () => {
      const html = render({
        failureCode: 'TextPatternNotSupported',
        clipboardFallback: {
          status: 'ready_preview',
          text: 'x'.repeat(2600),
          preview: 'long text',
          charCount: 2600,
          autoDowngradedReason: 'length_limit',
        },
        onTranslateClipboard: vi.fn(),
        onReadClipboard: vi.fn(),
      });

      expect(html).toContain('data-testid="card-notice-auto-downgraded"');
      expect(html).toContain('内容超过 2,000 字，已改为先预览确认');
      // 只加一句说明，不新增第二个实心主按钮，也不打断预览盒结构
      expect(html).toContain('data-testid="card-notice-clipboard-preview"');
      expect(primaryButtonCount(html)).toBe(1);
    });

    it('预览确认模式下没有回落原因时不渲染该说明行', () => {
      const html = render({
        failureCode: 'TextPatternNotSupported',
        clipboardFallback: READY_CLIPBOARD,
        onTranslateClipboard: vi.fn(),
        onReadClipboard: vi.fn(),
      });

      expect(html).not.toContain('card-notice-auto-downgraded');
      expect(html).not.toContain('已改为先预览确认');
    });

    it('内联提示只占一行补充说明，不打断引导态主结构', () => {
      const html = render({
        failureCode: 'TextPatternNotSupported',
        inlineHint: '剪贴板里没有可翻译的英文',
        clipboardFallback: { status: 'non_english', charCount: 12 },
        onReadClipboard: vi.fn(),
      });

      expect(html).toContain('data-testid="card-notice-inline-hint"');
      expect(html).toContain('剪贴板里没有可翻译的英文');
      expect(html).toContain('data-testid="card-notice-fallback"');
    });
  });

  describe('③ 运行期翻译报错态保持 #84 贴顶红字布局', () => {
    it('无 failureCode 时仍走错误态：贴顶红字 + 重试/复制原文/关闭，且不掺入剪贴板或 OCR 入口', () => {
      const html = render({
        error: '网络请求超时，请稍后重试。',
        text: 'ephemeral',
        onRetry: vi.fn(),
        onCopy: vi.fn(),
      });

      expect(html).toContain('网络请求超时，请稍后重试。');
      expect(html).toContain('px-3.5 pt-3');
      expect(html).toContain('text-danger-text');
      expect(html).toContain('重试');
      expect(html).toContain('复制原文');
      expect(html).not.toContain('data-testid="card-notice-fallback"');
      expect(html).not.toContain('card-notice-ocr-wrapper');
    });

    it('failureCode 优先于运行期 error（分支顺序：密码框 → 兜底引导 → 错误 → 纯提示）', () => {
      const html = render({
        error: '网络请求超时，请稍后重试。',
        failureCode: 'Timeout',
        onRetry: vi.fn(),
      });

      expect(html).toContain('data-testid="card-notice-fallback"');
      expect(html).not.toContain('网络请求超时，请稍后重试。');
    });
  });

  describe('④ OCR 占位浮层纪律（静态渲染无 Tooltip 标题，走源码契约）', () => {
    it('Tooltip 挂 no-drag 且标题为「规划中」，图标全部来自 lucide-react', () => {
      expect(noticeSource).toContain('规划中');
      // 浮层 no-drag 按仓内既有范式收敛为常量，再经 classNames 挂到 popup 根节点
      expect(noticeSource).toContain(
        "const TOOLTIP_NO_DRAG_CLASSNAMES = { root: 'no-drag' } as const",
      );
      expect(noticeSource).toMatch(
        /<Tooltip[\s\S]{0,160}?classNames=\{TOOLTIP_NO_DRAG_CLASSNAMES\}/,
      );
      expect(noticeSource).not.toContain('@ant-design/icons');
      expect(noticeSource).not.toContain('warning-surface');
    });
  });
});
