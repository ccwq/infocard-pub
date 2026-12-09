---
name: infocard-router
description: 唯一用户可见入口；将信息卡请求路由到 Author 或 Publish，并按需加载契约和经验 references。
version: 1.0.1
---

# Infocard Router

这是唯一用户可见的流程入口。用于 create、query、update、rebuild、repair 和 publish 请求；不用于无关网页或通用设计工作。

作者语言、内容保真、主题决策及常驻记忆归属见 [内容约定](../infocard-core-contract/references/user-content-and-memory-routing.md)。路由创作或修订任务时加载该参考，不从全局旧Skill推导语言或发布授权。

输入：用户请求、可选既有卡片、来源提示、明确主题和交付授权。输出：到 `infocard-author` 或 `infocard-publish` 的最小运行状态。只有当前任务需要时，才读取 `infocard-core-contract/contracts/architecture.json`、`infocard-core-contract/references/` 或各旧 Skill 的 `references/`；历史经验不是默认入口。

决策顺序：分类任务模式 → 保留既有身份 → 评估来源风险与内容结构 → 保留明确主题 → `infocard-author` → 一次视觉审查（Critical/Major 修复一次后复审）→ `infocard-publish`。

Router 不写 HTML/CSS、不做视觉修复、不发布。没有明确发布授权时仅能选择 `preview`。项目 Skill 不可用是终态 (`PROJECT_SKILL_UNAVAILABLE`)，不得泛化回退。

视觉规则：首次审查无 Critical/Major 即通过，Minor 记录在案；有 Critical/Major 时修复一次并复审，复审通过前阻断发布。复审仍有 Critical/Major 时向用户提供 TS 与 WG 预览，放行须用户明确接受并绑定当前 HTML hash 与已确认缺陷清单，最终状态是“用户接受”，不是视觉 PASS。视觉工具持续失败阻止发布。成功是可交接的最小计划；blocked 和 failed 停止下游阶段。
