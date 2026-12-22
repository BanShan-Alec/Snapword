# ADR-0017：废除异步评审遗留 Issue，改为合并前一次性核实（未完或失败即抛弃）

- 状态：已接受
- 日期：2026-12-22
- 相关：取代 [ADR-0016](0016-async-review-followup-issue.md)、[ADR-0015](0015-pr-review-attribution-and-closeout.md)、[ADR-0008](0008-doc-authority-chain.md)、[docs/contracts/pr-workflow.md](../contracts/pr-workflow.md)、关闭 Issue #150

## 背景

[ADR-0016](0016-async-review-followup-issue.md) 曾设计一套「Closing PR 与单 PR 合入后若 OCR 未完或产出 `medium+` 发现，则由 CI 自动幂等创建/更新 `needs-triage` GitHub Issue」的兜底机制（跟踪于 #150）。

复盘实际交付节奏后发现该假设与真实流程不符：

1. **Closing PR 合入后并不会立刻合并 Spec PR**：Closing PR 合入 `spec/<slug>` 与最终合并 Spec PR 到 `main` 之间存在人工验收窗口，大多数情况下 Closing PR 的异步 OCR 都能在窗口内完成。
2. **引入过重状态机得不偿失**：为少数未完成或合入后才结束的异步评审维护 CI 写 Issue 权限、幂等隐藏标记、重开/关单状态机与后续分诊队列，复杂度远超收益；单 PR 合并前同样具备人工评审/确认窗口。

## 决策

1. **废除异步评审遗留 Issue 机制**：关闭 Issue #150，不再自动或手工为 Closing PR / 单 PR 的异步 OCR 发现创建 `needs-triage` 遗留 Issue，废除 `<!-- ocr-followup:pr-<n> -->` 约定。
2. **保留 `closing/<slug>` 分支命名与分组查询**：`pnpm pr-review review-status --spec-branch spec/<slug>` 按 `headRefName.startsWith('closing/')` 将已合入 PR 分组展示为 **Ticket PRs**（决定 `allFinishedWithFullCoverage` / Spec PR Ready gate）与 **Closing PRs**（不计入 Ready gate，供合并 Spec PR 前一眼核对）。
3. **合并 Spec PR 前一次性检查 Closing PR**：
   - 在准备合并 Spec PR 到 `main` 前，检查规格分支下已合入 Closing PR 的异步 OCR 状态（`pnpm pr-review merge` 合并 Spec PR 时也会内置一次非阻塞只读提醒，输出 Closing PR 状态与链接）。
   - **未跑完或失败即抛弃**：若此时 Closing PR 的 OCR 处于 `queued` / `in progress` / `failed` / `partial coverage`，按约定直接抛弃，不等待、不重试、不建遗留 Issue、不阻塞合并 Spec PR。
   - **已完成则核实，有真问题先修再合**：若已完成评审，经代码二次核实 PR 评论中的发现；确认存在真实问题时提示修复，沿用 Closing PR 路径（如 `closing/<slug>-2` 或复用 `closing/<slug>` 开新 Closing PR 合入 `spec/<slug>`）修完后再合并 Spec PR，且不递归等待新 Closing PR 的 OCR。
4. **单 PR 采用同一轻量口径**：合并单 PR（非 `spec/*` → 默认分支）前若异步 OCR 已完成就核实发现、有真问题先修；若合并时未跑完或失败则直接抛弃，不等待、不阻塞、不建遗留 Issue。
5. **`<!-- ocr-spec-rollup -->` 口径**：主统计表仍仅统计 Ticket PR（保持 Ready gate 与信噪比口径一致）；若合并前已核实 Closing PR，可在评论末尾附一句简短核实结论。

## 后果

- 彻底移除 CI 写 Issue、隐藏标记幂等检索与过渡期手工建单负担，PR 工具链保持极简与只读状态查询语义。
- 若 Closing PR 或单 PR 的 OCR 在最终合并到 `main` 时仍未完成或失败，其异步发现将被刻意放弃，不再追踪。
- `closing/<slug>` 命名规范依然是机械区分 Ticket PR 与 Closing PR 的唯一判据。

## 备选方案

- **继续落地 #150（CI 自动建/更新 `needs-triage` 遗留 Issue）**：会引入 `issues: write` 写入链路、隐藏标记幂等与已关闭单重开策略，复杂度与后续分诊噪音过高。
- **在 `pnpm pr-review merge` 合并 Spec PR 时强制阻断未核实的 Closing PR**：当 OCR 产物超过 1 天过期或仅剩已驳回误报时会卡死正常合并；采用非阻塞提醒 + `SKILL.md` 核实纪律更平衡。
