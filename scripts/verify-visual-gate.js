#!/usr/bin/env node
'use strict';

/**
 * Mechanical visual evidence gate for infocard HTML files.
 *
 * This script does not decide whether a screenshot is beautiful. It verifies that
 * the current HTML cannot be pushed without a fresh, structured visual review
 * manifest bound to the exact file hash, and catches known theme-link regressions.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { validateCapturePlan } = require('./lib/capture-plan');
const { stableDefectId } = require('./lib/visual-exception-policy');

function error(field, message) { return { field, message }; }
function sha256File(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function sha256Text(text) { return crypto.createHash('sha256').update(text).digest('hex'); }

function normalizeRelative(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  if (path.isAbsolute(value) || value.includes('\\')) return null;
  const normalized = path.posix.normalize(value.replace(/^\.\//, ''));
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../')) return null;
  return normalized;
}

function parseArgs(argv) {
  const args = { manifest: null, requireEvidence: true, mode: 'release', files: [] };
  const usage = 'usage: node scripts/verify-visual-gate.js [--manifest path] [--no-require-evidence] [--read-historical] docs/<slug>.html ...\n'
    + '--read-historical: validate a legacy/historical visual record only. Exit 0 means the historical read validation succeeded; it never authorizes a release (historical output always sets release_authorized=false). Release authorization requires the default (release) mode with a valid manifest.';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--manifest' && argv[i + 1]) { args.manifest = argv[++i]; continue; }
    if (arg === '--no-require-evidence') { args.requireEvidence = false; continue; }
    if (arg === '--read-historical') { args.mode = 'historical'; continue; }
    if (arg === '--help' || arg === '-h') {
      throw Object.assign(new Error(usage), { help: true });
    }
    args.files.push(arg);
  }
  if (args.files.length === 0) {
    throw Object.assign(new Error(usage), { usage: true });
  }
  return args;
}

function defaultManifestPath(htmlRelative) {
  const parsed = path.posix.parse(htmlRelative);
  const slug = parsed.name === 'index' ? path.posix.basename(parsed.dir) : parsed.name;
  return path.posix.join('.visual-evidence', slug, 'manifest.json');
}

function findManifestFor(manifestInput, htmlRelative, root) {
  const candidates = [];
  if (manifestInput) candidates.push(manifestInput);
  candidates.push(defaultManifestPath(htmlRelative));
  const htmlBase = htmlRelative.replace(/\.html$/, '');
  candidates.push(htmlBase + '.visual-manifest.json');

  for (const candidate of candidates) {
    const rel = normalizeRelative(candidate);
    if (!rel) continue;
    const absolute = path.resolve(root, rel);
    if (fs.existsSync(absolute)) return { relative: rel, absolute };
  }
  return { relative: candidates[0], absolute: null };
}

function checkNoBrokenThemeHtmlStylesheet(html, htmlRelative) {
  const errors = [];
  const re = /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']*\/theme\/[^"']+\.html(?:\?[^"']*)?)["'][^>]*>/gi;
  let match;
  while ((match = re.exec(html))) {
    errors.push(error(htmlRelative, `must not load theme HTML as a stylesheet: ${match[1]}`));
  }
  const reAlt = /<link\b[^>]*href=["']([^"']*\/theme\/[^"']+\.html(?:\?[^"']*)?)["'][^>]*rel=["']stylesheet["'][^>]*>/gi;
  while ((match = reAlt.exec(html))) {
    errors.push(error(htmlRelative, `must not load theme HTML as a stylesheet: ${match[1]}`));
  }
  return errors;
}

function viewportDisposition(manifest, key) {
  const value = manifest && manifest[key];
  if (!value || typeof value !== 'object') return null;
  return value;
}

function numberField(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return null;
}

function checkDisposition(item, fieldPrefix, allowNonZero = false) {
  const errors = [];
  if (!item) return [error(fieldPrefix, 'required visual disposition is missing')];
  const critical = numberField(item.critical);
  const major = numberField(item.major);
  if (critical === null) errors.push(error(fieldPrefix + '.critical', 'must be a number'));
  if (major === null) errors.push(error(fieldPrefix + '.major', 'must be a number'));
  if (critical !== null && !allowNonZero && critical > 0) {
    errors.push(error(fieldPrefix + '.critical', 'must be 0 before push'));
  }
  if (major !== null && !allowNonZero && major > 0) {
    errors.push(error(fieldPrefix + '.major', 'must be 0 before push'));
  }
  const screenshot = item.screenshot_path || item.screenshot || item.path;
  if (typeof screenshot !== 'string' || screenshot.trim() === '') {
    errors.push(error(fieldPrefix + '.screenshot_path', 'must point to the reviewed PNG'));
  }
  return errors;
}

function checkPanelDisposition(panel, fieldPrefix, allowNonZero = false) {
  const errors = [];
  const critical = numberField(panel && panel.critical);
  const major = numberField(panel && panel.major);
  const minor = numberField(panel && panel.minor);
  if (critical === null) errors.push(error(fieldPrefix + '.critical', 'must be a number'));
  if (major === null) errors.push(error(fieldPrefix + '.major', 'must be a number'));
  if (minor === null) errors.push(error(fieldPrefix + '.minor', 'must be a number'));
  if (critical !== null && !allowNonZero && critical > 0) errors.push(error(fieldPrefix + '.critical', 'must be 0 before push'));
  if (major !== null && !allowNonZero && major > 0) errors.push(error(fieldPrefix + '.major', 'must be 0 before push'));
  if (!panel || typeof panel.label !== 'string' || panel.label.trim() === '') errors.push(error(fieldPrefix + '.label', 'must identify viewport and region'));
  if (!panel || typeof panel.region !== 'string' || !['hero', 'complex'].includes(panel.region)) errors.push(error(fieldPrefix + '.region', 'must be hero or complex'));
  if (panel && typeof panel.label === 'string' && panel.region && !panel.label.toLowerCase().includes(panel.region)) errors.push(error(fieldPrefix + '.label', 'must include the panel region'));
  return errors;
}

function checkLightRouteEvidence(manifest, allowNonZero = false) {
  const errors = [];
  const planResult = validateCapturePlan(manifest.capture_plan);
  if (!planResult.valid) errors.push(...planResult.errors.map((message) => error('manifest.capture_plan', message)));
  for (const viewport of ['desktop', 'mobile']) {
    const evidence = manifest[viewport];
    if (!evidence || !Array.isArray(evidence.regions) || evidence.regions.length !== 2) {
      errors.push(error(`manifest.${viewport}.regions`, 'must contain exactly hero and complex raw screenshots'));
    } else {
      const names = evidence.regions.map((item) => item && item.region);
      if (JSON.stringify(names) !== JSON.stringify(['hero', 'complex'])) errors.push(error(`manifest.${viewport}.regions`, 'must be ordered hero, complex'));
      for (let i = 0; i < evidence.regions.length; i++) errors.push(...checkDisposition(evidence.regions[i], `manifest.${viewport}.regions[${i}]`, allowNonZero));
    }
    const sheet = manifest.contact_sheets && manifest.contact_sheets[viewport];
    if (!sheet || typeof sheet.screenshot_path !== 'string' || !sheet.screenshot_path.trim()) errors.push(error(`manifest.contact_sheets.${viewport}`, 'labeled contact sheet is required'));
    if (!sheet || !Array.isArray(sheet.panels) || sheet.panels.length !== 2) {
      errors.push(error(`manifest.contact_sheets.${viewport}.panels`, 'must contain independent hero and complex panels'));
    } else {
      const names = sheet.panels.map((item) => item && item.region);
      if (JSON.stringify(names) !== JSON.stringify(['hero', 'complex'])) errors.push(error(`manifest.contact_sheets.${viewport}.panels`, 'must be ordered hero, complex'));
      for (let i = 0; i < sheet.panels.length; i++) errors.push(...checkPanelDisposition(sheet.panels[i], `manifest.contact_sheets.${viewport}.panels[${i}]`, allowNonZero));
    }
  }
  return errors;
}

/**
 * Validate a single repair-round record.
 * Returns an array of error objects.
 */
function checkRepairRound(round, index, htmlHash, htmlTextHash) {
  const errors = [];
  const prefix = `manifest.repair_rounds[${index}]`;

  if (!round || typeof round !== 'object') {
    return [error(prefix, 'repair round must be an object')];
  }

  // A completed repair must explicitly record a real change. When before/after
  // hashes are supplied, they must also prove that the content changed.
  const changed = round.change_made === true || round.changed === true || round.repair_changed === true;
  if (!changed) {
    errors.push(error(prefix + '.change_made', 'must be true for a completed repair round'));
  }
  const beforeHash = round.before_html_sha256 || round.previous_html_sha256 || round.before_html_hash;
  const roundHash = round.html_sha256 || round.source_sha256 || round.html_hash;
  if (beforeHash && roundHash && beforeHash === roundHash) {
    errors.push(error(prefix + '.before_html_sha256', 'before and after HTML hashes must differ'));
  }
  if (!roundHash || (roundHash !== htmlHash && roundHash !== htmlTextHash)) {
    errors.push(error(prefix + '.html_sha256', 'must match current HTML sha256'));
  }
  if (round.repair_completed !== true) {
    errors.push(error(prefix + '.repair_completed', 'must be true for a completed repair round'));
  }
  if (typeof round.attempt !== 'number' || round.attempt !== index + 1) {
    errors.push(error(prefix + '.attempt', `must equal ${index + 1}`));
  }

  // Each round must have desktop and mobile evidence
  const desktop = viewportDisposition(round, 'desktop') || viewportDisposition(round, 'desktop_1280') || viewportDisposition(round, 'desktop_1440');
  const mobile = viewportDisposition(round, 'mobile') || viewportDisposition(round, 'mobile_390') || viewportDisposition(round, 'mobile_480');
  errors.push(...checkDisposition(desktop, prefix + '.desktop', true));
  errors.push(...checkDisposition(mobile, prefix + '.mobile', true));

  if (!round.review || typeof round.review !== 'object') {
    errors.push(error(prefix + '.review', 'fresh review disposition is required'));
  } else {
    const reviewCritical = numberField(round.review.critical);
    const reviewMajor = numberField(round.review.major);
    if (reviewCritical === null) errors.push(error(prefix + '.review.critical', 'must be a number'));
    if (reviewMajor === null) errors.push(error(prefix + '.review.major', 'must be a number'));
    if (typeof round.review.disposition !== 'string' && typeof round.review.review_id !== 'string') {
      errors.push(error(prefix + '.review', 'must identify the fresh review disposition'));
    }
  }

  return errors;
}

/**
 * Validate the VISUAL_EXCEPTION_AFTER_MAX_REPAIRS disposition.
 * Returns an array of error objects.
 */
function checkVisualException(manifest, htmlHash, htmlTextHash) {
  const errors = [];

  if (!Array.isArray(manifest.visual_failure_attempts)) {
    errors.push(error('manifest.visual_failure_attempts', 'must be an array for VISUAL_EXCEPTION_AFTER_MAX_REPAIRS'));
    return errors;
  }

  if (manifest.visual_failure_attempts.length !== 2) {
    errors.push(error('manifest.visual_failure_attempts', 'must contain exactly 2 recorded visual failure attempts'));
  }

  for (let i = 0; i < manifest.visual_failure_attempts.length; i++) {
    const attempt = manifest.visual_failure_attempts[i];
    const prefix = `manifest.visual_failure_attempts[${i}]`;
    if (!attempt || typeof attempt !== 'object') {
      errors.push(error(prefix, 'visual failure attempt must be an object'));
      continue;
    }
    if (typeof attempt.name !== 'string' || attempt.name.trim() === '') errors.push(error(prefix + '.name', 'must be a non-empty deterministic name'));
    if (!['visual_defect', 'infrastructure_failure'].includes(attempt.type)) errors.push(error(prefix + '.type', 'must be visual_defect or infrastructure_failure'));
    if (typeof attempt.outcome !== 'string' || attempt.outcome.trim() === '') errors.push(error(prefix + '.outcome', 'must record the attempt outcome'));
    if (attempt.type === 'infrastructure_failure') {
      if (attempt.evidence_gap !== true) errors.push(error(prefix + '.evidence_gap', 'must be true for infrastructure failure'));
      if (typeof attempt.error_category !== 'string' || attempt.error_category.trim() === '') errors.push(error(prefix + '.error_category', 'must record the infrastructure error category'));
      if (attempt.screenshot_path || attempt.screenshot || attempt.review) errors.push(error(prefix, 'infrastructure failure must not fabricate screenshot or review evidence'));
    } else if (attempt.evidence_gap === true) {
      errors.push(error(prefix + '.evidence_gap', 'visual defect attempt must have evidence unless explicitly an infrastructure failure'));
    }
  }

  if (manifest.repair_rounds !== undefined && !Array.isArray(manifest.repair_rounds)) {
    errors.push(error('manifest.repair_rounds', 'must be an array when present'));
  }
  for (let i = 0; i < (Array.isArray(manifest.repair_rounds) ? manifest.repair_rounds.length : 0); i++) {
    errors.push(...checkRepairRound(manifest.repair_rounds[i], i, htmlHash, htmlTextHash));
  }

  return errors;
}

/**
 * Validate the RELEASED_PENDING_REVIEW disposition（已发布待人工审查）.
 *
 * 预算耗尽后的有条件放行处置，绝不是视觉通过：
 * - 工具耗尽路线：恰好两条 infrastructure_failure 记录（首次检查 + 最多两轮有新证据的重试），
 *   不得伪造截图或复审证据，且必须写 pending_review_reason。
 * - 缺陷路线：至少一轮真实修复，且 final_review 仍记录已确认的 Critical/Major（逐条稳定 ID 清单）。
 * 敏感信息、事实/功能错误、内容缺失、构建或推送失败不在此路径内，仍无条件阻止发布。
 */
function checkReleasedPendingReview(manifest, htmlHash, htmlTextHash, manifestDir) {
  const errors = checkVisualException(manifest, htmlHash, htmlTextHash);
  if (typeof manifest.pending_review_reason !== 'string' || manifest.pending_review_reason.trim() === '') {
    errors.push(error('manifest.pending_review_reason', 'must record why this release is pending human review (tool exhaustion or unresolved confirmed defects)'));
  }
  if (manifest.visual_pass === true || manifest.visual_passed === true) {
    errors.push(error('manifest.visual_pass', 'RELEASED_PENDING_REVIEW is not a visual pass and must not claim one'));
  }
  const attempts = Array.isArray(manifest.visual_failure_attempts) ? manifest.visual_failure_attempts : [];
  const toolExhausted = attempts.length === 2 && attempts.every((a) => a && a.type === 'infrastructure_failure');
  const finalReview = manifest.final_review && typeof manifest.final_review === 'object' ? manifest.final_review : null;
  const finalCritical = numberField(finalReview && finalReview.critical);
  const finalMajor = numberField(finalReview && finalReview.major);
  const defectRoute = Array.isArray(manifest.repair_rounds) && manifest.repair_rounds.length >= 1
    && finalReview && finalCritical !== null && finalMajor !== null && (finalCritical > 0 || finalMajor > 0);
  if (!toolExhausted && !defectRoute) {
    errors.push(error('manifest.review_status', 'RELEASED_PENDING_REVIEW requires either exactly two infrastructure-failure attempts (visual tool exhausted after the initial check plus two evidence-backed retries) or at least one real repair round followed by a final review that still records confirmed critical/major defects'));
    return errors;
  }
  if (defectRoute) {
    // 已知缺陷必须逐条如实列出（稳定 ID 绑定 severity+description），不得清空、顶替或降级。
    const list = finalReview.defects;
    if (!Array.isArray(list) || list.length === 0) {
      errors.push(error('manifest.final_review.defects', 'pending-review releases must list every confirmed critical/major defect'));
    } else {
      let listedCritical = 0;
      let listedMajor = 0;
      list.forEach((defect, i) => {
        const prefix = `manifest.final_review.defects[${i}]`;
        if (!defect || typeof defect !== 'object') { errors.push(error(prefix, 'defect record required')); return; }
        if (!['critical', 'major'].includes(defect.severity)) errors.push(error(prefix + '.severity', 'critical or major required'));
        else if (defect.severity === 'critical') listedCritical += 1; else listedMajor += 1;
        if (typeof defect.description !== 'string' || defect.description.trim() === '') errors.push(error(prefix + '.description', 'description required'));
        if (typeof defect.impact !== 'string' || defect.impact.trim() === '') errors.push(error(prefix + '.impact', 'impact required'));
        if (['critical', 'major'].includes(defect.severity) && typeof defect.description === 'string' && defect.id !== stableDefectId(defect.severity, defect.description)) {
          errors.push(error(prefix + '.id', 'id must be the stable hash of severity and description'));
        }
      });
      if (listedCritical !== finalCritical || listedMajor !== finalMajor) {
        errors.push(error('manifest.final_review.defects', `listed defect records must match the final review counts (${listedCritical} critical/${listedMajor} major listed vs ${finalCritical}/${finalMajor} reported)`));
      }
    }
    // 复审截图必须真实存在、可读 PNG 且绑定内容哈希（与通过状态同级核验）。
    if (typeof finalReview.screenshot_path === 'string' && finalReview.screenshot_path.trim()) {
      errors.push(...checkScreenshotFile(manifestDir, finalReview.screenshot_path, finalReview.screenshot_sha256, 'manifest.final_review', true));
    }
  }
  return errors;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * File-level screenshot evidence check: relative path inside the evidence
 * directory (no traversal), real readable non-empty PNG, no symlink escape,
 * recorded content hash must match the actual file. Existence alone never
 * proves the visual judgment — this only rejects missing/fake/unbound files.
 */
function checkScreenshotFile(manifestDir, relPath, expectedSha256, fieldPrefix, requireBinding = false) {
  const structural = normalizeRelative(relPath);
  if (!structural) return [error(fieldPrefix + '.screenshot_path', 'must be a relative path inside the evidence directory (no absolute path or traversal)')];
  const hasBinding = typeof expectedSha256 === 'string' && /^[a-f0-9]{64}$/.test(expectedSha256);
  if (requireBinding && !hasBinding) {
    return [error(fieldPrefix + '.screenshot_sha256', 'must record the sha256 of the reviewed screenshot file; unbound evidence cannot authorize a pass')];
  }
  const absolute = path.resolve(manifestDir, structural);
  let real;
  try { real = fs.realpathSync(absolute); } catch { return [error(fieldPrefix + '.screenshot_path', `referenced screenshot must exist and be readable: ${structural}`)]; }
  let dirReal;
  try { dirReal = fs.realpathSync(manifestDir); } catch { dirReal = path.resolve(manifestDir); }
  if (real !== dirReal && !real.startsWith(dirReal + path.sep)) {
    return [error(fieldPrefix + '.screenshot_path', 'symlink escape rejected: the screenshot must resolve inside the evidence directory')];
  }
  const stat = fs.statSync(real);
  if (!stat.isFile() || stat.size === 0) return [error(fieldPrefix + '.screenshot_path', 'referenced screenshot must be a non-empty file')];
  const buf = fs.readFileSync(real);
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE) || buf.subarray(12, 16).toString('latin1') !== 'IHDR' || !buf.includes(Buffer.from('IEND', 'latin1'))) {
    return [error(fieldPrefix + '.screenshot_path', 'referenced screenshot must be a real readable PNG image')];
  }
  const errors = [];
  if (hasBinding) {
    const actual = crypto.createHash('sha256').update(buf).digest('hex');
    if (actual !== expectedSha256) errors.push(error(fieldPrefix + '.screenshot_sha256', 'does not match the actual screenshot file content; the evidence binding is stale or fabricated'));
  }
  return errors;
}

function screenshotPathOf(item) {
  return item && (item.screenshot_path || item.screenshot || item.path);
}

function resolveViewportDispositions(manifest) {
  return {
    desktop: viewportDisposition(manifest, 'desktop') || viewportDisposition(manifest, 'desktop_1280') || viewportDisposition(manifest, 'desktop_1440'),
    mobile: viewportDisposition(manifest, 'mobile') || viewportDisposition(manifest, 'mobile_390') || viewportDisposition(manifest, 'mobile_480'),
  };
}

/**
 * D1 hardening: passing statuses (VISUAL_PASSED family) get the same file-level
 * screenshot verification as user acceptance — real readable PNG inside the
 * evidence directory, no traversal/symlink escape, and a required content-hash
 * binding that must match the actual file. A fabricated path can no longer pass.
 */
function checkPassScreenshots(manifest, manifestDir) {
  const errors = [];
  const { desktop, mobile } = resolveViewportDispositions(manifest);
  for (const [disposition, prefix] of [[desktop, 'manifest.desktop'], [mobile, 'manifest.mobile']]) {
    const screenshotPath = screenshotPathOf(disposition);
    if (typeof screenshotPath !== 'string' || !screenshotPath.trim()) continue; // structural gap already reported
    errors.push(...checkScreenshotFile(manifestDir, screenshotPath, disposition && disposition.screenshot_sha256, prefix, true));
  }
  return errors;
}

// light route 通过证据（regions + contact sheets）与通过状态同级：真实 PNG + 内容哈希绑定。
// 用户接受路径同样核验文件真实性（结构约束由 checkLightRouteEvidence 单独处理）。
function checkLightScreenshots(manifest, manifestDir) {
  const errors = [];
  for (const viewport of ['desktop', 'mobile']) {
    const regions = manifest[viewport] && Array.isArray(manifest[viewport].regions) ? manifest[viewport].regions : [];
    regions.forEach((region, i) => {
      const screenshotPath = screenshotPathOf(region);
      if (typeof screenshotPath !== 'string' || !screenshotPath.trim()) return;
      errors.push(...checkScreenshotFile(manifestDir, screenshotPath, region && region.screenshot_sha256, `manifest.${viewport}.regions[${i}]`, true));
    });
    const sheet = manifest.contact_sheets && manifest.contact_sheets[viewport];
    const sheetPath = screenshotPathOf(sheet);
    if (typeof sheetPath === 'string' && sheetPath.trim()) {
      errors.push(...checkScreenshotFile(manifestDir, sheetPath, sheet && sheet.screenshot_sha256, `manifest.contact_sheets.${viewport}`, true));
    }
  }
  return errors;
}

function checkUserAcceptanceScreenshots(manifest, manifestDir) {
  const errors = [];
  const records = [
    ['manifest.initial_review', manifest.initial_review],
    ['manifest.repair_rounds[0].review', Array.isArray(manifest.repair_rounds) && manifest.repair_rounds[0] ? manifest.repair_rounds[0].review : null],
    ['manifest.final_review', manifest.final_review],
  ];
  for (const [prefix, record] of records) {
    if (!record || typeof record !== 'object' || typeof record.screenshot_path !== 'string' || !record.screenshot_path.trim()) continue;
    errors.push(...checkScreenshotFile(manifestDir, record.screenshot_path, record.screenshot_sha256, prefix));
  }
  return errors;
}

function checkManifest(manifestPath, htmlRelative, htmlHash, htmlTextHash, mode = 'release') {
  const errors = [];
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath.absolute, 'utf8'));
  } catch (cause) {
    return [error(manifestPath.relative, 'cannot parse visual manifest JSON: ' + cause.message)];
  }

  if (manifest.target && normalizeRelative(manifest.target) !== htmlRelative) {
    errors.push(error('manifest.target', `must equal ${htmlRelative}`));
  }
  const manifestHash = manifest.html_sha256 || manifest.source_sha256 || manifest.html_hash;
  if (manifestHash !== htmlHash && manifestHash !== htmlTextHash) {
    errors.push(error('manifest.html_sha256', 'must match current HTML sha256'));
  }

  const status = manifest.review_status || manifest.status || manifest.visual_status;
  const historical = mode === 'historical';
  const pendingReview = status === 'RELEASED_PENDING_REVIEW';
  const pendingAttempts = pendingReview && Array.isArray(manifest.visual_failure_attempts) ? manifest.visual_failure_attempts : [];
  const pendingToolExhausted = pendingReview && pendingAttempts.length === 2 && pendingAttempts.every((a) => a && a.type === 'infrastructure_failure');

  // 没有 review_status 的 manifest 不能仅凭 hash 匹配获得发布授权。
  if (!status) {
    errors.push(error('manifest.review_status', 'must be VISUAL_PASSED (or an explicitly validated exception status) before push; a manifest without a review status authorizes nothing'));
  }

  if (status === 'VISUAL_EXCEPTION_AFTER_BUDGET') {
    if (historical) {
      errors.push(...require('./lib/visual-exception-policy').validateVisualBudgetException(manifest, htmlHash));
    } else {
      errors.push(error('manifest.review_status', 'VISUAL_EXCEPTION_AFTER_BUDGET is a historical compatibility record; it cannot authorize a new publish (use VISUAL_PASSED or VISUAL_DEFECTS_USER_ACCEPTED)'));
    }
  }

  if (status === 'VISUAL_DEFECTS_USER_ACCEPTED') {
    errors.push(...require('./lib/visual-exception-policy').validateVisualUserAcceptance(manifest, htmlHash));
    // 截图证据文件级核验：真实存在、可读 PNG、目录包含、symlink 不逃逸、内容哈希绑定。
    errors.push(...checkUserAcceptanceScreenshots(manifest, path.dirname(manifestPath.absolute)));
  }

  if (pendingReview) {
    // 预算耗尽后的「已发布待人工审查」处置：机械校验预算记录与诚实标注，绝不视为视觉通过。
    errors.push(...checkReleasedPendingReview(manifest, htmlHash, htmlTextHash, path.dirname(manifestPath.absolute)));
  }

  if (manifest.route === 'light' && status !== 'VISUAL_EXCEPTION_AFTER_BUDGET' && !pendingToolExhausted) {
    // D4：light 的 0/0 硬约束只属于通过路径；用户接受路径允许非零缺陷计数，
    // 但 light 的结构证据（capture plan、regions、contact sheets、geometry）仍然必须齐全。
    // RELEASED_PENDING_REVIEW 缺陷路线同理允许非零计数；工具耗尽路线没有任何可核验的
    // 截图证据（伪造即违规），整个 light 结构检查按证据缺口豁免。
    const accepted = status === 'VISUAL_DEFECTS_USER_ACCEPTED' || pendingReview;
    errors.push(...checkLightRouteEvidence(manifest, accepted));
    for (const viewport of ['desktop', 'mobile']) {
      const geometry = manifest.geometry && manifest.geometry[viewport];
      if (!geometry || numberField(geometry.scrollWidth) === null || numberField(geometry.clientWidth) === null) {
        errors.push(error(`manifest.geometry.${viewport}`, 'scrollWidth and clientWidth are required for light route'));
      } else if (numberField(geometry.scrollWidth) > numberField(geometry.clientWidth)) {
        errors.push(error(`manifest.geometry.${viewport}`, 'page-level horizontal overflow is not allowed'));
      }
    }
    // light 截图文件与通过状态同级核验（历史兼容读取不追加新核验）。
    if (!historical) errors.push(...checkLightScreenshots(manifest, path.dirname(manifestPath.absolute)));
  }

  if (status === 'VISUAL_EXCEPTION_AFTER_MAX_REPAIRS') {
    if (historical) {
      // Historical compatibility read only; never a release authorization.
      errors.push(...checkVisualException(manifest, htmlHash, htmlTextHash));
    } else {
      errors.push(error('manifest.review_status', 'VISUAL_EXCEPTION_AFTER_MAX_REPAIRS is a historical compatibility record; it cannot authorize a new publish (use VISUAL_PASSED or VISUAL_DEFECTS_USER_ACCEPTED)'));
    }
  } else if (status && manifest.route !== 'light' && !['VISUAL_EXCEPTION_AFTER_BUDGET', 'VISUAL_DEFECTS_USER_ACCEPTED', 'RELEASED_PENDING_REVIEW'].includes(status)) {
    // Existing path: strict 0 critical / 0 major
    if (!['VISUAL_PASSED', 'PASSED', 'passed'].includes(status)) {
      errors.push(error('manifest.review_status', 'must be VISUAL_PASSED before push'));
    }
    const { desktop, mobile } = resolveViewportDispositions(manifest);
    errors.push(...checkDisposition(desktop, 'manifest.desktop', false));
    errors.push(...checkDisposition(mobile, 'manifest.mobile', false));
    // D1：通过状态与用户接受同级——截图文件真实存在、目录包含、symlink 不逃逸、内容哈希必须绑定且匹配。
    if (!historical) errors.push(...checkPassScreenshots(manifest, path.dirname(manifestPath.absolute)));
  }

  if (manifest.theme_match === false) {
    errors.push(error('manifest.theme_match', 'must not be false'));
  }
  return errors;
}

function verifyFile(input, root, options) {
  const errors = [];
  const htmlRelative = normalizeRelative(input);
  if (!htmlRelative) return { target: input, valid: false, errors: [error('target', 'must be a repository-relative HTML path')] };
  if (!htmlRelative.startsWith('docs/') || !htmlRelative.endsWith('.html')) {
    errors.push(error('target', 'must be docs/<slug>.html'));
  }
  const htmlAbsolute = path.resolve(root, htmlRelative);
  if (!fs.existsSync(htmlAbsolute)) {
    return { target: htmlRelative, valid: false, errors: [error('target', 'HTML file does not exist')] };
  }
  const html = fs.readFileSync(htmlAbsolute, 'utf8');
  errors.push(...checkNoBrokenThemeHtmlStylesheet(html, htmlRelative));

  const manifestPath = findManifestFor(options.manifest, htmlRelative, root);
  let disposition = null;
  if (!manifestPath.absolute) {
    // release 模式发布必须有 manifest 证据；--no-require-evidence 只放宽 historical 兼容读取。
    if (options.requireEvidence || (options.mode || 'release') === 'release') {
      errors.push(error('manifest', `visual manifest is required before push; expected ${manifestPath.relative}`));
    }
  } else {
    errors.push(...checkManifest(manifestPath, htmlRelative, sha256File(htmlAbsolute), sha256Text(html), options.mode || 'release'));
    // 处置区分：RELEASED_PENDING_REVIEW（已发布待人工审查）与 RELEASED_VERIFIED（验收完成）。
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath.absolute, 'utf8'));
      const status = manifest.review_status || manifest.status || manifest.visual_status;
      disposition = status === 'RELEASED_PENDING_REVIEW' ? 'RELEASED_PENDING_REVIEW' : (status ? 'RELEASED_VERIFIED' : null);
    } catch { disposition = null; }
  }

  return { target: htmlRelative, manifest: manifestPath.absolute ? manifestPath.relative : null, disposition, valid: errors.length === 0, errors };
}

function main(argv, cwd = process.cwd()) {
  let args;
  try { args = parseArgs(argv); } catch (cause) {
    return { code: cause.help || cause.usage ? 2 : 1, output: { valid: false, errors: [error('args', cause.message)] } };
  }
  const results = args.files.map((file) => verifyFile(file, cwd, args));
  const valid = results.every((result) => result.valid);
  // release 模式：valid 即授权发布；historical 模式：只做兼容校验，永不授权发布。
  // release_disposition 区分终态：RELEASED_PENDING_REVIEW（已发布待人工审查，不是视觉通过）
  // 与 RELEASED_VERIFIED（已发布且验收完成）；被阻断时为 BLOCKED。
  const releaseDisposition = !valid
    ? 'BLOCKED'
    : (results.some((result) => result.disposition === 'RELEASED_PENDING_REVIEW') ? 'RELEASED_PENDING_REVIEW' : 'RELEASED_VERIFIED');
  const output = { mode: args.mode, release_authorized: args.mode === 'release' ? valid : false, release_disposition: releaseDisposition, valid, results };
  if (args.mode === 'historical') output.notice = 'historical read validation only: exit 0 means the legacy record validated; it never authorizes a release';
  return { code: valid ? 0 : 1, output };
}

if (require.main === module) {
  const outcome = main(process.argv.slice(2));
  process.stdout.write(JSON.stringify(outcome.output, null, 2) + '\n');
  process.exitCode = outcome.code;
}

module.exports = { main, verifyFile, checkNoBrokenThemeHtmlStylesheet, checkManifest, checkDisposition, checkRepairRound, checkVisualException, checkReleasedPendingReview };
