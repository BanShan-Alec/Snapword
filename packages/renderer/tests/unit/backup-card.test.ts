import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type {
  BackupImportMode,
  BackupPreview,
  SelectBackupResult,
} from '@app/shared/schemas/backup';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

vi.mock('@lingui/react', () => ({
  useLingui: () => ({}),
}));

const capturedButtons = vi.hoisted(() => [] as Array<{ children?: unknown; onClick?: () => void }>);

const capturedModals = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const OriginalButton = actual.Button;
  const SpyButton = (props: Record<string, unknown>) => {
    capturedButtons.push({
      children: props.children,
      onClick: props.onClick as (() => void) | undefined,
    });
    return createElement(OriginalButton, props);
  };
  const SpyModal = (props: Record<string, unknown>) => {
    capturedModals.push({ ...props });
    if (props.open !== true) return null;
    return createElement('section', null, props.title, props.children);
  };
  return {
    ...actual,
    Button: SpyButton,
    Modal: SpyModal,
  };
});

import { BackupCard } from '@/features/settings/components/BackupCard';
import { BackupImportModal } from '@/features/settings/components/BackupImportModal';

const backupCardSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/settings/components/BackupCard/index.tsx', import.meta.url),
  ),
  'utf8',
);

const backupModalSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/settings/components/BackupImportModal/index.tsx', import.meta.url),
  ),
  'utf8',
);

const useBackupSource = readFileSync(
  fileURLToPath(new URL('../../src/features/settings/hooks/useBackup.ts', import.meta.url)),
  'utf8',
);

const samplePreview: BackupPreview = {
  schemaVersion: 1,
  exportedAt: '2026-12-08T10:00:00.000Z',
  deviceId: 'device-a',
  vocabularyCount: 12,
  termCount: 3,
  personaCount: 2,
  settingCount: 5,
};

const sampleBackup: SelectBackupResult = {
  cancelled: false,
  filePath: 'C:\\Users\\demo\\snapword-backup.json',
  preview: samplePreview,
};

function createCardProps() {
  return {
    isExporting: false,
    isSelecting: false,
    isImporting: false,
    onExport: vi.fn(async () => true),
    onSelectBackup: vi.fn(async () => null),
    onImport: vi.fn(async () => null),
  };
}

function createModalProps(overrides?: {
  selectedBackup?: SelectBackupResult | null;
  importMode?: BackupImportMode;
}) {
  return {
    selectedBackup: overrides?.selectedBackup ?? sampleBackup,
    importMode: overrides?.importMode ?? 'merge',
    isImporting: false,
    onConfirm: vi.fn(async () => null),
    onModeChange: vi.fn(),
    onCancel: vi.fn(),
  };
}

beforeEach(() => {
  capturedButtons.length = 0;
  capturedModals.length = 0;
});

describe('设置页备份与迁移卡片瘦身定稿（#68 / ADR-0011）', () => {
  it('卡片说明文案明确快照不含 API Key，换机后重填即可', () => {
    const html = renderToStaticMarkup(createElement(BackupCard, createCardProps()));

    expect(html).toContain('导出备份包');
    expect(html).toContain('选择备份文件导入');
    expect(html).toContain('绝不含模型服务商与 API Key');
    expect(html).toContain('换机后重填');
  });

  it('卡片与源码中彻底不存在加密凭据开关与迁移口令残留', () => {
    const html = renderToStaticMarkup(createElement(BackupCard, createCardProps()));

    expect(html).not.toContain('迁移口令');
    expect(html).not.toContain('加密凭据');
    expect(html).not.toContain('type="password"');
    // 初始态不渲染导入确认弹窗
    expect(html).not.toContain('确认导入备份迁移包');

    for (const src of [backupCardSource, backupModalSource, useBackupSource]) {
      expect(src).not.toContain('passphrase');
      expect(src).not.toContain('Passphrase');
      expect(src).not.toContain('includeCredentials');
      expect(src).not.toContain('skipCredentials');
      expect(src).not.toContain('Input.Password');
      expect(src).not.toContain('encryptedCredentials');
      expect(src).not.toContain('迁移口令');
      expect(src).not.toContain('加密凭据');
    }
  });

  it('点击导出按钮触发无参 onExport 回调，点击导入按钮触发 onSelectBackup 回调', async () => {
    const props = createCardProps();
    renderToStaticMarkup(createElement(BackupCard, props));

    const exportButton = capturedButtons.find((btn) => btn.children === '导出备份包');
    expect(exportButton).toBeDefined();
    await exportButton?.onClick?.();
    expect(props.onExport).toHaveBeenCalledTimes(1);
    expect(props.onExport).toHaveBeenCalledWith();

    const selectButton = capturedButtons.find((btn) => btn.children === '选择备份文件导入');
    expect(selectButton).toBeDefined();
    await selectButton?.onClick?.();
    expect(props.onSelectBackup).toHaveBeenCalledTimes(1);
  });

  it('导入预览弹窗渲染统计预检与冲突模式选择，不出现任何口令输入框', () => {
    const html = renderToStaticMarkup(createElement(BackupImportModal, createModalProps()));

    expect(html).toContain('确认导入备份迁移包');
    expect(html).toContain('生词本');
    expect(html).toContain('12');
    expect(html).toContain('术语表');
    expect(html).toContain('翻译角色');
    expect(html).toContain('偏好设置');
    expect(html).toContain('智能合并（推荐）');
    expect(html).toContain('完整覆盖');
    expect(html).not.toContain('迁移口令');
    expect(html).not.toContain('加密凭据');
    expect(html).not.toContain('type="password"');
  });

  it('确认导入回调携带文件路径与当前冲突处理模式', async () => {
    const props = createModalProps();
    renderToStaticMarkup(createElement(BackupImportModal, props));

    const modal = capturedModals.at(-1);
    expect(modal?.open).toBe(true);
    await (modal!.onOk as () => Promise<void>)();
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
    expect(props.onConfirm).toHaveBeenCalledWith({
      filePath: 'C:\\Users\\demo\\snapword-backup.json',
      mode: 'merge',
    });
  });

  it('缺少文件路径时确认按钮禁用且确认回调不被触发', async () => {
    const props = createModalProps({
      selectedBackup: { cancelled: false, preview: samplePreview },
    });
    renderToStaticMarkup(createElement(BackupImportModal, props));

    const modal = capturedModals.at(-1);
    expect((modal!.okButtonProps as Record<string, unknown>).disabled).toBe(true);
    await (modal!.onOk as () => Promise<void>)();
    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it('完整覆盖模式展示危险确认按钮与覆盖警告', () => {
    const props = createModalProps({ importMode: 'overwrite' });
    const html = renderToStaticMarkup(createElement(BackupImportModal, props));

    const modal = capturedModals.at(-1);
    expect(modal?.okText).toBe('确认覆盖导入');
    expect((modal!.okButtonProps as Record<string, unknown>).danger).toBe(true);
    expect(html).toContain('完整覆盖将清空本机现有的生词本、术语表与自定义角色');
  });
});
