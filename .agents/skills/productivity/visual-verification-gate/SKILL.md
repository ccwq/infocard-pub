---
name: visual-verification-gate
description: "Use before publishing any card or cheatsheet."
version: 1.2.0
date: "2026-08-26"
---

# Visual Verification Gate

## Purpose

`HTTP 200` + `npm run build` success are **NEVER** sufficient evidence of a finished card. This skill owns the verification loop and the recurring CSS defects that break shipped themes on long-Chinese titles and narrow viewports.

It complements `infocard-publish-sop` (which defines the gate) by capturing the **defect recipes** the gate catches.

This gate consumes the current revision's screenshots, DOM/geometry and theme evidence, then returns `VISUAL_PASSED`, `VISUAL_BLOCKED`, or `VISUAL_PENDING`. It also mechanically validates the publisher-declared `RELEASED_PENDING_REVIEW` release disposition (已发布待人工审查) after the visual budget is exhausted — that disposition is never a visual pass. It does not own promotion, preview-server troubleshooting, research, or CSS design time; those remain separately timed stages.

## When to load

- Before `npm run build` for any new card / page / cheatsheet.
- After any CSS or template edit, before re-running build / push.
- After any content edit that changes HTML structure (new sections, new tables, new timeline blocks, new grid components), before re-running build / push.
- Whenever the user complains about "样式丢失 / 主题没生效 / 移动端错乱".

## Any HTML modification re-triggers the full gate

`HTTP 200` + a previously-passing visual review do NOT cover subsequent HTML edits. The visual gate must re-run after **every** modification:

- After first review passes, the gate is **closed** — not preserved.
- New section added by subagent handoff (Research A enrichment, Authoring patch) → re-run gate.
- Patch to fix mobile overflow → re-run gate.
- Content string change that adds tables, links, or images → re-run gate.
- After gate re-runs, the new defect list must again show `0 critical / 0 major` before commit/push.
- The infrastructure-timeout fallback does not carry over from a previous successful run — it only applies when the current run's vision tool itself exhausts its retry budget. Retry exhaustion keeps the visual status `VISUAL_PENDING`; a release after budget exhaustion may then proceed only as the explicitly labeled `RELEASED_PENDING_REVIEW` disposition (mechanically validated by `verify-visual-gate.js`, never a visual pass). The legacy `PUBLISHED_PENDING_VISUAL` state exists only for reading historical records and is not a new release route.

**Anti-pattern to avoid**: main thread treats "small" follow-up patches (terminology enrichment, link correction, copy fixes) as below-the-gate because the first review already passed. The first review covered the version it reviewed; it does not cover the patched version.

## ChatGPT Web final fallback

After the primary visual route has exhausted its differentiated infrastructure retries, and static/DOM/page-identity gates pass without any actual visual `critical`/`major` result, ChatGPT Web may be used as the final fallback. Follow this gate's `references/chatgpt-web-orchestrator-fallback.md` for session, upload, result, evidence, and cleanup rules. Do not use the fallback to bypass a real visual defect. The fallback must return structured `critical / major / minor` results for desktop and mobile; otherwise keep `VISUAL_PENDING`.

## Batch theme diversity hard gate

For a batch of two or more cards, visual review must record the selected theme and implementation fingerprint per card. Same-theme reuse is not accepted as visual evidence by itself; it requires the approved `same_theme_exception`. If the target theme has changed after the screenshot, all prior evidence is invalid and the card must be re-rendered.

## Incident hardening: no current visual evidence, no push

The following are mechanical preconditions only, never visual PASS evidence: build success, HTTP 200, DOM/accessibility snapshots, CSS/class presence, and `scrollWidth == clientWidth`.

Before the first push of every card, require a current rendered screenshot manifest with four raw captures: desktop/mobile `hero` and the planner-selected `complex` region. Package the two regions for each viewport as one labeled contact sheet, retaining independent panel dispositions. Geometry/DOM checks remain mandatory; footer/sticky evidence is conditional. Any critical or major panel defect blocks push. If capture or analysis infrastructure fails after differentiated retries, keep `VISUAL_PENDING`; persistent infrastructure failure never becomes a visual pass or a silent continue — the release can then proceed only as the explicit `RELEASED_PENDING_REVIEW` disposition (see the failure and acceptance policy below).

Before capture, inventory existing evidence. Reuse a region only when the target HTML hash, local or public URL, measured viewport, required region, geometry and traceable review satisfy the current gate. Preserve captures and review records; fill missing manifest fields or capture and review only missing evidence. A missing manifest alone does not invalidate otherwise qualifying evidence. Never reuse local evidence as public review.

Any HTML/CSS/structure/content change invalidates all prior visual evidence. Re-render the exact public URL after CDN propagation and re-audit after every publish repair. For multi-card batches, track evidence per card; never infer batch visual status from HTTP 200 or one card's PASS.

## The non-negotiable loop

1. Render the target HTML at the default gate viewports — **desktop `pc` (1280×900)** AND **mobile `mobile` (390×844)** — matching the `web-capture` device presets. Additional widths (480px / 720px mobile, `desktop` 1440×900, `tablet` 820×1180) are special-purpose checks run only when the card has a specific responsive risk or the caller requests them.
2. For a long page, capture evidence by region rather than trusting one full-height image: Hero, ordinary body, every table/matrix/risk region, and page end/control. A full-height capture may be retained as supplementary evidence but is not the sole review input.
3. Route screenshot capture through `web-capture`. **Do NOT use `browser_exec` built-in `cdp()`** — it repeatedly times out on `Page.captureScreenshot` calls (confirmed 2026-08-26 across 5+ cards).

   Desktop capture via `web-capture` preset `pc` or `desktop`.
   Mobile capture via `web-capture` preset `mobile`.
   Tablet capture via `web-capture` preset `tablet` when needed.
   `web-capture` owns the runtime-configured `agent-browser` endpoint tab selection, viewport switch, geometry checks, and PNG output path.

4. Run `vision_analyze` once per viewport contact sheet. Demand an explicit `critical / major / minor` defect list for each labeled panel. Screenshot delivery to the user is evidence-sharing or requested human review; it never substitutes for the Agent's disposition.

   Classify only observable release defects as critical/major: clipping, overlap, missing text, unreadable contrast, broken responsive layout, unintended overflow, or controls obscuring content. Treat subjective suggestions (different shadow, border weight, or stylistic preference) as minor unless they produce one of those observable failures. If an assessment is ambiguous, recapture the affected region at the same viewport and ask a narrow, defect-specific question before editing; do not let fluctuating aesthetic commentary trigger unbounded CSS churn.
5. If vision infrastructure fails, retry twice after the initial call with a different strategy each time: split the image/region, reduce size, recapture the affected region, or switch to an actually available visual entrypoint. Do not spend retries merely rephrasing the same prompt. From the second failure, record input, strategy, error category, and outcome in run-local evidence.
6. If critical/major defects remain, perform one real repair round with fresh evidence, then re-review from step 1. If critical/major still remain after that re-review, stop local repair iteration and enter the user preview and acceptance flow below.
7. After any repair, repeat from step 1. Zero critical/major is a visual pass; a still-failing review can only proceed through explicit user acceptance, never as a visual pass.
8. After three infrastructure-only failures, static checks may be reported as passed but visual status is `VISUAL_PENDING`, never visual pass; the release stays a non-pass state and must not proceed as `PUBLISHED_PENDING_VISUAL` or any visual-pass state. A release after budget exhaustion may proceed only as the explicit `RELEASED_PENDING_REVIEW` disposition (已发布待人工审查).
9. After any HTML edit that touches structure (new section, new table row, new timeline block, new grid component, content enrichment patch), repeat from step 1. The first review is invalidated by the edit, regardless of how "small" the change feels.

## Recurring defects (darkblue / hardblue templates)

See `references/darkblue-template-pitfalls.md` for the full list and CSS fixes. Top three:

### A. `.title` line-height collision
Template ships `.title { line-height: .92; letter-spacing: -.07em }`. Long Chinese titles (≥ 18 chars, or with「」/？/：) overlap visually.

**Override:**
```css
.title { line-height: 1.22; letter-spacing: -.02em; font-size: clamp(34px, 5.6vw, 76px); }
@media (max-width: 768px) {
  .title { line-height: 1.36; letter-spacing: -.01em; font-size: clamp(28px, 8.4vw, 42px); }
}
```

When patching, watch for **duplicate line-height**: the template often has `line-height: .92` AND your override — the later one wins. Verify with `grep -A 4 '^.title{'`.

### B. Mobile grid does not auto-collapse
The shipped `@media (max-width: 720px)` only handles `.hero / .feature-row / .visual-grid`. Cards using `.grid-2 / .grid-3 / .matrix / .risk-grid` stay multi-column on mobile.

**Fix:** add `grid-template-columns: 1fr !important` for these selectors in a `@media (max-width: 768px)` block. The `!important` is required to beat `repeat(auto-fit, minmax(220px, 1fr))` rules defined later in the cascade.

### C. Structural DOM failure can masquerade as a CSS overflow bug
A screenshot where a card heading is inside its border but the description appears to the right or below is usually malformed HTML, not a missing `overflow-wrap` rule. Before iterating on CSS, inspect the exact section and verify that every card's heading and paragraph are descendants of the card element. A premature `</div>` or `</h4>` can turn the paragraph into a grid sibling; `min-width:0`, `max-width`, `overflow:hidden`, and `word-break` will not restore the intended ownership. Prefer replacing the affected block with a known-good sibling structure such as `.grid-3` + `<article class="card">` with properly nested `<h3>` and `<p>`. Use browser `parentElement` inspection when possible, then re-screenshot desktop and mobile.

### D. Python heredoc `str.replace` silently fails
`python3 - <<'PY' ... PY` may interpret escape sequences so `replace` returns 0 without raising. The patch "succeeds" but the file is unchanged.

**Always grep after the heredoc:**
```bash
grep -c '<new pattern>' docs/<slug>.html
```
Or prefer the `patch` tool for targeted CSS edits — its diff makes success/failure unambiguous.

## Verification checklist (run before every publish)

### Release-specific fingerprint

After build, verify `dist/docs/<slug>.html` contains a newly introduced, release-specific phrase or structural token. After Pages propagation, fetch the public URL and verify the same fingerprint. HTTP 200 and build success prove transport, not that the current revision is being served.

### Verification checklist — screenshot capture (2026-08-26)

All screenshots use **`agent-browser` with the runtime-provided endpoint**:

```bash
# Desktop via web-capture preset `pc` (1280×900)
agent-browser tab <id> && set viewport 1280 900 && screenshot <path>/desktop.png
# Mobile via web-capture preset `mobile` (390×844)
agent-browser tab <id> && set viewport 390 844 && screenshot <path>/mobile.png
```

- [ ] desktop 1280×900 (`pc` preset) screenshot: no critical/major
- [ ] mobile 390×844 (`mobile` preset) screenshot: no critical/major, grids collapsed to single column, title readable, no overflow
- [ ] special-purpose widths (mobile 480px / 720px, `desktop` 1440×900, `tablet` 820×1180) only when the card has a specific responsive risk: no critical/major
- [ ] live URL re-screenshotted after push (CDN cache, 80s wait)
- [ ] vision_analyze returned explicit critical/major/minor lists, not just descriptions
- [ ] if this is a re-review after a content patch (not the initial publish), confirm the patch itself is visible in the screenshot (new section number, new link, updated text) — not the previously-reviewed version

## Public-versus-local evidence boundary (2026-08-03)

A local render pass does not promote a public page to visual PASS. After any HTML/CSS rebuild:

1. Review the exact local candidate at desktop and 390px first.
2. Build, commit, and push after local visual pass, or after explicit user acceptance that binds the current HTML hash and the confirmed remaining defects.
3. Re-open the exact public URL with a cache-busting query and verify the served HTML contains the new structural signatures (`data-theme`, target section count, code-block/risk classes).
4. Capture and review the public page again at desktop and 390px. If the public visual capture or analysis fails, keep the terminal state `VISUAL_PENDING`; do not convert local PASS + HTTP 200 + DOM checks into public visual PASS.
5. Record local and public evidence separately, including commit SHA, public `age`/`last-modified` when available, viewport, screenshot path, and critical/major/minor disposition.

A tool timeout is infrastructure evidence, not a visual pass and not a visual fail. Retry through a different capture route (fresh CDP target, region capture, or a different available vision entrypoint) only when the route is actually available; after the retry budget is exhausted, report `VISUAL_PENDING` explicitly.

**Theme regression guard:** if a page previously rendered as white/raw HTML, inspect both CSS selector ownership and HTML class alignment. A valid theme token block alone is insufficient; the rendered DOM must use the same theme's structural classes for hero, section headers, tables, code blocks, and risk panels.

## Don't do

- Don't trust `HTTP 200` as completion evidence.
- Don't skip the mobile screenshots because desktop looks fine.
- Don't bundle worktree cleanup into the publish pipeline — it's a separate destructive action.
- Don't substitute the timeout fallback for skipping review on a happy-path release — `VISUAL_PENDING` on retry exhaustion is a non-pass state, not a visual pass or a silent continue; the release may proceed only as the explicitly labeled `RELEASED_PENDING_REVIEW` disposition (已发布待人工审查, listing known defects and evidence gaps). The legacy `PUBLISHED_PENDING_VISUAL` record state only describes past releases and never authorizes a new one.
- Don't commit + push a follow-up patch without re-running the gate. The first pass covered the first version; the patch invalidates that pass.
- Don't claim "small change, no need to re-screenshot" — the user has corrected this exact anti-pattern (visual review must precede every commit, including follow-up enrichment patches).

## Visual failure and acceptance policy（唯一权威规则）

长期默认，覆盖当前未完成卡与后续信息卡。

- 工具失败：首次调用加两次差异化重试，共最多三次（即首次检查后最多再做两轮有新证据的恢复或针对性修复）。按每张卡、每个检查项计数；换工具、会话、截图尺寸或策略不清零。记录每次实际错误、策略与证据缺口；重试预算耗尽仍失败时，视觉状态保持 `VISUAL_PENDING`，永远不是视觉通过。此时发布只能以 `RELEASED_PENDING_REVIEW`（已发布待人工审查）处置进行，由 `verify-visual-gate.js` 机械校验，交付结果必须标注待审并如实列出证据缺口；不得编造视觉结果，也不得标成视觉通过或验收完成。敏感信息泄露、已知事实或功能错误、内容缺失、构建或推送失败仍无条件阻止发布；桌面安全门禁拒绝时不绕过、不重复强试。
- 布局缺陷：首次审查发现 Critical/Major 后，修复一次并复审（一轮真实修复，HTML 变更后按当前版本重新取证）。零 Critical/Major 即视觉通过；Minor 记录在案，不单独触发修复。桌面通过而移动失败时，只重审失败项。
- 复审仍有 Critical/Major 时，停止本地修复迭代，向用户提供 TS 与 WG 预览。放行必须由用户明确接受，且接受时绑定当前 HTML hash 与已确认缺陷清单；最终状态是"用户接受"，绝不是视觉 PASS。旧"多轮修复后自动放行"规则废除。
- 发布待审处置：`RELEASED_PENDING_REVIEW` 由 `verify-visual-gate.js` 机械校验——`visual_failure_attempts` 恰好两条（首次检查 + 最多两轮有新证据的恢复/修复），工具耗尽路线全部为 `infrastructure_failure` 且不得伪造截图或复审；缺陷路线必须至少一轮真实修复且 `final_review` 仍记录已确认 Critical/Major（逐条稳定 ID 清单）；必须写 `pending_review_reason`。交付终态区分 `RELEASED_PENDING_REVIEW`（已发布待审）与 `RELEASED_VERIFIED`（已发布且验收完成）。
- 发布后关闭本次为验收开启的 TS/WG 预览；公网复核（公网 URL 重新截图复核）保留，不受用户接受影响。
- 修复后审查发生工具错误时走独立工具预算，不编造视觉结果；保存此前已确认缺陷。
- 合格证据复用保留：满足当前 gate 的既有证据按上文证据复用规则复用，不因本节规则改版而重复取证。
- DOM发现的布局问题记为布局缺陷；主题契约、内容来源、hash、taxonomy、leak、build与Git策略仍独立阻断。

证据按概念记录：manifest 绑定当前目标与当前 HTML hash；checks 区分真实通过、工具耗尽与修复耗尽，保留已确认缺陷及其影响。历史例外状态仅作兼容读取，新流程不生成。

### 接受 manifest schema（stableDefectId）

`VISUAL_DEFECTS_USER_ACCEPTED` 由 `verify-visual-gate.js` 按 `scripts/lib/visual-exception-policy.js#validateVisualUserAcceptance` 机械校验：

- 稳定缺陷 ID：`stableDefectId(severity, description) = 'VU-' + sha256(severity + '\n' + description)` 前 12 位 hex。描述或级别一变 ID 即变，无法顶替。计算：
  `node -e "console.log(require('./scripts/lib/visual-exception-policy').stableDefectId('critical','<缺陷描述>'))"`
- `final_review.defects[]` 每条必须含 `id`（等于 stableDefectId(severity, description)）、`severity`（critical|major）、`description`、`impact`，且条数与 `final_review.critical/major` 计数一致；缺失或清空即阻断。
- `accepted_defects[]` 与复审 defects 按 ID 集合逐条相等，每条 severity/description/impact 逐字相同；多、漏、换、降级任一都阻断。
- `user_acceptance` 需 `{accepted: true, accepted_by, source}`，source 必须可追溯（何时、何渠道确认了哪些缺陷）；manifest 绑定当前 HTML sha256，HTML 再改即失效需重验重接受。
- 纯工具失败（`visual_failure_attempts` 全为 infrastructure_failure）不能靠接受放行；模拟或演练的接受记录必须显式标注为模拟，不得写成真实用户确认。

`verify-visual-gate.js` 只校验证据，不执行重试、修复或发布；Publisher 负责实际动作与公开内容复核。旧预算例外只供历史读取，不授权发布；新发布使用当前通过或用户接受路径，不得伪造证据。

## Deprecated compatibility entry

此文件（`visual-verification-gate`）是视觉处置的唯一具体权威：视觉结论（`VISUAL_PASSED` / `VISUAL_DEFECTS_USER_ACCEPTED` / `VISUAL_PENDING`）只有本 gate 可以给出。旧入口（含已退役的 `infocard-quality-gate` 及其"两轮修复后自动接受 Major"规则）一律兼容转发到本文件，不得并行产生第二份最终结论，也不得按旧轮次自动放行。
