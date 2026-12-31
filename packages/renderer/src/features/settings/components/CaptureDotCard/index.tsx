import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS } from '@shared/constants/preferences';
import type { AppConfig, UpdateConfigInput } from '@shared/schemas/config';
import { Skeleton, Switch } from 'antd';
import { clsx } from 'clsx';
import { Info } from 'lucide-react';
import { type KeyboardEvent, memo, useState } from 'react';
import logoCompactUrl from '@/assets/logo-compact.svg?url';
import { ChoiceCard } from '@/components/ui/ChoiceCard';
import { HairlineRow } from '@/components/ui/HairlineRow';
import { Icon } from '@/components/ui/Icon';
import { PaperCard } from '@/components/ui/PaperCard';
import { resolveDotPreviewAppearance } from '../../lib/sections';
import {
  SETTINGS_ROW_DESC_CLASS,
  SETTINGS_ROW_LABEL_STATIC_CLASS,
  SETTINGS_ROW_TITLE_CLASS,
} from '../../lib/surface-style';

// 1. 私有常量

const SPECIAL_KEY_MAP: Readonly<Record<string, string>> = {
  ' ': 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Enter: 'Enter',
  Escape: 'Escape',
  Tab: 'Tab',
};

// 2. 可抽离的纯逻辑/子渲染函数
function formatHotkeyFromEvent(e: KeyboardEvent<HTMLElement>): string | null {
  const key = e.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) {
    return null;
  }
  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  if (mods.length === 0) return null;
  const k = SPECIAL_KEY_MAP[key] ?? (key.length === 1 ? key.toUpperCase() : key);
  return [...mods, k].join('+');
}

/**
 * 全局划词热键录制：单按钮完成「录制 → 直接生效」。
 *
 * 聚焦即进入录制态，按下含修饰键的组合即写入配置（一次交互完成录制与生效）；
 * 纯修饰键与 Esc 只退出/继续录制，不落盘。
 */
const HotkeyRecorder = (props: { currentHotkey: string; onCommit: (hotkey: string) => void }) => {
  // ① 变量声明、解构
  const { currentHotkey, onCommit } = props;
  useLingui();
  const [recording, setRecording] = useState(false);

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (e.key === 'Escape') {
      setRecording(false);
      return;
    }
    const formatted = formatHotkeyFromEvent(e);
    if (!formatted) {
      setRecording(true);
      return;
    }
    setRecording(false);
    onCommit(formatted);
  };

  return (
    <button
      type="button"
      id="hotkey-button"
      data-testid="hotkey-recorder"
      aria-label={t`录制全局划词热键，当前为 ${currentHotkey}`}
      onFocus={() => setRecording(true)}
      onBlur={() => setRecording(false)}
      onKeyDown={handleKeyDown}
      className={clsx(
        'inline-flex h-9 min-w-40 shrink-0 items-center justify-center gap-1.5 rounded-control border px-3 font-mono text-sm transition-colors duration-150',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring cursor-pointer',
        recording
          ? 'border-primary bg-primary-light text-primary-text'
          : 'border-border bg-canvas text-foreground hover:border-border-strong',
      )}
    >
      {recording ? t`请按下组合键…` : currentHotkey}
    </button>
  );
};

// 3. 组件本体
const _CaptureDotCard = (props: CaptureDotCardProps) => {
  // ① 变量声明、解构
  const { appConfig, error, onUpdate } = props;
  useLingui();

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const showSkeleton = appConfig === null && !error;
  const previewAppearance = resolveDotPreviewAppearance(
    Boolean(appConfig?.dotShowLogo),
    Boolean(appConfig?.dotInverted),
  );

  const dotPreviewModeLabel = (() => {
    switch (previewAppearance.mode) {
      case 'standard':
        return t`标准暖米 · 飞燕微标`;
      case 'inverted':
        return t`暖炭黑反色 · 飞燕微标`;
      case 'solid':
        return t`纯栗棕圆点`;
      case 'inverted-solid':
        return t`暖炭黑反色 · 纯圆点`;
    }
  })();

  const renderDotNode = (testId: string) => (
    <span
      role="img"
      data-testid={testId}
      data-dot-mode={previewAppearance.mode}
      aria-label={t`20px 划词圆点实时预览：${dotPreviewModeLabel}`}
      style={{
        backgroundColor: previewAppearance.backgroundCssVar,
        borderColor: previewAppearance.borderCssVar,
      }}
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border overflow-hidden shadow-raised transition-[transform,background-color,border-color] duration-150"
    >
      {previewAppearance.showLogo ? (
        <img
          src={logoCompactUrl}
          alt={t`精简版飞燕微标`}
          className={clsx(
            'h-5 w-5 block select-none',
            previewAppearance.inverted && 'invert hue-rotate-[175deg] brightness-110',
          )}
        />
      ) : (
        <span aria-hidden="true" className="block h-1.5 w-1.5 rounded-full bg-on-primary" />
      )}
    </span>
  );

  /** 20px 圆点所在的文档底：只给底与示例词，不再套外层灰框 */
  const renderPreviewTile = (options: { testId: string; dotTestId: string; dark: boolean }) => (
    <div
      data-testid={options.testId}
      style={options.dark ? { backgroundColor: 'var(--color-dot-dark-preview-bg)' } : undefined}
      className={clsx(
        'flex items-center gap-3 rounded-row border px-3 py-3',
        options.dark ? 'border-border' : 'border-split bg-canvas',
      )}
    >
      {options.dark ? (
        <span
          style={{
            backgroundColor: 'var(--color-undo-btn-bg)',
            color: 'var(--color-undo-countdown)',
          }}
          className="rounded-chip px-1.5 py-0.5 text-sm"
        >
          reconcile
        </span>
      ) : (
        <span className="rounded-chip bg-mark px-1.5 py-0.5 text-sm font-semibold text-foreground">
          reconcile
        </span>
      )}
      {renderDotNode(options.dotTestId)}
    </div>
  );

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  if (showSkeleton) {
    return (
      <PaperCard>
        <Skeleton paragraph={{ rows: 4 }} />
      </PaperCard>
    );
  }

  if (!appConfig) {
    return (
      <PaperCard>
        <p className="text-13 text-foreground-secondary">{t`读取取词配置失败，请稍后重试`}</p>
      </PaperCard>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 浅/深双底 20px 圆点实时预览（去外层灰框，直接铺在纸面上） */}
      <PaperCard flush>
        <HairlineRow first>
          <div className="flex w-full flex-col gap-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className={SETTINGS_ROW_TITLE_CLASS}>{t`选区圆点实时预览（20×20）`}</span>
              <span className={SETTINGS_ROW_DESC_CLASS}>{dotPreviewModeLabel}</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {renderPreviewTile({
                testId: 'dot-preview-light-tile',
                dotTestId: 'dot-preview-light',
                dark: false,
              })}
              {renderPreviewTile({
                testId: 'dot-preview-dark-tile',
                dotTestId: 'dot-preview-dark',
                dark: true,
              })}
            </div>
          </div>
        </HairlineRow>
      </PaperCard>

      <PaperCard flush>
        {/* 圆点内显示 Logo */}
        <HairlineRow first>
          <label
            htmlFor="dot-logo-switch"
            className={`${SETTINGS_ROW_LABEL_STATIC_CLASS} cursor-pointer`}
          >
            <span className={SETTINGS_ROW_TITLE_CLASS}>{t`圆点内显示燕子微标`}</span>
            <span className={SETTINGS_ROW_DESC_CLASS}>
              {t`开启后展示精简飞燕微标，关闭后切换为极简纯色圆点`}
            </span>
          </label>
          <Switch
            id="dot-logo-switch"
            checked={appConfig.dotShowLogo}
            onChange={(checked) => onUpdate({ dotShowLogo: checked })}
          />
        </HairlineRow>

        {/* 圆点反色模式 */}
        <HairlineRow>
          <label
            htmlFor="dot-invert-switch"
            className={`${SETTINGS_ROW_LABEL_STATIC_CLASS} cursor-pointer`}
          >
            <span className={SETTINGS_ROW_TITLE_CLASS}>{t`圆点反色模式`}</span>
            <span className={SETTINGS_ROW_DESC_CLASS}>
              {t`改用暖炭黑圆底与浅色描边，在纯白或暖米色网页里更醒目`}
            </span>
          </label>
          <Switch
            id="dot-invert-switch"
            checked={appConfig.dotInverted}
            onChange={(checked) => onUpdate({ dotInverted: checked })}
          />
        </HairlineRow>
      </PaperCard>

      <PaperCard flush>
        {/* 单词查词链路：整块可点击选卡 */}
        <HairlineRow first>
          <div className="flex w-full flex-col gap-2">
            <div className={SETTINGS_ROW_LABEL_STATIC_CLASS}>
              <span className={SETTINGS_ROW_TITLE_CLASS}>{t`单词查词链路`}</span>
              <span
                className={SETTINGS_ROW_DESC_CLASS}
              >{t`单指点词时走哪条链路，只影响单词查询`}</span>
            </div>
            <div className="flex flex-col gap-2">
              <ChoiceCard
                selected={appConfig.wordLookupMode === 'two-phase'}
                title={t`两阶段极速查词（推荐）`}
                description={t`内置本地词典先给出基础释义，再由语境模型结合原句挑选语境义；未收录的词自动回退主模型`}
                onSelect={() => onUpdate({ wordLookupMode: 'two-phase' })}
              />
              <ChoiceCard
                selected={appConfig.wordLookupMode === 'legacy-llm'}
                title={t`传统纯大模型查词`}
                description={t`全部释义、语境义与英文例句都由主翻译模型生成，速度取决于外部接口`}
                onSelect={() => onUpdate({ wordLookupMode: 'legacy-llm' })}
              />
            </div>
          </div>
        </HairlineRow>

        {/* 全局划词热键：单按钮直接录制生效 */}
        <HairlineRow>
          <div className={SETTINGS_ROW_LABEL_STATIC_CLASS}>
            <span className={SETTINGS_ROW_TITLE_CLASS}>{t`全局划词热键`}</span>
            <span className={SETTINGS_ROW_DESC_CLASS}>
              {t`点一下按钮直接按下新组合键，松开即生效（需含 Ctrl / Alt / Shift 之一）。适用于无法弹出圆点的窗口。`}
            </span>
          </div>
          <HotkeyRecorder
            key={appConfig.hotkey}
            currentHotkey={appConfig.hotkey}
            onCommit={(nextHotkey) => onUpdate({ hotkey: nextHotkey })}
          />
        </HairlineRow>

        {/* 划词失效时的剪贴板兜底策略（spec #93）：单次只读 + 用户显式确认，绝不模拟按键/后台监听 */}
        <HairlineRow>
          <div className="flex w-full flex-col gap-2">
            <div className={SETTINGS_ROW_LABEL_STATIC_CLASS}>
              <span className={SETTINGS_ROW_TITLE_CLASS}>{t`划词失效时剪贴板兜底`}</span>
              <span
                className={SETTINGS_ROW_DESC_CLASS}
              >{t`仅在热键取词失败时单次只读剪贴板，不会后台监听，也不会模拟按键`}</span>
            </div>
            <div className="flex flex-col gap-2">
              <ChoiceCard
                selected={appConfig.clipboardFallbackMode === 'preview'}
                title={t`预览确认（推荐）`}
                description={t`先在卡片中展示剪贴板摘要，点击确认后再翻译，避免误发敏感内容`}
                onSelect={() => onUpdate({ clipboardFallbackMode: 'preview' })}
              />
              <ChoiceCard
                selected={appConfig.clipboardFallbackMode === 'auto'}
                title={t`自动开译`}
                description={t`剪贴板为英文且不超过 ${CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS.toLocaleString()} 字时直接翻译，超长或非英文仍回落预览引导`}
                onSelect={() => onUpdate({ clipboardFallbackMode: 'auto' })}
              />
            </div>
          </div>
        </HairlineRow>

        {/* 取词白名单与边界：一行说明，不再套三层框 */}
        <HairlineRow>
          <p className="flex items-start gap-1.5 text-13 text-foreground-muted">
            <Icon glyph={Info} size="sm" className="mt-0.5 shrink-0" />
            <span>
              {t`通过 Windows UIA 零侵入读取前台选区（Chrome / Edge 138+ 同源页面优先验收），自动跳过密码框与全屏独占应用；默认不碰剪贴板，仅在热键取词失败时按上面所选策略单次只读。`}
            </span>
          </p>
        </HairlineRow>
      </PaperCard>
    </div>
  );
};

// 4. Props 类型定义
export interface CaptureDotCardProps {
  appConfig: AppConfig | null;
  error?: Error | undefined;
  onUpdate: (partial: UpdateConfigInput) => void;
}

// 5. 导出与 Memo
export const CaptureDotCard = memo(_CaptureDotCard);
