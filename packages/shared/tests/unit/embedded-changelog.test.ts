import { changelogSchema } from '@app/shared/schemas/updater';
import type { Changelog } from '@app/shared/types/updater';
import {
  decodeEmbeddedChangelog,
  encodeEmbeddedChangelog,
} from '@app/shared/utils/changelog-codec';
import { describe, expect, it } from 'vitest';

const sampleChangelog: Changelog = {
  version: '1.16.0',
  sections: [
    {
      title: '🚀 新增特性',
      tier: 'primary',
      items: ['**settings:** 新功能 ([#110](https://example.com/pull/110))'],
    },
    { title: '📖 文档更新', tier: 'secondary', items: ['docs: 同步文档'] },
  ],
  hiddenCount: 1,
  truncatedCount: 0,
  fullLogUrl: 'https://github.com/test-owner/test-repo/blob/v1.16.0/CHANGELOG.md',
};

describe('内嵌 changelog 线格式（发布脚本写入 / 主进程读取）', () => {
  it('编码产物是单行 HTML 注释，base64 字符集不含注释终结符', () => {
    const encoded = encodeEmbeddedChangelog(sampleChangelog);
    expect(encoded).toMatch(/^<!--app-changelog:[A-Za-z0-9+/=]+-->$/);
    // base64 字符集不含 - 与 <，注释不可能提前终结
    const payload = encoded.slice('<!--app-changelog:'.length, '-->'.length * -1);
    expect(payload).not.toMatch(/[-<>]/);
    expect(encoded.split('\n')).toHaveLength(1);
  });

  it('编解码往返不丢失信息', () => {
    expect(decodeEmbeddedChangelog(encodeEmbeddedChangelog(sampleChangelog))).toEqual(
      sampleChangelog,
    );
  });

  it('正文里注释前后有其他内容也能提取', () => {
    const body = `📖 完整变更日志见 [CHANGELOG.md](https://example.com)\n${encodeEmbeddedChangelog(sampleChangelog)}\n## What's Changed\n`;
    expect(decodeEmbeddedChangelog(body)).toEqual(sampleChangelog);
  });

  it('无注释 / base64 非法 / JSON 非法 / 契约不符时返回 null，调用方自行回落', () => {
    expect(decodeEmbeddedChangelog('普通正文，无内嵌注释')).toBeNull();
    expect(decodeEmbeddedChangelog('<!--app-changelog:!!!非base64!!!-->')).toBeNull();
    expect(decodeEmbeddedChangelog('<!--app-changelog:bm90LWpzb24=-->')).toBeNull();
    // JSON 合法但缺 changelog 必填字段
    expect(decodeEmbeddedChangelog('<!--app-changelog:eyJ2ZXJzaW9uIjoiMS4wLjAifQ==-->')).toBeNull();
  });

  it('样例数据本身满足 changelog 契约（防止测试夹具漂移）', () => {
    expect(changelogSchema.safeParse(sampleChangelog).success).toBe(true);
  });
});
