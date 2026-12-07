# Snapword · Brand Spec

> 采集日期：2026-12-04
> **注**：本文件为早期原型品牌资产采集记录；其中「抛弃原有 `DESIGN.md`」及 `logo-compact.svg` 用于主窗口顶栏的口径已被 [ADR-0010](../../../../docs/adr/0010-editorial-paper-shell-and-command-palette-ia.md) 与 [DESIGN.md](../DESIGN.md) v3 取代（现行：主窗口顶栏与更新窗用完整版 `logo.svg`，圆点与设置页圆点预览用 `logo-compact.svg`）。
> 资产来源：项目仓库 `packages/renderer/src/assets/logo.svg` 与 `packages/renderer/src/assets/logo-compact.svg`
> 资产完整度：完整（用户明确指示：抛弃原有样式与 `DESIGN.md`，仅保留两枚 Logo 资产）

## 核心资产（一等公民）

### Logo

- 主版本（完整飞燕圆标）：`assets/logo.svg`（1024×1024 viewBox，暖米圆底 `#FCF3E1`→`#F3E0BE` + 棕褐飞燕 `#7D553B` / `#704D36` / `#F4EBE2` / `#AB886D`）
- 精简微标（小尺寸专用）：`assets/logo-compact.svg`（24×24 viewBox，圆底 `#F3E0BE` + 极简飞燕 `#7D553B` + 浅腹羽 `#F4EBE2`）
- 使用场景：
  - `logo-compact.svg`：主窗口顶栏品牌区、划词圆点（开启「圆点内显示 Logo」时）、设置页圆点实时预览
  - `logo.svg`：软件更新与关于窗口头部（64×64）、原型展示页品牌标识
- 禁用变形：不拉伸、不重画、不以 CSS/emoji 替代，一律以 `<img>`（或同源 base64 data URI）引用真实文件

## 从 Logo 采样的锚点色（供各方向按需转译，非强制配方）

- 暖米圆底：`#FCF3E1` / `#F3E0BE`
- 燕羽深棕：`#7D553B` / `#704D36`
- 暖褐中间调：`#AB886D` / `#C5AA93`
- 浅羽米白：`#F4EBE2`

## 明确抛弃的历史规范

- 抛弃原有 `packages/renderer/docs/DESIGN.md`（Monochrome Swallow Editorial 单调黑白灰与 Ant Design 卡片套娃视觉）
- 三个初稿方向各自从题材与不同设计逻辑重新长出色彩、字型、空间与版式语言，同时确保真实 Logo 在每种界面中自然融合、清晰可辨。
