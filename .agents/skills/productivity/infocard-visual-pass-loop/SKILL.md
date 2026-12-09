---
name: infocard-visual-pass-loop
description: "Screenshot-and-fix loop when 200 passes but theme is broken."
version: 1.0.0
author: Hermes Agent
license: MIT
metadata:
  hermes:
    tags: [infocard, visual-verification, theme, hardblue, darkblue, hard-gate]
    related_skills: [infocard-publish-sop, theme-visual-reference-workflow]
---

# Infocard Visual Pass Loop

The missing chapter between `npm run build` → `HTTP 200` and `PUBLISHED`.

## When this skill applies

- The card builds without errors.
- `curl -I <url>` returns 200.
- BUT the user says "样式丢了" / "主题不对" / "看起来像长文" / "hero bar 没出来" / "卡片没背景".
- OR the agent itself is unsure the theme is actually applied.

In any of these cases: **do not push again yet**. Run this loop.

## The loop (non-negotiable)

1. **Screenshot** the live URL or local preview. Route capture through the `web-capture` skill (desktop `pc` preset 1280×900, mobile `mobile` preset 390×844); the historical `scripts/capture-infocard-screenshots.sh` no longer exists.
2. **`vision_analyze`** with a "list every defect as CRITICAL/MAJOR/MINOR" prompt.
3. **Block** if any CRITICAL or MAJOR defect remains.
4. **Fix** the HTML / CSS (most common fixes below). One real repair round with fresh evidence, then re-review from step 1.
5. **Re-screenshot**, re-analyze.
6. **Promote to PUBLISHED only when 0 critical / 0 major on both desktop and mobile.** If critical/major remain after the repair round, stop local iteration and enter the user preview/acceptance flow owned by `visual-verification-gate`; the accepted state is user acceptance bound to the current HTML hash and confirmed defects, never a visual pass.

`HTTP 200` and `npm run build` success are NEVER sufficient evidence of completion.

## Common fixes when the visual gate fails

| Symptom | Root cause | Fix |
|---|---|---|
| Plain text rendering, no colors, mojibake | `<style>` block missing from final HTML | Rebuild full HTML: head + inline style + body. Never split across files. |
| Hero bar absent | `.hero-bar` rule not in template CSS | Add `.hero-bar{height:14px;border-radius:999px;background:linear-gradient(...);...}` to the template. |
| Sections float without container | `.section`, `.card`, `.grid-2`, `.risk-grid` not defined | Add `background+border+box-shadow` rules to each container class. |
| Theme not dominant | Wrong template cloned | Confirm `theme/<style>.html` matches the meta's `style:` field before cloning. |
| Mobile overflow / illegible | No `@media (max-width: 720px)` rules | Add responsive rules to collapse grid columns to 1fr. |

## Capture

Route all screenshot capture through the `web-capture` skill (runtime-provided `agent-browser` endpoint, device presets, geometry checks, PNG output). Follow `chrome-automation-safety`: per-run temporary profile, no broad process cleanup, and no default `--no-sandbox`. Always:
- pick a free port (`4183`, `4184`, ...);
- `curl -sI` to verify the preview before screenshotting;
- bust cache with `?v=<n>` query on every retry.

## Verification report format

When reporting completion, MUST include:

```
Visual pass:
- desktop 1280×900 (web-capture `pc` preset): <count> screenshots, 0 critical, 0 major
- mobile 390×844 (web-capture `mobile` preset): <count> screenshots, 0 critical, 0 major
- commit: <hash>
- cache-bust URL: <url>?cb=<hash>
```

Without this report, the card is `视觉未通过 — 待修复`, NOT `已发布`.

## Infrastructure failure boundary

A page identity check is necessary but not visual evidence. If URL/title/`readyState` and DOM checks succeed while `Page.captureScreenshot` times out, classify the run as `SCREENSHOT_TIMEOUT` / `VISUAL_PENDING` unless a readable screenshot is actually produced and reviewed. Do not upgrade HTTP 200, CSS/theme signatures, or `scrollWidth == clientWidth` into a visual pass.

Before retrying, confirm the exact target identity and use one fresh owned target for a viewport capture; do not blindly repeat full-page captures. If the fallback capture path also times out or produces no verifiable PNG, retain `VISUAL_PENDING`, report the concrete infrastructure failure, and stop: a tool-failure state blocks release and never proceeds to publication. The legacy `PUBLISHED_PENDING_VISUAL` record state only describes past releases and never authorizes a new one.

When using `live-server`, its configured port may already be occupied and the server may auto-select a different port. Read the actual serving URL from the server output, verify that URL with `curl`, and use the same port for browser review. Never review a stale page on the originally requested port.

## Related

- `references/pitfalls-20260728-visual-gate.md` — full incident transcript of the 2026-07-28 case.
- `infocard-pub-hardening` — additional screenshot and preview hardening notes (currently user-owned; adopt before autonomous edits).

## Deprecated compatibility entry

此旧入口仅作兼容转发，视觉处置替代入口为 `visual-verification-gate`。修复预算与放行规则以该 gate 为准：首次发现 Critical/Major 修复一轮并复审；复审仍有缺陷时进入用户预览与接受流程，接受绑定当前 HTML hash 与已确认缺陷，是"用户接受"而不是视觉通过；工具持续失败保持 `VISUAL_PENDING` 并阻止发布。已废除的旧"每类最多自动修复两轮"规则不再作为有效发布规则。
