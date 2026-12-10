/**
 * 设置页行排版与浮层「禁拖拽」契约（单一事实源）。
 *
 * 背景：`settings/components/*` 里曾各存一份 `ROW_LABEL/TITLE/DESC_CLASS` 与
 * `POPUP/MODAL_CLASS_NAMES`，6 份逐字重复——改一处行距要改 6 个文件，且变体
 * （不可选中、放宽行高、内嵌控件）与基准值的差异看不出是"故意"还是"漂移"。
 * 现在除基准三件套外，每个变体都在这里派生并注明适用场景。
 *
 * 视觉口径来自 DESIGN.md §4.1「Tab 3 · 设置中心」：14px 标题 + 13px 说明。
 */

/** 行左侧文案列：标题 + 说明纵向堆叠，`min-w-44` 保证窄窗口下左侧不被压扁 */
export const SETTINGS_ROW_LABEL_CLASS = 'flex flex-1 min-w-44 flex-col gap-0.5';

/** 整行是一个开关/下拉的点击目标时用：文案不参与文本选择，避免拖窗时误选 */
export const SETTINGS_ROW_LABEL_STATIC_CLASS = `${SETTINGS_ROW_LABEL_CLASS} select-none`;

/** 行内嵌筛选控件（术语表过滤区）时堆叠间距放宽到 4px */
export const SETTINGS_ROW_LABEL_STACKED_CLASS = 'flex flex-1 min-w-44 flex-col gap-1';

/** 行标题：14px 半粗 */
export const SETTINGS_ROW_TITLE_CLASS = 'text-sm font-semibold text-foreground';

/** 行说明：13px 次级色 */
export const SETTINGS_ROW_DESC_CLASS = 'text-13 text-foreground-secondary';

/** 长段落说明（角色背景等需要成句阅读）追加行高 */
export const SETTINGS_ROW_DESC_RELAXED_CLASS = `${SETTINGS_ROW_DESC_CLASS} leading-relaxed`;

/** 说明行内嵌统计/标签时改为横向排布 */
export const SETTINGS_ROW_DESC_INLINE_CLASS = `flex flex-wrap items-center gap-2 ${SETTINGS_ROW_DESC_CLASS}`;

/**
 * 浮层「禁拖拽」三件套。
 *
 * Electron 无边框窗口里 `-webkit-app-region: drag` 会吞掉浮层内的指针事件，
 * 所以所有 Portal 挂载的浮层（Tooltip / Select / Modal）都要显式打 `no-drag`；
 * antd 只提供语义 classNames 落点，没有主题令牌可覆盖，只能逐处传常量。
 */
export const SETTINGS_POPUP_CLASS_NAMES = { root: 'no-drag' } as const;

/** Select 的下拉只在 popup 层挂载，root 层无对应节点 */
export const SETTINGS_SELECT_POPUP_CLASS_NAMES = { popup: { root: 'no-drag' } } as const;

/** Modal 的遮罩与外壳两层都需禁拖拽，否则拖窗会选中遮罩下方的设置行 */
export const SETTINGS_MODAL_CLASS_NAMES = { root: 'no-drag', wrapper: 'no-drag' } as const;
