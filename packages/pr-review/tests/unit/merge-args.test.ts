import { describe, expect, it } from 'vitest';
import { parseMergeArgs, parseRequiredChecks } from '../../src/commands/merge.ts';

describe('parseRequiredChecks', () => {
  it('splits, trims and deduplicates --required', () => {
    expect(parseRequiredChecks('lint, typecheck,lint')).toEqual(['lint', 'typecheck']);
    expect(parseRequiredChecks('e2e')).toEqual(['e2e']);
  });

  it('returns undefined when --required is absent', () => {
    expect(parseRequiredChecks(undefined)).toBeUndefined();
  });

  it('rejects an empty --required value', () => {
    expect(() => parseRequiredChecks(' , ')).toThrow('--required 不能为空');
  });
});

describe('parseMergeArgs', () => {
  it('parses --yes and --required strictly', () => {
    expect(parseMergeArgs(['--yes', '--required', 'lint,typecheck'])).toEqual({
      help: false,
      yes: true,
      requiredChecks: ['lint', 'typecheck'],
    });
    expect(parseMergeArgs(['--required=e2e'])).toEqual({
      help: false,
      yes: false,
      requiredChecks: ['e2e'],
    });
  });

  it('returns help=true for --help and -h', () => {
    expect(parseMergeArgs(['--help'])).toEqual({ help: true, yes: false });
    expect(parseMergeArgs(['-h'])).toEqual({ help: true, yes: false });
  });

  it('rejects unknown flags, positional args, duplicates and missing values', () => {
    expect(() => parseMergeArgs(['--unknown'])).toThrow('未知参数: --unknown');
    expect(() => parseMergeArgs(['main'])).toThrow('不支持的位置参数: main');
    expect(() => parseMergeArgs(['--yes', '--yes'])).toThrow('重复参数: --yes');
    expect(() => parseMergeArgs(['--required', '--yes'])).toThrow('--required 需要提供值');
  });

  it('does not treat --required=--yes as enabling the --yes flag', () => {
    expect(parseMergeArgs(['--required=--yes'])).toEqual({
      help: false,
      yes: false,
      requiredChecks: ['--yes'],
    });
  });
});
