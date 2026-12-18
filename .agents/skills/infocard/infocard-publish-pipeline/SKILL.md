---
name: infocard-publish
description: 唯一 Publish 执行入口：消费候选稿并执行预览或授权发布及视觉审查。
version: 1.0.0
---

# Infocard Publish

只在已有 artifact 时触发。一次视觉审查轮次对同一 HTML 版本的所需视口和区域形成汇总结论；截图数和模型调用数不等于轮次数。首次审核无 Critical/Major 即完成本地视觉审核，Minor 记录在案，不单独触发修复。确认 Critical/Major 后修复一次并复审；复审仍有 Critical/Major 时停止本地修复迭代，向用户提供 TS 与 WG 预览，放行须用户明确接受并绑定当前 HTML hash 与已确认缺陷清单，最终状态是“用户接受”，不是 gate PASS。预算约束：首次检查后最多再做两轮有新证据的恢复或针对性修复。预算耗尽仍有已确认 Critical/Major，或视觉工具持续失败时，可按 `RELEASED_PENDING_REVIEW`（已发布待人工审查）处置发布，不得标成 gate PASS 或验收完成；桌面安全门禁拒绝时不绕过、不重复强试。敏感信息泄露、已知事实或功能错误、内容缺失、构建或推送失败仍无条件阻止发布。HTML 变更后按当前版本重新取证。发布后关闭本次 TS/WG 预览；公网复核保留。修复预算或校验器与本规则冲突时停止并报告。

模式：`preview` 只产生本地预览与 capture handoff；`direct` 在明确授权时 promotion、build、index/resource 检查和公网 URL smoke；`delegated` 只产出 handoff package，绝不自行发布。

输入：artifact、promotion manifest、视觉审查证据和交付授权。输出：模式结果、actions、URLs、smoke evidence、rollback reference，以及 `needs_human_review`。若该字段为 true，交付结果协议的第一行必须是“需要人工审核”。发布终态必须区分 `RELEASED_PENDING_REVIEW`（已发布待审）与 `RELEASED_VERIFIED`（已发布且验收完成），如实列出已知缺陷与证据缺口。

字段、命令与恢复细节仅按需读取 `../../productivity/infocard-publish-sop/references/publisher-operations.md`，不加载旧 SOP 全文或历史事故作为活动流程。入口处置与实际校验器冲突时报告冲突，不把 `needs_human_review` 伪装成 gate PASS。

本入口不重解释来源内容。构建/部署部分失败始终是 `failed`。历史 preview、build、publisher、delegated 与审查 Skill 仅作按需 references/兼容适配，不得形成并行发布路线。

promotion 或校验脚本失败时，修候选稿或报告阻塞，不得修改校验器、门禁脚本或发布协议来让任务通过。校验器要求的字段与任务范围冲突时，是 `blocked` 并报告冲突，由用户决定；发布授权不含修改公共校验规则的授权。
