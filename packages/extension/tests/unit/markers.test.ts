// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { hasPageOwnedMutation } from '../../src/content/markers';

const TRANSLATION = 'data-snapword-translation';
const PART = 'data-snapword-part';
const STYLE = 'data-snapword-style';
const NOTICE = 'data-snapword-notice';

/** 用真实 MutationObserver 采集一次写入产生的记录（与 content-script 的观察选项一致）。 */
function collectMutations(mutate: () => void): MutationRecord[] {
  const observer = new MutationObserver(() => {});
  observer.observe(document.documentElement, { childList: true, subtree: true });
  mutate();
  const records = observer.takeRecords();
  observer.disconnect();
  return records;
}

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('动态正文重扫判据：扩展自有写入不触发重扫', () => {
  it('扩展插入译文块与占位不算页面写入', () => {
    document.body.innerHTML = '<p id="a">The first paragraph of the article.</p>';
    const block = document.getElementById('a') as HTMLElement;

    const records = collectMutations(() => {
      const translation = document.createElement('div');
      translation.setAttribute(TRANSLATION, 'true');
      const part = document.createElement('div');
      part.setAttribute(PART, 'true');
      translation.appendChild(part);
      block.insertAdjacentElement('afterend', translation);
    });

    expect(records.length).toBeGreaterThan(0);
    expect(hasPageOwnedMutation(records)).toBe(false);
  });

  it('流式增量写入占位文本不算页面写入', () => {
    document.body.innerHTML = `
      <p id="a">The first paragraph of the article.</p>
      <div ${TRANSLATION}="true"><div ${PART}="true" id="part"></div></div>
    `;
    const part = document.getElementById('part') as HTMLElement;

    const records = collectMutations(() => {
      part.appendChild(document.createTextNode('第一'));
      part.appendChild(document.createTextNode('部分'));
    });

    expect(records.length).toBeGreaterThan(0);
    expect(hasPageOwnedMutation(records)).toBe(false);
  });

  it('注入样式表与一次性提示不算页面写入', () => {
    const records = collectMutations(() => {
      const style = document.createElement('style');
      style.setAttribute(STYLE, 'true');
      document.head.appendChild(style);

      const notice = document.createElement('div');
      notice.setAttribute(NOTICE, 'true');
      document.body.appendChild(notice);
    });

    expect(records.length).toBeGreaterThan(0);
    expect(hasPageOwnedMutation(records)).toBe(false);
  });

  it('页面新增正文段落触发重扫', () => {
    const records = collectMutations(() => {
      const appended = document.createElement('p');
      appended.textContent = 'A paragraph appended after the page loaded.';
      document.body.appendChild(appended);
    });

    expect(hasPageOwnedMutation(records)).toBe(true);
  });

  it('页面写入与扩展写入同批到达时仍触发重扫', () => {
    const block = document.createElement('p');
    block.textContent = 'The first paragraph of the article.';
    document.body.appendChild(block);

    const records = collectMutations(() => {
      const translation = document.createElement('div');
      translation.setAttribute(TRANSLATION, 'true');
      block.insertAdjacentElement('afterend', translation);

      const appended = document.createElement('p');
      appended.textContent = 'A paragraph appended after the page loaded.';
      document.body.appendChild(appended);
    });

    expect(hasPageOwnedMutation(records)).toBe(true);
  });
});
