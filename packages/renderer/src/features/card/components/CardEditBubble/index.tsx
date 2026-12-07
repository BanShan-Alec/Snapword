import { CheckOutlined, DownOutlined, UpOutlined } from '@ant-design/icons';
import { DEFAULT_PERSONA_ID, DEFAULT_PERSONA_NAME } from '@app/shared/constants/preferences';
import type { PersonaDto } from '@app/shared/schemas/personas';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Input, type InputRef, Tooltip } from 'antd';
import { memo, useEffect, useRef, useState } from 'react';

const TOOLTIP_NO_DRAG_CLASSNAMES = { root: 'no-drag' } as const;

interface PersonaChoice {
  id: string;
  name: string;
  isDefault: boolean;
}

function buildPersonaChoices(personas: readonly PersonaDto[]): PersonaChoice[] {
  if (personas.length === 0) {
    return [{ id: DEFAULT_PERSONA_ID, name: DEFAULT_PERSONA_NAME, isDefault: true }];
  }
  return personas.map((item) => ({
    id: item.id,
    name: item.name,
    isDefault: item.isDefault,
  }));
}

function resolveInitialPersonaId(
  choices: readonly PersonaChoice[],
  initialPersonaId?: string,
): string {
  if (initialPersonaId && choices.some((item) => item.id === initialPersonaId)) {
    return initialPersonaId;
  }
  return choices.find((item) => item.isDefault)?.id ?? choices[0]?.id ?? DEFAULT_PERSONA_ID;
}

/**
 * 单行「重译」气泡（ADR-0010 / DESIGN.md §4.2）：
 * - 点击底栏「重译」向上弹出，预填当前文本；
 * - 原文输入框与「重译」主按钮同行；
 * - 附带向上弹出的「角色：X ▾」可滚动下拉菜单，支持开放翻译角色集合；
 * - 回车提交并收起；Esc 先收起角色菜单、再收起气泡（绝不关闭整张卡片）。
 */
const _CardEditBubble = (props: CardEditBubbleProps) => {
  useLingui();

  // ① 变量声明、解构
  const { initialValue, initialPersonaId, personas = [], onClose, onSubmit } = props;
  const personaChoices = buildPersonaChoices(personas);

  // ② 组件状态
  const [value, setValue] = useState(initialValue);
  const [selectedPersonaId, setSelectedPersonaId] = useState(() =>
    resolveInitialPersonaId(personaChoices, initialPersonaId),
  );
  const [personaMenuOpen, setPersonaMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<InputRef>(null);

  // ④ 数据转换 / 派生
  const selectedPersona =
    personaChoices.find((item) => item.id === selectedPersonaId) ?? personaChoices[0];
  const canSubmit = value.trim().length > 0;

  // ⑤ 逻辑处理函数
  const handleSubmit = () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    onSubmit(trimmed, selectedPersona?.id);
    onClose();
  };

  const handleSelectPersona = (personaId: string) => {
    setSelectedPersonaId(personaId);
    setPersonaMenuOpen(false);
    inputRef.current?.focus();
  };

  // ⑥ 组件 Effect
  // 挂载即聚焦输入框，方便键盘直接编辑后回车提交
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // 点击气泡外部（仍在卡片内）关闭气泡；Esc 先收起下拉再收起气泡（不关闭卡片）
  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-retranslate-trigger="true"]')) {
        return;
      }
      if (containerRef.current && !containerRef.current.contains(target)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (personaMenuOpen) {
          setPersonaMenuOpen(false);
          return;
        }
        onClose();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose, personaMenuOpen]);

  // ⑦ 组件渲染
  return (
    <div
      ref={containerRef}
      data-testid="card-retranslate-bubble"
      className="no-drag absolute bottom-full left-2.5 right-2.5 z-30 mb-2 rounded-panel border border-border bg-canvas p-2.5 shadow-popover"
      role="dialog"
      aria-label={t`重译`}
    >
      {/* 第一行：原文单行输入框 + 唯一实心「重译」主按钮同行 */}
      <div className="flex items-center gap-2">
        <Input
          ref={inputRef}
          size="small"
          value={value}
          placeholder={t`编辑文本，回车重译`}
          onChange={(event) => setValue(event.target.value)}
          onPressEnter={handleSubmit}
          className="no-drag flex-1 text-13"
          aria-label={t`重译输入框`}
        />
        <Tooltip title={t`回车重新翻译`} classNames={TOOLTIP_NO_DRAG_CLASSNAMES}>
          <Button
            type="primary"
            size="small"
            disabled={!canSubmit}
            onClick={handleSubmit}
            className="no-drag shrink-0 px-2.5 text-xs font-semibold"
          >
            {t`重译`}
          </Button>
        </Tooltip>
      </div>

      {/* 第二行：开放翻译角色选择入口（向上弹出可滚动下拉菜单） */}
      <div className="relative mt-2 flex items-center justify-between gap-2">
        <div className="relative">
          <Button
            type="text"
            size="small"
            data-testid="retranslate-persona-trigger"
            aria-haspopup="listbox"
            aria-expanded={personaMenuOpen}
            onClick={() => setPersonaMenuOpen((prev) => !prev)}
            className="no-drag inline-flex h-7 items-center gap-1 rounded-control border border-border-accent bg-background-sunken px-2 text-xs font-medium text-foreground-secondary hover:bg-background-hover"
          >
            <span className="max-w-44 truncate">
              {t`角色：`}
              {selectedPersona?.name ?? DEFAULT_PERSONA_NAME}
            </span>
            {personaMenuOpen ? (
              <UpOutlined className="text-xs text-foreground-muted" aria-hidden="true" />
            ) : (
              <DownOutlined className="text-xs text-foreground-muted" aria-hidden="true" />
            )}
          </Button>

          {personaMenuOpen && (
            <div
              role="listbox"
              aria-label={t`选择翻译角色`}
              data-testid="retranslate-persona-menu"
              className="no-drag absolute bottom-full left-0 z-30 mb-1.5 max-h-40 w-56 overflow-y-auto rounded-card border border-border bg-canvas py-1 shadow-popover"
            >
              {personaChoices.map((choice) => {
                const isSelected = choice.id === selectedPersona?.id;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelectPersona(choice.id)}
                    className={`no-drag flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:-outline-offset-2 ${
                      isSelected
                        ? 'bg-background-sunken font-semibold text-primary-text'
                        : 'text-foreground hover:bg-background-hover'
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">{choice.name}</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {choice.isDefault && (
                        <span className="text-xs font-normal text-foreground-muted">{t`默认`}</span>
                      )}
                      {isSelected && (
                        <CheckOutlined className="text-xs text-primary-text" aria-hidden="true" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <span className="text-xs text-foreground-muted">{t`Enter 提交 · Esc 收起`}</span>
      </div>
    </div>
  );
};

export interface CardEditBubbleProps {
  initialValue: string;
  initialPersonaId?: string;
  personas?: readonly PersonaDto[];
  onClose: () => void;
  onSubmit: (text: string, personaId?: string) => void;
}

export const CardEditBubble = memo(_CardEditBubble);
