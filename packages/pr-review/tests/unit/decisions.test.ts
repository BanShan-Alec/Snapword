import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  adoptionBySeverity,
  claimAtoms,
  claimSimilarity,
  emptyLedger,
  foldRejected,
  loadLedger,
  migrateFromDashboard,
  recordDecision,
  saveLedger,
} from '../../src/core/decisions.ts';
import type { HistoricalIssueState } from '../../src/types.ts';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-decisions-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const filePath = () => path.join(tmpDir, 'decisions.json');

describe('ledger persistence', () => {
  it('treats a missing ledger file as an empty ledger', () => {
    const ledger = loadLedger(filePath(), 101);

    expect(ledger.pr).toBe(101);
    expect(ledger.decisions).toEqual([]);
  });

  it('round-trips decisions including the reason and evidence', () => {
    const ledger = recordDecision(emptyLedger(101), {
      path: 'packages/main/src/a.ts',
      summary: '缓存命中后仍走广播，跨窗口串台',
      severity: 'high',
      verdict: 'accepted',
      reason: '协调器改为只回发起方',
      evidence: 'packages/main/src/controllers/translation-coordinator.ts:138',
      runId: '48541695102',
    });
    saveLedger(filePath(), ledger);

    const reloaded = loadLedger(filePath(), 101);
    expect(reloaded.decisions).toHaveLength(1);
    expect(reloaded.decisions[0]).toMatchObject({
      verdict: 'accepted',
      reason: '协调器改为只回发起方',
      evidence: 'packages/main/src/controllers/translation-coordinator.ts:138',
      runId: '48541695102',
    });
    expect(reloaded.decisions[0].decidedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe('recordDecision', () => {
  it('replaces the earlier decision for the same finding instead of duplicating it', () => {
    const first = recordDecision(emptyLedger(101), {
      path: 'packages/main/src/a.ts',
      summary: 'reset() 只清 Map 不 abort（L120）',
      severity: 'medium',
      verdict: 'deferred',
      reason: '待评估',
      evidence: '',
      runId: 'r1',
    });

    const second = recordDecision(first, {
      path: 'packages/main/src/a.ts',
      summary: 'reset() 只清 Map 不 abort（L131）',
      severity: 'medium',
      verdict: 'accepted',
      reason: '已确认会污染缓存',
      evidence: 'packages/main/src/controllers/translation-coordinator.ts:310',
      runId: 'r2',
    });

    expect(second.decisions).toHaveLength(1);
    expect(second.decisions[0].verdict).toBe('accepted');
    expect(second.decisions[0].runId).toBe('r2');
  });
});

describe('foldRejected', () => {
  const rejected = recordDecision(emptyLedger(101), {
    path: 'packages/main/src/b.ts',
    summary: '中止应先回放已输出片段',
    severity: 'medium',
    verdict: 'rejected',
    reason: '规格 §5 明确要求保留已输出片段',
    evidence: 'docs/specs/card-fallback-and-lifecycle-spec.md',
    runId: 'r1',
  });

  it('folds a finding whose fingerprint matches a rejected decision', () => {
    const comments = [
      {
        path: 'packages/main/src/b.ts',
        content: '中止应先回放已输出片段（L42）',
        severity: 'medium',
      },
      { path: 'packages/main/src/c.ts', content: '另一个真问题', severity: 'high' },
    ];

    const { kept, folded } = foldRejected(comments, rejected);

    expect(kept).toHaveLength(1);
    expect(kept[0].path).toBe('packages/main/src/c.ts');
    expect(folded).toHaveLength(1);
    expect(folded[0].decision.reason).toContain('规格 §5');
  });

  it('does not fold a finding that was accepted or never decided', () => {
    const accepted = recordDecision(emptyLedger(101), {
      path: 'packages/main/src/b.ts',
      summary: '中止应先回放已输出片段',
      severity: 'medium',
      verdict: 'accepted',
      reason: 'm',
      evidence: '',
      runId: 'r1',
    });
    const comments = [
      { path: 'packages/main/src/b.ts', content: '中止应先回放已输出片段', severity: 'medium' },
    ];

    expect(foldRejected(comments, accepted).kept).toHaveLength(1);
    expect(foldRejected(comments, accepted).folded).toHaveLength(0);
  });
});

describe('migrateFromDashboard', () => {
  const history = new Map<string, HistoricalIssueState>([
    [
      'packages/main/src/a.ts::ignored',
      {
        path: 'packages/main/src/a.ts',
        line: 10,
        summary: '已驳回的建议',
        isIgnored: true,
        userNote: '规格既定',
        fingerprint: 'packages/main/src/a.ts::已驳回的建议',
      },
    ],
    [
      'packages/main/src/b.ts::accepted',
      {
        path: 'packages/main/src/b.ts',
        line: 20,
        summary: '已采纳的建议',
        isIgnored: false,
        userNote: '',
        fingerprint: 'packages/main/src/b.ts::已采纳的建议',
      },
    ],
  ]);

  it('imports checkbox state from an existing dashboard as decisions', () => {
    const { ledger, migrated } = migrateFromDashboard(emptyLedger(101), history);

    expect(migrated).toBe(2);
    const verdicts = ledger.decisions.map((d) => d.verdict).sort();
    expect(verdicts).toEqual(['accepted', 'rejected']);
  });

  it('is idempotent so pull can run repeatedly without duplicating decisions', () => {
    const first = migrateFromDashboard(emptyLedger(101), history).ledger;
    const second = migrateFromDashboard(first, history);

    expect(second.migrated).toBe(0);
    expect(second.ledger.decisions).toHaveLength(2);
  });
});

describe('adoptionBySeverity', () => {
  it('reports real adoption per severity so thresholds can be calibrated on data', () => {
    let ledger = emptyLedger(101);
    ledger = recordDecision(ledger, {
      path: 'p/a.ts',
      summary: '高1',
      severity: 'high',
      verdict: 'accepted',
      reason: '',
      evidence: '',
      runId: 'r1',
    });
    ledger = recordDecision(ledger, {
      path: 'p/b.ts',
      summary: '高2',
      severity: 'high',
      verdict: 'rejected',
      reason: '',
      evidence: '',
      runId: 'r1',
    });
    ledger = recordDecision(ledger, {
      path: 'p/c.ts',
      summary: '低1',
      severity: 'low',
      verdict: 'rejected',
      reason: '',
      evidence: '',
      runId: 'r1',
    });

    const stats = adoptionBySeverity(ledger);

    expect(stats.high).toMatchObject({ accepted: 1, rejected: 1, total: 2, rate: 0.5 });
    expect(stats.low).toMatchObject({ accepted: 0, rejected: 1, total: 1, rate: 0 });
    expect(stats.medium.total).toBe(0);
  });
});

describe('claim-level folding', () => {
  const ledger = recordDecision(emptyLedger(101), {
    path: 'packages/main/src/controllers/translation-coordinator.ts',
    summary: '中止时应先回放已输出的片段再发 ABORTED',
    severity: 'medium',
    verdict: 'rejected',
    reason: '规格 §5 明确要求保留已输出片段',
    evidence: 'docs/specs/card-fallback-and-lifecycle-spec.md',
    runId: 'r1',
  });

  it('folds the same claim when it comes back in different words', () => {
    const comments = [
      {
        path: 'packages/main/src/controllers/translation-coordinator.ts',
        content: '中止时应先回放已输出片段，再发 ABORTED 事件（L220）',
        severity: 'medium',
      },
    ];

    const { kept, folded } = foldRejected(comments, ledger);

    expect(folded).toHaveLength(1);
    expect(folded[0].matchedBy).toBe('claim');
    expect(kept).toHaveLength(0);
  });

  it('does not fold a different claim on the same file', () => {
    const comments = [
      {
        path: 'packages/main/src/controllers/translation-coordinator.ts',
        content: 'reset 只清 Map 不 abort，会污染刚清空的缓存',
        severity: 'medium',
      },
    ];

    expect(foldRejected(comments, ledger).folded).toHaveLength(0);
  });

  it('does not fold the same words from a different file', () => {
    const comments = [
      {
        path: 'packages/main/src/services/other.service.ts',
        content: '中止时应先回放已输出的片段再发 ABORTED',
        severity: 'medium',
      },
    ];

    expect(foldRejected(comments, ledger).folded).toHaveLength(0);
  });

  it('honours a raised threshold', () => {
    const comments = [
      {
        path: 'packages/main/src/controllers/translation-coordinator.ts',
        content: '中止时应先回放已输出片段，再发 ABORTED 事件（L220）',
        severity: 'medium',
      },
    ];

    expect(foldRejected(comments, ledger, { claimSimilarityThreshold: 0.95 }).folded).toHaveLength(
      0,
    );
  });

  it('reports fingerprint matches as fingerprint, not claim', () => {
    const comments = [
      {
        path: 'packages/main/src/controllers/translation-coordinator.ts',
        content: '中止时应先回放已输出的片段再发 ABORTED',
        severity: 'medium',
      },
    ];

    expect(foldRejected(comments, ledger).folded[0].matchedBy).toBe('fingerprint');
  });
});

describe('claimAtoms', () => {
  it('keeps identifiers and CJK bigrams so paraphrases still overlap', () => {
    const a = claimAtoms('readText 未捕获异常，会抛 unhandled rejection');
    const b = claimAtoms('readText 异常未捕获，导致 unhandled rejection');

    expect(a).toContain('readtext');
    expect(claimSimilarity(a, b)).toBeGreaterThan(0.5);
  });

  it('scores unrelated claims low', () => {
    const a = claimAtoms('readText 未捕获异常');
    const b = claimAtoms('迁移文件末尾缺换行');

    expect(claimSimilarity(a, b)).toBeLessThan(0.2);
  });
});
