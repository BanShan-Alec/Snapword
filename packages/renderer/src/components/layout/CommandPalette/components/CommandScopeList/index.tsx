import { ArrowRightOutlined, CheckOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Empty, Switch } from 'antd';
import { clsx } from 'clsx';
import { memo } from 'react';
import type { PaletteEntry } from '../../lib/palette';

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
        className="no-drag flex-1 min-h-0 overflow-y-auto stable-scrollbar px-2.5 py-2"
      >
        {grouped.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-10">
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t`未找到匹配的命令或设置`} />
          </div>
        ) : (
          <div className="pb-4">
            {grouped.map((section) => (
              <div key={section.group} className="mb-2 last:mb-0">
                <div className="px-2.5 py-1 text-xs font-semibold text-foreground-muted">
                  {section.group}
                </div>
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
                        className={clsx(
                          'no-drag flex items-center gap-2.5 rounded-control px-2.5 py-2 transition-[background-color,border-color] duration-150',
                          entry.disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer',
                          isActive
                            ? 'bg-background-sunken ring-1 ring-inset ring-border-accent'
                            : 'hover:bg-background-hover',
                        )}
                      >
                        {entry.icon && (
                          <span
                            aria-hidden="true"
                            className={clsx(
                              'flex h-7 w-7 shrink-0 items-center justify-center rounded-control border',
                              isActive
                                ? 'border-border-accent bg-canvas text-primary-text'
                                : 'border-split bg-background-sunken text-foreground-secondary',
                            )}
                          >
                            {entry.icon}
                          </span>
                        )}

                        <div className="flex flex-1 min-w-0 flex-col gap-0.5">
                          <span className="truncate text-13 font-medium text-foreground">
                            {entry.label}
                          </span>
                          {entry.description && (
                            <span className="truncate text-xs text-foreground-secondary">
                              {entry.description}
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {entry.kind === 'toggle' ? (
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
                          ) : entry.kind === 'persona' ? (
                            entry.activeDefault ? (
                              <span
                                data-testid="palette-persona-default-badge"
                                className="inline-flex items-center gap-1 rounded-chip border border-border-accent bg-canvas px-1.5 py-0.5 text-xs font-semibold text-primary-text"
                              >
                                <CheckOutlined className="text-xs" />
                                <span>{t`当前默认`}</span>
                              </span>
                            ) : (
                              <span
                                className={clsx(
                                  'text-xs text-foreground-muted transition-opacity duration-150',
                                  isActive ? 'opacity-100' : 'opacity-0',
                                )}
                              >
                                {t`设为默认`}
                              </span>
                            )
                          ) : entry.kind === 'model' ? (
                            entry.activeDefault ? (
                              <span
                                data-testid="palette-model-current-badge"
                                className="inline-flex items-center gap-1 rounded-chip border border-border-accent bg-canvas px-1.5 py-0.5 text-xs font-semibold text-primary-text"
                              >
                                <CheckOutlined className="text-xs" />
                                <span>{t`当前使用`}</span>
                              </span>
                            ) : (
                              <span
                                className={clsx(
                                  'text-xs text-foreground-muted transition-opacity duration-150',
                                  isActive ? 'opacity-100' : 'opacity-0',
                                )}
                              >
                                {t`设为当前`}
                              </span>
                            )
                          ) : entry.shortcut ? (
                            <kbd className="kbd">{entry.shortcut}</kbd>
                          ) : (
                            <ArrowRightOutlined className="text-xs text-foreground-muted" />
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
      <div aria-hidden="true" className="usb-scroll-fade usb-scroll-fade-bottom" />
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
