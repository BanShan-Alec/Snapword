import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCreateOptions, parseRequiredChecks } from '../../src/commands/pr.ts';

describe('parseCreateOptions', () => {
  it('parses base, draft, title, ticket and body file', () => {
    const bodyFile = path.join(os.tmpdir(), `pr-body-${Date.now()}.md`);
    fs.writeFileSync(bodyFile, '## 目标\n\n正文', 'utf-8');
    try {
      const options = parseCreateOptions([
        '--base',
        'spec/demo',
        '--draft',
        '--title',
        '演示 PR',
        '--ticket',
        '42',
        '--body-file',
        bodyFile,
      ]);
      expect(options).toEqual({
        base: 'spec/demo',
        draft: true,
        title: '演示 PR',
        ticket: 42,
        body: '## 目标\n\n正文',
      });
    } finally {
      fs.rmSync(bodyFile, { force: true });
    }
  });

  it('rejects invalid ticket numbers', () => {
    expect(() => parseCreateOptions(['--ticket', 'abc'])).toThrow('无效的 --ticket 参数');
    expect(() => parseCreateOptions(['--ticket', '0'])).toThrow('无效的 --ticket 参数');
  });

  it('rejects a flag without a value', () => {
    expect(() => parseCreateOptions(['--base'])).toThrow('--base 需要提供值');
    expect(() => parseCreateOptions(['--title'])).toThrow('--title 需要提供值');
  });
});

describe('parseRequiredChecks', () => {
  it('splits, trims and deduplicates --required', () => {
    expect(parseRequiredChecks(['--required', 'lint, typecheck,lint'])).toEqual([
      'lint',
      'typecheck',
    ]);
    expect(parseRequiredChecks(['--required=e2e'])).toEqual(['e2e']);
  });

  it('returns undefined when --required is absent', () => {
    expect(parseRequiredChecks([])).toBeUndefined();
  });

  it('rejects an empty --required value', () => {
    expect(() => parseRequiredChecks(['--required', ' , '])).toThrow('--required 不能为空');
  });
});
