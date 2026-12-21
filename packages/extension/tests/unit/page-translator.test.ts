// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPageTranslator, type ViewportObserver } from '../../src/content/page-translator';

const TRANSLATION = 'data-snapword-translation';
const TRANSLATED = 'data-snapword-translated';
const STYLE = 'data-snapword-style';
const PART = 'data-snapword-part';
const STATUS = 'data-snapword-status';
const RETRY = 'data-snapword-retry';

interface SentSegment {
  requestId: string;
  text: string;
}

beforeEach(() => {
  // jsdom 的 document 跨用例复用：清空 head/body，避免上一个用例注入的样式泄漏
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

function setup(options: { maxSegmentChars?: number; lazy?: boolean } = {}) {
  const sent: SentSegment[] = [];
  const observed: HTMLElement[] = [];
  const unobserved: HTMLElement[] = [];
  let enter: ((element: HTMLElement) => void) | null = null;
  let counter = 0;
  const translator = createPageTranslator({
    document,
    sendSegment: (request) => sent.push(request),
    createRequestId: () => {
      counter += 1;
      return `r${counter}`;
    },
    ...(options.maxSegmentChars === undefined ? {} : { maxSegmentChars: options.maxSegmentChars }),
    ...(options.lazy
      ? {
          createViewportObserver: (onEnterViewport: (element: HTMLElement) => void) => {
            enter = onEnterViewport;
            const observer: ViewportObserver = {
              observe: (element) => observed.push(element),
              unobserve: (element) => unobserved.push(element),
              disconnect: () => {
                observed.length = 0;
              },
            };
            return observer;
          },
        }
      : {}),
  });
  return {
    sent,
    observed,
    unobserved,
    translator,
    enterViewport: (element: HTMLElement) => enter?.(element),
  };
}

function translationOf(id: string): HTMLElement {
  const block = document.getElementById(id);
  const translation = block?.nextElementSibling;
  if (!translation) throw new Error(`missing translation block after #${id}`);
  return translation as HTMLElement;
}

function partsOf(id: string): HTMLElement[] {
  return Array.from(translationOf(id).querySelectorAll<HTMLElement>(`[${PART}]`));
}

describe('译文块插入：兄弟节点与原序', () => {
  it('相邻短段落聚合成一个请求，译文块作为独立兄弟节点紧随原文', () => {
    document.body.innerHTML = `
      <p id="a">The first paragraph of the article.</p>
      <p id="b">The second paragraph of the article.</p>
    `;
    const { sent, translator } = setup();

    translator.start();

    expect(sent.map((segment) => segment.text)).toEqual([
      'The first paragraph of the article.\n\nThe second paragraph of the article.',
    ]);
    expect(translationOf('a').getAttribute(TRANSLATION)).toBe('true');
    expect(translationOf('b').getAttribute(TRANSLATION)).toBe('true');
    expect(document.getElementById('a')?.hasAttribute(TRANSLATED)).toBe(true);
    expect(document.getElementById('b')?.hasAttribute(TRANSLATED)).toBe(true);
    expect(document.querySelector(`style[${STYLE}]`)).not.toBeNull();
  });

  it('同一 root 只查一次样式表：多块翻译不逐块做全文档查询', () => {
    document.body.innerHTML = `
      <p id="a">The first paragraph of the article.</p>
      <p id="b">The second paragraph of the article.</p>
      <p id="c">The third paragraph of the article.</p>
    `;
    const { translator } = setup();
    const querySelector = vi.spyOn(document, 'querySelector');

    translator.start();

    const styleLookups = querySelector.mock.calls.filter(([selector]) => selector.includes(STYLE));
    expect(styleLookups).toHaveLength(1);
    expect(document.querySelectorAll(`style[${STYLE}]`)).toHaveLength(1);
    querySelector.mockRestore();
  });

  it('聚合请求的译文按空行切回各块，乱序完成也不会错位', () => {
    document.body.innerHTML = `
      <p id="a">The first paragraph of the article.</p>
      <p id="b">The second paragraph of the article.</p>
    `;
    const { sent, translator } = setup();

    translator.start();
    translator.handleDone(sent[0]!.requestId, '第一段译文\n\n第二段译文');

    expect(partsOf('a').map((part) => part.textContent)).toEqual(['第一段译文']);
    expect(partsOf('b').map((part) => part.textContent)).toEqual(['第二段译文']);
  });

  it('聚合请求在 done 之前不渲染任何增量，done 时按空行切回各块', () => {
    document.body.innerHTML = `
      <p id="a">The first paragraph of the article.</p>
      <p id="b">The second paragraph of the article.</p>
    `;
    const { sent, translator } = setup();

    translator.start();
    translator.handleChunk(sent[0]!.requestId, '第一');
    translator.handleChunk(sent[0]!.requestId, '部分');

    expect(partsOf('a')[0]?.textContent).toBe('');
    expect(partsOf('b')[0]?.textContent).toBe('');

    translator.handleDone(sent[0]!.requestId, '第一段译文\n\n第二段译文');

    expect(partsOf('a')[0]?.textContent).toBe('第一段译文');
    expect(partsOf('b')[0]?.textContent).toBe('第二段译文');
  });

  it('分段乱序完成时，译文块内各段仍按原文顺序排列', () => {
    document.body.innerHTML =
      '<p id="a">alpha alpha alpha alpha beta beta beta beta gamma gamma gamma gamma</p>';
    const { sent, translator } = setup({ maxSegmentChars: 24 });

    translator.start();
    expect(sent).toHaveLength(3);

    // 后到的先完成：先到先排会让译文错位
    translator.handleDone(sent[2]!.requestId, '第三段译文');
    translator.handleDone(sent[0]!.requestId, '第一段译文');
    translator.handleDone(sent[1]!.requestId, '第二段译文');

    expect(partsOf('a').map((part) => part.textContent)).toEqual([
      '第一段译文',
      '第二段译文',
      '第三段译文',
    ]);
  });

  it('列表与表格中的译文块追加在原文块内部，保持结构合法', () => {
    document.body.innerHTML = `
      <ul><li id="item">A list item that needs a translation.</li></ul>
      <table><tbody><tr><td id="cell">A table cell that needs a translation.</td></tr></tbody></table>
    `;
    const { translator } = setup();

    translator.start();

    expect(document.getElementById('item')?.lastElementChild?.getAttribute(TRANSLATION)).toBe(
      'true',
    );
    expect(document.getElementById('cell')?.lastElementChild?.getAttribute(TRANSLATION)).toBe(
      'true',
    );
  });

  it('再次触发时跳过已有译文的段落', () => {
    document.body.innerHTML = '<p id="a">A paragraph that is already translated.</p>';
    const { sent, translator } = setup();

    translator.start();
    translator.handleDone(sent[0]!.requestId, '已完成的译文');
    translator.start();

    expect(sent).toHaveLength(1);
    expect(document.querySelectorAll(`[${TRANSLATION}]`)).toHaveLength(1);
  });

  it('翻译进行中再次触发：上一轮已派发但未填充的占位先回滚，本轮重新翻译这些块', () => {
    document.body.innerHTML = `
      <p id="a">The first paragraph of the article.</p>
      <p id="b">The second paragraph of the article.</p>
    `;
    // 上限取 40：两段各自成段
    const { sent, translator } = setup({ maxSegmentChars: 40 });

    translator.start();
    expect(sent).toHaveLength(2);
    translator.handleDone(sent[0]!.requestId, '第一段译文');

    translator.start();

    // b 上一轮已派发但未填充：先回滚回到未译状态，本轮重新翻译
    expect(sent).toHaveLength(3);
    expect(sent[2]?.text).toBe('The second paragraph of the article.');
    expect(document.querySelectorAll(`[${TRANSLATION}]`)).toHaveLength(2);
    expect(partsOf('a').map((part) => part.textContent)).toEqual(['第一段译文']);
    expect(partsOf('b')).toHaveLength(1);
  });
});

describe('流式增量、局部失败与手动重试', () => {
  it('增量按 requestId 追加，完成时以最终译文覆盖', () => {
    document.body.innerHTML = '<p id="a">A paragraph rendered with streaming chunks.</p>';
    const { sent, translator } = setup();

    translator.start();
    translator.handleChunk(sent[0]!.requestId, '第一');
    translator.handleChunk(sent[0]!.requestId, '部分');
    expect(partsOf('a')[0]?.textContent).toBe('第一部分');
    // 增量以追加文本节点落盘（O(1)），不读回整串再整体重写
    expect(partsOf('a')[0]?.childNodes).toHaveLength(2);

    translator.handleDone(sent[0]!.requestId, '完整译文');
    expect(partsOf('a')[0]?.textContent).toBe('完整译文');
  });

  it('单段失败只在对应位置提示，可重试的分段提供手动重试入口', () => {
    document.body.innerHTML = `
      <p id="a">The first paragraph that will fail.</p>
      <p id="b">The second paragraph that will succeed.</p>
    `;
    // 上限取 40：两段各自成段但合并后超限，因此各发一个请求
    const { sent, translator } = setup({ maxSegmentChars: 40 });

    translator.start();
    expect(sent).toHaveLength(2);

    translator.handleError(sent[0]!.requestId, '上游限流，请稍后重试。', true);
    translator.handleDone(sent[1]!.requestId, '第二段译文');

    const failed = partsOf('a')[0] as HTMLElement;
    expect(failed.getAttribute(STATUS)).toBe('error');
    expect(failed.textContent).toContain('上游限流，请稍后重试。');
    expect(failed.querySelector(`[${RETRY}]`)).not.toBeNull();
    expect(partsOf('b')[0]?.textContent).toBe('第二段译文');
    expect(partsOf('b')[0]?.getAttribute(STATUS)).toBeNull();

    (failed.querySelector(`[${RETRY}]`) as HTMLElement).click();

    expect(sent).toHaveLength(3);
    expect(sent[2]?.text).toBe('The first paragraph that will fail.');
    expect(sent[2]?.requestId).not.toBe(sent[0]?.requestId);
    expect(failed.hasAttribute(STATUS)).toBe(false);
    expect(failed.textContent).toBe('');

    translator.handleDone(sent[2]!.requestId, '重试后的译文');
    expect(failed.textContent).toBe('重试后的译文');
  });

  it('不可重试的失败只提示文案，不提供重试入口', () => {
    document.body.innerHTML = '<p id="a">A paragraph whose translation was aborted.</p>';
    const { sent, translator } = setup();

    translator.start();
    translator.handleError(sent[0]!.requestId, '翻译已取消。', false);

    const failed = partsOf('a')[0] as HTMLElement;
    expect(failed.getAttribute(STATUS)).toBe('error');
    expect(failed.querySelector(`[${RETRY}]`)).toBeNull();
  });

  it('聚合译文段数少于块数时，剩余块标为可重试失败并可单独重发', () => {
    document.body.innerHTML = `
      <p id="a">The first paragraph of the article.</p>
      <p id="b">The second paragraph of the article.</p>
    `;
    const { sent, translator } = setup();

    translator.start();
    translator.handleDone(sent[0]!.requestId, '只有一段译文');

    expect(partsOf('a')[0]?.textContent).toBe('只有一段译文');

    const unaligned = partsOf('b')[0] as HTMLElement;
    expect(unaligned.getAttribute(STATUS)).toBe('error');
    expect(unaligned.textContent).toContain('译文未能与原文对齐');

    (unaligned.querySelector(`[${RETRY}]`) as HTMLElement).click();

    expect(sent).toHaveLength(2);
    expect(sent[1]?.text).toBe('The second paragraph of the article.');

    translator.handleDone(sent[1]!.requestId, '第二段译文');
    expect(unaligned.textContent).toBe('第二段译文');
  });
});

describe('视口懒加载与动态新增正文', () => {
  it('未进入视口的分组不发请求，进入视口后按需调度', () => {
    document.body.innerHTML = `
      <p id="a">The first paragraph of the article.</p>
      <p id="b">The second paragraph of the article.</p>
    `;
    const { sent, observed, translator, enterViewport } = setup({ lazy: true });

    translator.start();

    expect(sent).toEqual([]);
    expect(observed).toHaveLength(1);
    expect(document.querySelectorAll(`[${TRANSLATION}]`)).toHaveLength(0);

    enterViewport(observed[0] as HTMLElement);

    expect(sent).toHaveLength(1);
    expect(document.querySelectorAll(`[${TRANSLATION}]`)).toHaveLength(2);
  });

  it('懒加载排队中的分组在重新扫描时不重复入队：进入视口后只发一次请求、只建一次占位', () => {
    document.body.innerHTML = `
      <p id="a">The first paragraph of the article.</p>
      <p id="b">The second paragraph of the article.</p>
    `;
    const { sent, observed, translator, enterViewport } = setup({ lazy: true });

    translator.start();
    // 页面动态新增正文触发重扫：此时两块仍在排队，尚未打上已译标记
    translator.rescan();

    expect(observed).toHaveLength(1);

    enterViewport(observed[0] as HTMLElement);

    expect(sent).toHaveLength(1);
    expect(document.querySelectorAll(`[${TRANSLATION}]`)).toHaveLength(2);
    expect(document.querySelectorAll(`[${PART}]`)).toHaveLength(2);
  });

  it('分组调度完成后解除视口观察，停止时解除仍在排队的观察', () => {
    document.body.innerHTML = '<p id="a">The first paragraph of the article.</p>';
    const { observed, unobserved, translator, enterViewport } = setup({ lazy: true });

    translator.start();
    const first = observed[0] as HTMLElement;

    enterViewport(first);
    expect(unobserved).toEqual([first]);

    // 页面新增正文后重新扫描：新分组仍在排队，尚未进入视口
    const appended = document.createElement('p');
    appended.id = 'b';
    appended.textContent = 'A paragraph appended after the page loaded.';
    document.body.appendChild(appended);
    translator.rescan();
    const queued = observed[1] as HTMLElement;

    translator.stop();

    // 停止时仍在排队的分组也要解除观察（disconnect 另做兜底）
    expect(unobserved).toEqual([first, queued]);
  });

  it('翻译开启期间重新扫描动态新增的正文', () => {
    document.body.innerHTML = '<p id="a">The first paragraph of the article.</p>';
    const { sent, translator } = setup();

    translator.start();
    const appended = document.createElement('p');
    appended.id = 'b';
    appended.textContent = 'A paragraph appended after the page loaded.';
    document.body.appendChild(appended);

    translator.rescan();

    expect(sent).toHaveLength(2);
    expect(sent[1]?.text).toBe('A paragraph appended after the page loaded.');
  });

  it('停止后不再处理动态新增的正文', () => {
    document.body.innerHTML = '<p id="a">The first paragraph of the article.</p>';
    const { sent, translator } = setup();

    translator.start();
    translator.stop();

    const appended = document.createElement('p');
    appended.id = 'b';
    appended.textContent = 'A paragraph appended after the translation stopped.';
    document.body.appendChild(appended);

    translator.rescan();

    expect(sent).toHaveLength(1);
  });
});

describe('停止与触顶后的回滚', () => {
  it('停止时回滚未完成的占位并取消已译标记，已填充的译文保留', () => {
    document.body.innerHTML = `
      <p id="a">The first paragraph of the article.</p>
      <p id="b">The second paragraph of the article.</p>
    `;
    const { sent, translator } = setup({ maxSegmentChars: 40 });

    translator.start();
    translator.handleDone(sent[0]!.requestId, '第一段译文');

    translator.stop();

    expect(partsOf('a')[0]?.textContent).toBe('第一段译文');
    expect(document.getElementById('a')?.hasAttribute(TRANSLATED)).toBe(true);
    expect(document.getElementById('b')?.hasAttribute(TRANSLATED)).toBe(false);
    expect(document.getElementById('b')?.nextElementSibling).toBeNull();

    // 再次触发：未完成的块重新翻译，已完成的块跳过
    translator.start();
    expect(sent).toHaveLength(3);
    expect(sent[2]?.text).toBe('The second paragraph of the article.');
  });
});

describe('Shadow DOM 样式注入与完整回滚', () => {
  it('译文样式注入到块所属的 Shadow Root，关闭时随译文块一并移除', () => {
    document.body.innerHTML = '<div id="host"></div>';
    const host = document.getElementById('host') as HTMLElement;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<p id="inner">A paragraph rendered inside a shadow root.</p>';
    const { translator } = setup();

    translator.start();

    expect(shadow.querySelector(`style[${STYLE}]`)).not.toBeNull();
    expect(document.querySelector(`style[${STYLE}]`)).toBeNull();
    expect(
      (shadow.querySelector('#inner') as HTMLElement).nextElementSibling?.getAttribute(TRANSLATION),
    ).toBe('true');

    translator.close();

    expect(shadow.querySelector(`style[${STYLE}]`)).toBeNull();
    expect(shadow.querySelector(`[${TRANSLATION}]`)).toBeNull();
    expect(shadow.querySelector(`[${TRANSLATED}]`)).toBeNull();
  });

  it('关闭翻译后 DOM 与撑开前完全一致，无任何残留', () => {
    document.body.innerHTML = `
      <div id="clipped" style="max-height: 80px; overflow: hidden; color: red;">
        <p id="a">A paragraph inside a height limited container.</p>
        <p id="b">Another paragraph inside the same container.</p>
      </div>
      <div id="host"></div>
    `;
    const host = document.getElementById('host') as HTMLElement;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<p id="inner">A paragraph rendered inside a shadow root.</p>';
    const before = document.documentElement.outerHTML;
    const shadowBefore = shadow.innerHTML;
    const { sent, translator } = setup();

    translator.start();
    for (const segment of sent) translator.handleChunk(segment.requestId, '增量');
    translator.handleError(sent[0]!.requestId, '失败文案', true);
    expect(document.getElementById('clipped')?.hasAttribute('data-snapword-expanded')).toBe(true);

    translator.close();

    expect(document.documentElement.outerHTML).toBe(before);
    expect(shadow.innerHTML).toBe(shadowBefore);
    expect(document.querySelectorAll(`[${TRANSLATION}]`)).toHaveLength(0);
    expect(document.querySelectorAll(`[${TRANSLATED}]`)).toHaveLength(0);
    expect(document.querySelectorAll(`[${STYLE}]`)).toHaveLength(0);
    expect(document.querySelectorAll('[data-snapword-expanded]')).toHaveLength(0);
    expect(getComputedStyle(document.getElementById('clipped') as HTMLElement).maxHeight).toBe(
      '80px',
    );
  });

  it('关闭后可重新翻译，页面不残留上一次的状态', () => {
    document.body.innerHTML = '<p id="a">A paragraph that will be translated twice.</p>';
    const { sent, translator } = setup();

    translator.start();
    translator.close();
    translator.start();

    expect(sent).toHaveLength(2);
    expect(document.querySelectorAll(`[${TRANSLATION}]`)).toHaveLength(1);
  });
});
