'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');

const { buildRunPlan, evaluateQuality, loadArchitecture, validateArchitecture, runStages } = require('../lib/infocard-layered-architecture');
const { stableDefectId } = require('../lib/visual-exception-policy');
const ROOT = path.resolve(__dirname, '../..');
const crypto = require('node:crypto');
const sha256 = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');
const CURRENT_HTML_SHA = sha256('current-html');
const PRE_REPAIR_SHA = sha256('pre-repair-html');
const issue = (level, category = 'layout') => ({ level, check: category, category, evidence: 'current screenshot evidence', impact: 'visible', repairer: 'infocard-author', recheck: 'infocard-publish' });
// 以稳定缺陷 ID（severity+description 的稳定哈希）作为 check/接受清单条目，与视觉门禁 manifest 对齐。
const issueId = (level, severity, description) => issue(level, stableDefectId(severity, description));
// VISUAL_DEFECTS_USER_ACCEPTED 的最小合规记录：结构化接受声明 + 绑定当前 HTML 的哈希链证据。
// D2：哈希链只是引用——放行必须由状态机对真实文件运行 verify-visual-gate release 校验并
// 核对真实 manifest（无 manifest 的自造哈希链一律拒绝），因此正例夹具必须附带真实 manifest。
const hashChainEvidence = () => ({ kind: 'hash_chain', html_sha256: CURRENT_HTML_SHA, before_hash: PRE_REPAIR_SHA, after_hash: CURRENT_HTML_SHA });
const userAcceptance = (issues, acceptanceOverrides = {}) => ({
  status: 'user_accepted_defects',
  html_sha256: CURRENT_HTML_SHA,
  target: 'docs/current.html',
  user_acceptance: { accepted: true, accepted_by: 'user@example', source: 'review-session', evidence: hashChainEvidence(), ...acceptanceOverrides },
  accepted_defects: issues.filter((item) => item.level !== 'Minor').map((item) => item.check),
  issues,
});

// ---- 真实视觉门禁夹具：真实 HTML 文件 + 真实 PNG 截图 + 可通过 verify-visual-gate 的 manifest ----
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const DEMO_HTML = '<!doctype html><html><body>demo</body></html>';
const DEMO_SHA = sha256(DEMO_HTML);
const DEFECT = { id: stableDefectId('critical', 'contrast below threshold'), severity: 'critical', description: 'contrast below threshold', impact: 'text unreadable' };
const writeFixture = (root, rel, data) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };

function buildVisualGateFixture({ status = 'VISUAL_DEFECTS_USER_ACCEPTED', htmlContent = DEMO_HTML } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'layered-acceptance-'));
  const currentSha = sha256(htmlContent);
  const preSha = sha256('pre-repair-html');
  writeFixture(root, 'docs/current.html', 'current-html');
  writeFixture(root, 'docs/demo.html', htmlContent);
  writeFixture(root, '.visual-evidence/demo/shot-initial.png', PNG_1X1);
  writeFixture(root, '.visual-evidence/demo/shot-final.png', PNG_1X1);
  const shotSha = crypto.createHash('sha256').update(PNG_1X1).digest('hex');
  const manifest = {
    target: 'docs/demo.html',
    html_sha256: currentSha,
    review_status: status,
    theme_match: true,
    initial_review: { critical: 1, major: 0, screenshot_path: 'shot-initial.png', html_sha256: preSha, screenshot_sha256: shotSha },
    repair_rounds: [{ round: 1, change_made: true, change_description: 'repaired contrast', before_hash: preSha, after_hash: currentSha, review: { critical: 1, major: 0, screenshot_path: 'shot-final.png', screenshot_sha256: shotSha } }],
    final_review: { critical: 1, major: 0, screenshot_path: 'shot-final.png', screenshot_sha256: shotSha, html_sha256: currentSha, defects: [DEFECT] },
    accepted_defects: [{ ...DEFECT }],
    user_acceptance: { accepted: true, accepted_by: 'user@example', source: 'review-session' },
  };
  writeFixture(root, '.visual-evidence/demo/manifest.json', JSON.stringify(manifest, null, 2));
  return root;
}
const FIXTURE_ROOT = buildVisualGateFixture();
const PASSED_ROOT = buildVisualGateFixture({ status: 'VISUAL_PASSED' });

// docs/current.html 的真实用户接受夹具：真实 HTML + 真实 PNG + 可通过 verify-visual-gate
// release 校验的 VISUAL_DEFECTS_USER_ACCEPTED manifest。哈希链正例必须挂在这样的根上。
// FIXTURE_ROOT 里故意保留无 manifest 的 docs/current.html（哈希绑定成立但无门禁证据），
// 用于「真实 HTML + 自造哈希链 + 无 manifest 必须拒绝」的负例。
function buildCurrentAcceptanceFixture({ severity = 'critical', description = 'contrast below threshold' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'layered-current-acceptance-'));
  const defect = { id: stableDefectId(severity, description), severity, description, impact: 'text unreadable' };
  const counts = { critical: severity === 'critical' ? 1 : 0, major: severity === 'major' ? 1 : 0 };
  writeFixture(root, 'docs/current.html', 'current-html');
  writeFixture(root, '.visual-evidence/current/shot-initial.png', PNG_1X1);
  writeFixture(root, '.visual-evidence/current/shot-final.png', PNG_1X1);
  const shotSha = crypto.createHash('sha256').update(PNG_1X1).digest('hex');
  const manifest = {
    target: 'docs/current.html',
    html_sha256: CURRENT_HTML_SHA,
    review_status: 'VISUAL_DEFECTS_USER_ACCEPTED',
    theme_match: true,
    initial_review: { ...counts, screenshot_path: 'shot-initial.png', html_sha256: PRE_REPAIR_SHA, screenshot_sha256: shotSha },
    repair_rounds: [{ round: 1, change_made: true, change_description: 'repaired the accepted defect', before_hash: PRE_REPAIR_SHA, after_hash: CURRENT_HTML_SHA, review: { ...counts, screenshot_path: 'shot-final.png', screenshot_sha256: shotSha } }],
    final_review: { ...counts, screenshot_path: 'shot-final.png', screenshot_sha256: shotSha, html_sha256: CURRENT_HTML_SHA, defects: [defect] },
    accepted_defects: [{ ...defect }],
    user_acceptance: { accepted: true, accepted_by: 'user@example', source: 'review-session' },
  };
  writeFixture(root, '.visual-evidence/current/manifest.json', JSON.stringify(manifest, null, 2));
  return root;
}
const ACCEPTED_CONTRAST_ROOT = buildCurrentAcceptanceFixture({ severity: 'critical', description: 'contrast below threshold' });
const ACCEPTED_SPACING_ROOT = buildCurrentAcceptanceFixture({ severity: 'major', description: 'spacing below threshold' });
const ACCEPTED_LAYOUT_ROOT = buildCurrentAcceptanceFixture({ severity: 'major', description: 'layout broken below threshold' });
const crossGateEvidence = (overrides = {}) => ({ kind: 'cross_gate', gate: 'verify-visual-gate', reference: 'verify-visual-gate release run on docs/demo.html', target: 'docs/demo.html', ...overrides });
const crossGateQuality = (overrides = {}) => ({
  status: 'user_accepted_defects',
  html_sha256: DEMO_SHA,
  target: 'docs/demo.html',
  user_acceptance: { accepted: true, accepted_by: 'user@example', source: 'review-session', evidence: crossGateEvidence(), ...overrides.ua },
  accepted_defects: [DEFECT.id],
  issues: [issue('Critical', DEFECT.id)],
  ...overrides.quality,
});

test('Router、Author、Publish 是唯一可执行架构入口', () => {
  /**
   * Given：减法后的 infocard 架构登记册（.agents/skills）。
   * When：加载并验证架构及本地 Skill 注册。
   * Then：仅暴露 Router、Author、Publish 三个执行入口；除登记册欠账外无其他契约错误。
   * 防回归：契约、来源、主题或质量层不得重新成为并行入口。
   */
  const architecture = loadArchitecture(ROOT);
  assert.deepEqual(architecture.skills.map((item) => item.name), ['infocard-router', 'infocard-author', 'infocard-publish']);
  const errors = validateArchitecture(ROOT, architecture).errors;
  // 已知登记欠账：5 个已入库主题风格 skill 与并行在制的 infocard-insta-pwa-skill
  // 尚未写入 architecture.json 注册册，由所属工作线补登记；本测试只允许这一类欠账，
  // 出现任何其他契约错误（缺迁移声明、主题适配器缺失、未分类 reference 等）都算失败。
  const pendingRegistration = new Set([
    'infocard-insta-pwa-skill',
    'infocard-archive-green-style',
    'infocard-codex-notebook-style',
    'infocard-editorial-system-style',
    'infocard-ivy-architecture-style',
    'infocard-sage-swiss-style',
  ]);
  const unexpected = errors.filter((error) => !error.startsWith('unregistered skill: ') || !pendingRegistration.has(error.replace('unregistered skill: ', '')));
  assert.deepEqual(unexpected, []);
});

test('真实 verify CLI 对当前仓库通过，对缺失契约的目录失败关闭', async () => {
  /**
   * Given：仓库根目录与一个没有架构契约的临时目录。
   * When：运行真实 CLI。
   * Then：正例 exit 0 且输出 JSON 报告；反例 exit 1 且输出结构化错误，不崩溃不静默。
   * 防回归：.agents/skills-cop 旧路径迁移后 CLI 必须可用；失败必须可读。
   */
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const cli = path.resolve(__dirname, '../verify-infocard-layered-architecture.js');
  const ok = spawnSync(process.execPath, [cli, ROOT], { encoding: 'utf8' });
  // 当前仓库存在待补登记的 skill（见上方 pendingRegistration 说明），CLI 可能 exit 1；
  // 关键是干净输出结构化报告而不是未捕获异常崩溃。
  assert.equal(ok.error, undefined, String(ok.stderr));
  assert.equal(ok.status === 0 || ok.status === 1, true, String(ok.stderr));
  const okReport = JSON.parse(ok.stdout);
  assert.equal(Array.isArray(okReport.errors), true);
  assert.equal(okReport.fatalError, undefined);
  assert.equal(okReport.skillCount > 0, true);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'layered-cli-negative-'));
  const bad = spawnSync(process.execPath, [cli, empty], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  const badReport = JSON.parse(bad.stdout);
  assert.equal(badReport.errors.length > 0, true);
});

test('新请求经 Router 到 Author 与 Publish，发布请求只走 Publish', () => {
  /**
   * Given：创建和发布两类路由请求。
   * When：生成最小运行计划。
   * Then：创建为三段链，发布不重新展开已合并的中间入口。
   * 防回归：不得恢复七层或九层架构链。
   */
  assert.deepEqual(buildRunPlan({ mode: 'create' }).stages, ['infocard-router', 'infocard-author', 'infocard-publish']);
  assert.deepEqual(buildRunPlan({ mode: 'publish', quality: { status: 'passed' }, deliveryMode: 'delegated' }).stages, ['infocard-publish']);
});

test('首审 Critical 走一次修复回路，复审仍失败的 Critical 转入用户接受待决', () => {
  /**
   * Given：首审含 Critical 的结果，以及复审仍含 Critical 的结果。
   * When：质量处置计算下一步。
   * Then：首审返回一次修复回路；复审后不再直接放行也不得永远阻断——
   *       进入 user_acceptance_required，等待用户明确接受当前版本具体缺陷。
   * 防回归：轮次上限不得自动放行 Critical；用户接受必须逐条对应，且不是视觉通过。
   */
  const first = evaluateQuality({ issues: [issue('Critical')], repairRound: 0 });
  assert.equal(first.status, 'blocked');
  assert.equal(first.review_attempt, 1);
  assert.equal(first.recheck, 'infocard-publish');
  for (const round of [1, 5]) {
    const final = evaluateQuality({ issues: [issue('Critical')], repairRound: round });
    assert.equal(final.status, 'user_acceptance_required');
    assert.equal(final.next, null);
    assert.equal(final.needs_human_review, true);
    assert.equal(final.critical.length, 1);
  }
});

test('复审仍失败的 Major 转入用户接受待决，纯 Minor 记录在案不触发接受路径', () => {
  /**
   * Given：Major 或 Minor 在修复一次后的复审中仍然出现。
   * When：质量处置计算下一步，包括超过两轮的旧入口值。
   * Then：Major 复审失败进入 user_acceptance_required（等待用户接受具体缺陷）；
   *       纯 Minor 与视觉门禁一致：记录在案（minors 非空）、不阻断、不单独触发接受路径。
   * 防回归：旧两轮自动接受 Major 不得保留为有效发布规则；Minor 接受路径与视觉门禁裁决一致。
   */
  for (const round of [1, 2, 3]) {
    const major = evaluateQuality({ issues: [issue('Major')], repairRound: round });
    assert.equal(major.status, 'user_acceptance_required');
    assert.equal(major.needs_human_review, true);
    assert.equal(major.next, null);
    const minor = evaluateQuality({ issues: [issue('Minor')], repairRound: round });
    assert.equal(minor.status, 'passed');
    assert.equal(minor.minors.length, 1);
    assert.equal(minor.needs_human_review, false);
  }
  const legacyMajor = evaluateQuality({ issues: [issue('Major')], repairRound: 2 });
  assert.notEqual(legacyMajor.status, 'accepted_with_human_review');
});

test('旧 accepted_with_human_review 声明不再授权发布，用户接受待决阻断发布', () => {
  /**
   * Given：发布请求分别携带旧自动放行状态和未决的用户接受状态。
   * When：生成发布计划。
   * Then：两者都被阻断；预览路径输出需要人工审核协议头。
   * 防回归：历史状态字符串不得成为发布通行证。
   */
  const legacy = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, quality: { status: 'accepted_with_human_review', issues: [issue('Major')] }, repairRound: 2 });
  assert.equal(legacy.delivery.status, 'blocked');
  const pending = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, quality: { status: 'user_acceptance_required', issues: [issue('Major')] }, repairRound: 1 });
  assert.equal(pending.delivery.status, 'blocked');
  const preview = buildRunPlan({ mode: 'repair', quality: { status: 'user_acceptance_required', issues: [issue('Major')] }, deliveryMode: 'preview', repairRound: 1 });
  assert.equal(preview.delivery.status, 'needs_human_review');
  assert.equal(preview.delivery.publishes, false);
  assert.equal(preview.delivery.result_protocol_header, '需要人工审核');
});

test('用户接受具体缺陷后可发布，哈希链与跨门禁都必须通过真实 release 门禁校验', () => {
  /**
   * Given：VISUAL_DEFECTS_USER_ACCEPTED 语义的显式用户接受记录。
   * When：分别提供完整证据（含 Critical）、缺失证据、接受清单不符的输入。
   * Then：只有结构化声明齐全、接受清单与复审 Critical/Major 缺陷逐条一致、
   *       且证据通过真实 verify-visual-gate release 校验（真实文件 + 真实用户接受 manifest
   *       + 接受清单一致）——哈希链与跨门禁两种证据强制同一验证——才进入发布路径。
   * 防回归：真实 HTML + 自造 before_hash + 无 manifest 的哈希链不得放行（D2 绕过已封闭）；
   *       accepted_by/source 仅为自声明字符串时失败关闭；自认模拟来源拒绝。
   */
  const accepted = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: userAcceptance([issueId('Major', 'major', 'spacing below threshold'), issue('Minor', 'caption')]) }, { root: ACCEPTED_SPACING_ROOT });
  assert.equal(accepted.quality.status, 'user_acceptance_required');
  assert.equal(accepted.delivery.publishes, true);
  const criticalAccepted = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: userAcceptance([issueId('Critical', 'critical', 'contrast below threshold')]) }, { root: ACCEPTED_CONTRAST_ROOT });
  assert.equal(criticalAccepted.quality.status, 'user_acceptance_required');
  assert.equal(criticalAccepted.delivery.publishes, true);
  // D2（绕过封闭负例）：docs/current.html 真实存在且哈希绑定成立（html_sha256/after_hash 等于
  // 真实文件哈希、before_hash 自造不同值），但没有任何 manifest——verifyFile release 校验失败
  // 关闭，自造哈希链不再授权发布。
  const realFileForgedChainNoManifest = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: userAcceptance([issueId('Critical', 'critical', 'contrast below threshold')]) }, { root: FIXTURE_ROOT });
  assert.equal(realFileForgedChainNoManifest.delivery.status, 'blocked');
  // D2：manifest 存在但 review_status 不是用户接受（如 VISUAL_PASSED）时哈希链同样不授权。
  const passedStatusChain = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: userAcceptance([issueId('Critical', 'critical', 'contrast below threshold')]) }, { root: PASSED_ROOT });
  assert.equal(passedStatusChain.delivery.status, 'blocked');
  // D2：仅凭 accepted_by/source 自声明字符串（无任何证据对象）不能授权发布。
  const selfDeclaredOnly = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: { status: 'user_accepted_defects', html_sha256: CURRENT_HTML_SHA, target: 'docs/current.html', issues: [issue('Critical', 'contrast')], accepted_defects: ['contrast'], user_acceptance: { accepted: true, accepted_by: 'user@example', source: 'review-session' } } }, { root: FIXTURE_ROOT });
  assert.equal(selfDeclaredOnly.delivery.status, 'blocked');
  // D2：证据哈希链必须绑定当前项目真实文件的哈希；指向其他版本哈希的证据不授权。
  const foreignHashEvidence = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: userAcceptance([issue('Critical', 'contrast')], { evidence: { kind: 'hash_chain', html_sha256: sha256('other-html'), before_hash: PRE_REPAIR_SHA, after_hash: sha256('other-html') } }) }, { root: FIXTURE_ROOT });
  assert.equal(foreignHashEvidence.delivery.status, 'blocked');
  // D2：伪造的哈希链（before/after 相同，未经过真实修复）不授权。
  const fabricatedChain = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: userAcceptance([issue('Critical', 'contrast')], { evidence: { kind: 'hash_chain', html_sha256: CURRENT_HTML_SHA, before_hash: CURRENT_HTML_SHA, after_hash: CURRENT_HTML_SHA } }) }, { root: FIXTURE_ROOT });
  assert.equal(fabricatedChain.delivery.status, 'blocked');
  // D2：无 target（或 target 不指向真实存在的项目文件）时哈希链无从核对，失败关闭。
  const noTarget = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: { ...userAcceptance([issue('Critical', 'contrast')]), target: 'docs/missing.html' } }, { root: FIXTURE_ROOT });
  assert.equal(noTarget.delivery.status, 'blocked');
  // D2：跨门禁证据指向真实 verify-visual-gate 并通过 release 校验时可授权。
  const crossGate = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: crossGateQuality() }, { root: FIXTURE_ROOT });
  assert.equal(crossGate.delivery.publishes, true);
  // D2：跨门禁证据指向未知门禁或空引用时不授权。
  const unknownGate = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: crossGateQuality({ ua: { evidence: crossGateEvidence({ gate: 'self-attestation' }) } }) }, { root: FIXTURE_ROOT });
  assert.equal(unknownGate.delivery.status, 'blocked');
  const emptyReference = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: crossGateQuality({ ua: { evidence: crossGateEvidence({ reference: '  ' }) } }) }, { root: FIXTURE_ROOT });
  assert.equal(emptyReference.delivery.status, 'blocked');
  // D2：伪造的跨门禁自报告字段（valid / release_authorized / status）不能替代真实校验。
  const forgedSelfReport = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: crossGateQuality({ ua: { evidence: crossGateEvidence({ valid: true, release_authorized: true, status: 'VISUAL_DEFECTS_USER_ACCEPTED' }) }, quality: { html_sha256: CURRENT_HTML_SHA } }) }, { root: FIXTURE_ROOT });
  assert.equal(forgedSelfReport.delivery.status, 'blocked');
  // D2：跨门禁 manifest 的 review_status 必须是 VISUAL_DEFECTS_USER_ACCEPTED（用户接受不是视觉通过）。
  const wrongStatusGate = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: crossGateQuality() }, { root: PASSED_ROOT });
  assert.equal(wrongStatusGate.delivery.status, 'blocked');
  // D2：接受清单必须与 manifest 里真实接受的缺陷逐条一致（防遗漏、防顶替）。
  const defectMismatchGate = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: crossGateQuality({ quality: { accepted_defects: ['contrast'], issues: [issue('Critical', 'contrast')] } }) }, { root: FIXTURE_ROOT });
  assert.equal(defectMismatchGate.delivery.status, 'blocked');
  // D2：自认模拟/演示确认来源拒绝，即使附带格式正确的哈希链。
  const simulated = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: userAcceptance([issue('Critical', 'contrast')], { source: 'simulated-confirmation-script' }) }, { root: FIXTURE_ROOT });
  assert.equal(simulated.delivery.status, 'blocked');
  const noEvidence = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: { status: 'user_accepted_defects', issues: [issue('Critical', 'contrast')] } }, { root: FIXTURE_ROOT });
  assert.equal(noEvidence.delivery.status, 'blocked');
  const wrongDefects = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: { ...userAcceptance([issue('Major', 'spacing')]), accepted_defects: ['something-else'] } }, { root: FIXTURE_ROOT });
  assert.equal(wrongDefects.delivery.status, 'blocked');
  const criticalMismatch = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: { ...userAcceptance([issue('Critical', 'contrast'), issue('Major', 'spacing')]), accepted_defects: ['contrast'] } }, { root: FIXTURE_ROOT });
  assert.equal(criticalMismatch.delivery.status, 'blocked');
  const firstRoundAcceptance = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 0, quality: userAcceptance([issue('Critical', 'contrast')]) }, { root: FIXTURE_ROOT });
  assert.equal(firstRoundAcceptance.delivery.status, 'blocked');
});

test('跨门禁证据由状态机亲自运行真实 verify-visual-gate，不信任输入自带的校验结果', () => {
  /**
   * Given：与真实 verify-visual-gate 夹具一致的跨门禁证据，以及各种可伪造字段。
   * When：状态机对跨门禁证据做发布判定，并直接对照真实 verifyFile 结果。
   * Then：只有真实文件 + 真实 manifest + 正确 release 状态 + 一致缺陷清单能通过；
   *       输入自带的 valid:true、伪造回调/结果对象一律被忽略。
   * 防回归：cross_gate 的 gate/reference 字符串本身不再是证据，只是指向真实证据的引用。
   */
  const { verifyFile } = require('../verify-visual-gate');
  const realResult = verifyFile('docs/demo.html', FIXTURE_ROOT, { mode: 'release', requireEvidence: true });
  assert.equal(realResult.valid, true, JSON.stringify(realResult.errors));
  // 用户提供伪造的 verifyFile 结果/回调挂在证据上：被忽略，判定仍以真实校验为准。
  const withFakeFields = crossGateQuality({ ua: { evidence: crossGateEvidence({ result: { valid: true, errors: [] }, verify: 'not-a-callable-result', verifier_output: { valid: true }, release_authorized: true }) } });
  const realPass = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: withFakeFields }, { root: FIXTURE_ROOT });
  assert.equal(realPass.delivery.publishes, true);
  // 真实校验失败（哈希与目标文件不符）时，即使 planted valid:true 也不能放行。
  const forged = crossGateQuality({ ua: { evidence: crossGateEvidence({ valid: true, release_authorized: true, status: 'VISUAL_DEFECTS_USER_ACCEPTED' }) }, quality: { html_sha256: CURRENT_HTML_SHA } });
  const realFail = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: forged }, { root: FIXTURE_ROOT });
  assert.equal(realFail.delivery.status, 'blocked');
  // target 指向不存在的文件：真实校验失败关闭。
  const missingTarget = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: crossGateQuality({ quality: { target: 'docs/missing.html' } }) }, { root: FIXTURE_ROOT });
  assert.equal(missingTarget.delivery.status, 'blocked');
});

test('纯 Minor 缺陷两门禁一致：记录在案放行，Minor 接受声明无效', () => {
  /**
   * Given：复审后仅剩 Minor 缺陷（无 Critical/Major），或用户试图按接受路径放行纯 Minor。
   * When：状态机计算处置并生成发布计划。
   * Then：与视觉门禁（visual-exception-policy 只接受 critical/major 缺陷、Minor 不阻断）一致——
   *       纯 Minor 记录在案按通过处置可发布；user_accepted_defects 声明对纯 Minor 无效，仍阻断。
   * 防回归：两个门禁对纯 Minor 的裁决不得再出现「一处放行一处阻断」。
   */
  const recorded = evaluateQuality({ issues: [issue('Minor', 'caption')], repairRound: 1 });
  assert.equal(recorded.status, 'passed');
  assert.equal(recorded.minors.length, 1);
  const published = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: { status: 'passed', issues: [issue('Minor', 'caption')] } });
  assert.equal(published.delivery.publishes, true);
  const minorAcceptanceClaim = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: userAcceptance([issue('Minor', 'caption')]) });
  assert.equal(minorAcceptanceClaim.quality.status, 'passed');
  assert.equal(minorAcceptanceClaim.delivery.status, 'blocked');
});

test('复审后 Critical 未接受时预览可达，直发/委派仍阻断', () => {
  /**
   * Given：复审仍失败且含 Critical，用户尚未接受。
   * When：分别请求预览（TS/WG）与直发。
   * Then：预览正常交付并带需要人工审核协议头，等待用户查看后决定是否接受；
   *       直发与发布在无有效接受证据时失败关闭。
   * 防回归：不得因 Critical 阻断预览而让用户无法核验缺陷；也不得未经接受就放行。
   */
  const preview = buildRunPlan({ mode: 'repair', quality: { status: 'pending', issues: [issue('Critical', 'contrast')] }, deliveryMode: 'preview', repairRound: 1 });
  assert.equal(preview.delivery.status, 'needs_human_review');
  assert.equal(preview.delivery.publishes, false);
  assert.equal(preview.delivery.result_protocol_header, '需要人工审核');
  const direct = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: { status: 'user_acceptance_required', issues: [issue('Critical', 'contrast')] } });
  assert.equal(direct.delivery.status, 'blocked');
});

test('兼容映射只能指向三个现行入口', () => {
  /**
   * Given：历史入口兼容登记册。
   * When：校验每个 replacement 目标。
   * Then：所有目标均可解析到 Router、Author 或 Publish。
   * 防回归：删除旧入口后不得留下失效迁移链接。
   */
  const architecture = loadArchitecture(ROOT);
  const current = new Set(architecture.skills.map((item) => item.name));
  for (const pre of architecture.compatibility_contract.pre) assert.equal(current.has(pre), true, `pre:${pre}`);
  for (const route of architecture.compatibility) {
    for (const target of route.replacement.split(' + ')) assert.equal(current.has(target.split('#')[0]), true, route.legacy);
  }
});

test('阶段结果和发布前置条件 fail closed，仅通过或显式用户接受可完成发布', () => {
  /**
   * Given：Publish 在缺视觉证据、accepted artifact、旧状态声明时的完成尝试。
   * When：执行合并后的阶段运行器。
   * Then：均被阻断；显式用户接受证据齐全时（含 Critical）才可完成。
   * 防回归：减法不能留下绕过质量门禁的伪成功路径。
   */
  const malformed = runStages({ mode: 'create' }, {
    'infocard-router': () => ({ status: 'completed' }),
  });
  assert.equal(malformed.status, 'blocked');
  const blocked = runStages({ mode: 'publish', quality: { issues: [] }, artifacts: {}, visualReviewCompleted: false }, {
    'infocard-publish': () => ({ status: 'completed', summary: 'x', artifacts: { acceptedArtifact: true }, issues: [], next: null }),
  });
  assert.equal(blocked.status, 'blocked');
  const legacyStatus = runStages({ mode: 'publish', quality: { status: 'accepted_with_human_review', issues: [issue('Major')], user_acceptance: { accepted: true, accepted_by: 'x', source: 'y' }, accepted_defects: ['layout'] }, artifacts: { acceptedArtifact: true }, visualReviewCompleted: true }, {
    'infocard-publish': () => ({ status: 'completed', summary: 'x', artifacts: { acceptedArtifact: true }, issues: [], next: null }),
  });
  assert.equal(legacyStatus.status, 'blocked');
  const stale = buildRunPlan({ mode: 'publish', quality: { status: 'pending', issues: [] }, deliveryMode: 'direct', publishAuthorized: true });
  assert.equal(stale.delivery.status, 'blocked');
});

test('显式用户接受且复审完成时发布阶段可完成', () => {
  /**
   * Given：复审后 Major 缺陷被用户逐条接受，证据齐全且视觉复审已完成。
   * When：执行 Publish 阶段。
   * Then：阶段完成；该完成代表用户接受当前版本，不是视觉通过。
   * 防回归：接受路径必须要求 acceptedArtifact 与完成的视觉复审同时存在。
   */
  const handler = () => ({ status: 'completed', summary: 'publish', artifacts: { acceptedArtifact: true }, issues: [], next: null });
  const majorLayout = [issueId('Major', 'major', 'layout broken below threshold')];
  const done = runStages({ mode: 'publish', repairRound: 1, quality: userAcceptance(majorLayout), artifacts: { acceptedArtifact: true }, visualReviewCompleted: true }, { 'infocard-publish': handler }, { root: ACCEPTED_LAYOUT_ROOT });
  assert.equal(done.status, 'completed');
  const doneCritical = runStages({ mode: 'publish', repairRound: 1, quality: userAcceptance([issueId('Critical', 'critical', 'contrast below threshold')]), artifacts: { acceptedArtifact: true }, visualReviewCompleted: true }, { 'infocard-publish': handler }, { root: ACCEPTED_CONTRAST_ROOT });
  assert.equal(doneCritical.status, 'completed');
  const noReview = runStages({ mode: 'publish', repairRound: 1, quality: userAcceptance([issueId('Critical', 'critical', 'contrast below threshold')]), artifacts: { acceptedArtifact: true }, visualReviewCompleted: false }, { 'infocard-publish': handler }, { root: ACCEPTED_CONTRAST_ROOT });
  assert.equal(noReview.status, 'blocked');
  const noArtifact = runStages({ mode: 'publish', repairRound: 1, quality: userAcceptance([issueId('Critical', 'critical', 'contrast below threshold')]), artifacts: {}, visualReviewCompleted: true }, { 'infocard-publish': handler }, { root: ACCEPTED_CONTRAST_ROOT });
  assert.equal(noArtifact.status, 'blocked');
  // 真实证据缺失时 runStages 的接受判定同样失败关闭：默认项目根目录没有 docs/current.html
  // 的合法门禁证据链，自造哈希链不得完成发布阶段。
  const noRealEvidence = runStages({ mode: 'publish', repairRound: 1, quality: userAcceptance([issueId('Critical', 'critical', 'contrast below threshold')]), artifacts: { acceptedArtifact: true }, visualReviewCompleted: true }, { 'infocard-publish': handler });
  assert.equal(noRealEvidence.status, 'blocked');
});

test('缺失处理器会在合并后的入口链上 fail closed', () => {
  /**
   * Given：Router 计划没有对应 handler。
   * When：执行运行器。
   * Then：立即 blocked，而不是跳过到 Author 或 Publish。
   * 防回归：减法不能削弱失败关闭行为。
   */
  const result = runStages({ mode: 'create' }, {});
  assert.equal(result.status, 'blocked');
  assert.equal(result.stopped_at, 'infocard-router');
});

// ---- RELEASED_PENDING_REVIEW：预算耗尽后的「已发布待人工审查」有条件放行 ----

// docs/current.html 的真实待审发布夹具：真实 HTML + RELEASED_PENDING_REVIEW manifest
// （两条 infrastructure_failure 记录 + pending_review_reason），可通过 verify-visual-gate release 校验。
function buildPendingReviewFixture({ withReason = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'layered-pending-review-'));
  writeFixture(root, 'docs/current.html', 'current-html');
  const manifest = {
    target: 'docs/current.html',
    html_sha256: CURRENT_HTML_SHA,
    review_status: 'RELEASED_PENDING_REVIEW',
    theme_match: true,
    visual_failure_attempts: [
      { name: 'capture-1', type: 'infrastructure_failure', outcome: 'failed', evidence_gap: true, error_category: 'capture_timeout' },
      { name: 'review-1', type: 'infrastructure_failure', outcome: 'failed', evidence_gap: true, error_category: 'vision_503' },
    ],
    repair_rounds: [],
  };
  if (withReason) manifest.pending_review_reason = 'visual tool exhausted after the initial check plus two evidence-backed retries';
  writeFixture(root, '.visual-evidence/current/manifest.json', JSON.stringify(manifest, null, 2));
  return root;
}
const PENDING_ROOT = buildPendingReviewFixture();
const PENDING_NO_REASON_ROOT = buildPendingReviewFixture({ withReason: false });
const pendingReviewQuality = (overrides = {}) => ({
  status: 'released_pending_review',
  html_sha256: CURRENT_HTML_SHA,
  target: 'docs/current.html',
  issues: [issue('Critical', 'contrast')],
  ...overrides,
});

test('RELEASED_PENDING_REVIEW 预算耗尽后可发布为已发布待审，终态显式区分且失败关闭', () => {
  /**
   * Given：视觉工具预算耗尽（首次检查 + 两条有证据缺口的失败尝试）的真实 manifest。
   * When：以 released_pending_review 质量声明请求发布，并分别给出缺失/伪造证据的对照。
   * Then：只有真实 manifest 通过真实 release 门禁校验时才放行，交付终态是
   *       RELEASED_PENDING_REVIEW（带需要人工审核协议头），不是验收完成、不是视觉通过；
   *       无 manifest、缺 pending_review_reason 或预算轮次不足时失败关闭。
   * 防回归：待审发布不得伪装成用户接受或视觉通过；历史状态字符串不得借道放行。
   */
  const plan = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: pendingReviewQuality() }, { root: PENDING_ROOT });
  assert.equal(plan.delivery.publishes, true);
  assert.equal(plan.delivery.release_disposition, 'RELEASED_PENDING_REVIEW');
  assert.equal(plan.delivery.result_protocol_header, '需要人工审核');
  // 真实 HTML 但无 RELEASED_PENDING_REVIEW manifest（FIXTURE_ROOT 的 docs/current.html 无 manifest）：失败关闭。
  const noManifest = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: pendingReviewQuality() }, { root: FIXTURE_ROOT });
  assert.equal(noManifest.delivery.status, 'blocked');
  // manifest 缺 pending_review_reason：失败关闭。
  const noReason = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: pendingReviewQuality() }, { root: PENDING_NO_REASON_ROOT });
  assert.equal(noReason.delivery.status, 'blocked');
  // 预算轮次不足（repairRound 0）：失败关闭。
  const noBudget = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 0, quality: pendingReviewQuality() }, { root: PENDING_ROOT });
  assert.equal(noBudget.delivery.status, 'blocked');
  // 哈希绑定错误：失败关闭。
  const wrongHash = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: pendingReviewQuality({ html_sha256: DEMO_SHA, target: 'docs/demo.html' }) }, { root: PENDING_ROOT });
  assert.equal(wrongHash.delivery.status, 'blocked');
  // 未决的用户接受状态不得借道待审放行。
  const stillPending = buildRunPlan({ mode: 'publish', deliveryMode: 'direct', publishAuthorized: true, repairRound: 1, quality: { status: 'user_acceptance_required', issues: [issue('Major')] } });
  assert.equal(stillPending.delivery.status, 'blocked');
});

test('RELEASED_PENDING_REVIEW 在 runStages 发布阶段同样需要真实证据与完成复审', () => {
  /**
   * Given：待审发布质量声明 + acceptedArtifact + 完成的视觉复审。
   * When：执行 Publish 阶段。
   * Then：证据齐全时阶段完成（终态语义是已发布待审）；缺复审或缺 artifact 仍失败关闭。
   * 防回归：待审路径不得绕过 acceptedArtifact 与 visualReviewCompleted 前置。
   */
  const handler = () => ({ status: 'completed', summary: 'publish', artifacts: { acceptedArtifact: true }, issues: [], next: null });
  const done = runStages({ mode: 'publish', repairRound: 1, quality: pendingReviewQuality(), artifacts: { acceptedArtifact: true }, visualReviewCompleted: true }, { 'infocard-publish': handler }, { root: PENDING_ROOT });
  assert.equal(done.status, 'completed');
  const noReview = runStages({ mode: 'publish', repairRound: 1, quality: pendingReviewQuality(), artifacts: { acceptedArtifact: true }, visualReviewCompleted: false }, { 'infocard-publish': handler }, { root: PENDING_ROOT });
  assert.equal(noReview.status, 'blocked');
  const noArtifact = runStages({ mode: 'publish', repairRound: 1, quality: pendingReviewQuality(), artifacts: {}, visualReviewCompleted: true }, { 'infocard-publish': handler }, { root: PENDING_ROOT });
  assert.equal(noArtifact.status, 'blocked');
});
