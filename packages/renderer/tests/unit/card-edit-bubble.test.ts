import { readFileSync } from 'node:fs';
import type { PersonaDto } from '@app/shared/schemas/personas';
import type { TranslationInput } from '@app/shared/schemas/translate';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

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

import { CardBottomBar } from '@/features/card/components/CardBottomBar';
import { CardEditBubble } from '@/features/card/components/CardEditBubble';
import {
  buildModelChoices,
  buildTranslationPayload,
  resolveInitialModelRef,
} from '@/features/card/lib/retranslate';

const openEndedPersonas: PersonaDto[] = [
  {
    id: 'sys-default',
    name: '通用技术',
    prompt: '精通计算机科学与主流软硬件开发的技术专家',
    isSystem: true,
    isDefault: true,
    sortOrder: 0,
    createdAt: '',
    updatedAt: '',
    rev: 0,
    deletedAt: null,
    originDevice: 'local',
  },
  {
    id: 'academic',
    name: '学术论文',
    prompt: '学术期刊风格译者',
    isSystem: false,
    isDefault: false,
    sortOrder: 1,
    createdAt: '',
    updatedAt: '',
    rev: 0,
    deletedAt: null,
    originDevice: 'local',
  },
  {
    id: 'finance',
    name: '金融研报',
    prompt: '二级市场分析师视角',
    isSystem: false,
    isDefault: false,
    sortOrder: 2,
    createdAt: '',
    updatedAt: '',
    rev: 0,
    deletedAt: null,
    originDevice: 'local',
  },
  {
    id: 'biomed',
    name: '生物医药',
    prompt: '临床研究与生命科学视角',
    isSystem: false,
    isDefault: false,
    sortOrder: 3,
    createdAt: '',
    updatedAt: '',
    rev: 0,
    deletedAt: null,
    originDevice: 'local',
  },
];

const baseProps = {
  mode: 'word' as const,
  contentToCopy: 'ephemeral',
  isLoading: false,
  isStopped: false,
  isFavorite: false,
  initialText: 'ephemeral',
  activePersonaId: 'sys-default',
  personas: openEndedPersonas,
  onStop: vi.fn(),
  onRetry: vi.fn(),
  onToggleFavorite: vi.fn(),
  onUpdateFavorite: vi.fn(),
  onRetranslate: vi.fn(),
};

const openaiProvider: ModelProviderDto = {
  id: 'prov-openai',
  name: 'OpenAI',
  protocol: 'openai-compatible',
  baseUrl: 'https://api.openai.com/v1',
  models: ['gpt-4.1-mini', 'gpt-4.1'],
  apiKeyStatus: { configured: true, masked: 'sk-…1234', source: 'manual' },
};

const typesafeProvider: ModelProviderDto = {
  id: 'prov-typesafe',
  name: 'TypeSafe AI (System One)',
  protocol: 'typesafe-systemone',
  baseUrl: 'https://api.typesafe.ai',
  models: ['jev-latest'],
  apiKeyStatus: { configured: false, masked: '', source: 'unset' },
};

const ollamaProvider: ModelProviderDto = {
  id: 'prov-ollama',
  name: 'Ollama',
  protocol: 'openai-compatible',
  baseUrl: 'http://localhost:11434/v1',
  models: ['qwen2.5:7b'],
  apiKeyStatus: { configured: false, masked: '', source: 'unset' },
};

const openEndedProviders: ModelProviderDto[] = [openaiProvider, typesafeProvider, ollamaProvider];

describe('Card 重译气泡模型下拉与 modelOverride 临时重译 (#70 / ADR-0013)', () => {
  it('模型下拉仅列出具备 translate 能力的模型：typesafe-systemone（仅 judge 能力）被过滤', () => {
    const choices = buildModelChoices(openEndedProviders);

    expect(choices.map((choice) => choice.modelId)).toEqual([
      'gpt-4.1-mini',
      'gpt-4.1',
      'qwen2.5:7b',
    ]);
    expect(choices.every((choice) => choice.providerId !== 'prov-typesafe')).toBe(true);
    expect(JSON.stringify(choices)).not.toContain('jev-latest');
  });

  it('服务商池为空时模型下拉为空集（气泡内以「暂无可用模型」兜底展示）', () => {
    expect(buildModelChoices([])).toEqual([]);
  });

  it('初始模型指派有效时保留；指派指向 typesafe-systemone 或不存在时回退首个可用模型', () => {
    const choices = buildModelChoices(openEndedProviders);

    expect(
      resolveInitialModelRef(choices, { providerId: 'prov-openai', modelId: 'gpt-4.1' }),
    ).toEqual({ providerId: 'prov-openai', modelId: 'gpt-4.1' });
    expect(
      resolveInitialModelRef(choices, { providerId: 'prov-typesafe', modelId: 'jev-latest' }),
    ).toEqual({ providerId: 'prov-openai', modelId: 'gpt-4.1-mini' });
    expect(resolveInitialModelRef(choices, undefined)).toEqual({
      providerId: 'prov-openai',
      modelId: 'gpt-4.1-mini',
    });
    expect(resolveInitialModelRef([], undefined)).toBeUndefined();
  });

  it('重译请求入参携带 modelOverride（仅本次生效），且不携带任何场景指派写回字段', () => {
    const payload: TranslationInput = buildTranslationPayload({
      text: 'ephemeral',
      context: '',
      mode: 'word',
      personaId: 'sys-default',
      personaName: '通用技术',
      persona: '精通计算机科学与主流软硬件开发的技术专家',
      modelOverride: { providerId: 'prov-openai', modelId: 'gpt-4.1' },
    });

    expect(payload.modelOverride).toEqual({ providerId: 'prov-openai', modelId: 'gpt-4.1' });
    expect(payload).not.toHaveProperty('primaryModel');
    expect(payload).not.toHaveProperty('judgeModel');
  });

  it('未选模型重译时入参不带 modelOverride，走全局场景指派链路', () => {
    const payload = buildTranslationPayload({
      text: 'ephemeral',
      context: '',
      mode: 'word',
      personaId: 'sys-default',
      personaName: '通用技术',
      persona: '精通计算机科学与主流软硬件开发的技术专家',
    });

    expect(payload.modelOverride).toBeUndefined();
  });

  it('气泡渲染「角色/模型」并排下拉 + 仅本次生效轻提示，选中模型以服务商 · 模型 ID 呈现', () => {
    const html = renderToStaticMarkup(
      createElement(CardEditBubble, {
        initialValue: 'ephemeral',
        initialPersonaId: 'academic',
        personas: openEndedPersonas,
        modelProviders: openEndedProviders,
        initialModelRef: { providerId: 'prov-openai', modelId: 'gpt-4.1' },
        onClose: vi.fn(),
        onSubmit: vi.fn(),
      }),
    );

    expect(html).toContain('data-testid="retranslate-model-trigger"');
    expect(html).toContain('模型：OpenAI · gpt-4.1');
    expect(html).toContain('仅本次生效');
    expect(html).toContain('data-testid="retranslate-persona-trigger"');
    expect(html).toContain('角色：学术论文');
    // 440×320 气泡尺寸契约
    expect(html).toContain('w-[440px]');
    expect(html).toContain('h-[320px]');
    // typesafe-systemone 不出现在下拉触发器文案
    expect(html).not.toContain('jev-latest');
    expect(html).not.toContain('TypeSafe');
  });

  it('初始模型以惰性初始化解析，渲染期间不得调用 setState（避免额外渲染与过期选中项）', () => {
    const bubbleSource = readFileSync(
      'packages/renderer/src/features/card/components/CardEditBubble/index.tsx',
      'utf-8',
    );
    // 渲染期间 setState 违反 React 规范；改为 useState 惰性初始化 + 依赖变化时同步
    expect(bubbleSource).not.toMatch(
      /if \(selectedModelRef === undefined\)[\s\S]{0,200}?setSelectedModelRef/,
    );
    expect(bubbleSource).toContain('resolveInitialModelRef');
    expect(bubbleSource).toContain('useEffect');
  });

  it('气泡内以内联区呈现 INVALID_ARGUMENT / MODEL_NOT_CONFIGURED 文案并支持消隐', () => {
    const html = renderToStaticMarkup(
      createElement(CardEditBubble, {
        initialValue: 'ephemeral',
        personas: openEndedPersonas,
        modelProviders: openEndedProviders,
        error: '还没有配置主翻译模型 · 请前往设置页的「模型与接口」添加服务商并完成场景指派',
        onClose: vi.fn(),
        onSubmit: vi.fn(),
      }),
    );

    expect(html).toContain('还没有配置主翻译模型');
    expect(html).toContain('data-testid="retranslate-bubble-error"');
  });

  it('底栏与卡片装配把 modelOverride 透传到重译调用，且不写回全局指派', () => {
    const bottomBarSource = readFileSync(
      'packages/renderer/src/features/card/components/CardBottomBar/index.tsx',
      'utf-8',
    );
    const cardSource = readFileSync('packages/renderer/src/features/card/index.tsx', 'utf-8');
    const hookSource = readFileSync(
      'packages/renderer/src/features/card/hooks/useCardTranslation.ts',
      'utf-8',
    );

    // onSubmit 扩展第三形参 modelOverride 并透传（空白容忍正则：biome 100 列可能折行）
    expect(bottomBarSource).toMatch(
      /onSubmit=\{\(text, personaId, modelOverride\) =>\s*onRetranslate\?\.\(text, personaId, modelOverride\)\s*\}/,
    );
    // 卡片把 modelOverride 交给 triggerTranslate，且气泡错误仅呈现于气泡内
    expect(cardSource).toContain('modelOverride');
    expect(cardSource).toContain('bubbleError');
    // hook 重译入口带 modelOverride 形参，且绝不调用指派写回通道
    expect(hookSource).toContain('targetModelOverride');
    expect(hookSource).not.toContain('updateModelAssignments');
    expect(hookSource).not.toContain('config.update');
    // 重译必须保留当前语境句（否则单词重译退化为无语境基础义）
    expect(hookSource).not.toMatch(/triggerTranslate\(\s*targetText,\s*''/);
    expect(hookSource).toMatch(/targetContext/);
  });

  it('卡片装配把当前 context 传给重译入口（不丢语境句）', () => {
    const cardSource = readFileSync('packages/renderer/src/features/card/index.tsx', 'utf-8');
    const hookSource = readFileSync(
      'packages/renderer/src/features/card/hooks/useCardTranslation.ts',
      'utf-8',
    );

    // 卡片侧：handleRetranslate 把 context 传入 retranslateFromBubble
    expect(cardSource).toMatch(/retranslateFromBubble\(\s*nextText,\s*context/);
    // hook 侧：签名含 targetContext 形参且转发给 triggerTranslate
    expect(hookSource).toMatch(/targetContext\s*[,:)]/);
    expect(hookSource).not.toContain("triggerTranslate(targetText, ''");
  });
});

describe('Card 重译气泡与底栏收敛 (#49 / ADR-0010)', () => {
  it('默认不渲染重译输入气泡，底栏收敛为「重译 / 复制 / 收藏」且无旧「改词」与重复展开入口', () => {
    const html = renderToStaticMarkup(createElement(CardBottomBar, baseProps));
    expect(html).toContain('重译');
    expect(html).toContain('复制');
    expect(html).toContain('收藏');
    expect(html).toContain('no-drag');
    expect(html).not.toContain('改词');
    expect(html).not.toContain('在主窗口展开');
    // 气泡未挂载：不出现输入框（aria-label="重译输入框"）
    expect(html).not.toContain('重译输入框');
  });

  it('已收藏单词态展示「已收藏」高亮入口并保持无边框 no-drag 契约', () => {
    const html = renderToStaticMarkup(
      createElement(CardBottomBar, {
        ...baseProps,
        isFavorite: true,
      }),
    );
    expect(html).toContain('已收藏');
    expect(html).toContain('text-warning-text');
    expect(html).toContain('no-drag');
  });

  it('气泡挂载后预填当前文本，呈现单行输入 + 「重译」主按钮 + 开放翻译角色选择入口', () => {
    const html = renderToStaticMarkup(
      createElement(CardEditBubble, {
        initialValue: 'ephemeral',
        initialPersonaId: 'academic',
        personas: openEndedPersonas,
        onClose: vi.fn(),
        onSubmit: vi.fn(),
      }),
    );
    expect(html).toContain('重译输入框');
    expect(html).toContain('value="ephemeral"');
    expect(html).toContain('重译');
    expect(html).toContain('角色：学术论文');
    expect(html).toContain('data-testid="retranslate-persona-trigger"');
    expect(html).toContain('rounded-panel');
    expect(html).toContain('shadow-popover');
    expect(html).toContain('no-drag');
    expect(html).toContain('Enter 提交 · Esc 收起');
  });
});
