import { memo, useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { CommandPalette } from '@/components/layout/CommandPalette';
import { Header } from '@/components/layout/Header';
import { HintBar } from '@/components/layout/HintBar';
import { Sidebar } from '@/components/layout/Sidebar';
import {
  isLegacyHistoryRoute,
  PRIMARY_NAV_ROUTES,
  type PrimaryNavKey,
  readSidebarCollapsed,
  resolvePrimaryNav,
  resolveShellShortcutAction,
  writeSidebarCollapsed,
} from '@/components/layout/Sidebar/lib/sidebar';
import { SidebarSlotProvider } from '@/components/layout/Sidebar/SidebarSlotContext';
import { SettingsFeature } from '@/features/settings';
import { TranslationFeature } from '@/features/translation';
import { VocabularyFeature } from '@/features/vocabulary';
import { applyDeepLinkAction } from '@/lib/deep-link';
import { subscribeIpc } from '@/lib/ipc';
import { useAppStore } from '@/stores/useAppStore';

// 1. 私有常量

// 2. 可抽离的逻辑处理函数/组件
/**
 * 路由切换叙事：每次路径变化落一行 info（首次渲染即初始路由）。
 * 「崩溃前用户翻到过哪页」是排障叙事的核心线索，主进程看不到这条线。
 */
function NavigationLogger() {
  const [location] = useLocation();
  useEffect(() => {
    logger.info('Route changed', { path: location });
  }, [location]);
  return null;
}

// 3. 组件本体
/**
 * 主窗口统一外壳（ADR-0010 / 燕子编辑部 · 纸感版 v3）：
 * 46px 无框一体顶栏 + 可折叠左侧语境侧栏（244px ↔ 56px）+ 右侧内浮纸面画布 + 32px 底部提示条。
 */
const _App = () => {
  // ① 变量声明、解构
  const [location, navigate] = useLocation();
  const setPendingDeepLinkTranslate = useAppStore((s) => s.setPendingDeepLinkTranslate);

  // ② 组件状态
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => readSidebarCollapsed());
  const [translationSessionKey, setTranslationSessionKey] = useState(0);
  const mainRef = useRef<HTMLElement>(null);

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const activeNav = resolvePrimaryNav(location);
  const isSplitScrollRoute = activeNav === 'vocabulary';

  // ⑤ 逻辑处理函数
  const handleSelectNav = (nav: PrimaryNavKey) => {
    navigate(PRIMARY_NAV_ROUTES[nav]);
  };

  const handleToggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      writeSidebarCollapsed(next);
      return next;
    });
  };

  const handleNewTranslation = () => {
    navigate(PRIMARY_NAV_ROUTES.translation);
    setTranslationSessionKey((prev) => prev + 1);
    requestAnimationFrame(() => {
      mainRef.current?.querySelector('textarea')?.focus();
    });
  };

  // ⑥ 组件 Effect
  // 废弃旧版 /history 独立历史页路由：若历史链接带入则静默收敛到翻译页
  useEffect(() => {
    if (isLegacyHistoryRoute(location)) {
      navigate(PRIMARY_NAV_ROUTES.translation, { replace: true });
    }
  }, [location, navigate]);

  // 订阅自定义协议深链粘性通道（ADR-0018 / ADR-0005）：冷启动晚挂载零丢失，translate 只填不译
  useEffect(() => {
    return subscribeIpc('deepLink.onAction', (action) => {
      applyDeepLinkAction(action, {
        navigate,
        setPendingTranslate: setPendingDeepLinkTranslate,
        focusTranslateInput: () => {
          requestAnimationFrame(() => {
            const textarea = mainRef.current?.querySelector('textarea');
            if (textarea) {
              textarea.focus();
              const end = textarea.value.length;
              textarea.setSelectionRange(end, end);
            }
          });
        },
      });
    });
  }, [navigate, setPendingDeepLinkTranslate]);

  // 主窗口全局壳层快捷键（Ctrl+P / Ctrl+B / Ctrl+N / Ctrl+1~3；彻底移除 Ctrl+K 与 Ctrl+H）
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveShellShortcutAction(event);
      if (!action) return;

      event.preventDefault();
      switch (action) {
        case 'open-palette':
          setPaletteOpen((prev) => !prev);
          break;
        case 'toggle-sidebar':
          setSidebarCollapsed((prev) => {
            const next = !prev;
            writeSidebarCollapsed(next);
            return next;
          });
          break;
        case 'new-translation':
          navigate(PRIMARY_NAV_ROUTES.translation);
          setTranslationSessionKey((prev) => prev + 1);
          requestAnimationFrame(() => {
            mainRef.current?.querySelector('textarea')?.focus();
          });
          break;
        case 'nav-translation':
          navigate(PRIMARY_NAV_ROUTES.translation);
          break;
        case 'nav-vocabulary':
          navigate(PRIMARY_NAV_ROUTES.vocabulary);
          break;
        case 'nav-settings':
          navigate(PRIMARY_NAV_ROUTES.settings);
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate]);

  const renderContent = () => {
    switch (activeNav) {
      case 'settings':
        return <SettingsFeature />;
      case 'vocabulary':
        return <VocabularyFeature />;
      default:
        return <TranslationFeature key={translationSessionKey} />;
    }
  };

  // ⑦ 组件渲染
  return (
    <SidebarSlotProvider>
      <div
        data-testid="home-shell"
        className="h-screen w-screen flex flex-col bg-shell text-foreground overflow-hidden selection:bg-primary/20"
      >
        <Header
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={handleToggleSidebar}
          onOpenPalette={() => setPaletteOpen(true)}
          onNewTranslation={handleNewTranslation}
        />
        <NavigationLogger />

        <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
          <Sidebar
            activeNav={activeNav}
            collapsed={sidebarCollapsed}
            onSelectNav={handleSelectNav}
            onOpenPalette={() => setPaletteOpen(true)}
          />

          {/* 右侧内浮纸面画布：12px 圆角 + 1px 发丝线 + 暖黑轻影 + 右侧 8px 呼吸边 */}
          <div className="flex-1 min-w-0 min-h-0 pr-2 flex flex-col">
            <main
              ref={mainRef}
              data-testid="main-canvas"
              className="relative flex-1 min-h-0 min-w-0 overflow-hidden rounded-panel border border-split bg-canvas shadow-canvas flex flex-col"
            >
              {isSplitScrollRoute ? (
                <div className="h-full w-full min-h-0 overflow-hidden flex flex-col">
                  {renderContent()}
                </div>
              ) : (
                <div className="h-full w-full min-h-0 overflow-y-auto stable-scrollbar">
                  <div className="max-w-5xl mx-auto p-6">{renderContent()}</div>
                </div>
              )}
            </main>
          </div>
        </div>

        <HintBar />

        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      </div>
    </SidebarSlotProvider>
  );
};

// 4. Props 类型定义
export type AppProps = Record<string, never>;

// 5. 导出与 Memo
export const App = memo(_App);
