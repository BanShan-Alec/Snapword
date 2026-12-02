import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { DictEntry, DictSense } from '@app/shared/schemas/translate';

interface RawDictRow {
  word: string;
  phonetic: string;
  translation: string;
  exchange: string;
}

interface RawFormRow {
  lemma: string;
}

export interface DictServiceOptions {
  dbPath?: string;
}

const MAX_SENSES = 8;

const POS_NORMALIZE_MAP: Record<string, string> = {
  'a.': 'adj.',
  'ad.': 'adv.',
  'pl.': 'n.',
};

/**
 * 推导内置本地词典数据库物理路径：
 * 1. 打包态优先读取 process.resourcesPath/dict/ecdict-core.db
 * 2. 开发态 / 测试态基于当前模块物理目录向上推导仓库根 resources/dict/ecdict-core.db
 */
function resolveDefaultDictDbPath(): string {
  if (process.resourcesPath) {
    const packagedPath = path.join(process.resourcesPath, 'dict', 'ecdict-core.db');
    if (fs.existsSync(packagedPath)) {
      return packagedPath;
    }
  }

  const currentDir =
    typeof import.meta.dirname === 'string'
      ? import.meta.dirname
      : path.dirname(fileURLToPath(import.meta.url));

  // 兼容源码 (packages/main/src/services) 与打包产物 (packages/main/dist) 两种层级
  const candidates = [
    path.resolve(currentDir, '../../../../resources/dict/ecdict-core.db'),
    path.resolve(currentDir, '../../../resources/dict/ecdict-core.db'),
    path.resolve(currentDir, '../../resources/dict/ecdict-core.db'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return candidates[0];
}

/**
 * 解析 ECDICT 多行中文释义字符串为结构化 DictSense 列表
 */
function parseEcditSenses(translation: string): DictSense[] {
  const senses: DictSense[] = [];
  const lines = translation
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    // 匹配标准词性前缀，如 "n. 线, 丝"、"vt. 穿线于"、"a. 短暂的"
    const posMatch = line.match(/^([a-zA-Z]+\.(?:\/[a-zA-Z]+\.)?)\s+(.+)$/);
    if (posMatch) {
      const rawPos = posMatch[1].toLowerCase();
      const pos = POS_NORMALIZE_MAP[rawPos] ?? rawPos;
      const def = posMatch[2].trim();
      if (def) {
        senses.push({ pos, def });
      }
      continue;
    }

    // 匹配学科领域标签，如 "[计] 线索, 线程"、"[医] 暂时的"
    const tagMatch = line.match(/^(\[[^\]]+\])\s*(.+)$/);
    if (tagMatch) {
      const pos = tagMatch[1].trim();
      const def = tagMatch[2].trim();
      if (def) {
        senses.push({ pos, def });
      }
      continue;
    }

    // 无前缀释义行兜底归为通用词性
    senses.push({ pos: '释义', def: line });
  }

  return senses.slice(0, MAX_SENSES);
}

/**
 * 从 ECDICT exchange 字段中提取原形词（格式如 "0:take/1:p"）
 */
function extractLemmaFromExchange(exchange: string): string | null {
  if (!exchange) return null;
  for (const part of exchange.split('/')) {
    if (part.startsWith('0:')) {
      const lemma = part.slice(2).trim().toLowerCase();
      if (lemma) return lemma;
    }
  }
  return null;
}

/**
 * 判断词条释义是否仅为纯屈折指向（如 "pl. 索引..." 或 "...的过去式"）
 */
function isPureInflectionEntry(translation: string): boolean {
  const trimmed = translation.trim();
  if (/^pl\.\s/i.test(trimmed) && !trimmed.includes('\n')) {
    return true;
  }
  return /(?:的过去式|的过去分词|的现在分词|的复数|的第三人称单数|的比较级|的最高级)/.test(trimmed);
}

/**
 * 英文常见屈折词缀回退候选生成器（用于补充 forms 索引未覆盖的规则变形）
 */
function generateInflectionCandidates(norm: string): string[] {
  const candidates: string[] = [];
  if (norm.length <= 3) return candidates;

  if (norm.endsWith('ies') && norm.length > 4) {
    candidates.push(`${norm.slice(0, -3)}y`);
  }
  if (norm.endsWith('es') && norm.length > 4) {
    candidates.push(norm.slice(0, -2));
    candidates.push(norm.slice(0, -1));
  } else if (norm.endsWith('s') && !norm.endsWith('ss')) {
    candidates.push(norm.slice(0, -1));
  }

  if (norm.endsWith('ied') && norm.length > 4) {
    candidates.push(`${norm.slice(0, -3)}y`);
  } else if (norm.endsWith('ed') && norm.length > 4) {
    const stem = norm.slice(0, -2);
    candidates.push(stem);
    candidates.push(`${stem}e`);
    if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      candidates.push(stem.slice(0, -1));
    }
  }

  if (norm.endsWith('ing') && norm.length > 5) {
    const stem = norm.slice(0, -3);
    candidates.push(stem);
    candidates.push(`${stem}e`);
    if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      candidates.push(stem.slice(0, -1));
    }
  }

  return candidates;
}

/**
 * 合并原形词义项（去重并限制总条目数）
 */
function mergeSenses(primary: DictSense[], secondary: DictSense[]): DictSense[] {
  const merged = [...primary];
  const seen = new Set(primary.map((s) => `${s.pos}:${s.def}`));
  for (const item of secondary) {
    const key = `${item.pos}:${item.def}`;
    if (!seen.has(key) && merged.length < MAX_SENSES) {
      merged.push(item);
      seen.add(key);
    }
  }
  return merged;
}

/**
 * 本地离线词典查询服务（基于 Node.js 原生 node:sqlite 只读连接）
 * 毫秒级响应（< 0.5ms），支持大小写不敏感查询与英文词形还原。
 */
export class DictService {
  private readonly dbPath: string;
  private db: DatabaseSync | null = null;
  private stmtGetEntry: StatementSync | null = null;
  private stmtGetForm: StatementSync | null = null;
  private openAttempted = false;

  constructor(options: DictServiceOptions = {}) {
    this.dbPath = options.dbPath ?? resolveDefaultDictDbPath();
  }

  private ensureOpen(): boolean {
    if (this.db) return true;
    if (this.openAttempted) return false;
    this.openAttempted = true;

    if (!fs.existsSync(this.dbPath)) {
      return false;
    }

    try {
      this.db = new DatabaseSync(this.dbPath, { readOnly: true });
      this.stmtGetEntry = this.db.prepare(
        'SELECT word, phonetic, translation, exchange FROM entries WHERE word_norm = ?',
      );
      this.stmtGetForm = this.db.prepare('SELECT lemma FROM forms WHERE form = ?');
      return true;
    } catch {
      this.db = null;
      this.stmtGetEntry = null;
      this.stmtGetForm = null;
      return false;
    }
  }

  isAvailable(): boolean {
    return this.ensureOpen();
  }

  private queryEntry(wordNorm: string): RawDictRow | undefined {
    if (!this.stmtGetEntry) return undefined;
    return this.stmtGetEntry.get(wordNorm) as RawDictRow | undefined;
  }

  private queryFormLemma(wordNorm: string): string | undefined {
    if (!this.stmtGetForm) return undefined;
    const row = this.stmtGetForm.get(wordNorm) as RawFormRow | undefined;
    return row?.lemma;
  }

  lookup(rawWord: string): DictEntry | null {
    const trimmed = rawWord.trim();
    if (!trimmed) return null;
    if (!this.ensureOpen()) return null;

    const norm = trimmed.toLowerCase();
    const directRow = this.queryEntry(norm);

    if (directRow) {
      const directSenses = parseEcditSenses(directRow.translation);
      const lemmaNorm = extractLemmaFromExchange(directRow.exchange) ?? this.queryFormLemma(norm);

      if (lemmaNorm && lemmaNorm !== norm) {
        const lemmaRow = this.queryEntry(lemmaNorm);
        if (lemmaRow) {
          const lemmaSenses = parseEcditSenses(lemmaRow.translation);
          if (lemmaSenses.length > 0) {
            // 若当前词条仅为屈折指向（如 indices -> index），直接以原形词完整释义为主
            if (isPureInflectionEntry(directRow.translation)) {
              return {
                word: lemmaRow.word,
                phoneticUs: lemmaRow.phonetic || directRow.phonetic,
                senses: lemmaSenses,
                lemma: lemmaRow.word,
              };
            }
            // 若当前词条自身也有独立常用义项（如 running -> run），合并原形义项并标注 lemma
            return {
              word: directRow.word,
              phoneticUs: directRow.phonetic || lemmaRow.phonetic,
              senses: mergeSenses(directSenses, lemmaSenses),
              lemma: lemmaRow.word,
            };
          }
        }
      }

      if (directSenses.length === 0) return null;
      return {
        word: directRow.word,
        phoneticUs: directRow.phonetic,
        senses: directSenses,
      };
    }

    // 未直接命中：优先通过 forms 屈折索引表还原原形（如 took -> take）
    const indexedLemma = this.queryFormLemma(norm);
    if (indexedLemma) {
      const lemmaRow = this.queryEntry(indexedLemma);
      if (lemmaRow) {
        const senses = parseEcditSenses(lemmaRow.translation);
        if (senses.length > 0) {
          return {
            word: lemmaRow.word,
            phoneticUs: lemmaRow.phonetic,
            senses,
            lemma: lemmaRow.word,
          };
        }
      }
    }

    // 规则词缀回退查询
    for (const candidate of generateInflectionCandidates(norm)) {
      const lemmaRow = this.queryEntry(candidate);
      if (lemmaRow) {
        const senses = parseEcditSenses(lemmaRow.translation);
        if (senses.length > 0) {
          return {
            word: lemmaRow.word,
            phoneticUs: lemmaRow.phonetic,
            senses,
            lemma: lemmaRow.word,
          };
        }
      }
    }

    return null;
  }

  close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // 退出阶段静默关闭
      }
      this.db = null;
      this.stmtGetEntry = null;
      this.stmtGetForm = null;
      this.openAttempted = false;
    }
  }
}

export const dictService = new DictService();
