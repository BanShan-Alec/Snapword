import { clsx } from 'clsx';
import type { CSSProperties } from 'react';
import { memo, useId } from 'react';

const _AppLoadingIcon = (props: AppLoadingIconProps) => {
  const { className, style } = props;

  // useId 保证渐变 id 每实例唯一；冒号在 url(#...) 里不好用，去掉
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const idTop = `app-loading-top-${uid}`;
  const idDown = `app-loading-down-${uid}`;
  const idHeader = `app-loading-header-${uid}`;

  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 12 12"
      fill="none"
      color="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      focusable="false"
      data-icon="loading"
      aria-hidden="true"
      className={clsx('app-loading-icon', className)}
      style={style}
    >
      <g className="app-loading-spin">
        <path
          d="M1.35561 5.96553C1.36473 4.7336 1.86287 3.55573 2.74043 2.69107C3.618 1.82642 4.80311 1.34578 6.03505 1.35491C7.26698 1.36403 8.44485 1.86217 9.30951 2.73973C10.1742 3.6173 10.6548 4.80241 10.6457 6.03434"
          stroke={`url(#${idTop})`}
        />
        <path
          d="M10.6452 6C10.6452 7.23197 10.1558 8.41349 9.28465 9.28463C8.41351 10.1558 7.23199 10.6452 6.00002 10.6452C4.76805 10.6452 3.58653 10.1558 2.71539 9.28463C1.84426 8.41349 1.35486 7.23197 1.35486 6"
          stroke={`url(#${idDown})`}
        />
        <path
          d="M1.35487 6C1.35453 5.96773 1.35453 5.93549 1.35487 5.90322"
          stroke={`url(#${idHeader})`}
          strokeLinecap="round"
        />
      </g>
      <defs>
        <linearGradient id={idTop} x1="0" y1="6" x2="12" y2="6" gradientUnits="userSpaceOnUse">
          <stop offset="0.106214" stopColor="currentColor" stopOpacity="0" />
          <stop offset="0.835524" stopColor="currentColor" stopOpacity="0.66" />
        </linearGradient>
        <linearGradient
          id={idDown}
          x1="1.35486"
          y1="6"
          x2="12"
          y2="6"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0.6" />
        </linearGradient>
        <linearGradient
          id={idHeader}
          x1="1.35487"
          y1="6"
          x2="1.35487"
          y2="6.3871"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
};

export interface AppLoadingIconProps {
  className?: string;
  style?: CSSProperties;
}

/**
 * 加载图标：双弧 + 发丝连线，改编自 @ant-design/icons 内部 LoadingIcon，
 * 本地实现以免依赖其它项目的 node_modules。currentColor 保证在 primary
 * 按钮、文本按钮与 Spin 上都正确。
 *
 * 旋转挂在内层 <g>（.app-loading-spin）：外层 1em 盒子不动，小尺寸下描边
 * 不会抖。描边粗细不在本文件（单一来源，避免两处各写一个数）：
 * antd-behaviors.css 里 min(18cqw, 5px)，即图标边的 18%（12px 字号下 2.16px），
 * 约 ≥27.8px 起封顶 5px；配套的 vector-effect: non-scaling-stroke 也在那里——viewBox
 * 会把用户单位再放大 1em/12 倍，少了它两个 px 就不是设备像素，封顶不成立。
 * 关键帧同样见 src/styles/antd-behaviors.css。
 */
export const AppLoadingIcon = memo(_AppLoadingIcon);
