# ADR-0015：按规格分支命名决定评审归属，收口只走 Closing PR

## 背景

多 PR 的 `implement-spec` 流程里，Ticket PR 承担逐行评审，Spec PR 只是规格分支到默认分支的交付汇总。此前仓库用 `spec-integration` 标签、`>40` 文件阈值、`verify-provenance` 来源校验和本地看板/决策账本来补齐规则，导致同一件事在标签、文件数、看板与文档之间有多套判据，且 Spec PR 的 Draft 进度看板与本地 `pull` 看板形成两个“看板”概念。

## 决策

1. Spec PR 的识别与 OCR 跳过只看分支：`head.ref` 匹配 `spec/*` 且 `base.ref` 为默认分支。废弃 `spec-integration` / `force-ai-review` 标签与 `>40` 文件自动跳过。
2. 收口修复只通过 Closing PR 进入规格分支；取消直推与来源校验豁免，删除 `verify-provenance` 及“来源校验”概念。
3. Draft PR 跳过全部重型 CI；Ticket PR 只跑 `typecheck / lint / test`，Spec PR 与单 PR 非 Draft 时跑四项，`main` push 保持全量。
4. 远端评审状态用单次只读查询 `review-status` 汇报五种状态，不轮询、不等待；`verify-run` 仅保留为 CI 内单次 OCR 覆盖裁决。
5. 本地看板、决策账本、折叠与采纳率统计降级为可选本地工具，退出主流程契约。

## 后果

- 分支命名成为流程约定的一部分：创建规格分支必须使用 `spec/<slug>`，否则 Spec PR 会被当作普通 PR 运行 OCR。
- 仓库不再有“提交来源”机器校验；绕过 Ticket PR / Closing PR 的直推只能靠流程纪律与分支保护发现。
- 评审状态查询与 `partial coverage` 判定依赖 OCR artifact 与 Check Run；artifact 过期后只能按 Check Run 终态归类。
- 旧 `pull` / `trigger` 命令仍可手动使用，但不再出现在主流程 SOP 或强制纪律中。

## 备选方案

- **保留 `spec-integration` 标签**：需要额外记打标签且与分支命名重复；分支命名已由 `implement-spec` 固定，标签成为第二真源。
- **保留 `verify-provenance`**：在 Closing PR 成为唯一非工单路径后，它只重复校验流程约定，且“收口豁免” trailer 又引入新概念；删除更简单。
- **保留 `>40` 自动跳过 OCR**：会把单 PR 静默变成零 AI 覆盖，且与“单 PR 的 OCR 仅作 advisory”冲突；改为始终运行、仅在 15 文件以上提示拆分。
