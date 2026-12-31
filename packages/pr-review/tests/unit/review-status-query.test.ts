import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildLatestOcrRunIdMap,
  normalizeCheckState,
  queryClosingPrsReviewStatus,
  querySpecBranchReviewStatus,
} from '../../src/adapters/review-status-query.ts';
import * as ocrModule from '../../src/core/ocr.ts';
import * as processUtils from '../../src/utils/process.ts';

describe('normalizeCheckState', () => {
  it('maps REQUESTED check state to pending for both status and state fields', () => {
    expect(normalizeCheckState({ name: 'AI Code Review', state: 'REQUESTED' })).toBe('pending');
    expect(normalizeCheckState({ name: 'AI Code Review', status: 'REQUESTED' })).toBe('pending');
  });
});

describe('buildLatestOcrRunIdMap', () => {
  it('picks the latest created_at run id per PR and ignores malformed rows', () => {
    const raw = [
      'ocr-review-result-159-1001\t2026-12-22T06:00:00Z\t1001',
      'ocr-review-result-159-1002\t2026-12-22T07:00:00Z\t1002',
      'ocr-review-result-165-2001\t2026-12-22T07:30:00Z\t2001',
      'unrelated-artifact\t2026-12-22T08:00:00Z\t9999',
      'ocr-review-result-170-bad\t2026-12-22T08:00:00Z\tnot-a-number',
    ].join('\n');

    const map = buildLatestOcrRunIdMap(raw);
    expect(map.get(159)).toBe('1002');
    expect(map.get(165)).toBe('2001');
    expect(map.has(170)).toBe(false);
    expect(map.size).toBe(2);
  });
});

describe('queryClosingPrsReviewStatus', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('skips ownerRepo and artifacts queries when no closing/* PR exists', () => {
    const probeSpy = vi.spyOn(processUtils, 'probe').mockImplementation((cmd, args) => {
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') {
        return JSON.stringify([
          {
            number: 101,
            title: 'ticket 1',
            url: 'https://example.com/101',
            headRefName: 'feat/ticket-1',
            statusCheckRollup: [
              { name: 'AI Code Review', status: 'COMPLETED', conclusion: 'SUCCESS' },
            ],
          },
        ]);
      }
      throw new Error(`Unexpected command: ${cmd} ${args.join(' ')}`);
    });

    const result = queryClosingPrsReviewStatus('spec/demo');
    expect(result).toEqual([]);
    expect(probeSpy).toHaveBeenCalledTimes(1);
  });

  it('skips ownerRepo and artifacts queries when closing PR review is still pending', () => {
    const probeSpy = vi.spyOn(processUtils, 'probe').mockImplementation((cmd, args) => {
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') {
        return JSON.stringify([
          {
            number: 102,
            title: 'closing fix',
            url: 'https://example.com/102',
            headRefName: 'closing/demo',
            statusCheckRollup: [{ name: 'AI Code Review', status: 'IN_PROGRESS' }],
          },
        ]);
      }
      throw new Error(`Unexpected command: ${cmd} ${args.join(' ')}`);
    });

    const result = queryClosingPrsReviewStatus('spec/demo');
    expect(result).toHaveLength(1);
    expect(result[0]?.state).toBe('in progress');
    expect(probeSpy).toHaveBeenCalledTimes(1);
  });

  it('throws an Error instead of calling process.exit when ownerRepo cannot be resolved', () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('process.exit should not be called');
    }) as never);

    vi.spyOn(processUtils, 'probe').mockImplementation((cmd, args) => {
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') {
        return JSON.stringify([
          {
            number: 102,
            title: 'closing fix',
            url: 'https://example.com/102',
            headRefName: 'closing/demo',
            statusCheckRollup: [
              { name: 'AI Code Review', status: 'COMPLETED', conclusion: 'SUCCESS' },
            ],
          },
        ]);
      }
      return null;
    });

    expect(() => queryClosingPrsReviewStatus('spec/demo')).toThrow('无法解析当前 Git 仓库信息');
    expect(exitSpy).not.toHaveBeenCalled();
  });
});

describe('querySpecBranchReviewStatus batching and pagination', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches active artifacts page by page, filters expired and stops early once all target PRs match', () => {
    const probeSpy = vi.spyOn(processUtils, 'probe');
    const apiEndpoints: string[] = [];
    let lastJq = '';

    probeSpy.mockImplementation((cmd, args) => {
      if (cmd === 'gh' && args[0] === '--version') return 'gh version 2.80.0';
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') {
        return JSON.stringify(
          [
            [10, 'feat/t1'],
            [11, 'closing/demo'],
          ].map(([number, headRefName]) => ({
            number,
            title: `t${number}`,
            url: `https://example.com/${number}`,
            headRefName,
            statusCheckRollup: [
              { name: 'AI Code Review', status: 'COMPLETED', conclusion: 'SUCCESS' },
            ],
          })),
        );
      }
      if (cmd === 'gh' && args[0] === 'repo' && args[1] === 'view') return 'owner/repo';
      if (cmd === 'gh' && args[0] === 'api') {
        apiEndpoints.push(args[1] ?? '');
        expect(args).not.toContain('--paginate');
        lastJq = args[args.indexOf('--jq') + 1] ?? '';
        return JSON.stringify({
          count: 100,
          hasActive: true,
          lines: [
            'ocr-review-result-10-5001\t2026-12-22T06:00:00Z\t5001',
            'ocr-review-result-11-5002\t2026-12-22T06:30:00Z\t5002',
          ],
        });
      }
      return null;
    });
    const fetchSpy = vi.spyOn(ocrModule, 'fetchOcrResult').mockReturnValue({
      summary: { files_reviewed: 1, comments: 0 },
      comments: [],
    });

    const statuses = querySpecBranchReviewStatus('spec/demo');
    expect(statuses).toHaveLength(2);
    expect(apiEndpoints).toEqual(['repos/owner/repo/actions/artifacts?per_page=100&page=1']);
    expect(lastJq).toContain('.expired != true');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('passes a @tsv jq projection that parses real tab-separated run ids and stops after one page', () => {
    const artifacts = [
      {
        name: 'ocr-review-result-10-5001',
        created_at: '2026-12-28T11:16:33Z',
        expired: false,
        workflow_run: { id: 5001 },
      },
      {
        name: 'ocr-review-result-11-5002',
        created_at: '2026-12-28T11:15:00Z',
        expired: false,
        workflow_run: { id: 5002 },
      },
    ];
    const jqInputs: string[] = [];
    let artifactApiCalls = 0;
    vi.spyOn(processUtils, 'probe').mockImplementation((cmd, args) => {
      if (cmd === 'gh' && args[0] === '--version') return 'gh version 2.80.0';
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') {
        return JSON.stringify(
          [10, 11].map((number) => ({
            number,
            title: `p${number}`,
            url: `https://example.com/${number}`,
            headRefName: `ticket/${number}`,
            statusCheckRollup: [
              { name: 'AI Code Review', status: 'COMPLETED', conclusion: 'SUCCESS' },
            ],
          })),
        );
      }
      if (cmd === 'gh' && args[0] === 'repo' && args[1] === 'view') return 'owner/repo';
      if (cmd === 'gh' && args[0] === 'api') {
        artifactApiCalls += 1;
        const jq = args[args.indexOf('--jq') + 1] ?? '';
        jqInputs.push(jq);
        // 按 jq 模板真实语义模拟：双引号内无反斜杠的 `(.name)` 会原样输出字面占位文本
        const projection = jq.includes('"(.name)')
          ? artifacts.map(() => '(.name)\t(.created_at)\t(.workflow_run.id)')
          : artifacts.map((a) => `${a.name}\t${a.created_at}\t${String(a.workflow_run.id)}`);
        return JSON.stringify({ count: 100, hasActive: true, lines: projection });
      }
      return null;
    });
    const fetchSpy = vi.spyOn(ocrModule, 'fetchOcrResult').mockReturnValue({
      summary: { files_reviewed: 1, comments: 0 },
      comments: [],
    });

    querySpecBranchReviewStatus('spec/demo');

    expect(jqInputs).toHaveLength(1);
    expect(jqInputs[0]).toContain('@tsv');
    expect(jqInputs[0]).not.toMatch(/"\(\.name\)/);
    expect(artifactApiCalls).toBe(1);
    expect(fetchSpy).toHaveBeenCalledWith('5001', expect.any(String), expect.any(Object));
    expect(fetchSpy).toHaveBeenCalledWith('5002', expect.any(String), expect.any(Object));
  });

  it('stops paginating immediately when current page has no active (non-expired) artifacts', () => {
    let artifactApiCalls = 0;
    const probeSpy = vi.spyOn(processUtils, 'probe');
    probeSpy.mockImplementation((cmd, args) => {
      if (cmd === 'gh' && args[0] === '--version') return 'gh version 2.80.0';
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') {
        return JSON.stringify([
          {
            number: 10,
            title: 'expired pr',
            url: 'https://example.com/10',
            headRefName: 'feat/t1',
            statusCheckRollup: [
              { name: 'AI Code Review', status: 'COMPLETED', conclusion: 'SUCCESS' },
            ],
          },
        ]);
      }
      if (cmd === 'gh' && args[0] === 'repo' && args[1] === 'view') return 'owner/repo';
      if (cmd === 'gh' && args[0] === 'api') {
        artifactApiCalls += 1;
        return JSON.stringify({ count: 100, hasActive: false, lines: [] });
      }
      return null;
    });
    const fetchSpy = vi.spyOn(ocrModule, 'fetchOcrResult');

    const statuses = querySpecBranchReviewStatus('spec/demo');
    expect(statuses).toHaveLength(1);
    expect(statuses[0]?.state).toBe('finished with full coverage');
    expect(statuses[0]?.metrics).toBeUndefined();
    expect(artifactApiCalls).toBe(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('continues to later pages when targets are missing, and stops on the last page', () => {
    const requestedPages: string[] = [];
    vi.spyOn(processUtils, 'probe').mockImplementation((cmd, args) => {
      if (cmd === 'gh' && args[0] === '--version') return 'gh version 2.80.0';
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') {
        return JSON.stringify([
          {
            number: 12,
            title: 'p12',
            url: 'https://example.com/12',
            headRefName: 'feat/t12',
            statusCheckRollup: [
              { name: 'AI Code Review', status: 'COMPLETED', conclusion: 'SUCCESS' },
            ],
          },
        ]);
      }
      if (cmd === 'gh' && args[0] === 'repo' && args[1] === 'view') return 'owner/repo';
      if (cmd === 'gh' && args[0] === 'api') {
        const endpoint = args[1] ?? '';
        requestedPages.push(endpoint);
        if (endpoint.endsWith('page=1')) {
          return JSON.stringify({
            count: 100,
            hasActive: true,
            lines: ['ocr-review-result-99-900\t2026-12-22T06:00:00Z\t900'],
          });
        }
        return JSON.stringify({
          count: 3,
          hasActive: true,
          lines: ['ocr-review-result-12-1200\t2026-12-22T05:00:00Z\t1200'],
        });
      }
      return null;
    });
    vi.spyOn(ocrModule, 'fetchOcrResult').mockReturnValue({
      summary: { files_reviewed: 1, comments: 0 },
      comments: [],
    });

    const statuses = querySpecBranchReviewStatus('spec/demo');
    expect(statuses).toHaveLength(1);
    expect(requestedPages).toEqual([
      'repos/owner/repo/actions/artifacts?per_page=100&page=1',
      'repos/owner/repo/actions/artifacts?per_page=100&page=2',
    ]);
  });

  it('caps pagination at the maximum page limit when targets never match', () => {
    let artifactApiCalls = 0;
    vi.spyOn(processUtils, 'probe').mockImplementation((cmd, args) => {
      if (cmd === 'gh' && args[0] === '--version') return 'gh version 2.80.0';
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') {
        return JSON.stringify([
          {
            number: 10,
            title: 'p10',
            url: 'https://example.com/10',
            headRefName: 'feat/t10',
            statusCheckRollup: [
              { name: 'AI Code Review', status: 'COMPLETED', conclusion: 'SUCCESS' },
            ],
          },
        ]);
      }
      if (cmd === 'gh' && args[0] === 'repo' && args[1] === 'view') return 'owner/repo';
      if (cmd === 'gh' && args[0] === 'api') {
        artifactApiCalls += 1;
        return JSON.stringify({
          count: 100,
          hasActive: true,
          lines: ['ocr-review-result-99-900\t2026-12-22T06:00:00Z\t900'],
        });
      }
      return null;
    });

    querySpecBranchReviewStatus('spec/demo');
    expect(artifactApiCalls).toBe(10);
  });
});
