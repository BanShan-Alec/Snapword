import {
  MODEL_PROTOCOL_CAPABILITIES,
  type ModelCapability,
} from '@app/shared/constants/model-presets';
import {
  HISTORY_MAX_ITEMS,
  type HistoryMode,
  type HistorySource,
  type TranslationHistoryItem,
} from '@app/shared/schemas/history';
import type {
  ModelProviderDto,
  ModelRef,
  UpdateModelAssignmentsInput,
} from '@app/shared/schemas/model-providers';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import type { ReactNode } from 'react';

/**
 * 统一命令面板几何与作用域纯逻辑（零 React / AntD / Lingui / DOM 运行时依赖，便于单测）。
 * 对齐 ADR-0010 / DESIGN.md §2 & §4.1：居中 600×540 浮层，三作用域（历史 / > 命令与设置 / # 生词本）。
 */

export const PALETTE_WIDTH = 600;
export const PALETTE_HEIGHT = 540;
export const PALETTE_HISTORY_LIMIT = HISTORY_MAX_ITEMS;

export type PaletteScope = 'history' | 'commands' | 'vocabulary';

export const PALETTE_SCOPE_ORDER: readonly PaletteScope[] = [
  'history',
  'commands',
  'vocabulary',
] as const;

export type HistoryModeFilter = 'all' | HistoryMode;
export type HistorySourceFilter = 'all' | HistorySource;

/** 设置页 7 分组跨页深链标准 ID（协调者 #37 统一约定） */
export const SETTINGS_SECTION_IDS = [
  'general',
  'capture',
  'models',
  'personas',
  'glossary',
  'backup',
  'diagnostics',
] as const;
export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

export const SETTINGS_SECTION_STORAGE_KEY = 'snapword:settings-section';
export const SETTINGS_SECTION_EVENT = 'snapword:navigate-settings-section';
export const VOCAB_TAB_STORAGE_KEY = 'snapword:vocab-tab';
export const VOCAB_TAB_EVENT = 'snapword:navigate-vocab-tab';
export const VOCAB_FOCUS_STORAGE_KEY = 'snapword:vocab-focus';
export const VOCAB_FOCUS_EVENT = 'snapword:navigate-vocab-focus';

/**
 * 命令面板条目（纯数据结构，保留兼容契约供单测与 `>` 命令作用域共用）。
 */
export interface PaletteEntry {
  key: string;
  label: string;
  group: string;
  description?: string;
  keywords?: string;
  shortcut?: string;
  icon?: ReactNode;
  kind?: 'navigation' | 'action' | 'toggle' | 'persona' | 'model' | 'settings-section';
  checked?: boolean;
  disabled?: boolean;
  activeDefault?: boolean;
  keepOpen?: boolean;
  run: () => void;
}

export interface ParsedPaletteQuery {
  scope: PaletteScope;
  prefix: '' | '>' | '#';
  keyword: string;
}

export interface HistoryFilterOptions {
  keyword: string;
  mode: HistoryModeFilter;
  source: HistorySourceFilter;
}

export interface HistoryDayGroup {
  key: string;
  label: string;
  items: TranslationHistoryItem[];
}

export interface PaletteShortcutEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
}

/**
 * 「切换主翻译模型」候选条目（纯数据，由面板映射为 PaletteEntry）。
 */
export interface PrimaryModelOption {
  /** 稳定条目键：`model-${providerId}-${modelId}` */
  key: string;
  providerId: string;
  providerName: string;
  modelId: string;
  /** 是否为当前全局 primaryModel */
  isCurrent: boolean;
}

/**
 * 生成「切换主翻译模型」候选清单（Issue #69 / ADR-0011）：
 * 展开协议具备 translate 能力的服务商 × 其勾选模型（`typesafe-systemone` 仅 judge，不得出现），
 * 并标注当前全局 primaryModel；providers 为空或无具备 translate 能力的模型时返回空数组。
 */
export function buildPrimaryModelOptions(
  providers: readonly ModelProviderDto[],
  primaryModel: ModelRef | null | undefined,
): PrimaryModelOption[] {
  const options: PrimaryModelOption[] = [];
  for (const provider of providers) {
    const capabilities: readonly ModelCapability[] =
      MODEL_PROTOCOL_CAPABILITIES[provider.protocol] ?? [];
    if (!capabilities.includes('translate')) continue;
    for (const modelId of provider.models) {
      options.push({
        key: `model-${provider.id}-${modelId}`,
        providerId: provider.id,
        providerName: provider.name,
        modelId,
        isCurrent:
          primaryModel != null &&
          primaryModel.providerId === provider.id &&
          primaryModel.modelId === modelId,
      });
    }
  }
  return options;
}

/**
 * 构造主翻译模型指派更新入参：仅携带 primaryModel，绝不触碰 judgeModel
 * （undefined = 保持原值，主进程部分更新语义；judgeModel null = 跟随主模型由设置页负责）。
 */
export function buildPrimaryModelUpdateInput(
  providerId: string,
  modelId: string,
): UpdateModelAssignmentsInput {
  return { primaryModel: { providerId, modelId } };
}

/**
 * 解析命令面板输入串的前缀作用域与纯检索关键词：
 * - 以 `>` 开头 → `commands`（命令与设置）
 * - 以 `#` 开头 → `vocabulary`（生词本）
 * - 其余（含空串） → `history`（翻译历史，默认作用域）
 */
export function parsePaletteQuery(rawInput: string): ParsedPaletteQuery {
  const leadingTrimmed = rawInput.trimStart();
  if (leadingTrimmed.startsWith('>')) {
    return {
      scope: 'commands',
      prefix: '>',
      keyword: leadingTrimmed.slice(1).trim(),
    };
  }
  if (leadingTrimmed.startsWith('#')) {
    return {
      scope: 'vocabulary',
      prefix: '#',
      keyword: leadingTrimmed.slice(1).trim(),
    };
  }
  return {
    scope: 'history',
    prefix: '',
    keyword: rawInput.trim(),
  };
}

/**
 * 为目标作用域构造输入框字符串，保留已有关键词（去掉原前缀）。
 */
export function buildQueryForScope(targetScope: PaletteScope, keyword = ''): string {
  const cleanKeyword = keyword.trim();
  if (targetScope === 'commands') {
    return cleanKeyword ? `> ${cleanKeyword}` : '>';
  }
  if (targetScope === 'vocabulary') {
    return cleanKeyword ? `# ${cleanKeyword}` : '#';
  }
  return cleanKeyword;
}

/**
 * Tab / Shift+Tab 循环切换三作用域（history → commands → vocabulary → history）。
 */
export function cyclePaletteScope(current: PaletteScope, direction: 1 | -1 = 1): PaletteScope {
  const idx = PALETTE_SCOPE_ORDER.indexOf(current);
  const safeIdx = idx === -1 ? 0 : idx;
  const nextIdx = (safeIdx + direction + PALETTE_SCOPE_ORDER.length) % PALETTE_SCOPE_ORDER.length;
  return PALETTE_SCOPE_ORDER[nextIdx] ?? 'history';
}

/**
 * 识别命令面板快捷键触发意图：
 * - `Ctrl/Cmd + Shift + P` → 直接进入 `commands` 作用域（隐藏别名）
 * - `Ctrl/Cmd + P` → 默认进入 `history` 作用域
 * - 明确不拦截 `Ctrl+K` / `Ctrl+H`、含 Alt 或 IME 组合态
 */
export function detectCommandPaletteTrigger(
  event: PaletteShortcutEventLike,
): 'history' | 'commands' | null {
  if (event.isComposing || event.altKey) return null;
  if (!event.ctrlKey && !event.metaKey) return null;
  if (event.key.toLowerCase() !== 'p') return null;
  return event.shiftKey ? 'commands' : 'history';
}

/**
 * 命令面板条目过滤纯函数：
 * 无输入返回全部；否则按 label + description + keywords + group 做不区分大小写的包含匹配。
 */
export function filterPaletteEntries(entries: PaletteEntry[], query: string): PaletteEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  return entries.filter((entry) =>
    `${entry.label} ${entry.description ?? ''} ${entry.keywords ?? ''} ${entry.group}`
      .toLowerCase()
      .includes(q),
  );
}

/**
 * 提取单条翻译历史的摘要预览（用于列表副文本展示与检索）。
 */
export function extractHistoryPreview(item: TranslationHistoryItem): string {
  if (item.result.mode === 'sentence') {
    return item.result.data.text.trim();
  }
  const wordData = item.result.data;
  if (wordData.context_sense?.trim()) {
    return wordData.context_sense.trim();
  }
  const firstSense = wordData.senses[0];
  if (firstSense) {
    return firstSense.pos ? `${firstSense.pos} ${firstSense.def}` : firstSense.def;
  }
  return '';
}

/**
 * 过滤 500 条持久化翻译历史：支持关键词 + 词/句模式 + 划词/手动来源组合筛选。
 */
export function filterHistoryItems(
  items: readonly TranslationHistoryItem[],
  options: HistoryFilterOptions,
): TranslationHistoryItem[] {
  const q = options.keyword.trim().toLowerCase();

  return items.filter((item) => {
    if (options.mode !== 'all' && item.mode !== options.mode) {
      return false;
    }
    if (options.source !== 'all' && item.source !== options.source) {
      return false;
    }
    if (!q) return true;

    if (item.text.toLowerCase().includes(q)) return true;
    if (item.context?.toLowerCase().includes(q)) return true;
    if (item.personaName?.toLowerCase().includes(q)) return true;

    if (item.result.mode === 'sentence') {
      return item.result.data.text.toLowerCase().includes(q);
    }

    const wordData = item.result.data;
    if (wordData.context_sense?.toLowerCase().includes(q)) return true;
    return wordData.senses.some(
      (sense) =>
        sense.def.toLowerCase().includes(q) ||
        sense.pos.toLowerCase().includes(q) ||
        Boolean(sense.example?.toLowerCase().includes(q)),
    );
  });
}

function toLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 将历史记录按本地自然日分组：今天 / 昨天 / YYYY-MM-DD（保持原时间倒序）。
 */
export function groupHistoryByDay(
  items: readonly TranslationHistoryItem[],
  nowMs: number,
  labels: { today: string; yesterday: string },
): HistoryDayGroup[] {
  if (items.length === 0) return [];

  const todayDate = new Date(nowMs);
  const yesterdayDate = new Date(
    todayDate.getFullYear(),
    todayDate.getMonth(),
    todayDate.getDate() - 1,
  );
  const todayKey = toLocalDayKey(todayDate);
  const yesterdayKey = toLocalDayKey(yesterdayDate);

  const groups: HistoryDayGroup[] = [];
  const groupMap = new Map<string, HistoryDayGroup>();

  for (const item of items) {
    const dayKey = toLocalDayKey(new Date(item.timestamp));
    let group = groupMap.get(dayKey);
    if (!group) {
      const label =
        dayKey === todayKey ? labels.today : dayKey === yesterdayKey ? labels.yesterday : dayKey;
      group = { key: dayKey, label, items: [] };
      groupMap.set(dayKey, group);
      groups.push(group);
    }
    group.items.push(item);
  }

  return groups;
}

/**
 * 将时间戳格式化为本地 `HH:mm`（用于历史行右侧等宽时间元信息）。
 */
export function formatHistoryTime(timestampMs: number): string {
  const date = new Date(timestampMs);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * 过滤生词本记录（`#` 作用域）：匹配单词、语境义、义项释义、标签与原句摘录。
 */
export function filterVocabularyItems(
  items: readonly VocabularyRecordDto[],
  keyword: string,
): VocabularyRecordDto[] {
  const q = keyword.trim().toLowerCase();
  if (!q) return [...items];

  return items.filter((item) => {
    if (item.word.toLowerCase().includes(q)) return true;
    if (item.contextSense?.toLowerCase().includes(q)) return true;
    if (item.contextSnippet?.toLowerCase().includes(q)) return true;
    if (item.tags.some((tag) => tag.toLowerCase().includes(q))) return true;
    return item.senses.some((sense) => sense.def.toLowerCase().includes(q));
  });
}

/**
 * 列表上下键循环移动激活下标。
 */
export function moveActiveIndex(current: number, delta: 1 | -1, total: number): number {
  if (total <= 0) return -1;
  if (current < 0 || current >= total) {
    return delta === 1 ? 0 : total - 1;
  }
  return (current + delta + total) % total;
}

/**
 * 列表长度变化时将激活下标安全夹紧在合法范围内。
 */
export function clampActiveIndex(current: number, total: number): number {
  if (total <= 0) return -1;
  if (current < 0) return 0;
  if (current >= total) return total - 1;
  return current;
}
