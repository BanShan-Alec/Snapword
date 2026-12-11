import { describe, expect, it, vi } from 'vitest';
import {
  formatSizeHint,
  parsePrNumberArg,
  shouldWarnHeadMismatch,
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

describe('formatSizeHint', () => {
  it('stays quiet for a small change', () => {
    expect(formatSizeHint({ files: 3, lines: 80 })).toBeNull();
  });

  it('suggests splitting once the change exceeds reviewer-friendly size', () => {
    expect(formatSizeHint({ files: 103, lines: 11261 })).toContain('拆分');
  });

  it('treats many files as large even when the line count is small', () => {
    expect(formatSizeHint({ files: 25, lines: 200 })).toContain('拆分');
  });
});
