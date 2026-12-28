import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  evaluateRun,
  formatStepSummary,
  parseVerifyRunArgs,
  runVerifyRun,
  saveRunMetrics,
} from '../../src/commands/verify-run.ts';
import * as ocrModule from '../../src/core/ocr.ts';
import * as processUtils from '../../src/utils/process.ts';

function artifact(terminalState: string, overrides: Record<string, unknown> = {}) {
  return {
    status: terminalState === 'complete' ? 'complete' : 'partial',
    manifest: {
      terminal_state: terminalState,
      input: { base_ref: 'main', merge_base: 'aaa', resolved_head: 'bbb' },
      coverage: {
        selected: [{}, {}, {}],
        completed: terminalState === 'complete' ? [{}, {}, {}] : [{}],
        reused: [],
        failed: terminalState === 'complete' ? [] : [{}, {}],
      },
    },
    summary: { total_tokens: 100, input_tokens: 80, output_tokens: 20, cache_read_tokens: 40 },
    comments: [],
    ...overrides,
  };
}

describe('evaluateRun', () => {
  it('returns exit code 0 for a complete run', () => {
    const { metrics, exitCode } = evaluateRun(artifact('complete'), { runId: '1' });

    expect(metrics.verdict).toBe('complete');
    expect(exitCode).toBe(0);
  });

  it('returns a non-zero exit code when the run did not finish, so CI cannot go green', () => {
    const { metrics, exitCode } = evaluateRun(artifact('partial'), { runId: '2' });

    expect(metrics.verdict).toBe('unknown');
    expect(exitCode).toBe(1);
  });
});

describe('saveRunMetrics', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-metrics-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('writes one file per run so rounds can be compared over time', () => {
    const { metrics } = evaluateRun(artifact('partial'), { runId: '48547737069' });
    const file = saveRunMetrics(dir, metrics);

    expect(path.basename(file)).toBe('run-48547737069.json');
    const reloaded = JSON.parse(fs.readFileSync(file, 'utf-8'));
    expect(reloaded.coverage).toEqual({ selected: 3, completed: 1, reused: 0, failed: 2 });
    expect(reloaded.verdict).toBe('unknown');
  });

  it('is idempotent for the same run id', () => {
    const { metrics } = evaluateRun(artifact('complete'), { runId: '7' });
    const first = saveRunMetrics(dir, metrics);
    const second = saveRunMetrics(dir, metrics);

    expect(second).toBe(first);
    expect(fs.readdirSync(dir)).toHaveLength(1);
  });
});

describe('formatStepSummary', () => {
  it('renders a markdown block GitHub can show on the run page', () => {
    const { metrics } = evaluateRun(artifact('partial'), { runId: '42' });
    const md = formatStepSummary(metrics);

    expect(md).toContain('覆盖 1/3');
    expect(md).toContain('UNKNOWN');
  });
});

describe('parseVerifyRunArgs', () => {
  it('parses --artifact and --run in space and equals forms', () => {
    expect(parseVerifyRunArgs(['--artifact', '/tmp/ocr.json', '--run', '12345'])).toEqual({
      help: false,
      artifactPath: '/tmp/ocr.json',
      runId: '12345',
    });
    expect(parseVerifyRunArgs(['--artifact=/tmp/ocr.json', '--run=99'])).toEqual({
      help: false,
      artifactPath: '/tmp/ocr.json',
      runId: '99',
    });
  });

  it('returns help=true for --help and -h', () => {
    expect(parseVerifyRunArgs(['--help'])).toEqual({ help: true });
    expect(parseVerifyRunArgs(['-h'])).toEqual({ help: true });
  });

  it('rejects invalid run IDs, unknown flags, positionals and missing values', () => {
    expect(() => parseVerifyRunArgs(['--run', 'abc'])).toThrow('无效的 --run 参数');
    expect(() => parseVerifyRunArgs(['--run', '0'])).toThrow('无效的 --run 参数');
    expect(() => parseVerifyRunArgs(['--unknown'])).toThrow('未知参数: --unknown');
    expect(() => parseVerifyRunArgs(['extra'])).toThrow('不支持的位置参数: extra');
    expect(() => parseVerifyRunArgs(['--artifact'])).toThrow('--artifact 需要提供值');
  });
});

describe('runVerifyRun offline mode with explicit --run', () => {
  let tmpDir: string;
  const origExitCode = process.exitCode;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-run-offline-'));
  });

  afterEach(() => {
    process.exitCode = origExitCode;
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('runs with --artifact and --run without resolving branch or gh remote (detached HEAD offline)', () => {
    const artifactFile = path.join(tmpDir, 'ocr-result.json');
    fs.writeFileSync(artifactFile, JSON.stringify(artifact('complete')), 'utf-8');
    const probeSpy = vi.spyOn(processUtils, 'probe').mockImplementation(() => {
      throw new Error('should not invoke git or gh when --run is explicit');
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});

    runVerifyRun(['--artifact', artifactFile, '--run', '12345'], tmpDir);

    expect(probeSpy).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
    expect(fs.existsSync(path.join(tmpDir, 'metrics', 'run-12345.json'))).toBe(true);
  });

  it('downloads run artifact by explicit --run without branch or remote resolution', () => {
    vi.spyOn(processUtils, 'probe').mockImplementation((cmd, args) => {
      if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === '--abbrev-ref') return 'HEAD';
      throw new Error(`unexpected probe: ${cmd} ${args.join(' ')}`);
    });
    vi.spyOn(ocrModule, 'fetchOcrResult').mockReturnValue(artifact('complete'));
    vi.spyOn(console, 'log').mockImplementation(() => {});

    runVerifyRun(['--run', '67890'], tmpDir);

    expect(ocrModule.fetchOcrResult).toHaveBeenCalledWith('67890', expect.any(String));
    expect(process.exitCode).toBe(0);
    expect(fs.existsSync(path.join(tmpDir, 'metrics', 'run-67890.json'))).toBe(true);
  });

  it('throws an Error when --run is omitted and HEAD is detached', () => {
    vi.spyOn(processUtils, 'probe').mockImplementation((cmd, args) => {
      if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === '--abbrev-ref') return 'HEAD';
      return 'owner/repo';
    });

    expect(() => runVerifyRun([], tmpDir)).toThrow('无法获取当前 Git 分支名');
  });
});
