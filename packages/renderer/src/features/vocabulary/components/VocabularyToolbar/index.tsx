import {
  ClearOutlined,
  DownloadOutlined,
  SearchOutlined,
  SortAscendingOutlined,
  SortDescendingOutlined,
} from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Input, Modal, Radio, Select, Tooltip } from 'antd';
import { memo, useState } from 'react';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _VocabularyToolbar = (props: VocabularyToolbarProps) => {
  useLingui();
  // ① 变量声明、解构
  const {
    total,
    search,
    onSearchChange,
    selectedTag,
    onTagChange,
    availableTags,
    sort,
    onSortChange,
    onExportCsv,
    onClearAll,
  } = props;

  // ② 组件状态
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [confirmInput, setConfirmInput] = useState('');

  // ⑤ 逻辑处理函数
  const handleConfirmClear = () => {
    if (confirmInput.trim().toLowerCase() === 'delete') {
      onClearAll();
      setClearModalOpen(false);
      setConfirmInput('');
    }
  };

  // ⑦ 组件渲染：纯空态且无筛选条件时隐藏辅助工具栏（§8.4）
  if (total === 0 && !search && !selectedTag) {
    return null;
  }

  return (
    <div className="shrink-0 flex flex-col gap-2 pb-3 border-b border-border/60 select-none">
      {/* 搜索与筛选 */}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          size="small"
          placeholder={t`搜索单词或释义...`}
          prefix={<SearchOutlined className="text-foreground-secondary" />}
          allowClear
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          className="flex-1 min-w-36"
        />

        {availableTags.length > 0 && (
          <Select
            size="small"
            placeholder={t`筛选标签`}
            allowClear
            value={selectedTag}
            onChange={onTagChange}
            className="min-w-28"
            options={availableTags.map((tagName) => ({ label: tagName, value: tagName }))}
          />
        )}
      </div>

      {/* 排序与导出/清空操作 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Radio.Group
          value={sort}
          onChange={(e) => onSortChange(e.target.value)}
          optionType="button"
          buttonStyle="solid"
          size="small"
        >
          <Radio.Button value="time">
            <SortDescendingOutlined className="mr-1" />
            {t`时间`}
          </Radio.Button>
          <Radio.Button value="alpha">
            <SortAscendingOutlined className="mr-1" />
            {t`字母`}
          </Radio.Button>
        </Radio.Group>

        <div className="flex items-center gap-1.5">
          <Tooltip title={t`导出 CSV`}>
            <Button
              size="small"
              icon={<DownloadOutlined />}
              onClick={onExportCsv}
              disabled={total === 0}
            >
              {t`导出 CSV`}
            </Button>
          </Tooltip>

          <Button
            size="small"
            danger
            icon={<ClearOutlined />}
            onClick={() => {
              setConfirmInput('');
              setClearModalOpen(true);
            }}
            disabled={total === 0}
          >
            {t`清空`}
          </Button>
        </div>
      </div>

      {/* 清空二次确认弹窗 (要求输入 delete) */}
      <Modal
        title={t`清空生词本确认`}
        open={clearModalOpen}
        onCancel={() => setClearModalOpen(false)}
        footer={[
          <Button key="cancel" size="small" onClick={() => setClearModalOpen(false)}>
            {t`取消`}
          </Button>,
          <Button
            key="delete"
            size="small"
            danger
            type="primary"
            disabled={confirmInput.trim().toLowerCase() !== 'delete'}
            onClick={handleConfirmClear}
          >
            {t`确认清空`}
          </Button>,
        ]}
      >
        <p className="text-sm text-foreground-secondary mb-3">
          {t`清空后将隐藏生词本中全部 ${total} 个单词（5 秒内仍可在底部撤销）。请输入`}{' '}
          <strong className="text-danger font-mono font-semibold">delete</strong> {t`以确认操作：`}
        </p>
        <Input
          size="small"
          placeholder={t`输入 delete`}
          value={confirmInput}
          onChange={(e) => setConfirmInput(e.target.value)}
          onPressEnter={handleConfirmClear}
        />
      </Modal>
    </div>
  );
};

// 4. Props 类型定义
export interface VocabularyToolbarProps {
  total: number;
  search: string;
  onSearchChange: (val: string) => void;
  selectedTag: string | undefined;
  onTagChange: (tag: string | undefined) => void;
  availableTags: string[];
  sort: 'time' | 'alpha';
  onSortChange: (sort: 'time' | 'alpha') => void;
  onExportCsv: () => void;
  onClearAll: () => void;
}

// 5. 导出与 Memo
export const VocabularyToolbar = memo(_VocabularyToolbar);
