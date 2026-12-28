# Design System: Snapword Editorial Paper Shell v3

> 规范全文唯一真源：[docs/DESIGN.md](./docs/DESIGN.md)（令牌 [src/styles/design-tokens.ts](./src/styles/design-tokens.ts)，扩展 [.impeccable/design.json](./.impeccable/design.json)）。

## Overview

**Creative North Star: "Editorial Paper Dictionary"**

Light-only **燕子编辑部 · 纸感版 v3**: warm paper surfaces (`#E7E5DF` / `#F7F7F4` / `#FCFCFA`) plus the innermost pure-white content sheet (`#FFFFFF`), `1px` hairlines, neutralised active fills, and scoped Chestnut (`#7D553B`) accents ([ADR-0010](../../docs/adr/0010-editorial-paper-shell-and-command-palette-ia.md)).

**Key Characteristics:**

- Light-only theme; zero SVG noise layers and zero Bento shadows on static blocks.
- Bundled local `Plus Jakarta Sans` + `JetBrains Mono` `.woff2` with system CJK fallback.

## Colors

Sole hex source: [src/styles/design-tokens.ts](./src/styles/design-tokens.ts) → [src/styles/antd-theme.ts](./src/styles/antd-theme.ts) → [src/styles/index.css](./src/styles/index.css).

### Primary

- **Chestnut Primary** (`#7D553B`, hover `#66432D`, active `#583925`): Strictly limited to the single primary CTA per screen, context left bar (`3px`/`2px`), solid selection dot, Switch/Radio/Progress, and active badge accents.

### Neutral

- **Editorial Shell, Canvas & Paper** (`#E7E5DF` stage, `#F7F7F4` shell, `#FCFCFA` canvas, `#FFFFFF` paper, `#F3F2EE` sunken/active, `#EDECE7` hover, `#ECEAE4` mark, `#E6E4DF` accent border).
- **Warm Inks** (`#141413` primary, `#57534E` secondary, `#8A857E` muted meta-only): Primary and secondary text meet WCAG AA (`>= 4.5:1`); `#8A857E` (`>= 3:1`) is metadata-only.

**The Neutral Selection Rule.** Never use pale brown on large selected rows or context cards; use neutral `#F3F2EE` with `#66432D` text for emphasis.

## Typography

- **Display / Body Font:** `"Plus Jakarta Sans", "Microsoft YaHei UI", "PingFang SC", sans-serif`
- **Label / Mono Font:** `"JetBrains Mono", ui-monospace, SFMono-Regular, Consolas, monospace` (`.code-token`, `.kbd`, versions, `tabular-nums`)
- **Scale:** `12 / 13 / 14 / 16 / 18 / 22 / 28 px` (weights `400 / 500 / 600 / 700`).

## Layout

Unified `46px` header, `244px ↔ 56px` collapsible sidebar (`Ctrl+B`), `12px`-radius inset canvas, `32px` footer (`1280×800` / min `960×640`), `440×320` card, `700×460` updater, and `600×540` `Ctrl+P` palette.

## Elevation & Depth

**The Flat-By-Default Rule.** Static `PaperCard` blocks stay flat (`box-shadow: none`); warm-ink shadows apply only to inset canvas, card window, popovers, and modals.

## Shapes

Concentric radii: `5px` chips/kbd, `6px` controls, `8px` buttons, `9px` row hover fills, `10px` cards, `12px` canvas/panels, `14px` windows/dialogs, `9999px` pills/dots.

## Components

Canonical UI primitives live in [src/components/ui/](./src/components/ui/): `PaperCard`, `HairlineRow`, `StatusTag`, `StatusDot`, `EmptyState`, `ChoiceCard`, `Keycap`, `CardTitle`, `CodeHighlight`, `EllipsisText`.

Application loading icon: `AppLoadingIcon` ([src/components/ui/AppLoadingIcon](./src/components/ui/AppLoadingIcon/index.tsx)) — dual-arc + hairline `1em` SVG in `currentColor`, mounted once globally via `AppProviders` `ConfigProvider` (`button.loadingIcon` / `spin.indicator` / `select.loadingIcon`). Functional ring rotation runs on the inner `<g className="app-loading-spin">` (`1s linear infinite`); the `.app-loading-icon` box is `display: inline-block` with `container-type: inline-size` so `min(18cqw, 5px)` stroke width scales with font size.

## Do's and Don'ts

### Do:

- **Do** declare hex only in [src/styles/design-tokens.ts](./src/styles/design-tokens.ts) and attach `.no-drag` inside `.drag-region` bars.
- **Do** preserve WCAG AA (`>= 4.5:1`) for body/semantic text and `>= 3:1` for `#8A857E` metadata and `#141413` focus rings (`#141413`).

### Don't:

- **Don't** use `text-[Npx]`, `< 12px` text, `--ant-*` in components, or hex outside `design-tokens.ts`.
- **Don't** copy prototype HTML classes/hex or add theme-switching, shimmer, or bounce animations.
