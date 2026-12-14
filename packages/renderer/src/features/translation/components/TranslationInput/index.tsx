import { MAX_TRANSLATABLE_CHARS } from '@app/shared/constants/preferences';
import type { PersonaDto } from '@app/shared/schemas/personas';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Dropdown, Input, type MenuProps, Tooltip } from 'antd';
import { clsx } from 'clsx';
import { Check, ChevronDown, Eraser, Info, TriangleAlert, User } from 'lucide-react';
import type React from 'react';
import { memo } from 'react';
import { Icon } from '@/components/ui/Icon';
import { Keycap } from '@/components/ui/Keycap';
import type { LongTextEstimate, TranslationMode } from '../../lib/translation-workbench';

// 1. 私有常量
const TOOLTIP_CLASS_NAMES = { root: 'no-drag' } as const;
const DROPDOWN_CLASS_NAMES = { root: 'no-drag', item: 'no-drag' } as const;

// 2. 可抽离的纯逻辑/子渲染函数
function formatCount(value: number): string {
  return value.toLocaleString('en-US');
}

// 3. 组件本体
const _TranslationInput = (props: TranslationInputProps) => {
  useLingui();

  // ① 变量声明、解构
  const {
    text,
    onTextChange,
    mode,
    onModeChange,
    effectiveMode,
    longTextEstimate,
    personas,
    activePersona,
    isLocalPersonaOverride,
    onSelectPersona,
    isLoading,
    hasResultOrError,
    onTranslate,
    onAbort,
    onClear,
  } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const trimmedLength = longTextEstimate.charCount;
  const exceedsLimit = longTextEstimate.exceedsMaxLength;
  const showLongTextBanner =
    effectiveMode === 'sentence' && longTextEstimate.isLongText && !exceedsLimit;
  const canTranslate = trimmedLength > 0 && !exceedsLimit;
  const canClear = text.length > 0 || hasResultOrError;

  const availablePersonas =
    personas.length > 0 ? personas.filter((item) => !item.deletedAt) : [activePersona];

  const modeOptions: Array<{ label: string; value: TranslationMode }> = [
    { label: t`自动识别`, value: 'auto' },
    { label: t`单词词典`, value: 'word' },
    { label: t`句子翻译`, value: 'sentence' },
  ];

  const personaMenuItems: MenuProps['items'] = [
    {
      key: 'workbench-persona-group',
      type: 'group',
      label: (
        <span className="text-xs font-normal text-foreground-muted">
          {t`仅作用于下一次翻译，不改动全局默认`}
        </span>
      ),
      children: availablePersonas.map((item) => {
        const isSelected = item.id === activePersona.id;
        return {
          key: item.id,
          label: (
            <div className="no-drag flex min-w-44 items-center justify-between gap-3 py-0.5">
              <span
                className={clsx(
                  'truncate text-13',
                  isSelected ? 'font-semibold text-primary-text' : 'text-foreground',
                )}
              >
                {item.name}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5">
                {item.isDefault && (
                  <span className="rounded-chip border border-split bg-background-sunken px-1.5 py-0.5 text-xs leading-none text-foreground-secondary">
                    {t`默认`}
                  </span>
                )}
                {isSelected && (
                  <Icon glyph={Check} size="sm" className="text-xs text-primary-text" />
                )}
              </span>
            </div>
          ),
        };
      }),
    },
  ];

  // ⑤ 逻辑处理函数
  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      if (!isLoading && canTranslate) {
        onTranslate();
      }
    }
  };

  const handlePersonaMenuClick: MenuProps['onClick'] = ({ key }) => {
    onSelectPersona(key);
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <div
      className="focus-ring-soft flex flex-col gap-2.5 rounded-panel border border-split bg-paper p-4 pb-3 transition-[border-color,box-shadow] duration-150"
      data-testid="translation-input-card"
    >
      {/* 顶部工具行：全圆角模式胶囊 + 常驻暖灰浅底角色芯片 + 裸文字字数统计（底部分隔细线通栏至卡片边缘） */}
      <div className="-mx-4 flex flex-wrap items-center justify-between gap-2 border-b border-split px-4 pb-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <fieldset
            aria-label={t`翻译模式`}
            data-testid="translation-mode-segmented"
            className="m-0 inline-flex min-w-0 items-center gap-1 rounded-full border-0 bg-background-sunken p-1"
          >
            {modeOptions.map((option) => {
              const isActive = option.value === mode;
              return (
                <button
                  key={option.value}
                  type="button"
                  data-testid={`translation-mode-${option.value}`}
                  aria-pressed={isActive}
                  onClick={() => onModeChange(option.value)}
                  className={clsx(
                    'no-drag inline-flex h-6 cursor-pointer items-center rounded-full px-2.5 text-13 transition-[background-color,color,box-shadow] duration-150',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
                    isActive
                      ? 'bg-paper font-semibold text-primary-text shadow-canvas'
                      : 'font-medium text-foreground-secondary hover:text-foreground',
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </fieldset>
          {mode === 'auto' && trimmedLength > 0 && (
            <span
              data-testid="translation-auto-detected-mode"
              className="rounded-full border border-border-accent bg-background-sunken px-2 py-0.5 text-xs text-foreground-secondary"
            >
              {effectiveMode === 'word' ? t`已识别为单词` : t`已识别为句段`}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* 工作台局部翻译角色 chip（常驻暖灰浅底；仅作用于下一次翻译，不改全局默认） */}
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            rootClassName="no-drag z-30"
            classNames={DROPDOWN_CLASS_NAMES}
            menu={{
              items: personaMenuItems,
              onClick: handlePersonaMenuClick,
              className: 'no-drag max-h-64 overflow-y-auto',
            }}
          >
            <button
              type="button"
              data-testid="workbench-persona-chip"
              data-local-override={isLocalPersonaOverride ? 'true' : 'false'}
              aria-label={t`切换工作台翻译角色`}
              className={clsx(
                'no-drag inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-control border border-border-accent bg-background-sunken px-2.5 text-xs font-semibold text-primary-text transition-colors duration-150 hover:bg-background-hover',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
              )}
            >
              <Icon glyph={User} size="sm" className="shrink-0 text-xs" />
              <span className="max-w-28 truncate">{activePersona.name}</span>
              {isLocalPersonaOverride && (
                <span className="rounded-full border border-split bg-canvas px-1 py-0.5 text-xs leading-none text-foreground-secondary">
                  {t`本次`}
                </span>
              )}
              <Icon
                glyph={ChevronDown}
                size="sm"
                className="shrink-0 text-xs text-foreground-muted"
              />
            </button>
          </Dropdown>

          {/* 裸文字等宽字符计数（超上限才转危险色） */}
          <Tooltip
            classNames={TOOLTIP_CLASS_NAMES}
            title={
              exceedsLimit
                ? t`超出单次 ${formatCount(MAX_TRANSLATABLE_CHARS)} 字上限，请精简或分段后翻译`
                : t`当前已输入字符数 / 单次上限`
            }
          >
            <span
              data-testid="translation-char-count"
              className={clsx(
                'font-mono text-xs tabular-nums',
                exceedsLimit ? 'font-semibold text-danger' : 'text-foreground-muted',
              )}
            >
              {formatCount(trimmedLength)} / {formatCount(MAX_TRANSLATABLE_CHARS)}
            </span>
          </Tooltip>
        </div>
      </div>

      {/* 原文输入区（v1.0 纸感工作台移除可编辑上下文语境输入框，仅在划词带入时在结果区只读呈现原句） */}
      <Input.TextArea
        data-testid="translation-textarea"
        value={text}
        onChange={(event) => onTextChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={t`粘贴或输入英文单词、技术文档片段，按 Ctrl+Enter 立即翻译…`}
        autoSize={{ minRows: 4, maxRows: 10 }}
        variant="borderless"
        // 无内框文本域：不自带描边与阴影，聚焦指示统一由外层纸卡的软环/强环承担
        className="text-base leading-relaxed text-foreground focus-visible:outline-none"
      />

      {/* 长文分段前置预估条 / 超限提示条 */}
      {exceedsLimit && (
        <div
          role="alert"
          data-testid="translation-over-limit-notice"
          className="flex items-center gap-2 rounded-control border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger-text"
        >
          <Icon glyph={TriangleAlert} size="sm" className="shrink-0 text-danger" />
          <span>
            {t`已输入 ${formatCount(trimmedLength)} 字，超过 ${formatCount(MAX_TRANSLATABLE_CHARS)} 字上限。请精简内容或分段粘贴后再翻译。`}
          </span>
        </div>
      )}

      {showLongTextBanner && (
        <div
          data-testid="long-text-estimate-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-warning-border bg-warning-soft px-3 py-2 text-xs text-warning-text"
        >
          <span className="inline-flex items-center gap-1.5">
            <Icon glyph={Info} size="sm" className="shrink-0 text-warning-icon" />
            <span>
              {t`已输入 ${formatCount(trimmedLength)} 字 · 预计分 ${longTextEstimate.chunkCount} 段处理，预估消耗约 ${formatCount(longTextEstimate.estimatedTokens)} tokens（估算）`}
            </span>
          </span>
          <span className="font-mono text-xs tabular-nums text-warning-text">
            {t`含代码片段将自动占位保护`}
          </span>
        </div>
      )}

      {/* 底部动作条（顶部分隔线）：左侧语言方向 + 键帽提示，右侧清空与唯一主按钮 */}
      <div className="mt-1 flex items-center justify-between gap-3 border-t border-split pt-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="shrink-0 text-xs font-medium text-foreground-muted select-none">
            {t`英文 → 简体中文`}
          </span>
          <span className="inline-flex min-w-0 items-center gap-1 text-xs text-foreground-muted">
            <Keycap variant="weak">Ctrl</Keycap>
            <Keycap variant="weak">↵</Keycap>
            <span className="truncate">{t`立即翻译，自动保护代码标识符`}</span>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="text"
            size="small"
            icon={<Icon glyph={Eraser} size="sm" />}
            onClick={onClear}
            disabled={!canClear}
            data-testid="translation-clear-btn"
            className="text-foreground-secondary hover:text-foreground"
          >
            {t`清空`}
          </Button>

          {isLoading ? (
            <Button
              key="abort-btn"
              size="small"
              onClick={onAbort}
              data-testid="translation-abort-btn"
            >
              {t`停止`}
            </Button>
          ) : (
            <Button
              key="submit-btn"
              type="primary"
              size="small"
              onClick={onTranslate}
              disabled={!canTranslate}
              data-testid="translation-submit-btn"
            >
              {t`翻译`}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};

// 4. Props 类型定义
export interface TranslationInputProps {
  text: string;
  onTextChange: (text: string) => void;
  mode: TranslationMode;
  onModeChange: (mode: TranslationMode) => void;
  effectiveMode: 'word' | 'sentence';
  longTextEstimate: LongTextEstimate;
  personas: readonly PersonaDto[];
  activePersona: PersonaDto;
  isLocalPersonaOverride: boolean;
  onSelectPersona: (personaId: string) => void;
  isLoading: boolean;
  hasResultOrError: boolean;
  onTranslate: () => void;
  onAbort: () => void;
  onClear: () => void;
}

// 5. 导出与 Memo
export const TranslationInput = memo(_TranslationInput);
