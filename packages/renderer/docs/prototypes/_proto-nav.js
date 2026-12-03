/**
 * 画布原型的评审导航条（仅用于本地评审，不进入产品运行时）。
 *
 * 为什么存在：6 张画布是各自独立的 1280×800 静态页，评审时来回翻文件很断思路。
 * 这里注入一条底部浮动导航，支持一键/键盘在 01–06 之间跳转，且不遮挡画面主体。
 *
 * 用法：在每张画布的 </body> 前引入 `<script src="./_proto-nav.js" defer></script>`。
 * 快捷键：1–6 直达 · ←/→ 上一张/下一张 · h 隐藏/显示导航条。
 * 只用内联样式，不依赖各画布自己的 Tailwind 配置，CDN 慢或离线时也能用。
 */
(() => {
  const CANVASES = [
    { file: '01-floating-trigger-and-card.html', no: '01', label: '划词触发 · 圆点与浮卡' },
    { file: '02-translation-workbench.html', no: '02', label: '桌面翻译工作台' },
    { file: '03-history-drawer.html', no: '03', label: '翻译页历史抽屉' },
    { file: '04-vocabulary.html', no: '04', label: '生词本' },
    { file: '05-settings.html', no: '05', label: '设置中心' },
    { file: '06-command-palette-and-edge-states.html', no: '06', label: '命令面板 · 浮卡边缘态' },
  ];

  const current = location.pathname.split('/').pop() || '';
  const currentIndex = CANVASES.findIndex((c) => c.file === current);
  if (currentIndex < 0) return;

  const FONT =
    '"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei UI", "Segoe UI", sans-serif';
  const MONO = '"JetBrains Mono", "Cascadia Code", Consolas, monospace';

  const bar = document.createElement('nav');
  bar.id = 'proto-nav';
  bar.setAttribute('aria-label', '画布原型导航');
  bar.style.cssText = [
    'position:fixed',
    'left:50%',
    'bottom:18px',
    'transform:translateX(-50%)',
    'display:flex',
    'align-items:center',
    'gap:2px',
    'padding:5px',
    'border-radius:999px',
    'background:#FFFFFF',
    'border:1px solid #E7E5E2',
    'box-shadow:0 6px 24px rgba(20,20,19,0.10)',
    'font-family:' + FONT,
    'font-size:12px',
    'line-height:1',
    'color:#141413',
    'z-index:2147483600',
    'user-select:none',
    '-webkit-user-select:none',
  ].join(';');

  const makeItem = (canvas, index, isActive) => {
    const link = document.createElement('a');
    link.href = './' + canvas.file;
    link.title = index + 1 + ' · ' + canvas.label + '（按 ' + (index + 1) + ' 直达）';
    link.textContent = canvas.no;
    link.style.cssText = [
      'display:inline-flex',
      'align-items:center',
      'justify-content:center',
      'min-width:34px',
      'height:26px',
      'padding:0 8px',
      'border-radius:999px',
      'text-decoration:none',
      'font-variant-numeric:tabular-nums',
      'transition:background-color 120ms ease,color 120ms ease',
      isActive
        ? 'background:#F7F1EB;color:#7D553B;font-weight:600;box-shadow:inset 0 0 0 1px #E7DAB6'
        : 'background:transparent;color:#6F6A63;font-weight:500',
    ].join(';');
    if (isActive) {
      link.setAttribute('aria-current', 'page');
    }
    if (!isActive) {
      link.onmouseenter = () => {
        link.style.background = '#F5F2EE';
        link.style.color = '#141413';
      };
      link.onmouseleave = () => {
        link.style.background = 'transparent';
        link.style.color = '#6F6A63';
      };
    }
    link.onclick = (event) => {
      event.preventDefault();
      location.href = './' + canvas.file;
    };
    return link;
  };

  const divider = () => {
    const span = document.createElement('span');
    span.style.cssText = 'width:1px;height:16px;background:#E7E5E2;margin:0 6px';
    return span;
  };

  CANVASES.forEach((canvas, index) => {
    if (index > 0) bar.appendChild(divider());
    bar.appendChild(makeItem(canvas, index, index === currentIndex));
  });

  const counter = document.createElement('span');
  counter.textContent = currentIndex + 1 + '/6';
  counter.style.cssText =
    'margin-left:8px;margin-right:4px;padding:0 6px;height:20px;display:inline-flex;align-items:center;' +
    'font-family:' +
    MONO +
    ';font-size:11px;color:#6F6A63;background:#F5F2EE;border-radius:4px';
  bar.appendChild(counter);

  const hint = document.createElement('span');
  hint.textContent = 'h 隐藏';
  hint.style.cssText =
    'margin-right:4px;font-family:' + MONO + ';font-size:11px;color:#A8A29E;letter-spacing:-0.2px';
  bar.appendChild(hint);

  const mount = () => {
    document.body.appendChild(bar);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }

  const go = (target) => {
    if (target >= 0 && target < CANVASES.length && target !== currentIndex) {
      location.href = './' + CANVASES[target].file;
    }
  };

  document.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key;
    if (key >= '1' && key <= '6') {
      go(Number(key) - 1);
      return;
    }
    if (key === 'ArrowRight') {
      go(currentIndex + 1);
      return;
    }
    if (key === 'ArrowLeft') {
      go(currentIndex - 1);
      return;
    }
    if (key === 'h' || key === 'H') {
      bar.style.display = bar.style.display === 'none' ? 'flex' : 'none';
    }
  });

  window.addEventListener('beforeprint', () => {
    bar.style.display = 'none';
  });
  window.addEventListener('afterprint', () => {
    bar.style.display = 'flex';
  });
})();
