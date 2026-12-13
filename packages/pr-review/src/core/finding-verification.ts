/**
 * 缺陷校验（机检层）：只回答一个可证伪的问题——**这条评论引用的代码，在评审的那个
 * 提交里真的存在吗？它的行号真的落在本次改动里吗？**
 *
 * 刻意不回答「值不值得修」：那是价值判断，我们自己的数据也没能力裁（spec #103）。
 * 上游 OCR 的 review filter 同样只删「被 diff 证明为错」的评论，宁可留一条错的，
 * 也不删一条对的——这里沿用同一条哲学：证据不足一律放行。
 */

export type FindingCheckStatus = 'verified' | 'refuted' | 'unverifiable';

export interface FindingCheck {
  status: FindingCheckStatus;
  reasons: string[];
}

export interface FindingInput {
  path: string;
  startLine?: number;
  endLine?: number;
  existingCode?: string;
}

export interface VerificationContext {
  fileContent: string | null;
  diffRanges: Array<readonly [number, number]>;
}

/** 行级归一：去掉每行缩进与空行，让引用的缩进差异不影响比对 */
function normalizeCode(code: string): string {
  return code
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

/**
 * 解析 `git diff -U0` 的输出，得到「每个文件本次新增/修改了哪些行」。
 * 只关心 `+` 侧区间：删除块（新增数为 0）对「行号是否在改动内」没有意义。
 */
export function parseDiffRanges(diff: string): Map<string, Array<[number, number]>> {
  const ranges = new Map<string, Array<[number, number]>>();
  let currentFile: string | null = null;

  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6).trim();
      continue;
    }
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && currentFile) {
      const start = Number.parseInt(hunk[1], 10);
      const count = hunk[2] === undefined ? 1 : Number.parseInt(hunk[2], 10);
      if (count > 0) {
        const existing = ranges.get(currentFile) ?? [];
        existing.push([start, start + count - 1]);
        ranges.set(currentFile, existing);
      }
    }
  }

  return ranges;
}

export function overlapsDiff(
  startLine: number,
  endLine: number,
  ranges: Array<readonly [number, number]>,
): boolean {
  return ranges.some(([from, to]) => !(endLine < from || startLine > to));
}

export function verifyFinding(finding: FindingInput, context: VerificationContext): FindingCheck {
  const start = finding.startLine ?? 0;
  const end = finding.endLine ?? start;
  const inDiff = start > 0 && overlapsDiff(start, end, context.diffRanges);

  const quote = normalizeCode(finding.existingCode ?? '');
  if (quote.length === 0) {
    return {
      status: 'unverifiable',
      reasons: inDiff ? ['no_quote'] : ['no_quote', 'out_of_diff'],
    };
  }

  if (context.fileContent === null) {
    return { status: 'unverifiable', reasons: ['file_not_read'] };
  }

  if (!normalizeCode(context.fileContent).includes(quote)) {
    // 引用的代码在提交里不存在 —— 这是唯一能被确定性证伪的情形
    return { status: 'refuted', reasons: ['quote_not_in_file'] };
  }

  if (!inDiff) {
    return { status: 'unverifiable', reasons: ['out_of_diff'] };
  }

  return { status: 'verified', reasons: [] };
}

export interface VerificationIo {
  /** 读取评审目标提交里的文件内容；不存在返回 null */
  readFileAtCommit: (path: string) => string | null;
  /** 评审目标的零上下文 diff（`git diff -U0`） */
  readDiff: () => string;
}

/** 批量校验；每个文件只读一次 */
export function verifyFindings(findings: FindingInput[], io: VerificationIo): FindingCheck[] {
  const ranges = parseDiffRanges(io.readDiff());
  const fileCache = new Map<string, string | null>();

  return findings.map((finding) => {
    let content = fileCache.get(finding.path);
    if (content === undefined) {
      content = io.readFileAtCommit(finding.path);
      fileCache.set(finding.path, content);
    }
    return verifyFinding(finding, {
      fileContent: content,
      diffRanges: ranges.get(finding.path) ?? [],
    });
  });
}
