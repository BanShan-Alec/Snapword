import { describe, expect, it, vi } from 'vitest';
import { parseLabelArgs } from '../../src/commands/pr.ts';
import {
  formatSizeHint,
  parsePrNumberArg,
  shouldWarnHeadMismatch,
  sizeTier,
} from '../../src/commands/pull.ts';

vi.mock('../../src/utils/process.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/process.ts')>();
  return {
    ...actual,
    fail: vi.fn((msg: string) => {
      throw new Error(`FAIL: ${msg}`);
    }),
  };
});

describe('parsePrNumberArg', () => {
  it('returns undefined when --pr flag is omitted', () => {
    expect(parsePrNumberArg([])).toBeUndefined();
    expect(parsePrNumberArg(['--verbose'])).toBeUndefined();
  });

  it('parses valid --pr <number> and --pr=<number> formats', () => {
    expect(parsePrNumberArg(['--pr', '93'])).toBe(93);
    expect(parsePrNumberArg(['--pr=93'])).toBe(93);
  });

  it('fails cleanly when --pr value is missing or non-positive integer', () => {
    expect(() => parsePrNumberArg(['--pr'])).toThrow(/无效的 --pr 参数/);
    expect(() => parsePrNumberArg(['--pr', '0'])).toThrow(/无效的 --pr 参数/);
    expect(() => parsePrNumberArg(['--pr', 'abc'])).toThrow(/无效的 --pr 参数/);
    expect(() => parsePrNumberArg(['--pr=-1'])).toThrow(/无效的 --pr 参数/);
    expect(() => parsePrNumberArg(['--pr='])).toThrow(/无效的 --pr 参数/);
  });
});

describe('shouldWarnHeadMismatch', () => {
  it('warns when the pulled run was produced for a different head than the PR tip', () => {
    expect(shouldWarnHeadMismatch('aaa111', 'bbb222')).toBe(true);
  });

  it('stays quiet when the run matches the PR tip, or when the run head is unknown', () => {
    expect(shouldWarnHeadMismatch('aaa111', 'aaa111')).toBe(false);
    expect(shouldWarnHeadMismatch(undefined, 'bbb222')).toBe(false);
    expect(shouldWarnHeadMismatch('', 'bbb222')).toBe(false);
  });
});

describe('sizeTier', () => {
  it('treats a change of 15 files or fewer as reviewable in one run', () => {
    expect(sizeTier(1)).toBe('ok');
    expect(sizeTier(15)).toBe('ok');
  });

  it('warns between 16 and 40 files', () => {
    expect(sizeTier(16)).toBe('warn');
    expect(sizeTier(40)).toBe('warn');
  });

  it('skips above 40 files: that is an integration PR, not a review unit', () => {
    expect(sizeTier(41)).toBe('skip');
    expect(sizeTier(103)).toBe('skip');
  });
});

describe('formatSizeHint', () => {
  it('stays quiet for a small change', () => {
    expect(formatSizeHint({ files: 3, lines: 80 })).toBeNull();
  });

  it('warns and suggests splitting between 16 and 40 files', () => {
    const hint = formatSizeHint({ files: 25, lines: 200 });
    expect(hint).toContain('25');
    expect(hint).toContain('拆分');
  });

  it('says outright that an integration-sized PR should not be reviewed by OCR', () => {
    const hint = formatSizeHint({ files: 103, lines: 11261 });
    expect(hint).toContain('103');
    expect(hint).toContain('集成');
  });

  it('ignores the line count: 17 files already failed to finish in one run', () => {
    expect(formatSizeHint({ files: 17, lines: 40 })).not.toBeNull();
  });
});

describe('parseLabelArgs', () => {
  it('collects repeated --label flags', () => {
    expect(parseLabelArgs(['--label', 'a', '--label', 'b'])).toEqual(['a', 'b']);
  });

  it('accepts a comma-separated value and deduplicates', () => {
    expect(parseLabelArgs(['--label=a,b,a'])).toEqual(['a', 'b']);
  });

  it('returns an empty list when no label is given', () => {
    expect(parseLabelArgs([])).toEqual([]);
  });
});
