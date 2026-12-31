# AI CI/CD 与 PR 标准作业程序 (AI SOP)

> 本文档专为协同编程 AI Agent 与开发者编写。定义了本仓库在代码提交、验证、创建 PR、合并与发版过程中的**硬性规范、权限边界与标准化步骤**。

---

## 🚨 0. AI 行为红线与权限边界 (Safety Guardrails)

协同编程 AI 在本仓库执行任何 Git 与 CI/CD 操作时，必须无条件遵守以下安全红线：

1. **“提 PR / 走 PR 流程”严格终止于创建 PR**：
   - 当用户发出“提 PR”、“提交代码并建 PR”、“走 PR 流程”等指令时，AI 的任务**严格终止于成功执行 `gh pr create` 并向用户提供 PR 网页链接**。
   - 🛑 **严禁擅自执行 `pnpm pr-review merge` 或 `gh pr merge`**！合并主分支属于不可逆生产环境变更，决策权完全属于人类。
2. **合并命令的唯一触发前提**：
   - 只有当用户在对话中发出**显式、单独的合并指令**（例如：“确认合并”、“帮我把 PR 合并了”）时，AI 才可以协助执行 `pnpm pr-review merge`。
   - `@app/pr-review` 已内置非交互终端防护、冲突预演、所需门禁等待与多 worktree 同步机制。
   - **`implement-spec` PR 模式流程内授权**：用户授权启动该编排后，编排者 / merger 将 Ticket PR 与 Closing PR 合入目标规格分支 `spec/<slug>` 属流程内授权，无需逐张再请示；**Spec PR 合入 `main`（以及任何合入 `main` 的合并）与发版不受此豁免**，始终必须用户显式指令（规格分支与 Spec PR 最终合并决定权归用户，见 [docs/contracts/pr-workflow.md](../docs/contracts/pr-workflow.md) §1）。
3. **严禁擅自发版**：
   - 严禁自主执行 `pnpm release:*` 或向远端推送 release tag。发版必须由人类明确下达指令。
4. **禁止直推主干**：
   - `main` 分支受分支保护锁定（仅允许 squash merge），禁止任何形式的 `git push origin main` 或 bypass 尝试。

---

## 📋 1. AI 标准工作流 SOP (Step-by-Step)

```mermaid
flowchart TD
  A["本地功能开发 (分支: <type>/<topic>)"] --> B["Step 1: 本地质量门禁自检<br/>lint + typecheck + test:e2e"]
  B --> C["Step 2: 规范提交代码<br/>Conventional Commit + 中文说明"]
  C --> D["Step 3: 创建 Pull Request<br/>git push + gh pr create"]
  D --> E["🛑 AI 任务终止点<br/>向用户汇报 PR 链接，等待人类 Review"]
  E -.->|"仅在人类显式下达合并指令时"| F["Step 4: 辅助合并<br/>pnpm pr-review merge"]
```

### Step 1: 本地门禁自检 (必须全部通过)

提交代码前，必须确保本地检查无任何报错：

```bash
pnpm lint        # Biome 规范与代码格式扫描
pnpm typecheck   # TypeScript 全工作区类型检查
pnpm test        # Vitest 快速单元测试
pnpm test:e2e    # Playwright + Electron 完整端到端测试
```

### Step 2: 分支管理与规范提交

1. **分支命名规范**：从 `main` 切出，格式为 `<type>/<topic>`（例如 `feat/wco-titlebar`、`fix/tray-flake`）。
2. **提交信息规范**（由 commitlint 校验）：
   - 格式：`<type>(<scope>): <中文说明>`
   - `type` 枚举：`feat` | `fix` | `docs` | `style` | `refactor` | `perf` | `test` | `build` | `ci` | `chore` | `revert`
   - 说明示例：`feat(tray): 增加托盘右键退出菜单`
   - 规则要求：说明部分**必须包含简体中文**，且单行不超过 100 字符。

### Step 3: 创建 Pull Request (AI 终止点 🛑)

按 PR 类型运行对应命令（契约见 [docs/contracts/pr-workflow.md](../docs/contracts/pr-workflow.md)）：

```bash
# 先推送当前分支
git push -u origin <branch>

# Ticket PR：目标为规格分支，标题带工单号
gh pr create --base spec/<slug> --head <branch> --title "<标题>（#<工单号>）" --body-file <正文文件>

# Spec PR：规格分支 -> 默认分支，Draft 进度看板
gh pr create --base main --head spec/<slug> --draft --title "<标题>" --body-file <正文文件>

# 单 PR：普通分支 -> 默认分支
gh pr create --base main --head <branch> --title "<标题>" --body-file <正文文件>
```

- **AI 动作要求**：命令执行完成后，**立即停步**。将生成的 PR 网页链接（形如 `https://github.com/.../pull/xx`）回复给用户，提醒用户进行审查。**严禁继续执行合并命令！**

### Step 4: 合并 PR (仅当人类显式授权时)

只有在用户明确确认并下达合并指令后，方可协助执行：

```bash
gh pr status                   # 查看当前 PR 的门禁状态
pnpm pr-review merge           # 等待所需检查后 squash 合并，并同步本地目标分支
pnpm pr-review merge --required lint,typecheck,test  # 显式指定所需检查
```

- 目标为规格分支（Ticket PR / Closing PR）时默认只等待基础门禁 `lint / typecheck / test`。
- 目标为默认分支时读取 `main` 分支保护的四项必需门禁；合并 Spec PR（`spec/*` → 默认分支）前自动打印已合入 Closing PR 的异步 OCR 状态非阻塞提醒。
- 合并前会拦截本地未推送提交，并等待所有必需门禁全部上报且严格通过；合并后自动 fetch 并 fast-forward 本地目标分支。

---

## 🛠️ 2. 命令与权限矩阵 (Command & Permissions)

| 命令                                                  | 作用                                                                   | AI 权限级别     | 触发前提                         |
| :---------------------------------------------------- | :--------------------------------------------------------------------- | :-------------- | :------------------------------- |
| `pnpm lint` / `typecheck` / `test`                    | 本地质量与单测自检                                                     | ✅ **自主允许** | 随时自检                         |
| `pnpm test:e2e`                                       | 端到端自动化测试                                                       | ✅ **自主允许** | 提交代码前必须验证               |
| `git commit`                                          | 规范提交代码                                                           | ✅ **自主允许** | 需符合 commitlint 规范           |
| `gh pr create`                                        | 创建 Ticket PR / Spec PR / Closing PR / 单 PR                          | ✅ **自主允许** | 收到用户提 PR / 走 PR 流程意图   |
| `gh pr status` / `view`                               | 查看 PR 与门禁状态                                                     | ✅ **自主允许** | 随时查询状态                     |
| `gh pr edit / comment / ready / close`                | 更新 PR 正文、评论报告、转 Ready、误建补救                             | ✅ **自主允许** | Spec PR 收口或误建修正           |
| `pnpm pr-review review-status --spec-branch <branch>` | 单次分组列出已合入 Ticket PR（Ready gate）与 Closing PR 的异步评审状态 | ✅ **自主允许** | 收口 / 合并 Spec PR 前检查       |
| `pnpm pr-review verify-run`                           | CI 侧裁决单次 OCR 运行是否完整覆盖                                     | ✅ **自主允许** | CI 或本地排查                    |
| `pnpm pr-review merge`                                | 合并 PR 到目标分支                                                     | ⛔ **严格受限** | **必须有用户显式下达的合并指令** |
| `pnpm release:*`                                      | 版本升级与打 tag                                                       | ⛔ **严格受限** | **必须有用户显式下达的发版指令** |

---

## 🔒 3. CI 门禁体系说明

GitHub Actions 流水线（`.github/workflows/ci.yml`）：

- **`typecheck`**（**Required**）：TypeScript 全局类型检查。
- **`lint`**（**Required**）：Biome 格式与规则扫描。
- **`test`**（**Required**）：Vitest 快速单元测试。
- **`e2e`**（**Required**）：Playwright + Electron 完整回归测试（仅非 Draft 且目标为 `main` 的 PR，以及 `main` push）。
- _OpenCodeReview_（信息性）：非 Draft 的 Ticket PR 与非 `spec/*` 分支 PR 自动运行；Draft PR 跳过自动触发并在转 Ready（`ready_for_review`）时补跑；Spec PR 身份跳过只看分支名（`spec/*` → 默认分支）；手动评论 `/review` 可用。不阻塞合入（唯一真源见 [docs/contracts/pr-workflow.md](../docs/contracts/pr-workflow.md) §2）。
- **CI 分层**：Draft PR 跳过全部重型 CI；Ticket PR（目标为规格分支）只跑 `typecheck / lint / test`；Spec PR 与单 PR 非 Draft 时跑四项；`main` push 全量。

分支保护要求所有变更经 PR、squash 合并、以上四个 check 全绿才可合入——`main` 上每个提交都对应一个完整 PR，回滚与 changelog 都以 PR 为单位。

> [!NOTE]
> **严格最新合入机制**：主干分支保护已启用严格最新要求（`strict: true`）。合并前要求 PR 分支必须同步最新的 `main` 分支代码，且 4 项必选门禁全部通过方可合入。

---

## 🚀 4. 发版 SOP（changelogen + tag 驱动）

发版命令与版本推导规则以根 `package.json` scripts 与 `changelog.config.ts` 为准。流程：

1. 从 main 切 `chore/release-vX.Y.Z` 分支；确认 lint / typecheck 为 0 错误后运行 Release 命令（如 `pnpm release:minor`，生成版本号与 CHANGELOG 提交）；
2. `git push -u origin chore/release-vX.Y.Z && gh pr create --base main --head chore/release-vX.Y.Z --title "<标题>" --body-file <path>` 开 PR；**删除分支上的本地 tag**（`git tag -d vX.Y.Z`，squash 合并会改变提交 SHA，旧 tag 作废）；
3. PR 合并后在 main 上重新打 tag 并推送：

   ```bash
   git pull && git tag vX.Y.Z && git push origin vX.Y.Z
   ```

4. Actions 监听 tag 推送（`.github/workflows/release.yml`），构建三平台原生安装包并发布 GitHub Release（标题 = productName + tag；正文首行 CHANGELOG 导航，其余由 GitHub 按本版合并的 PR 自动生成）。
