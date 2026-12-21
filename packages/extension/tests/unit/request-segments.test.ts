import { describe, expect, it } from 'vitest';
import { buildRequestSegments, distributeTranslatedText } from '../../src/content/request-segments';

describe('请求分段聚合（B-04 §9.1 / §9.2）', () => {
  it('相邻短段落聚合成一个请求分段，块索引按原文档顺序', () => {
    const plans = buildRequestSegments(
      ['First short paragraph.', 'Second short paragraph.', 'Third short paragraph.'],
      1500,
    );

    expect(plans).toEqual([
      {
        text: 'First short paragraph.\n\nSecond short paragraph.\n\nThird short paragraph.',
        blockIndexes: [0, 1, 2],
        blockTexts: ['First short paragraph.', 'Second short paragraph.', 'Third short paragraph.'],
      },
    ]);
  });

  it('拼接后超过上限时另起一个请求分段，不截断任何一块', () => {
    const plans = buildRequestSegments(['a'.repeat(60), 'b'.repeat(60)], 100);

    expect(plans.map((plan) => plan.text)).toEqual(['a'.repeat(60), 'b'.repeat(60)]);
    expect(plans.map((plan) => plan.blockIndexes)).toEqual([[0], [1]]);
  });

  it('超长块单独成组并按契约顺序切分，每段只覆盖该块', () => {
    const long = `${'a'.repeat(40)}. ${'b'.repeat(40)}. ${'c'.repeat(40)}.`;

    const plans = buildRequestSegments(['short one', long], 90);

    expect(plans).toEqual([
      { text: 'short one', blockIndexes: [0], blockTexts: ['short one'] },
      {
        text: `${'a'.repeat(40)}. ${'b'.repeat(40)}.`,
        blockIndexes: [1],
        blockTexts: [long],
      },
      {
        text: `${'c'.repeat(40)}.`,
        blockIndexes: [1],
        blockTexts: [long],
      },
    ]);
  });

  it('空白块不产生请求分段，也不占组内位置', () => {
    const plans = buildRequestSegments(['first block', '   ', 'second block'], 1500);

    expect(plans).toHaveLength(1);
    expect(plans[0]?.blockIndexes).toEqual([0, 2]);
  });

  it('任何请求分段都不超过上限', () => {
    const blocks = Array.from({ length: 20 }, (_, index) => `paragraph ${index} ${'x'.repeat(80)}`);

    for (const plan of buildRequestSegments(blocks, 200)) {
      expect(plan.text.length).toBeGreaterThan(0);
      expect(plan.text.length).toBeLessThanOrEqual(200);
    }
  });
});

describe('聚合译文按空行切回各块', () => {
  it('段数与块数一致时按顺序逐块填入', () => {
    expect(distributeTranslatedText('第一段\n\n第二段\n\n第三段', 3)).toEqual([
      '第一段',
      '第二段',
      '第三段',
    ]);
  });

  it('切出段数多于块数时多余部分并入最后一块', () => {
    expect(distributeTranslatedText('第一段\n\n第二段\n\n第三段\n\n第四段', 3)).toEqual([
      '第一段',
      '第二段',
      '第三段\n\n第四段',
    ]);
  });

  it('切出段数少于块数时按序填充，剩余块留空待单块重试', () => {
    expect(distributeTranslatedText('只有一段译文', 3)).toEqual(['只有一段译文', '', '']);
  });

  it('单块请求原样返回整段译文', () => {
    expect(distributeTranslatedText('整段译文\n\n含空行', 1)).toEqual(['整段译文\n\n含空行']);
  });
});
