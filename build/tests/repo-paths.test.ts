import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../lib/repo-paths';

describe('REPO_ROOT', () => {
  it('锚定仓库物理根目录（含 package.json 与 pnpm-workspace.yaml）', () => {
    expect(REPO_ROOT).toBe(path.resolve(import.meta.dirname, '../..'));
    expect(fs.existsSync(path.join(REPO_ROOT, 'package.json'))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, 'pnpm-workspace.yaml'))).toBe(true);
  });
});
