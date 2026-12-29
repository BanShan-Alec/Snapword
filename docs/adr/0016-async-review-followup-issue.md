# ADR-0016：异步评审未完与合入后发现落入耐久 GitHub Issue

- 状态：已取代（superseded by [ADR-0017](0017-drop-async-review-followup-issue.md)）
- 日期：2026-12-22
- 相关：[ADR-0015](0015-pr-review-attribution-and-closeout.md)、[ADR-0008](0008-doc-authority-chain.md)、[docs/contracts/pr-workflow.md](../contracts/pr-workflow.md)、工具落地 Issue #150

## 背景

[ADR-0015](0015-pr-review-attribution-and-closeout.md) 保留了 Closing PR 非阻塞合入（只等基础门禁、不等自身异步评审），并沿用「其评审发现留给下一次 `/implement-spec`」的约定。但在 spec #116 的实际收口中暴露出两层失效：

1. **「下一次 `/implement-spec`」在结构上不存在**：Spec PR 合入后远端 `spec/*` 分支即被删除，合入后才结束的 OCR 发现（如 PR #149 合入后 8 分钟产出 9 条发现，含 security · medium 与 bug · medium）没有任何承接面，等于静默丢弃。
2. **部分覆盖无后续动作**：PR #148 的 OCR 以 partial coverage 结束（23 选 14，9 个文件超时未审），只留下 Check Run 失败状态，没有对应工作项；且 `review-status` 尚未按分支角色排除 Closing PR，与 Ready gate 文档语义存在偏差。

## 决策

1. **统一不变式**：保持 Closing PR 与单 PR 非阻塞合入不变；任何已合入的 Closing PR 或单 PR 在异步评审结束后若**未完整覆盖**（`partial` / `failed` / 无产物）或产出 **≥1 条 `medium` 及以上发现**，必须落入耐久 GitHub Issue，废除「留给下一次 `/implement-spec`」约定。
2. **分支命名机械区分**：沿用 ADR-0015「按分支名识别角色」原则，将 Closing PR 分支规范为 `closing/<slug>`（目标为 `spec/*`）；CI 与 `pr-review` 据此机械区分 Spec PR、Ticket PR、Closing PR 与单 PR，并将 `closing/*` 排除出 `review-status` 的 Ticket PR Ready gate。
3. **CI 单点触发与幂等落盘**：
   - 范围：Closing PR（`closing/*` → `spec/*`）与单 PR（非 `spec/*` → 默认分支）。
   - 时机：仅在 OCR workflow 结束时检查目标 PR 是否已合并（不新增 `pull_request: [closed]` 补检事件）。
   - 粒度与幂等：每 PR 至多 1 个 Issue，正文携带隐藏标记 `<!-- ocr-followup:pr-<n> -->`；已存在时原地更新，不重复建单。
   - 门槛：未完整覆盖，或存在 `>= 1` 条 `medium+` 发现（与 CI `route_severity_below: "medium"` 对齐）；触发时顺带附 `low` 摘要，全覆盖且纯 `low` 不建单。
4. **复用既有分诊链路**：自动建出的 Issue 统一贴 `needs-triage`（不新增标签），作为独立工作项由人工或 `/triage` 对照默认分支代码复核后经**单 PR** 修复或关单，不耦合下一次 `/implement-spec`。
5. **不改写 ADR-0015**：按 [ADR-0008](0008-doc-authority-chain.md)，本文以新 ADR 补齐 Closing PR / 单 PR 异步评审的耐久承接语义，ADR-0015 既有结论保持原样。

## 后果

- 自动化能力（CI 落盘与 `review-status` 排除 `closing/*`）由 #150 跟踪实现；**在 #150 落地前为过渡期**，须按 [pr-workflow.md](../contracts/pr-workflow.md) 的同一模板手工建 `needs-triage` Issue 兜底。
- 刻意不覆盖的边角：若在合并**之前**就已等待 OCR 结束为 `partial` / `failed` 然后再点合并，因合并时不再产生新的 OCR 结束事件，不会自动建 Issue。
- 全覆盖且纯 `low` 的发现留在 PR 评论中，不自动建单，避免分诊队列被低优先级噪音淹没。
- Closing PR 必须使用 `closing/<slug>` 命名，否则会被识别为 Ticket PR。

## 备选方案

- **把 Closing PR 纳入 Spec PR Ready gate**：遇上游超时或递归修复会长期阻塞规格分支合入，违背「provider 异常不阻塞交付」原则。
- **跳过 Closing PR 的异步 OCR**：PR #149 合入后产出的真实 security · medium 与 bug · medium 表明跳过会漏掉有效缺陷。
- **增加 `pull_request: [closed]` 补检事件**：可兜住「先 partial 后合并」的边角，但增加 workflow 触发复杂度与维护面；经权衡只保留 OCR 结束单点触发。
- **默认贴 `ready-for-agent` 或新增专用标签**：OCR 发现属待验证线索而非已确认规格，复用既有五态标签 `needs-triage` 更符合仓库分诊契约。
- **下一次 `/implement-spec` 时扫描遗留单**：仍会把修复生命周期耦合到不一定发生的下一次运行；独立进入 `/triage` 队列更可靠。
