import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ECDICT_CSV_URL = 'https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv';

const currentDir =
  typeof import.meta.dirname === 'string'
    ? import.meta.dirname
    : path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(currentDir, '..');
const OUTPUT_DB_PATH = path.join(
  ROOT_DIR,
  'packages',
  'main',
  'resources',
  'dict',
  'ecdict-core.db',
);
const CACHE_CSV_PATH = path.join(os.tmpdir(), 'snapword-ecdict.csv');

/**
 * 常用计算机与技术阅读词汇白名单，确保即使词频偏低也会被收录进核心库
 */
const TECH_CORE_WORDS = new Set([
  'thread',
  'threads',
  'mutex',
  'semaphore',
  'deadlock',
  'coroutine',
  'async',
  'await',
  'closure',
  'middleware',
  'payload',
  'webhook',
  'sharding',
  'idempotent',
  'ephemeral',
  'immutable',
  'polymorphism',
  'recursion',
  'serialization',
  'deserialization',
  'debounce',
  'throttle',
  'hydrate',
  'hydration',
  'memoize',
  'transpile',
  'bundler',
  'linter',
  'polyfill',
  'shim',
  'sandbox',
  'syscall',
  'daemon',
  'socket',
  'latency',
  'throughput',
  'backpressure',
  'orchestration',
  'telemetry',
  'observability',
  'deprecation',
  'regression',
  'refactor',
  'monorepo',
  'worktree',
  'rebase',
  'stash',
  'bisect',
  'canary',
  'rollback',
  'indices',
  'matrices',
  'vertices',
  'schemas',
  'caches',
  'proxies',
  'tokens',
  'parsers',
  'lexers',
  'compilers',
  'runtimes',
]);

/**
 * 解析标准 CSV 行（兼容双引号与转义引号 ""）
 */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/**
 * 判断词条是否值得收录进 5~8 万核心词库
 */
function isCoreWord(
  word: string,
  translation: string,
  collins: number,
  oxford: number,
  tag: string,
  bnc: number,
  frq: number,
): boolean {
  if (!word || !translation) return false;
  // 仅收录纯英文单词及连字符复合词（排除含空格短语和特殊符号词条）
  if (!/^[a-zA-Z]+(?:-[a-zA-Z]+)*$/.test(word)) return false;
  if (word.length > 48) return false;

  const lower = word.toLowerCase();
  if (TECH_CORE_WORDS.has(lower)) return true;
  if (oxford === 1 || collins >= 1) return true;
  if (tag.trim().length > 0) return true;
  if (bnc > 0 && bnc <= 40000) return true;
  if (frq > 0 && frq <= 40000) return true;
  return false;
}

/**
 * 解析 ECDICT exchange 字段并提取屈折变化映射到原形
 * 格式示例：
 * - 原形词条：p:took/d:taken/i:taking/3:takes  (p/d/i/3/r/t/s 为派生形态)
 * - 变形词条：0:take/1:p                        (0:<lemma> 指向原形)
 */
function extractExchangePairs(wordNorm: string, exchange: string): Array<[string, string]> {
  if (!exchange) return [];
  const pairs: Array<[string, string]> = [];
  const parts = exchange.split('/');
  for (const part of parts) {
    const colonIdx = part.indexOf(':');
    if (colonIdx <= 0) continue;
    const kind = part.slice(0, colonIdx).trim();
    const target = part
      .slice(colonIdx + 1)
      .trim()
      .toLowerCase();
    if (!target || !/^[a-z]+(?:-[a-z]+)*$/.test(target)) continue;

    if (kind === '0') {
      // 当前词是变形，target 是原形
      if (wordNorm !== target) {
        pairs.push([wordNorm, target]);
      }
    } else if (['p', 'd', 'i', '3', 'r', 't', 's'].includes(kind)) {
      // 当前词是原形，target 是派生变形
      if (target !== wordNorm) {
        pairs.push([target, wordNorm]);
      }
    }
  }
  return pairs;
}

async function ensureCsvDownloaded(): Promise<string> {
  if (fs.existsSync(CACHE_CSV_PATH) && fs.statSync(CACHE_CSV_PATH).size > 10_000_000) {
    console.log(`📦 Using cached ECDICT CSV: ${CACHE_CSV_PATH}`);
    return CACHE_CSV_PATH;
  }

  console.log(`⬇️  Downloading ECDICT CSV from ${ECDICT_CSV_URL} ...`);
  const res = await fetch(ECDICT_CSV_URL);
  if (!res.ok) {
    throw new Error(`Failed to download ECDICT CSV: HTTP ${res.status}`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(CACHE_CSV_PATH, buffer);
  console.log(`✅ Downloaded ${(buffer.length / 1024 / 1024).toFixed(2)} MB to ${CACHE_CSV_PATH}`);
  return CACHE_CSV_PATH;
}

async function main(): Promise<void> {
  const csvPath = await ensureCsvDownloaded();
  const raw = fs.readFileSync(csvPath, 'utf8');
  const lines = raw.split(/\r?\n/);

  console.log(`📖 Parsing ${lines.length - 1} raw ECDICT rows...`);

  const entriesMap = new Map<
    string,
    { word: string; phonetic: string; translation: string; exchange: string; priority: number }
  >();
  const formsMap = new Map<string, string>();

  // 跳过表头: word,phonetic,definition,translation,pos,collins,oxford,tag,bnc,frq,exchange,detail,audio
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;

    const cols = parseCsvLine(line);
    if (cols.length < 11) continue;

    const word = cols[0].trim();
    const phonetic = cols[1].trim();
    const translation = cols[3].replace(/\\n/g, '\n').trim();
    const collins = Number.parseInt(cols[5], 10) || 0;
    const oxford = Number.parseInt(cols[6], 10) || 0;
    const tag = cols[7].trim();
    const bnc = Number.parseInt(cols[8], 10) || 0;
    const frq = Number.parseInt(cols[9], 10) || 0;
    const exchange = cols[10].trim();

    if (!isCoreWord(word, translation, collins, oxford, tag, bnc, frq)) {
      continue;
    }

    const wordNorm = word.toLowerCase();
    // 优先级：小写原形优先于首字母大写专有名词，高频优先
    const isLowerCase = word === wordNorm ? 10 : 0;
    const hasPhonetic = phonetic ? 5 : 0;
    const priority = isLowerCase + hasPhonetic + (oxford ? 4 : 0) + collins;

    const existing = entriesMap.get(wordNorm);
    if (!existing || priority > existing.priority) {
      entriesMap.set(wordNorm, {
        word,
        phonetic,
        translation,
        exchange,
        priority,
      });
    }

    for (const [form, lemma] of extractExchangePairs(wordNorm, exchange)) {
      if (!formsMap.has(form)) {
        formsMap.set(form, lemma);
      }
    }
  }

  // 仅保留指向已收录原形的屈折映射，避免悬空引用
  const validForms: Array<[string, string]> = [];
  for (const [form, lemma] of formsMap.entries()) {
    if (entriesMap.has(lemma)) {
      validForms.push([form, lemma]);
    }
  }

  fs.mkdirSync(path.dirname(OUTPUT_DB_PATH), { recursive: true });
  if (fs.existsSync(OUTPUT_DB_PATH)) {
    fs.unlinkSync(OUTPUT_DB_PATH);
  }

  const db = new DatabaseSync(OUTPUT_DB_PATH);
  try {
    db.exec(`
      PRAGMA page_size = 4096;
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;

      CREATE TABLE entries (
        word_norm TEXT PRIMARY KEY,
        word TEXT NOT NULL,
        phonetic TEXT NOT NULL DEFAULT '',
        translation TEXT NOT NULL,
        exchange TEXT NOT NULL DEFAULT ''
      ) WITHOUT ROWID;

      CREATE TABLE forms (
        form TEXT PRIMARY KEY,
        lemma TEXT NOT NULL
      ) WITHOUT ROWID;
    `);

    const insertEntry = db.prepare(
      'INSERT INTO entries (word_norm, word, phonetic, translation, exchange) VALUES (?, ?, ?, ?, ?)',
    );
    const insertForm = db.prepare('INSERT INTO forms (form, lemma) VALUES (?, ?)');

    db.exec('BEGIN TRANSACTION');
    for (const [wordNorm, entry] of entriesMap.entries()) {
      insertEntry.run(wordNorm, entry.word, entry.phonetic, entry.translation, entry.exchange);
    }
    for (const [form, lemma] of validForms) {
      insertForm.run(form, lemma);
    }
    db.exec('COMMIT');
    db.exec('VACUUM');
  } finally {
    db.close();
  }

  const sizeMb = (fs.statSync(OUTPUT_DB_PATH).size / 1024 / 1024).toFixed(2);
  console.log(
    `🎉 Built ${OUTPUT_DB_PATH}: ${entriesMap.size} entries, ${validForms.length} inflection forms (${sizeMb} MB)`,
  );
}

main().catch((err) => {
  console.error('❌ Failed to build dictionary database:', err);
  process.exit(1);
});
