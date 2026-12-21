// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  expandClippedAncestors,
  restoreExpandedAncestors,
} from '../../src/content/clipped-ancestors';

const EXPANDED = 'data-snapword-expanded';

function paragraph(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing #${id}`);
  return element;
}

describe('撑开被截断祖先：识别', () => {
  it('撑开行截断、限高与溢出裁剪的祖先，并打上可回滚标记', () => {
    document.body.innerHTML = `
      <div id="clamp" style="display: -webkit-box; -webkit-line-clamp: 2; overflow: hidden;">
        <p id="p-clamp">A paragraph long enough to be clamped.</p>
      </div>
      <div id="limited" style="max-height: 80px; overflow: hidden;">
        <p id="p-limited">A paragraph inside a height limited box.</p>
      </div>
      <div id="clip" style="overflow: clip;">
        <p id="p-clip">A paragraph inside a clipping box.</p>
      </div>
    `;

    for (const id of ['p-clamp', 'p-limited', 'p-clip']) {
      const records = expandClippedAncestors(paragraph(id));
      expect(records).toHaveLength(1);
      expect(records[0]?.element.id).toBe(paragraph(id).parentElement?.id);
    }

    const clamp = paragraph('clamp');
    expect(clamp.hasAttribute(EXPANDED)).toBe(true);
    expect(getComputedStyle(clamp).getPropertyValue('-webkit-line-clamp')).toBe('none');
    expect(getComputedStyle(clamp).overflow).toBe('visible');

    const limited = paragraph('limited');
    expect(getComputedStyle(limited).maxHeight).toBe('none');
    expect(getComputedStyle(limited).overflow).toBe('visible');

    expect(getComputedStyle(paragraph('clip')).overflow).toBe('visible');
  });

  it('可滚动、固定/粘性定位与大型 flex/grid 布局容器不撑开', () => {
    document.body.innerHTML = `
      <div id="scroll" style="max-height: 80px; overflow: auto;">
        <p id="p-scroll">A paragraph inside a scrollable box.</p>
      </div>
      <div id="fixed" style="position: fixed; max-height: 80px; overflow: hidden;">
        <p id="p-fixed">A paragraph inside a fixed box.</p>
      </div>
      <div id="sticky" style="position: sticky; overflow: hidden;">
        <p id="p-sticky">A paragraph inside a sticky box.</p>
      </div>
      <div id="grid" style="display: grid; max-height: 80px; overflow: hidden;">
        <span>first cell</span><span>second cell</span>
        <p id="p-grid">A paragraph inside a large grid container.</p>
      </div>
      <div id="plain"><p id="p-plain">A paragraph inside a plain container.</p></div>
    `;

    for (const id of ['p-scroll', 'p-fixed', 'p-sticky', 'p-grid', 'p-plain']) {
      expect(expandClippedAncestors(paragraph(id))).toEqual([]);
    }

    expect(document.querySelectorAll(`[${EXPANDED}]`)).toHaveLength(0);
    expect(getComputedStyle(paragraph('scroll')).maxHeight).toBe('80px');
    expect(getComputedStyle(paragraph('grid')).maxHeight).toBe('80px');
  });

  it('穿过 Shadow 边界识别宿主链上的截断祖先', () => {
    document.body.innerHTML = '<div id="host" style="max-height: 60px; overflow: hidden;"></div>';
    const host = paragraph('host');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<p id="inner">A paragraph rendered inside a shadow root.</p>';
    const inner = shadow.querySelector('#inner') as HTMLElement;

    const records = expandClippedAncestors(inner);

    expect(records.map((record) => record.element.id)).toEqual(['host']);
    expect(getComputedStyle(host).maxHeight).toBe('none');
  });
});

describe('撑开被截断祖先：还原对称', () => {
  it('还原后内联样式与撑开前完全一致，标记被清除', () => {
    document.body.innerHTML = `
      <div id="with-style" style="max-height: 80px; overflow: hidden; color: red;">
        <p id="p-with">A paragraph inside a styled clipping box.</p>
      </div>
      <div id="sheet-clipped" class="clipped">
        <p id="p-sheet">A paragraph clipped by a stylesheet rule.</p>
      </div>
      <style>.clipped { max-height: 40px; overflow: hidden; }</style>
    `;
    const withStyle = paragraph('with-style');
    const sheetClipped = paragraph('sheet-clipped');
    const before = withStyle.getAttribute('style');
    expect(sheetClipped.getAttribute('style')).toBeNull();

    const records = [
      ...expandClippedAncestors(paragraph('p-with')),
      ...expandClippedAncestors(paragraph('p-sheet')),
    ];
    expect(records).toHaveLength(2);

    restoreExpandedAncestors(records);

    expect(withStyle.getAttribute('style')).toBe(before);
    expect(sheetClipped.getAttribute('style')).toBeNull();
    expect(document.querySelectorAll(`[${EXPANDED}]`)).toHaveLength(0);
    expect(getComputedStyle(withStyle).maxHeight).toBe('80px');
    expect(getComputedStyle(sheetClipped).maxHeight).toBe('40px');
  });

  it('同一祖先被多个段落命中时只记录一次原始样式', () => {
    document.body.innerHTML = `
      <div id="shared" style="max-height: 80px; overflow: hidden;">
        <p id="p-one">The first paragraph inside the shared box.</p>
        <p id="p-two">The second paragraph inside the shared box.</p>
      </div>
    `;
    const shared = paragraph('shared');
    const before = shared.getAttribute('style');

    const records = [
      ...expandClippedAncestors(paragraph('p-one')),
      ...expandClippedAncestors(paragraph('p-two')),
    ];

    expect(records).toHaveLength(1);
    restoreExpandedAncestors(records);
    expect(shared.getAttribute('style')).toBe(before);
  });
});
