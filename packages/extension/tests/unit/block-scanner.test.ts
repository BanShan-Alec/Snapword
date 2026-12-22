// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { collectTranslatableBlocks } from '../../src/content/block-scanner';

function texts(blocks: HTMLElement[]): string[] {
  return blocks.map((block) => (block.textContent ?? '').replace(/\s+/g, ' ').trim());
}

describe('正文候选块扫描：噪声过滤', () => {
  it('提取正文段落，跳过代码块、脚本样式、隐藏节点与无意义片段', () => {
    document.body.innerHTML = `
      <article>
        <h2>Getting started with the extension</h2>
        <p>The quick brown fox jumps over the lazy dog.</p>
        <pre><code>const answer = 42;</code></pre>
        <p><code>inline code that fills the whole paragraph</code></p>
        <p>Use <code>npm install</code> to install the dependencies.</p>
        <script>console.log("script body text that is long enough");</script>
        <style>.foo { color: red; }</style>
        <p>1234567890</p>
        <p>https://example.com/docs/guide</p>
        <p>OK</p>
        <div contenteditable="true"><p>Editable paragraph that must be skipped.</p></div>
        <p hidden>Hidden paragraph that must be skipped.</p>
        <p style="display: none">Display none paragraph that must be skipped.</p>
        <p style="visibility: hidden">Invisible paragraph that must be skipped.</p>
        <p aria-hidden="true">Aria hidden paragraph that must be skipped.</p>
        <div style="display: none"><p>Paragraph inside a hidden container.</p></div>
      </article>
    `;

    expect(texts(collectTranslatableBlocks(document))).toEqual([
      'Getting started with the extension',
      'The quick brown fox jumps over the lazy dog.',
      'Use npm install to install the dependencies.',
    ]);
  });

  it('可编辑区的各种真值写法一律跳过，contenteditable="false" 的容器照常翻译', () => {
    document.body.innerHTML = `
      <article>
        <div contenteditable="plaintext-only"><p>Plaintext editable paragraph that must be skipped.</p></div>
        <div contenteditable="TRUE"><p>Uppercase editable paragraph that must be skipped.</p></div>
        <div contenteditable=""><p>Empty attribute editable paragraph that must be skipped.</p></div>
        <div contenteditable="false"><p>A paragraph inside a non editable container.</p></div>
      </article>
    `;

    expect(texts(collectTranslatableBlocks(document))).toEqual([
      'A paragraph inside a non editable container.',
    ]);
  });

  it('跳过已有译文块的节点，且只翻最内层块', () => {
    document.body.innerHTML = `
      <article>
        <p data-snapword-translated="true">Paragraph that was already translated.</p>
        <li>Original list item text.<div data-snapword-translation="true">已插入的译文</div></li>
        <div>Outer block with a paragraph inside.<p>Inner paragraph that owns the text.</p></div>
      </article>
    `;

    expect(texts(collectTranslatableBlocks(document))).toEqual([
      'Inner paragraph that owns the text.',
    ]);
  });
});

describe('正文候选块扫描：Shadow DOM 穿透与组合顺序', () => {
  it('遇到 shadowRoot 即递归，并按组合文档顺序返回候选块', () => {
    document.body.innerHTML = `
      <article>
        <p>First paragraph in the light DOM.</p>
        <div id="host"></div>
        <p>Third paragraph in the light DOM.</p>
      </article>
    `;
    const host = document.getElementById('host') as HTMLElement;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <p>Second paragraph inside the shadow root.</p>
      <div id="inner-host"></div>
    `;
    const innerHost = shadow.querySelector('#inner-host') as HTMLElement;
    const innerShadow = innerHost.attachShadow({ mode: 'open' });
    innerShadow.innerHTML = '<p>Nested shadow paragraph that is long enough.</p>';

    expect(texts(collectTranslatableBlocks(document))).toEqual([
      'First paragraph in the light DOM.',
      'Second paragraph inside the shadow root.',
      'Nested shadow paragraph that is long enough.',
      'Third paragraph in the light DOM.',
    ]);
  });

  it('shadow 内的噪声与隐藏节点同样被过滤', () => {
    document.body.innerHTML = '<div id="host"></div>';
    const host = document.getElementById('host') as HTMLElement;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <p>Shadow paragraph that should be translated.</p>
      <pre><code>const shadow = true;</code></pre>
      <p hidden>Shadow paragraph that must be skipped.</p>
      <p>1234567890</p>
    `;

    expect(texts(collectTranslatableBlocks(document))).toEqual([
      'Shadow paragraph that should be translated.',
    ]);
  });

  it('不跨 frame 遍历：同源 iframe 由 all_frames 的独立脚本负责', () => {
    document.body.innerHTML = `
      <p>Paragraph in the top frame document.</p>
      <iframe id="frame"></iframe>
    `;
    const frame = document.getElementById('frame') as HTMLIFrameElement;
    frame.contentDocument?.body.appendChild(
      Object.assign(document.createElement('p'), {
        textContent: 'Paragraph inside the same-origin iframe.',
      }),
    );

    expect(texts(collectTranslatableBlocks(document))).toEqual([
      'Paragraph in the top frame document.',
    ]);
  });
});
