import { ArrowRightOutlined, BookOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button } from 'antd';
import { memo } from 'react';
import { useLocation } from 'wouter';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';
import { VOCAB_TAB_NAVIGATE_EVENT, VOCAB_TAB_STORAGE_KEY } from '../../lib/sections';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _GlossaryEntryCard = (_props: GlossaryEntryCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const [, navigate] = useLocation();

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生

  // ⑤ 逻辑处理函数
  const handleOpenGlossary = () => {
    try {
      sessionStorage.setItem(VOCAB_TAB_STORAGE_KEY, 'glossary');
    } catch {
      // 忽略受限存储异常
    }
    window.dispatchEvent(new CustomEvent(VOCAB_TAB_NAVIGATE_EVENT, { detail: 'glossary' }));
    navigate('/vocabulary');
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <section
      id="settings-section-glossary"
      data-settings-section="glossary"
      aria-labelledby="settings-heading-glossary"
      className="scroll-mt-4"
    >
      <AppCard
        title={
          <div id="settings-heading-glossary">
            <CardTitle
              icon={<BookOutlined />}
              title={t`术语表`}
              subtitle={t`维护句子翻译中的专业词条规则（保持不译或固定译法），导出备份时自动同步`}
            />
          </div>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-background-sunken p-3 text-xs">
          <div className="flex-1 min-w-48">
            <span className="block text-13 font-semibold text-foreground">
              {t`自定义术语保护与固定译法`}
            </span>
            <span className="mt-0.5 block max-w-prose text-xs text-foreground-secondary">
              {t`支持完全匹配、包含匹配与正则表达式，可随时新增、编辑、停用或删除；修改后对下一次句子翻译生效。`}
            </span>
          </div>
          <Button
            size="small"
            icon={<ArrowRightOutlined />}
            iconPlacement="end"
            data-testid="settings-open-glossary-btn"
            onClick={handleOpenGlossary}
          >
            {t`前往术语表管理`}
          </Button>
        </div>
      </AppCard>
    </section>
  );
};

// 4. Props 类型定义
export type GlossaryEntryCardProps = Record<string, never>;

// 5. 导出与 Memo
export const GlossaryEntryCard = memo(_GlossaryEntryCard);
