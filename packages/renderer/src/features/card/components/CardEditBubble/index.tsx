import { DEFAULT_PERSONA_ID, DEFAULT_PERSONA_NAME } from '@app/shared/constants/preferences';
import type { ModelProviderDto, ModelRef } from '@app/shared/schemas/model-providers';
import type { PersonaDto } from '@app/shared/schemas/personas';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Input, type InputRef, Tooltip } from 'antd';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { buildModelChoices, type ModelChoice, resolveInitialModelRef } from '../../lib/retranslate';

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
 * - 「模型：服务商 · 模型 ▾」下拉仅列出具备 translate 能力的模型（ADR-0013），
 *   选中模型重译仅本次生效（modelOverride），全局默认指派不变；
 * - INVALID_ARGUMENT / MODEL_NOT_CONFIGURED 等重译错误以内联区呈现于气泡内；
 * - 回车提交并收起；Esc 先收起角色/模型菜单、再收起气泡（绝不关闭整张卡片）。
 */
const _CardEditBubble = (props: CardEditBubbleProps) => {
  useLingui();

  // ① 变量声明、解构
  const {
    initialValue,
    initialPersonaId,
    personas = [],
    modelProviders = [],
    initialModelRef,
    error,
    onClose,
    onSubmit,
  } = props;
  const personaChoices = buildPersonaChoices(personas);

  // ② 组件状态
  const [value, setValue] = useState(initialValue);
  const [selectedPersonaId, setSelectedPersonaId] = useState(() =>
    resolveInitialPersonaId(personaChoices, initialPersonaId),
  );
  const [personaMenuOpen, setPersonaMenuOpen] = useState(false);
  const [selectedModelRef, setSelectedModelRef] = useState<ModelRef | undefined>(() =>
    resolveInitialModelRef(buildModelChoices(modelProviders), initialModelRef),
  );
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<InputRef>(null);

  // ④ 数据转换 / 派生
  const modelChoices = useMemo(() => buildModelChoices(modelProviders), [modelProviders]);
  // 候选在气泡存活期间可能变化（配置异步加载 / 服务商被移除）：
  // 重新对齐选中项，避免展示已失效的初始模型
  useEffect(() => {
    setSelectedModelRef((prev) => {
      if (
        prev &&
        modelChoices.some((c) => c.providerId === prev.providerId && c.modelId === prev.modelId)
      ) {
        return prev;
      }
      return resolveInitialModelRef(modelChoices, initialModelRef);
    });
  }, [modelChoices, initialModelRef]);
  const selectedPersona =
    personaChoices.find((item) => item.id === selectedPersonaId) ?? personaChoices[0];
  const selectedModelChoice = modelChoices.find(
    (choice) =>
      choice.providerId === selectedModelRef?.providerId &&
      choice.modelId === selectedModelRef?.modelId,
  );
  const canSubmit = value.trim().length > 0;

  // ⑤ 逻辑处理函数
  const handleSubmit = () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    onSubmit(trimmed, selectedPersona?.id, selectedModelRef);
    onClose();
  };

  const handleSelectPersona = (personaId: string) => {
    setSelectedPersonaId(personaId);
    setPersonaMenuOpen(false);
    inputRef.current?.focus();
  };

  const handleSelectModel = (choice: ModelChoice) => {
    setSelectedModelRef({
      providerId: choice.providerId,
      modelId: choice.modelId,
    });
    setModelMenuOpen(false);
    inputRef.current?.focus();
  };

  // 切换子菜单互斥收起（Spec §5）：开「角色」即收「模型」，反之亦然
  const togglePersonaMenu = () => {
    setModelMenuOpen(false);
    setPersonaMenuOpen((prev) => !prev);
  };
  const toggleModelMenu = () => {
    setPersonaMenuOpen(false);
    setModelMenuOpen((prev) => !prev);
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
        if (modelMenuOpen) {
          setModelMenuOpen(false);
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
  }, [onClose, personaMenuOpen, modelMenuOpen]);

  // ⑦ 组件渲染
  return (
    <div
      ref={containerRef}
      data-testid="card-retranslate-bubble"
      // 高度随内容自适应（禁止固定 h-[320px]：会把气泡顶出 320 高视口，这正是 P0 裁切根因）；
      // 上限按「视口 − 顶栏 38 − 底栏 40 − 与底栏间距 8」预算收敛到 234px；
      // 根节点禁止任何 overflow：角色/模型菜单靠 bottom-full 上弹，滚动祖先会把它们裁掉。
      className="no-drag absolute bottom-full left-2.5 z-30 mb-2 flex max-h-[calc(100vh-86px)] w-[336px] max-w-[calc(100%-1.25rem)] flex-col gap-2 overflow-visible rounded-panel border border-border bg-canvas p-2.5 shadow-popover"
      role="dialog"
      aria-label={t`重译`}
    >
      {/* 第一行：原文单行输入框 + 唯一实心「重译」主按钮同行（同一行高，高度差 0px） */}
      <div className="flex items-center gap-2">
        <Input
          ref={inputRef}
          size="small"
          value={value}
          placeholder={t`编辑文本，回车重译`}
          onChange={(event) => setValue(event.target.value)}
          onPressEnter={handleSubmit}
          className="no-drag h-7 flex-1 text-13"
          aria-label={t`重译输入框`}
        />
        <Tooltip title={t`回车重新翻译`} classNames={TOOLTIP_NO_DRAG_CLASSNAMES}>
          <Button
            type="primary"
            size="small"
            disabled={!canSubmit}
            onClick={handleSubmit}
            className="no-drag h-7 shrink-0 px-2.5 text-xs font-semibold"
          >
            {t`重译`}
          </Button>
        </Tooltip>
      </div>

      {/* 第二行：「角色 / 模型」无边框栗棕文字链两端对齐，模型仅本次生效 */}
      <div className="flex items-center justify-between gap-2">
        <div className="relative">
          <Button
            type="text"
            size="small"
            data-testid="retranslate-persona-trigger"
            aria-haspopup="listbox"
            aria-expanded={personaMenuOpen}
            onClick={togglePersonaMenu}
            className="no-drag inline-flex h-6 items-center gap-1 rounded-control px-1 text-xs font-semibold text-primary-text hover:bg-primary-soft"
          >
            <span className="max-w-32 truncate">
              {t`角色：`}
              {selectedPersona?.name ?? DEFAULT_PERSONA_NAME}
            </span>
            {personaMenuOpen ? (
              <Icon
                glyph={ChevronUp}
                size="sm"
                className="text-xs text-foreground-muted"
                aria-hidden="true"
              />
            ) : (
              <Icon
                glyph={ChevronDown}
                size="sm"
                className="text-xs text-foreground-muted"
                aria-hidden="true"
              />
            )}
          </Button>

          {personaMenuOpen && (
            <div
              role="listbox"
              aria-label={t`选择翻译角色`}
              data-testid="retranslate-persona-menu"
              className="no-drag absolute bottom-full left-0 z-30 mb-1.5 max-h-40 w-52 overflow-y-auto rounded-card border border-border bg-canvas py-1 shadow-popover"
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
                        <Icon
                          glyph={Check}
                          size="sm"
                          className="text-xs text-primary-text"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="relative">
          <Button
            type="text"
            size="small"
            data-testid="retranslate-model-trigger"
            aria-haspopup="listbox"
            aria-expanded={modelMenuOpen}
            disabled={modelChoices.length === 0}
            title={selectedModelChoice ? t`仅本次生效` : undefined}
            onClick={toggleModelMenu}
            className="no-drag inline-flex h-6 items-center gap-1 rounded-control px-1 text-xs font-semibold text-primary-text hover:bg-primary-soft"
          >
            <span className="max-w-32 truncate">
              {t`模型：`}
              {selectedModelChoice?.modelId ?? t`暂无可用模型`}
            </span>
            {modelMenuOpen ? (
              <Icon
                glyph={ChevronUp}
                size="sm"
                className="text-xs text-foreground-muted"
                aria-hidden="true"
              />
            ) : (
              <Icon
                glyph={ChevronDown}
                size="sm"
                className="text-xs text-foreground-muted"
                aria-hidden="true"
              />
            )}
          </Button>

          {modelMenuOpen && (
            <div
              role="listbox"
              aria-label={t`选择翻译模型`}
              data-testid="retranslate-model-menu"
              className="no-drag absolute bottom-full right-0 left-auto z-30 mb-1.5 max-h-40 w-56 overflow-y-auto rounded-card border border-border bg-canvas py-1 shadow-popover"
            >
              {modelChoices.length === 0 && (
                <div className="px-2.5 py-1.5 text-xs text-foreground-muted">{t`暂无可用模型`}</div>
              )}
              {modelChoices.map((choice) => {
                const isSelected =
                  choice.providerId === selectedModelRef?.providerId &&
                  choice.modelId === selectedModelRef?.modelId;
                return (
                  <button
                    key={`${choice.providerId}/${choice.modelId}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelectModel(choice)}
                    className={`no-drag flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:-outline-offset-2 ${
                      isSelected
                        ? 'bg-background-sunken font-semibold text-primary-text'
                        : 'text-foreground hover:bg-background-hover'
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {choice.modelId}
                      <span className="ml-1.5 text-xs font-normal text-foreground-muted">
                        {choice.providerName}
                      </span>
                    </span>
                    {isSelected && (
                      <Icon
                        glyph={Check}
                        size="sm"
                        className="text-xs text-primary-text"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 重译错误内联区：INVALID_ARGUMENT / MODEL_NOT_CONFIGURED 等在气泡内呈现，不动原结果 */}
      {error && (
        <div
          data-testid="retranslate-bubble-error"
          role="alert"
          className="flex items-start gap-1.5 rounded-control border border-warning-border bg-warning-soft px-2 py-1.5 text-xs text-warning-text"
        >
          <span className="min-w-0 flex-1 max-h-16 overflow-y-auto break-words">{error}</span>
          <Button
            type="text"
            size="small"
            className="no-drag mt-[-2px] h-5 w-5 shrink-0 p-0 text-xs"
            onClick={onClose}
            aria-label={t`关闭`}
          >
            ×
          </Button>
        </div>
      )}
    </div>
  );
};

export interface CardEditBubbleProps {
  initialValue: string;
  initialPersonaId?: string;
  personas?: readonly PersonaDto[];
  /** 服务商池（ADR-0013）：模型下拉据此过滤出 translate 能力模型 */
  modelProviders?: readonly ModelProviderDto[];
  /** 气泡初始模型指派（全局 primaryModel）；无效或缺失时回退首个可用模型 */
  initialModelRef?: ModelRef | null;
  /** 气泡内呈现的重译错误文案（INVALID_ARGUMENT / MODEL_NOT_CONFIGURED 等） */
  error?: string | null;
  onClose: () => void;
  onSubmit: (text: string, personaId?: string, modelOverride?: ModelRef) => void;
}

export const CardEditBubble = memo(_CardEditBubble);
