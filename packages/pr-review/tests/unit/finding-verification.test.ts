import { describe, expect, it } from 'vitest';
import {
  parseDiffRanges,
  verifyFinding,
  verifyFindings,
} from '../../src/core/finding-verification.ts';

describe('parseDiffRanges', () => {
  it('maps added-line ranges per file from a zero-context unified diff', () => {
    const diff = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -10,0 +11,3 @@',
      '+const x = 1;',
      '+const y = 2;',
      '+const z = 3;',
      '@@ -40,2 +43,1 @@',
      '-old',
      '+new',
      'diff --git a/b.ts b/b.ts',
      '--- a/b.ts',
      '+++ b/b.ts',
      '@@ -1 +1,2 @@',
      '+added',
    ].join('\n');

    const ranges = parseDiffRanges(diff);

    expect(ranges.get('a.ts')).toEqual([
      [11, 13],
      [43, 43],
    ]);
    expect(ranges.get('b.ts')).toEqual([[1, 2]]);
  });

  it('ignores deletion-only hunks (zero added lines)', () => {
    const diff = ['+++ b/a.ts', '@@ -5,3 +5,0 @@', '-x', '-y', '-z'].join('\n');

    expect(parseDiffRanges(diff).get('a.ts')).toBeUndefined();
  });
});

describe('verifyFinding', () => {
  const fileContent = [
    'export function f() {',
    '  const value = load();',
    '  return value;',
    '}',
  ].join('\n');

  it('verifies a finding whose quote exists and whose lines are in the diff', () => {
    const check = verifyFinding(
      {
        path: 'a.ts',
        startLine: 2,
        endLine: 3,
        existingCode: 'const value = load();\n  return value;',
      },
      { fileContent, diffRanges: [[2, 3]] },
    );

    expect(check.status).toBe('verified');
    expect(check.reasons).toEqual([]);
  });

  it('refutes a finding whose quote does not exist in the file', () => {
    const check = verifyFinding(
      { path: 'a.ts', startLine: 2, endLine: 2, existingCode: 'const value = await load();' },
      { fileContent, diffRanges: [[2, 3]] },
    );

    expect(check.status).toBe('refuted');
    expect(check.reasons).toContain('quote_not_in_file');
  });

  it('treats a finding without a quote as unverifiable rather than refuted', () => {
    const check = verifyFinding(
      { path: 'a.ts', startLine: 2, endLine: 2 },
      { fileContent, diffRanges: [[2, 3]] },
    );

    expect(check.status).toBe('unverifiable');
    expect(check.reasons).toContain('no_quote');
  });

  it('keeps a faithful quote that sits outside the diff but flags it', () => {
    const check = verifyFinding(
      { path: 'a.ts', startLine: 1, endLine: 1, existingCode: 'export function f() {' },
      { fileContent, diffRanges: [[2, 3]] },
    );

    expect(check.status).toBe('unverifiable');
    expect(check.reasons).toContain('out_of_diff');
  });

  it('ignores indentation differences when matching the quote', () => {
    const check = verifyFinding(
      { path: 'a.ts', startLine: 2, endLine: 2, existingCode: 'const value = load();' },
      { fileContent, diffRanges: [[2, 3]] },
    );

    expect(check.status).toBe('verified');
  });
});

describe('verifyFindings', () => {
  it('reads each file once and returns checks aligned with the input order', () => {
    const reads: string[] = [];
    const checks = verifyFindings(
      [
        { path: 'a.ts', startLine: 1, endLine: 1, existingCode: 'export function f() {' },
        { path: 'b.ts', startLine: 1, endLine: 1, existingCode: 'nope()' },
      ],
      {
        readFileAtCommit: (p) => {
          reads.push(p);
          return p === 'a.ts' ? 'export function f() {}' : 'const x = 1;';
        },
        readDiff: () => ['+++ b/a.ts', '@@ -0,0 +1,1 @@', '+export function f() {}'].join('\n'),
      },
    );

    expect(checks.map((c) => c.status)).toEqual(['verified', 'refuted']);
    expect(reads.filter((p) => p === 'a.ts')).toHaveLength(1);
  });
});
