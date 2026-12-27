# Repository Guidelines

## 信息卡工作区硬边界（最高优先级）

信息卡工作默认使用主仓库 checkout。需要隔离任务或保护现有工作时，可以使用临时 clone；临时 clone 可以承担经用户授权的构建、提交和发布。worktree 不作为首选，确有需要时可以使用；创建、删除或清理已有 worktree 前须确认影响范围。

信息卡及其指定功能的创建、修改，以完成发布和公网验收为事务终点。仅调查、报告、本地预览，或用户明确禁止发布时，不进入发布流程。出现重大缺陷、门禁失败或其他真实阻塞时，停止受影响步骤并报告。具体发布操作仍须符合当前会话的授权边界。

发布既授权，事务续行至公网验收，无须复请业务授权；工具审批或环境阻塞，仅止受阻步骤并报告，待可执行时自最小未竟步骤续行。状态询问与后台通知不改事务目标、授权或执行状态；不得绕过审批、门禁或扩权。

默认生命周期（经授权的隔离 checkout 同样遵循候选、提升、验收和发布顺序）：

```text
.docs/<run-id>/<slug>/ 生成候选稿、事实、证据、截图与 promotion-manifest.json
→ Publisher 按 manifest 精确提升声明的 HTML / sidecar / assets 到 docs/ 与 assets/
→ Publisher 在当前授权 checkout 本地视觉门禁、build、verify、commit、push
→ 公网复核
```

硬规则：

- Author 只能写 `.docs/<run-id>/<slug>/`，不得直接写 `docs/`、`assets/`、`_index.yaml`、`index.html` 或 Git 状态。
- Publisher 是唯一能 promotion、build、commit、push 的角色；默认使用主 checkout，也可使用用户授权的隔离 checkout。
- 不得使用 `git push --force`、detached HEAD 或 `/tmp/infocard*` 作为信息卡发布流程的一部分。
- 现有 `/tmp` worktree 的盘点、备份或清理是独立的破坏性任务，需要单独、目录级授权；普通信息卡发布不得触发这些操作。
- 当前 checkout 的 ambient dirty/untracked 文件必须记录；不得顺带提交其他任务改动。执行 `stash`、`reset`、`clean` 前，须核对作用范围、未提交与未跟踪文件、恢复方式和潜在数据丢失；涉及覆盖或丢弃现有工作时，须取得明确授权。
- 发布前必须核对暂存文件清单，发布后验证目标页面和索引。

该边界覆盖项目内、全局和历史 reference 中的任何冲突发布建议。

## Infocard 发布前视觉门禁（硬规则）

任何信息卡创建、修复、重建、发布或 push 前，必须先读取并执行项目内流程：

- `.agents/skills/productivity/infocard-publish-sop/SKILL.md`
- `.agents/skills/productivity/visual-verification-gate/SKILL.md`
- `.agents/skills/infocard-styles/infocard-visual-evidence-grounding/SKILL.md`

顺序是硬门禁：**`.docs` authoring → manifest promotion → 本地渲染 → 桌面与移动截图（统一经由 `web-capture`，由运行环境提供 agent-browser endpoint）→ critical/major/minor 结论 → `npm run verify:visual-gate -- docs/<slug>.html` → build/verify → commit → push → 公网重新截图复核**。


首次视觉审查发现 Critical/Major 时先修复一次并复审；复审仍有缺陷时提供 Tailscale 和 WireGuard 预览，等待用户评审。用户明确接受当前 HTML 哈希对应的具体缺陷后，可以以用户接受状态发布，不得标为视觉通过。修复预算耗尽（首次检查后最多再做两轮有新证据的恢复或针对性修复）仍有已确认 Critical/Major，或视觉工具持续失败时，可先发布并标注「已发布待人工审查（RELEASED_PENDING_REVIEW）」，不得标成视觉通过或验收完成。发布结果必须区分「已发布待审」与「已发布且验收完成」，并如实列出已知缺陷与证据缺口。桌面安全门禁拒绝时不绕过、不重复强试。敏感信息泄露、已知事实或功能错误、内容缺失、构建或推送失败仍是真实阻塞，必须阻止发布。发布后关闭本次预览并进行公网复核。

禁止把 `HTTP 200`、`npm run build`、DOM/CSS token、或单端截图当作视觉通过。任何 HTML/CSS/结构/内容改动都会使旧截图、旧 manifest 与用户接受失效。不得在 `docs/*.html` 中把 `theme/*.html` 当作 stylesheet 引用。

## 项目结构与内容模型

本仓库通过 GitHub Pages 发布静态信息卡。正式内容放在 `docs/`：使用 `docs/YYYYMMDD-slug.html` 或 `docs/YYYYMMDD-slug/index.html`。每张已发布卡片都必须有同名 `.meta.yaml`，其中的 `path` 必须与实际发布路径完全一致。

`.docs/` 是不发布的 authoring/process 区：每个运行使用 `.docs/<run-id>/<slug>/`；其中可保留 source HTML、sidecar、facts、manifest、视觉证据和声明资产。只有 promotion manifest 中声明的 HTML、sidecar、assets 可被 Publisher 提升到正式路径。

`scripts/` 存放 Node 构建、校验、taxonomy 与发布辅助脚本；`scripts/test/` 是 Node 原生测试。复用资源位于 `assets/`，视觉模板位于 `theme/`，PWA 入口为 `sw.js` 与 `manifest.json`。

## 构建、测试与本地开发

- `npm run build`：补齐缺失的元数据日期，生成 `_index.yaml`，并向根目录 `index.html` 注入索引数据。
- `npm run verify`：校验索引产物、卡片文件与元数据的一致性。
- `npm test`：运行 `scripts/test/` 中的 Node 原生测试。
- `node scripts/verify-taxonomy.js <meta>`：定向校验当前卡 taxonomy。单卡收尾不使用 `npm run fix-taxonomy`（该命令重写全仓 meta 引号风格，产生越界差异）；确需全局补全须用户单独授权，执行后用 `git status` 核查并回退非本卡文件。
- `npm run check-leak`：扫描敏感信息；出现 `CRITICAL` 或 `HIGH` 必须修复后才能发布。
- `npm run preview:source`：在 `http://localhost:4173` 预览源码；需要检查 `dist/` 时运行 `npm run preview`。

## 代码风格与命名

遵循相邻 HTML、CSS 与 JavaScript 文件的既有风格。slug 和文件名使用语义明确的 kebab-case，例如 `20260713-agent-browser-guide.html`。元数据日期始终加引号，如 `"2026-07-13 09:30:00"`，避免 YAML 类型误判。脚本应小而专注，CLI 参数清晰。

不要手动修改 `_index.yaml` 或 `index.html` 中生成的 `home-index-data`；必须通过构建生成。

## 测试与发布

修改卡片或元数据后，按 manifest allowlist 在主 checkout 依次运行 `npm run build`、`npm run verify`、`npm run verify-taxonomy` 与 `npm run check-leak`。修改脚本行为时，在 `scripts/test/` 补充或更新聚焦的 `*.test.js`。提交 PR 前确认本地卡片路径可访问、首页可见。

## 提交与 Pull Request
使用git-up -pcP 执行提交
<psm>
召回分三途：
- 显式调用（`/psm <任务正文>`、`$psm <任务正文>` 或加载本 skill）：先召回，后行事。
- 用户明令查历史：径详查，不受召回门槛限制。
- 普通任务：缺上下文信息（项目约定、内部术语、历史决策）且项目历史可能实质改变答案或下一步时，也可执行召回

项目内部术语或缩写（含释义）、既有约定、可能复发之具体故障，皆为召回信号；任务繁杂、风险高、仅提项目名皆非。

召回必经 PSM（显式调用或 `psm-cli.js recall --incremental -- <任务正文>`）。后续 `recall --known <id@version,...> -- <任务正文>` 跨问题传完整清单：将上次末行 `NEXT_KNOWN` 增量按编号合并到上次 `--known`，同号替换、新号追加、空增量保留。3 位版本区分大小写，原样复制。只保留同项目仍完整可见的正文，Compact、分叉、换项目或不确定时清空重来。禁止直接读写 `.psm/` 内除 `.psm/wiki/` 外之路径。缺库或读取失败，明示未使用项目记忆，继续任务。

召回命中（输出含 `[编号][类型]` 记录头），即据所得作答，不再用 `grep`/`rg`/`find` 等文本搜索；确需核验，仅 read 已知路径之具体文件。

事毕可请用户以 `/psm -g`、`/psm -r` 盘点、评分。若以 Matt 的 ea skill 行事，其 Wiki 须统一建于 `.psm/wiki/`，实现共同维护
</psm>
