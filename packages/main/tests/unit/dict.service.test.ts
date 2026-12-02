import { afterAll, describe, expect, it } from 'vitest';
import { DictService } from '../../src/services/dict.service';

describe('DictService - 本地离线词典查询与词形还原', () => {
  const service = new DictService();

  afterAll(() => {
    service.close();
  });

  it('内置核心词库可用且单次查询延迟 P95 < 5ms', () => {
    expect(service.isAvailable()).toBe(true);

    // 预热数据库连接与预编译语句
    expect(service.lookup('thread')).not.toBeNull();

    const sampleWords = [
      'thread',
      'state',
      'mount',
      'yield',
      'ephemeral',
      'closure',
      'debounce',
      'running',
      'took',
      'indices',
    ];

    const durations: number[] = [];
    for (let i = 0; i < 50; i++) {
      const word = sampleWords[i % sampleWords.length];
      const t0 = performance.now();
      const entry = service.lookup(word);
      durations.push(performance.now() - t0);
      expect(entry).not.toBeNull();
    }

    durations.sort((a, b) => a - b);
    const p95 = durations[Math.floor(durations.length * 0.95)];
    expect(p95).toBeLessThan(5);
  });

  it('大小写不敏感：Thread、THREAD 与 thread 查询结果一致', () => {
    const lower = service.lookup('thread');
    const title = service.lookup('Thread');
    const upper = service.lookup('THREAD');

    expect(lower).not.toBeNull();
    expect(title).toEqual(lower);
    expect(upper).toEqual(lower);
    expect(lower?.phoneticUs).toBeTruthy();
    expect(lower?.senses.some((s) => s.def.includes('线程'))).toBe(true);
  });

  it('词形还原：running、took、indices 均能正确命中原形词', () => {
    const running = service.lookup('running');
    expect(running).not.toBeNull();
    expect(running?.lemma).toBe('run');
    expect(running?.senses.length).toBeGreaterThan(0);

    const took = service.lookup('took');
    expect(took).not.toBeNull();
    expect(took?.word).toBe('take');
    expect(took?.lemma).toBe('take');
    expect(took?.senses.length).toBeGreaterThan(0);

    const indices = service.lookup('indices');
    expect(indices).not.toBeNull();
    expect(indices?.word).toBe('index');
    expect(indices?.lemma).toBe('index');
    expect(indices?.senses.some((s) => s.def.includes('索引'))).toBe(true);
  });

  it('生僻词或未收录词返回 null，空串返回 null', () => {
    expect(service.lookup('xyzzyfoobarnotaword')).toBeNull();
    expect(service.lookup('   ')).toBeNull();
  });
});
