import { ErrorCode } from '@app/shared/constants/error-codes';
import {
  DEFAULT_PERSONA_ID,
  DEFAULT_PERSONA_NAME,
  DEFAULT_PERSONA_PROMPT,
} from '@app/shared/constants/preferences';
import type { HistoryMode, TranslationHistoryItem } from '@app/shared/schemas/history';
import type { PersonaDto } from '@app/shared/schemas/personas';
import { isWordCandidate, type WordTranslationResult } from '@app/shared/schemas/translate';

/**
 * 主窗口翻译工作台纯逻辑模块（零 React / AntD / Lingui 依赖，便于单测）。
 */

export type TranslationMode = 'auto' | 'word' | 'sentence';

export const MAX_TRANSLATION_LENGTH = 20000;
export const LONG_TEXT_SEGMENT_THRESHOLD = 1600;
export const LONG_TEXT_SEGMENT_SIZE = 1600;
export const RECENT_HISTORY_LIMIT = 8;

/** 侧栏「最近翻译」速览上限（DESIGN.md §4.1「最近 6–8 条」中的收敛值，原型 `slice(0, 7)`） */
export const RECENT_SIDEBAR_LIMIT = 7;

export interface LongTextEstimate {
  charCount: number;
  isLongText: boolean;
  exceedsMaxLength: boolean;
  chunkCount: number;
  estimatedTokens: number;
}

export interface CodeTextSegment {
  kind: 'text' | 'code';
  value: string;
}

export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

export interface IndexedWordSense {
  pos: string;
  def: string;
  example?: string;
  originalIndex: number;
  displayNumber: number;
  isMatched: boolean;
}

export type TranslationErrorKind =
  | 'unconfigured'
  | 'auth'
  | 'rate_limited'
  | 'timeout'
  | 'network'
  | 'invalid_json'
  | 'delimiter_conflict'
  | 'empty'
  | 'aborted'
  | 'upstream'
  | 'unknown';

export interface TranslationErrorInfo {
  kind: TranslationErrorKind;
  rawError: string;
  code?: string;
  canOpenSettings: boolean;
  canRetry: boolean;
}

export interface RelativeAgeDescriptor {
  unit: 'just_now' | 'minutes' | 'hours' | 'days';
  count: number;
}

export interface ResolvedWorkbenchPersona {
  active: PersonaDto;
  globalDefault: PersonaDto;
  isLocalOverride: boolean;
}

const FALLBACK_SYSTEM_PERSONA: PersonaDto = Object.freeze({
  id: DEFAULT_PERSONA_ID,
  name: DEFAULT_PERSONA_NAME,
  prompt: DEFAULT_PERSONA_PROMPT,
  isSystem: true,
  isDefault: true,
  sortOrder: 0,
  createdAt: '',
  updatedAt: '',
  rev: 0,
  deletedAt: null,
  originDevice: '',
});

/**
 * 与主进程 PUA 占位符保护引擎（translation.service.ts）保持同源规则：
 * 识别行内反引号代码、URL、文件路径、CLI 参数、版本号、驼峰/蛇形/连字符技术标识符。
 */
const CODE_TOKEN_REGEX =
  /(`[^`\r\n]+`|https?:\/\/[^\s<>"'{}|\\^`]+|(?:[a-zA-Z]:[\\/]|(?:\.{1,2}[\\/])|[\\/])?[\w.-]+[\\/][\w./\\-]+(?:\.\w+)|--[a-zA-Z0-9_-]+|v\d+(?:\.\d+)+(?:-[a-zA-Z0-9.]+)?|\^\d+(?:\.\d+)+|\b[a-z]+[A-Z][a-zA-Z0-9]*\b|\b[A-Z][a-z]+[A-Z][a-zA-Z0-9]*\b|\b[A-Z]{2,}(?:_[A-Z0-9]+)+\b|\b[a-z]+(?:_[a-z0-9]+)+\b|\b[a-zA-Z][a-zA-Z0-9]*(?:-[a-zA-Z0-9]+)+\b)/g;

/** 根据用户选择与输入文本推导实际执行模式 */
export function resolveEffectiveMode(mode: TranslationMode, text: string): 'word' | 'sentence' {
  if (mode === 'word' || mode === 'sentence') {
    return mode;
  }
  return isWordCandidate(text.trim()) ? 'word' : 'sentence';
}

/**
 * 解析工作台局部翻译角色：
 * - 初始（localPersonaId === null）跟随全局默认角色
 * - 切换后仅覆盖本次工作台局部状态，不改动全局默认角色
 * - 若局部选中的角色已被删除，安全回落到全局默认角色
 */
export function resolveWorkbenchPersona(
  personas: readonly PersonaDto[],
  localPersonaId: string | null,
): ResolvedWorkbenchPersona {
  const activeList = personas.filter((item) => !item.deletedAt);
  const globalDefault =
    activeList.find((item) => item.isDefault) ??
    activeList.find((item) => item.id === DEFAULT_PERSONA_ID) ??
    activeList[0] ??
    FALLBACK_SYSTEM_PERSONA;

  if (!localPersonaId) {
    return {
      active: globalDefault,
      globalDefault,
      isLocalOverride: false,
    };
  }

  const matched = activeList.find((item) => item.id === localPersonaId);
  if (!matched) {
    return {
      active: globalDefault,
      globalDefault,
      isLocalOverride: false,
    };
  }

  return {
    active: matched,
    globalDefault,
    isLocalOverride: matched.id !== globalDefault.id,
  };
}

/** 估算文本的 Token 消耗（与主进程 translation.service.ts 保持一致） */
export function estimateTokens(text: string): number {
  let cjkCount = 0;
  let asciiCount = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) {
      cjkCount++;
    } else {
      asciiCount++;
    }
  }
  return Math.ceil(asciiCount / 4) + Math.ceil((cjkCount * 1.5) / 4);
}

/** 句子模式长文分段与消耗前置预估 */
export function estimateLongTextSegmentation(text: string): LongTextEstimate {
  const trimmed = text.trim();
  const charCount = trimmed.length;
  const exceedsMaxLength = charCount > MAX_TRANSLATION_LENGTH;
  const isLongText = charCount > LONG_TEXT_SEGMENT_THRESHOLD;
  const chunkCount = charCount === 0 ? 0 : Math.ceil(charCount / LONG_TEXT_SEGMENT_SIZE);
  const estimatedTokens = charCount === 0 ? 0 : estimateTokens(trimmed);

  return {
    charCount,
    isLongText,
    exceedsMaxLength,
    chunkCount,
    estimatedTokens,
  };
}

/** 将译文拆分为普通文本与受保护的代码胶囊片段 */
export function tokenizeCodeProtectedText(text: string): CodeTextSegment[] {
  if (!text) return [];
  const segments: CodeTextSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(CODE_TOKEN_REGEX)) {
    const rawToken = match[0];
    const start = match.index ?? 0;
    if (start > lastIndex) {
      segments.push({ kind: 'text', value: text.slice(lastIndex, start) });
    }
    const displayToken =
      rawToken.startsWith('`') && rawToken.endsWith('`') && rawToken.length >= 2
        ? rawToken.slice(1, -1)
        : rawToken;
    segments.push({ kind: 'code', value: displayToken });
    lastIndex = start + rawToken.length;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'text', value: text.slice(lastIndex) });
  }

  return segments;
}

/** 从已切分好的片段里提取受占位符保护的代码标识符（按首次出现顺序去重） */
export function collectProtectedTokens(segments: readonly CodeTextSegment[]): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const segment of segments) {
    if (segment.kind === 'code' && !seen.has(segment.value)) {
      seen.add(segment.value);
      tokens.push(segment.value);
    }
  }
  return tokens;
}

/** 提取本次译文里受占位符保护、原样保留的代码标识符（按首次出现顺序去重） */
export function extractProtectedTokens(text: string): string[] {
  return collectProtectedTokens(tokenizeCodeProtectedText(text));
}

/** 在只读捕获原句中按词边界/子串高亮命中单词（大小写不敏感） */
export function splitHighlightedSnippet(snippet: string, word: string): HighlightSegment[] {
  const cleanSnippet = snippet.trim();
  const cleanWord = word.trim();
  if (!cleanSnippet) return [];
  if (!cleanWord) return [{ text: cleanSnippet, highlighted: false }];

  const escaped = cleanWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = cleanSnippet.split(regex).filter((part) => part.length > 0);
  const lowerWord = cleanWord.toLowerCase();

  return parts.map((part) => ({
    text: part,
    highlighted: part.toLowerCase() === lowerWord,
  }));
}

/** 仅当结果来源为划词取词（card）且存在非空捕获原句时展示只读原句摘录 */
export function shouldShowCapturedContext(
  source: 'card' | 'home' | null,
  snippet: string | null | undefined,
): boolean {
  return source === 'card' && Boolean(snippet?.trim());
}

/** 构建带命中标记的编号义项列表（命中项前置并保留清晰编号） */
export function buildOrderedSenses(data: WordTranslationResult): IndexedWordSense[] {
  const matchedIdx =
    typeof data.matched_index === 'number' &&
    data.matched_index >= 0 &&
    data.matched_index < data.senses.length
      ? data.matched_index
      : null;

  const indexed = data.senses.map((sense, originalIndex) => ({
    ...sense,
    originalIndex,
    isMatched: matchedIdx === originalIndex,
  }));

  if (matchedIdx !== null && matchedIdx > 0) {
    const [matched] = indexed.splice(matchedIdx, 1);
    indexed.unshift(matched);
  }

  return indexed.map((item, idx) => ({
    ...item,
    displayNumber: idx + 1,
  }));
}

/**
 * 组装「复制完整释义」的纯文本：
 * 首行固定为词头，其后依次为语境义、词性与释义、缩进例句、只读捕获原句。
 * 空字段整行省略，避免复制结果里出现空行或 `null` 字面量。
 *
 * 骨架与生词本 `formatVocabularyCopyText` 同构（词头 → 语境义：… → `pos def` → 「原句」），
 * 本入口额外输出缩进的单行英文例句（`WordTranslationResult.senses[].example`）。
 */
export function formatWordResultCopyText(result: WordTranslationResult): string {
  const lines: string[] = [result.word.trim()];

  const contextSense = result.context_sense?.trim();
  if (contextSense) {
    lines.push(`语境义：${contextSense}`);
  }

  for (const sense of result.senses) {
    lines.push(`${sense.pos} ${sense.def}`.trim());
    const example = sense.example?.trim();
    if (example) {
      lines.push(`  ${example}`);
    }
  }

  const contextSnippet = result.context_snippet?.trim();
  if (contextSnippet) {
    lines.push(`「${contextSnippet}」`);
  }

  return lines.join('\n');
}

/** 将主进程错误码或报错文本映射为结构化三段式排错分类 */
export function classifyTranslationError(rawError: string, code?: string): TranslationErrorInfo {
  const normalized = rawError.trim();

  if (
    normalized.includes('还没有配置翻译接口') ||
    normalized.includes('未配置') ||
    normalized.includes('API Key')
  ) {
    return {
      kind: 'unconfigured',
      rawError: normalized,
      code,
      canOpenSettings: true,
      canRetry: true,
    };
  }

  switch (code) {
    case ErrorCode.TRANSLATION_AUTH_FAILED:
      return {
        kind: 'auth',
        rawError: normalized,
        code,
        canOpenSettings: true,
        canRetry: true,
      };
    case ErrorCode.TRANSLATION_RATE_LIMITED:
      return {
        kind: 'rate_limited',
        rawError: normalized,
        code,
        canOpenSettings: true,
        canRetry: true,
      };
    case ErrorCode.TRANSLATION_TIMEOUT:
      return {
        kind: 'timeout',
        rawError: normalized,
        code,
        canOpenSettings: true,
        canRetry: true,
      };
    case ErrorCode.TRANSLATION_NETWORK_ERROR:
      return {
        kind: 'network',
        rawError: normalized,
        code,
        canOpenSettings: true,
        canRetry: true,
      };
    case ErrorCode.TRANSLATION_INVALID_JSON:
      return {
        kind: 'invalid_json',
        rawError: normalized,
        code,
        canOpenSettings: false,
        canRetry: true,
      };
    case ErrorCode.TRANSLATION_DELIMITER_CONFLICT:
      return {
        kind: 'delimiter_conflict',
        rawError: normalized,
        code,
        canOpenSettings: false,
        canRetry: false,
      };
    case ErrorCode.TRANSLATION_EMPTY:
      return {
        kind: 'empty',
        rawError: normalized,
        code,
        canOpenSettings: false,
        canRetry: true,
      };
    case ErrorCode.TRANSLATION_ABORTED:
      return {
        kind: 'aborted',
        rawError: normalized,
        code,
        canOpenSettings: false,
        canRetry: true,
      };
    case ErrorCode.TRANSLATION_UPSTREAM_ERROR:
      return {
        kind: 'upstream',
        rawError: normalized,
        code,
        canOpenSettings: true,
        canRetry: true,
      };
    default:
      break;
  }

  // 无错误码时基于已知主进程文案兜底识别
  if (/认证失败|401|403|Key/i.test(normalized)) {
    return {
      kind: 'auth',
      rawError: normalized,
      code,
      canOpenSettings: true,
      canRetry: true,
    };
  }
  if (/限流|额度|429/i.test(normalized)) {
    return {
      kind: 'rate_limited',
      rawError: normalized,
      code,
      canOpenSettings: true,
      canRetry: true,
    };
  }
  if (/超时|timeout/i.test(normalized)) {
    return {
      kind: 'timeout',
      rawError: normalized,
      code,
      canOpenSettings: true,
      canRetry: true,
    };
  }
  if (/无法连接|网络|Base URL|ENOTFOUND|ECONNREFUSED/i.test(normalized)) {
    return {
      kind: 'network',
      rawError: normalized,
      code,
      canOpenSettings: true,
      canRetry: true,
    };
  }
  if (/中止|取消|abort/i.test(normalized)) {
    return {
      kind: 'aborted',
      rawError: normalized,
      code,
      canOpenSettings: false,
      canRetry: true,
    };
  }

  return {
    kind: 'unknown',
    rawError: normalized,
    code,
    canOpenSettings: true,
    canRetry: true,
  };
}

/** 提取侧栏最近翻译速览的精简摘要 */
export function extractRecentPreview(item: TranslationHistoryItem): string {
  if (item.mode === 'sentence' && item.result.mode === 'sentence') {
    return item.result.data.text.trim();
  }
  if (item.mode === 'word' && item.result.mode === 'word') {
    const contextSense = item.result.data.context_sense?.trim();
    if (contextSense) return contextSense;
    return item.result.data.senses[0]?.def?.trim() ?? '';
  }
  return '';
}

export type RecentModeTone = 'word' | 'neutral';

/** 侧栏速览行首微徽标的语义色：词条走暖棕强调，句子走中性色 */
export function resolveRecentModeTone(mode: HistoryMode): RecentModeTone {
  return mode === 'word' ? 'word' : 'neutral';
}

/** 速览只展示最近 N 条，且返回新数组（不原地裁剪入参） */
export function pickRecentItems<T>(items: readonly T[]): T[] {
  return items.slice(0, RECENT_SIDEBAR_LIMIT);
}

/** 将时间戳转为相对时间描述（由视图层本地化） */
export function formatRelativeAge(
  timestamp: number,
  now: number = Date.now(),
): RelativeAgeDescriptor {
  const diffMs = Math.max(0, now - timestamp);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return { unit: 'just_now', count: 0 };
  if (minutes < 60) return { unit: 'minutes', count: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { unit: 'hours', count: hours };
  const days = Math.floor(hours / 24);
  return { unit: 'days', count: days };
}
