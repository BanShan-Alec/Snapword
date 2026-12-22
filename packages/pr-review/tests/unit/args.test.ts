import { describe, expect, it } from 'vitest';
import { parseArgs } from '../../src/utils/args.ts';

describe('parseArgs', () => {
  it('parses boolean flags and value flags in both space and equals forms', () => {
    const parsed = parseArgs(['--spec-branch', 'spec/demo', '--json'], {
      booleanFlags: ['--json'],
      valueFlags: ['--spec-branch'],
    });
    expect(parsed).toEqual({
      help: false,
      flags: { '--json': true },
      values: { '--spec-branch': 'spec/demo' },
    });

    const parsedEq = parseArgs(['--spec-branch=spec/demo'], {
      booleanFlags: ['--json'],
      valueFlags: ['--spec-branch'],
    });
    expect(parsedEq).toEqual({
      help: false,
      flags: { '--json': false },
      values: { '--spec-branch': 'spec/demo' },
    });
  });

  it('returns help=true for --help or -h without requiring other options', () => {
    expect(parseArgs(['--help'], { booleanFlags: ['--yes'], valueFlags: ['--required'] })).toEqual({
      help: true,
      flags: { '--yes': false },
      values: {},
    });
    expect(parseArgs(['-h'], { booleanFlags: ['--json'], valueFlags: ['--spec-branch'] })).toEqual({
      help: true,
      flags: { '--json': false },
      values: {},
    });
    expect(
      parseArgs(['--spec-branch', 'spec/demo', '--help'], {
        booleanFlags: ['--json'],
        valueFlags: ['--spec-branch'],
      }).help,
    ).toBe(true);
  });

  it('rejects unknown long and short flags', () => {
    expect(() =>
      parseArgs(['--specBranch', 'spec/demo'], {
        booleanFlags: ['--json'],
        valueFlags: ['--spec-branch'],
      }),
    ).toThrow('未知参数: --specBranch');

    expect(() =>
      parseArgs(['--unknown=1'], {
        booleanFlags: ['--yes'],
        valueFlags: ['--required'],
      }),
    ).toThrow('未知参数: --unknown');

    expect(() =>
      parseArgs(['-x'], {
        booleanFlags: ['--yes'],
        valueFlags: ['--required'],
      }),
    ).toThrow('未知参数: -x');
  });

  it('rejects unexpected positional arguments', () => {
    expect(() =>
      parseArgs(['extra'], {
        booleanFlags: ['--yes'],
        valueFlags: ['--required'],
      }),
    ).toThrow('不支持的位置参数: extra');
  });

  it('rejects missing or empty values for value flags', () => {
    expect(() =>
      parseArgs(['--required'], {
        booleanFlags: ['--yes'],
        valueFlags: ['--required'],
      }),
    ).toThrow('--required 需要提供值');

    expect(() =>
      parseArgs(['--required', '--yes'], {
        booleanFlags: ['--yes'],
        valueFlags: ['--required'],
      }),
    ).toThrow('--required 需要提供值');

    expect(() =>
      parseArgs(['--required='], {
        booleanFlags: ['--yes'],
        valueFlags: ['--required'],
      }),
    ).toThrow('--required 不能为空');

    expect(() =>
      parseArgs(['--required', '   '], {
        booleanFlags: ['--yes'],
        valueFlags: ['--required'],
      }),
    ).toThrow('--required 不能为空');
  });

  it('does not confuse a value equal to --yes with the boolean --yes flag', () => {
    const parsed = parseArgs(['--required=--yes'], {
      booleanFlags: ['--yes'],
      valueFlags: ['--required'],
    });
    expect(parsed.flags['--yes']).toBe(false);
    expect(parsed.values['--required']).toBe('--yes');
  });

  it('rejects duplicate assignments for boolean and value flags', () => {
    expect(() =>
      parseArgs(['--yes', '--yes'], {
        booleanFlags: ['--yes'],
        valueFlags: ['--required'],
      }),
    ).toThrow('重复参数: --yes');

    expect(() =>
      parseArgs(['--required', 'lint', '--required=test'], {
        booleanFlags: ['--yes'],
        valueFlags: ['--required'],
      }),
    ).toThrow('重复参数: --required');
  });

  it('rejects passing a value to a boolean flag using equals syntax', () => {
    expect(() =>
      parseArgs(['--yes=true'], {
        booleanFlags: ['--yes'],
        valueFlags: ['--required'],
      }),
    ).toThrow('参数 --yes 不接受值');
  });

  it('keeps verify-run --artifact and --run compatibility including equals form', () => {
    const parsed = parseArgs(['--artifact', '/tmp/ocr-result.json', '--run', '123456'], {
      valueFlags: ['--artifact', '--run'],
    });
    expect(parsed).toEqual({
      help: false,
      flags: {},
      values: {
        '--artifact': '/tmp/ocr-result.json',
        '--run': '123456',
      },
    });
  });

  it('rejects --help=<value> and -h=<value>', () => {
    expect(() => parseArgs(['--help=1'], {})).toThrow('参数 --help 不接受值');
    expect(() => parseArgs(['-h=1'], {})).toThrow('参数 -h 不接受值');
  });
});
