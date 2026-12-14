import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveCardEscapeAction } from '@/features/card/lib/escape-priority';

const cardFeatureSource = readFileSync('packages/renderer/src/features/card/index.tsx', 'utf-8');
const bubbleSource = readFileSync(
  'packages/renderer/src/features/card/components/CardEditBubble/index.tsx',
  'utf-8',
);

describe('卡片 Esc 关闭与重译气泡优先级（spec #93 §4 / #98）', () => {
  describe('resolveCardEscapeAction: 一次 Esc 只做一件事', () => {
    it('无气泡时 Esc 关闭卡片', () => {
      expect(resolveCardEscapeAction({ key: 'Escape', bubbleOpen: false })).toBe('hide-card');
    });

    it('重译气泡展开时 Esc 只收气泡（气泡先收下拉再收气泡），卡片不得越级关窗', () => {
      expect(resolveCardEscapeAction({ key: 'Escape', bubbleOpen: true })).toBe('ignore');
    });

    it('非 Esc 按键一律不关卡片', () => {
      for (const key of ['Enter', 'a', 'Tab', 'Esc']) {
        expect(resolveCardEscapeAction({ key, bubbleOpen: false }), key).toBe('ignore');
      }
    });
  });

  describe('CardFeature 窗口级监听装配', () => {
    it('在 document 上监听 keydown（与气泡同层），命中后调用 hideCard', () => {
      expect(cardFeatureSource).toContain("document.addEventListener('keydown'");
      expect(cardFeatureSource).toContain("document.removeEventListener('keydown'");
      expect(cardFeatureSource).toContain('resolveCardEscapeAction');
      expect(cardFeatureSource).toContain('hideCard');
    });

    it('判据是「气泡是否在 DOM 中」而非 event.defaultPrevented（同为 document 层监听时注册顺序不可靠）', () => {
      expect(cardFeatureSource).toContain('card-retranslate-bubble');
      expect(cardFeatureSource).not.toContain('defaultPrevented');
    });

    it('自动防误关浮条（auto_pin 副作用）已整体退场', () => {
      expect(cardFeatureSource).not.toContain('autoPinNotice');
      expect(cardFeatureSource).not.toContain('已拖离原位');
    });
  });

  describe('CardEditBubble 仍然独占「先收气泡」这一跳', () => {
    it('消费 Esc 时阻止默认行为与冒泡，避免卡片同时响应', () => {
      expect(bubbleSource).toMatch(
        /if \(event\.key === 'Escape'\) \{\s*event\.preventDefault\(\);\s*event\.stopPropagation\(\);/,
      );
      expect(bubbleSource).toContain('card-retranslate-bubble');
    });
  });
});
