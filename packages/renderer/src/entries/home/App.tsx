import { memo, useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { CommandPalette } from '@/components/layout/CommandPalette';
import { Header } from '@/components/layout/Header';
import { HintBar } from '@/components/layout/HintBar';
import { HistoryFeature } from '@/features/history';
import { SettingsFeature } from '@/features/settings';
import { TranslationFeature } from '@/features/translation';
import { VocabularyFeature } from '@/features/vocabulary';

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

/**
 * 应用主界面壳层（方案 C）：一体化顶栏 + 命令面板 + 底部快捷键提示条。
 */
const _App = () => {
  const [location] = useLocation();
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Ctrl/Cmd + K 打开命令面板
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const renderContent = () => {
    switch (location) {
      case '/settings':
        return <SettingsFeature />;
      case '/vocabulary':
        return <VocabularyFeature />;
      case '/history':
        return <HistoryFeature />;
      default:
        return <TranslationFeature />;
    }
  };

  const isSplitScrollRoute = location === '/history' || location === '/vocabulary';

  return (
    <div className="h-screen flex flex-col bg-background text-foreground selection:bg-primary/20">
      {/* App Header & Navigation */}
      <Header onOpenPalette={() => setPaletteOpen(true)} />
      <NavigationLogger />

      {/* Main Content Area */}
      <main className="relative flex-1 min-h-0 w-full overflow-hidden">
        {isSplitScrollRoute ? (
          <div className="h-full w-full overflow-hidden flex flex-col">
            <div className="max-w-7xl w-full flex-1 min-h-0 mx-auto p-6 flex flex-col">
              {renderContent()}
            </div>
          </div>
        ) : (
          <div className="h-full w-full overflow-y-auto stable-scrollbar">
            <div className="max-w-7xl mx-auto p-6">{renderContent()}</div>
          </div>
        )}
      </main>

      {/* 底部快捷键提示条 */}
      <HintBar />

      {/* Ctrl+K 命令面板（窗口内浮层，非独立窗口） */}
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
};

export const App = memo(_App);
