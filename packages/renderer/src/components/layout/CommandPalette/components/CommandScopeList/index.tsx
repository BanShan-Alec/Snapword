import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Switch } from 'antd';
import { clsx } from 'clsx';
import { ArrowRight, Check } from 'lucide-react';
import { memo } from 'react';
import { EmptyState } from '@/components/ui/EmptyState';
import { Icon } from '@/components/ui/Icon';
import { Keycap } from '@/components/ui/Keycap';
import type { PaletteEntry } from '../../lib/palette';
import {
  PALETTE_GROUP_TITLE_CLASS,
  PALETTE_LIST_CLASS,
  paletteIconBoxClass,
  paletteRowDescriptionClass,
  paletteRowStateClass,
  paletteRowTitleClass,
  paletteToggleStateClass,
} from '../../lib/palette-visual';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数
function groupEntries(entries: readonly PaletteEntry[]): Array<{
  group: string;
  items: Array<{ entry: PaletteEntry; flatIndex: number }>;
}> {
  const result: Array<{
    group: string;
    items: Array<{ entry: PaletteEntry; flatIndex: number }>;
  }> = [];
  const map = new Map<string, Array<{ entry: PaletteEntry; flatIndex: number }>>();

  entries.forEach((entry, flatIndex) => {
    let list = map.get(entry.group);
    if (!list) {
      list = [];
      map.set(entry.group, list);
      result.push({ group: entry.group, items: list });
    }
    list.push({ entry, flatIndex });
  });

  return result;
}

// 默认项徽标：persona「当前默认/设为默认」与 model「当前使用/设为当前」共用渲染，
// 仅 testid 与文案不同；revealed（行悬停）控制未激活提示的淡入，避免两处重复维护
function renderDefaultBadge(
  testId: string,
  activeText: string,
  inactiveText: string,
  isActive: boolean,
  revealed: boolean,
) {
  if (isActive) {
    return (
      <span
        data-testid={testId}
        className="inline-flex items-center gap-1 rounded-pill border border-border-accent bg-primary-light px-1.5 py-0.5 text-xs font-semibold text-primary-hover"
      >
        <Icon glyph={Check} size="sm" className="text-xs" />
        <span>{activeText}</span>
      </span>
    );
  }
  return (
    <span
      className={clsx(
        'text-xs text-foreground-muted transition-opacity duration-150',
        revealed ? 'opacity-100' : 'opacity-0',
      )}
    >
      {inactiveText}
    </span>
  );
}

// 3. 组件本体
const _CommandScopeList = (props: CommandScopeListProps) => {
  useLingui();

  // ① 变量声明、解构
  const { entries, activeIndex, pendingToggleKey, onHoverIndex, onExecuteEntry } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const grouped = groupEntries(entries);

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <div className="no-drag relative flex flex-1 min-h-0 flex-col overflow-hidden">
      <div
        id="palette-listbox"
        role="listbox"
        aria-label={t`命令与设置列表`}
        className={PALETTE_LIST_CLASS}
      >
        {grouped.length === 0 ? (
          <EmptyState
            className="h-full justify-center"
            title={t`未找到匹配的命令或设置`}
            description={t`换个关键词，或用 Tab 切回历史与生词本。`}
          />
        ) : (
          <div className="pb-4">
            {grouped.map((section) => (
              <div key={section.group} className="mb-2 last:mb-0">
                <div className={PALETTE_GROUP_TITLE_CLASS}>{section.group}</div>
                <div className="flex flex-col gap-0.5">
                  {section.items.map(({ entry, flatIndex }) => {
                    const isActive = flatIndex === activeIndex;
                    const isPending = pendingToggleKey === entry.key;

                    return (
                      <div
                        key={entry.key}
                        id={`palette-option-${flatIndex}`}
                        role="option"
                        tabIndex={-1}
                        aria-selected={isActive}
                        aria-disabled={entry.disabled ? 'true' : undefined}
                        data-testid={`palette-command-${entry.key}`}
                        data-command-kind={entry.kind ?? 'action'}
                        data-active={isActive ? 'true' : 'false'}
                        onMouseEnter={() => onHoverIndex(flatIndex)}
                        onClick={() => {
                          if (!entry.disabled) onExecuteEntry(entry);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && !entry.disabled) {
                            event.preventDefault();
                            onExecuteEntry(entry);
                          }
                        }}
                        className={paletteRowStateClass({
                          isActive,
                          isDisabled: Boolean(entry.disabled),
                        })}
                      >
                        {entry.icon && (
                          <span aria-hidden="true" className={paletteIconBoxClass(isActive)}>
                            {entry.icon}
                          </span>
                        )}

                        <div className="flex flex-1 min-w-0 flex-col gap-0.5">
                          <span className={paletteRowTitleClass(isActive)}>{entry.label}</span>
                          {entry.description && (
                            <span className={paletteRowDescriptionClass(isActive)}>
                              {entry.description}
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {entry.kind === 'toggle' ? (
                            <>
                              {/* 行内开关补齐可读状态文字（票据：补齐可读状态文字） */}
                              <span
                                data-testid={`palette-switch-state-${entry.key}`}
                                className={paletteToggleStateClass(
                                  isActive,
                                  Boolean(entry.checked),
                                )}
                              >
                                {entry.checked ? t`已开启` : t`已关闭`}
                              </span>
                              <Switch
                                size="small"
                                data-testid={`palette-switch-${entry.key}`}
                                aria-label={entry.label}
                                checked={Boolean(entry.checked)}
                                disabled={Boolean(entry.disabled)}
                                loading={isPending}
                                className="no-drag"
                                onClick={(_, event) => {
                                  event.stopPropagation();
                                }}
                                onChange={() => {
                                  if (!entry.disabled) onExecuteEntry(entry);
                                }}
                              />
                            </>
                          ) : entry.kind === 'persona' ? (
                            renderDefaultBadge(
                              'palette-persona-default-badge',
                              t`当前默认`,
                              t`设为默认`,
                              entry.activeDefault ?? false,
                              isActive,
                            )
                          ) : entry.kind === 'model' ? (
                            renderDefaultBadge(
                              'palette-model-current-badge',
                              t`当前使用`,
                              t`设为当前`,
                              entry.activeDefault ?? false,
                              isActive,
                            )
                          ) : entry.shortcut ? (
                            <Keycap variant="weak">{entry.shortcut}</Keycap>
                          ) : (
                            <Icon
                              glyph={ArrowRight}
                              size="sm"
                              className="text-xs text-foreground-muted"
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// 4. Props 类型定义
export interface CommandScopeListProps {
  entries: PaletteEntry[];
  activeIndex: number;
  pendingToggleKey: string | null;
  onHoverIndex: (index: number) => void;
  onExecuteEntry: (entry: PaletteEntry) => void;
}

// 5. 导出与 Memo
export const CommandScopeList = memo(_CommandScopeList);
