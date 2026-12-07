import { AimOutlined, InfoCircleOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AppConfig, UpdateConfigInput } from '@shared/schemas/config';
import { Button, Input, Radio, Skeleton, Switch } from 'antd';
import { clsx } from 'clsx';
import { type KeyboardEvent, memo, useState } from 'react';
import logoCompactUrl from '@/assets/logo-compact.svg?url';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';
import { resolveDotPreviewAppearance } from '../../lib/sections';

// 1. 私有常量
const ROW_CLASS =
  'flex flex-wrap items-center justify-between gap-3 bg-background-sunken p-3 rounded-control';
const FIELD_BOX_CLASS = 'flex flex-col gap-1.5 bg-background-sunken p-3 rounded-control';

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
function formatHotkeyFromEvent(e: KeyboardEvent<HTMLInputElement>): string | null {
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

const HotkeyControl = (props: { initialHotkey: string; onSave: (hotkey: string) => void }) => {
  useLingui();
  const { initialHotkey, onSave } = props;
  const [hotkey, setHotkey] = useState(initialHotkey);
  const [recording, setRecording] = useState(false);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const formatted = formatHotkeyFromEvent(e);
    if (!formatted) {
      setRecording(true);
      return;
    }
    setHotkey(formatted);
    setRecording(false);
  };

  return (
    <div className={FIELD_BOX_CLASS}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="hotkey-input" className="text-13 font-semibold text-foreground">
          {t`全局划词热键`}
        </label>
        <div className="flex items-center gap-2">
          <Input
            id="hotkey-input"
            size="small"
            readOnly
            className="w-40 font-mono"
            value={recording ? t`请按下组合键…` : hotkey}
            onKeyDown={handleKeyDown}
            onFocus={() => setRecording(true)}
            onBlur={() => setRecording(false)}
            placeholder={t`点击后按下组合键`}
          />
          <Button
            size="small"
            disabled={!hotkey.trim() || hotkey.trim() === initialHotkey}
            onClick={() => onSave(hotkey.trim())}
          >
            {t`保存热键`}
          </Button>
        </div>
      </div>
      <span className="max-w-prose text-xs text-foreground-secondary">
        {t`点击输入框后按下新的组合键（需含 Ctrl / Alt / Shift 之一），保存后即时生效。适用于无法弹出圆点的窗口。`}
      </span>
      <div className="mt-1 flex items-start gap-2 rounded-control border border-split bg-canvas px-2.5 py-2 text-xs text-foreground-secondary">
        <InfoCircleOutlined className="mt-0.5 shrink-0 text-foreground-muted" />
        <span>
          {t`v1.0 通过 Windows UIA 零侵入读取前台选区（Chrome / Edge 138+ 同源页面优先验收），自动跳过密码框与全屏独占应用，全程不读写剪贴板。`}
        </span>
      </div>
    </div>
  );
};

// 3. 组件本体
const _CaptureDotCard = (props: CaptureDotCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const { appConfig, isLoading, onUpdate } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const showSkeleton = isLoading && appConfig === null;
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

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <section
      id="settings-section-capture"
      data-settings-section="capture"
      aria-labelledby="settings-heading-capture"
      className="scroll-mt-4"
    >
      <AppCard
        title={
          <div id="settings-heading-capture">
            <CardTitle
              icon={<AimOutlined />}
              title={t`取词与圆点`}
              subtitle={t`调整 20px 悬浮圆点外观、两阶段查词链路与全局划词热键`}
            />
          </div>
        }
      >
        {showSkeleton ? (
          <Skeleton paragraph={{ rows: 4 }} />
        ) : appConfig ? (
          <div className="flex flex-col gap-3 text-xs">
            {/* 浅/深双背景 20px 圆点实时预览 */}
            <div className="flex flex-col gap-2 rounded-control border border-split bg-background-sunken p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-13 font-semibold text-foreground">
                  {t`选区圆点实时预览（20×20）`}
                </span>
                <span className="font-mono text-xs text-foreground-secondary">
                  {dotPreviewModeLabel}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* 浅色文档预览底 */}
                <div
                  data-testid="dot-preview-light-tile"
                  className="flex items-center justify-between gap-3 rounded-control border border-split bg-canvas px-3 py-2.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="rounded-chip bg-mark px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground">
                      reconcile
                    </span>
                    {renderDotNode('dot-preview-light')}
                  </div>
                  <span className="shrink-0 text-xs text-foreground-secondary">
                    {t`浅色文档背景`}
                  </span>
                </div>

                {/* 深色编辑器预览底 */}
                <div
                  data-testid="dot-preview-dark-tile"
                  style={{ backgroundColor: 'var(--color-dot-dark-preview-bg)' }}
                  className="flex items-center justify-between gap-3 rounded-control border border-border px-3 py-2.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      style={{
                        backgroundColor: 'var(--color-undo-btn-bg)',
                        color: 'var(--color-undo-countdown)',
                      }}
                      className="rounded-chip px-1.5 py-0.5 font-mono text-xs font-semibold"
                    >
                      reconcile
                    </span>
                    {renderDotNode('dot-preview-dark')}
                  </div>
                  <span
                    style={{ color: 'var(--color-undo-countdown)' }}
                    className="shrink-0 text-xs"
                  >
                    {t`深色编辑器背景`}
                  </span>
                </div>
              </div>
            </div>

            {/* 圆点内显示 Logo */}
            <div className={ROW_CLASS}>
              <label
                htmlFor="dot-logo-switch"
                className="flex-1 min-w-44 cursor-pointer pr-3 select-none"
              >
                <span className="block text-13 font-semibold text-foreground">
                  {t`圆点内显示燕子微标`}
                </span>
                <span className="mt-0.5 block max-w-prose text-xs text-foreground-secondary">
                  {t`开启后展示精简飞燕微标；关闭后切换为极简纯色圆点`}
                </span>
              </label>
              <Switch
                id="dot-logo-switch"
                checked={appConfig.dotShowLogo}
                onChange={(checked) => onUpdate({ dotShowLogo: checked })}
              />
            </div>

            {/* 圆点反色模式 */}
            <div className={ROW_CLASS}>
              <label
                htmlFor="dot-invert-switch"
                className="flex-1 min-w-44 cursor-pointer pr-3 select-none"
              >
                <span className="block text-13 font-semibold text-foreground">
                  {t`圆点反色模式`}
                </span>
                <span className="mt-0.5 block max-w-prose text-xs text-foreground-secondary">
                  {t`使用暖炭黑圆底与高对比浅色描边，增强在纯白或暖米色网页中的辨识度`}
                </span>
              </label>
              <Switch
                id="dot-invert-switch"
                checked={appConfig.dotInverted}
                onChange={(checked) => onUpdate({ dotInverted: checked })}
              />
            </div>

            {/* 单词查词链路 */}
            <div className={FIELD_BOX_CLASS}>
              <span className="text-13 font-semibold text-foreground">{t`单词查词链路`}</span>
              <Radio.Group
                value={appConfig.wordLookupMode}
                onChange={(e) =>
                  onUpdate({ wordLookupMode: e.target.value as AppConfig['wordLookupMode'] })
                }
                className="flex flex-col gap-2 mt-1"
              >
                <Radio value="two-phase" className="items-start">
                  <div className="flex flex-col">
                    <span className="text-13 font-medium text-foreground">
                      {t`两阶段极速查词（推荐）`}
                    </span>
                    <span className="text-xs text-foreground-secondary">
                      {t`内置本地词典 0ms 召回基础释义，再由语境决策模型结合原句挑选语境义（未收录词自动回退主模型）`}
                    </span>
                  </div>
                </Radio>
                <Radio value="legacy-llm" className="items-start">
                  <div className="flex flex-col">
                    <span className="text-13 font-medium text-foreground">
                      {t`传统纯大模型查词（word-v1）`}
                    </span>
                    <span className="text-xs text-foreground-secondary">
                      {t`直接由主翻译模型生成全部释义、语境义与英文例句，延迟取决于外部接口`}
                    </span>
                  </div>
                </Radio>
              </Radio.Group>
            </div>

            {/* 全局划词热键 */}
            <HotkeyControl
              key={appConfig.hotkey}
              initialHotkey={appConfig.hotkey}
              onSave={(nextHotkey) => onUpdate({ hotkey: nextHotkey })}
            />
          </div>
        ) : (
          <div className="p-4 text-xs text-foreground-secondary">{t`正在读取取词配置...`}</div>
        )}
      </AppCard>
    </section>
  );
};

// 4. Props 类型定义
export interface CaptureDotCardProps {
  appConfig: AppConfig | null;
  isLoading: boolean;
  onUpdate: (partial: UpdateConfigInput) => void;
}

// 5. 导出与 Memo
export const CaptureDotCard = memo(_CaptureDotCard);
