import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  evaluateRun,
  formatStepSummary,
  parseVerifyRunArgs,
  saveRunMetrics,
} from '../../src/commands/verify-run.ts';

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
