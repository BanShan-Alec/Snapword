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

function createCardPropsWithSummary(summary: string | null) {
  return { ...createCardProps(), summary };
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

describe('设置页备份与迁移卡片瘦身定稿（#68 / ADR-0013）', () => {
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

describe('备份与迁移分组纸面化（Issue #83 / spec #74 §5）', () => {
  it('导出卡突出唯一实心主按钮，其余动作为纸面次级', () => {
    renderToStaticMarkup(createElement(BackupCard, createCardProps()));

    const primaryCount = backupCardSource.split('type="primary"').length - 1;
    expect(primaryCount).toBe(1);

    // 卡内不再用灰底凹槽块套内容，改纸面卡 + 发丝线行
    expect(backupCardSource).toContain('PaperCard');
    expect(backupCardSource).toContain('HairlineRow');
    expect(backupCardSource).not.toContain('bg-background-sunken');
    expect(backupCardSource).not.toContain('AppCard');
    // 页头由 SettingsGroupPage 提供，卡内不再重复标题
    expect(backupCardSource).not.toContain('settings-heading-backup');
  });

  it('导出卡展示当前可导出条数动态摘要，缺数据时整块隐藏', () => {
    const withSummary = renderToStaticMarkup(
      createElement(
        BackupCard,
        createCardPropsWithSummary('当前可导出：14 条生词、4 条术语、3 个角色及偏好设置'),
      ),
    );
    expect(withSummary).toContain('当前可导出：14 条生词、4 条术语、3 个角色及偏好设置');
    expect(withSummary).toContain('data-testid="backup-export-summary"');

    const withoutSummary = renderToStaticMarkup(
      createElement(BackupCard, createCardPropsWithSummary(null)),
    );
    expect(withoutSummary).not.toContain('当前可导出');
    expect(withoutSummary).not.toContain('backup-export-summary');
  });

  it('导出摘要取既有只读通道的当前条数，不新增任何 IPC 契约', () => {
    expect(useBackupSource).toContain('useIpc(IPC_CHANNELS.VOCABULARY_COUNT)');
    expect(useBackupSource).toContain('useIpc(IPC_CHANNELS.TERMS_LIST)');
    expect(useBackupSource).toContain('useIpc(IPC_CHANNELS.PERSONAS_LIST)');
    expect(useBackupSource).toContain('resolveExportSummary');
    // 导出 / 导入通道名称不得变动
    expect(useBackupSource).toContain('useIpc(IPC_CHANNELS.BACKUP_EXPORT');
    expect(useBackupSource).toContain('useIpc(IPC_CHANNELS.BACKUP_IMPORT');
  });

  it('导入预览弹窗改为宽弹窗 + 文件名胶囊 + 统计胶囊，彻底去表格', () => {
    const html = renderToStaticMarkup(createElement(BackupImportModal, createModalProps()));

    expect(capturedModals.at(-1)?.width).toBe(540);
    expect(backupModalSource).not.toContain('Descriptions');

    expect(html).toContain('data-testid="import-file-pill"');
    expect(html).toContain('snapword-backup.json');
    for (const testId of [
      'import-stat-vocabulary',
      'import-stat-terms',
      'import-stat-personas',
      'import-stat-settings',
    ]) {
      expect(html).toContain(`data-testid="${testId}"`);
    }
    expect(html).toContain('12 条');
    expect(html).toContain('3 条');
  });

  it('导入策略以两张整卡可点选卡承载，保留选择语义与说明文案', () => {
    const html = renderToStaticMarkup(createElement(BackupImportModal, createModalProps()));

    expect(html).toContain('data-testid="import-strategy-merge"');
    expect(html).toContain('data-testid="import-strategy-overwrite"');
    expect(backupModalSource).toContain('ChoiceCard');
    // 单选语义：选中态经 aria-pressed 暴露给辅助技术
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('智能合并（推荐）');
    expect(html).toContain('完整覆盖');
    // 重复套嵌的 Space direction="vertical" 普通 radio 列表已移除
    expect(backupModalSource).not.toContain('direction="vertical"');
    // 弹窗仍必须挂在 .no-drag 上（#74 复审：常量收敛到 lib/surface-style.ts 单一来源）
    expect(backupModalSource).toContain('SETTINGS_MODAL_CLASS_NAMES');
  });
});
