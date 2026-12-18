'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TASK_MODES = new Set(['create', 'update', 'rebuild', 'repair', 'publish']);
const DELIVERY_MODES = new Set(['preview', 'direct', 'delegated']);
const QUALITY_LEVELS = new Set(['Critical', 'Major', 'Minor']);
const BASE_STAGES = ['infocard-router', 'infocard-author', 'infocard-publish'];

function loadArchitecture(root) {
  const file = path.join(root, '.agents', 'skills', 'infocard', 'infocard-core-contract', 'contracts', 'architecture.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function walkSkillFiles(root) {
  if (!fs.existsSync(root)) return [];
  const files = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) files.push(...walkSkillFiles(full));
    if (entry.isFile() && entry.name === 'SKILL.md') files.push(full);
  }
  return files;
}

function skillName(file) {
  const source = fs.readFileSync(file, 'utf8');
  const match = source.match(/^---\r?\n[\s\S]*?^name:\s*["']?([^"'\r\n]+)["']?\s*$[\s\S]*?^---/m);
  return match ? match[1].trim() : null;
}

function validateArchitecture(root, architecture) {
  const errors = [];
  if (architecture.contract_version !== '2.0.0') errors.push('unsupported contract_version');
  const skillFiles = walkSkillFiles(path.join(root, '.agents', 'skills'));
  const namedFiles = new Map(skillFiles.map((file) => [skillName(file), file]).filter(([name]) => Boolean(name)));
  const names = [...namedFiles.keys()];
  const records = architecture.skills || [];
  const recordNames = records.map((item) => item.name);
  const compatibilityNames = new Set((architecture.compatibility || []).map((item) => item.legacy));
  const executableNames = new Set(recordNames);
  for (const name of names) if (!recordNames.includes(name) && !compatibilityNames.has(name)) errors.push(`unregistered skill: ${name}`);
  for (const name of recordNames) if (!names.includes(name)) errors.push(`missing registered skill: ${name}`);
  for (const name of recordNames.filter((name, index) => recordNames.indexOf(name) !== index)) errors.push(`duplicate contract record: ${name}`);
  if (records.map((item) => item.name).join(',') !== 'infocard-router,infocard-author,infocard-publish') errors.push('architecture must expose only Router, Author and Publish');
  for (const item of records) {
    if (!item.layer || !item.trigger || !item.inputs || !item.outputs || !item.success || !item.next) errors.push(`incomplete contract: ${item.name}`);
    if (item.status === 'deprecated' && !item.replacement) errors.push(`deprecated skill lacks replacement: ${item.name}`);
  }
  const compatContract = architecture.compatibility_contract;
  if (!compatContract || !compatContract.trigger || !compatContract.non_trigger || !compatContract.required_inputs || !compatContract.structured_output || !compatContract.pre || !compatContract.post || !compatContract.success || !compatContract.recoverable_errors || !compatContract.blocking_errors || !compatContract.allowed_references) errors.push('incomplete compatibility contract');
  for (const pre of compatContract?.pre || []) if (!executableNames.has(pre)) errors.push(`compatibility precondition missing: ${pre}`);
  for (const item of architecture.compatibility || []) {
    if (!item.legacy || !item.replacement || !item.status) errors.push(`incomplete compatibility mapping: ${item.legacy || 'unknown'}`);
    for (const target of String(item.replacement || '').split(' + ')) {
      const targetName = target.split('#')[0];
      if (targetName && !executableNames.has(targetName)) errors.push(`compatibility target missing: ${item.legacy}->${targetName}`);
    }
    if (item.status === 'deprecated') {
      const file = namedFiles.get(item.legacy);
      const source = file ? fs.readFileSync(file, 'utf8') : '';
      if (!source.includes('Deprecated compatibility entry')) errors.push(`deprecated skill lacks local migration declaration: ${item.legacy}`);
    }
  }
  const themeRecords = [
    ...records.filter((item) => item.layer === 'theme'),
    ...(architecture.compatibility || []).filter((item) => item.adapter),
  ];
  for (const item of themeRecords) {
    const adapter = typeof item.adapter === 'string' ? item.adapter : item.adapter && item.adapter.contract;
    if (adapter !== 'infocard-theme-contract@1') errors.push(`theme adapter missing: ${item.name || item.legacy}`);
  }
  const adapterFile = path.join(root, '.agents', 'skills', 'infocard', 'infocard-theme-contract', 'adapters', 'index.json');
  const adapters = JSON.parse(fs.readFileSync(adapterFile, 'utf8'));
  if (adapters.contract !== 'infocard-theme-contract@1') errors.push('unsupported theme adapter contract');
  const adapterIds = (adapters.adapters || []).map((item) => item.id);
  const defaults = adapters.contract_defaults || {};
  for (const field of ['tokens', 'typography', 'colors', 'borders', 'shadows', 'background', 'components', 'mobile', 'prohibitions', 'template', 'assets']) if (!Object.hasOwn(defaults, field)) errors.push(`theme contract default missing: ${field}`);
  for (const item of adapters.adapters || []) {
    for (const field of ['id', 'skill_path', 'suitable', 'unsuitable']) if (!Object.hasOwn(item, field)) errors.push(`theme adapter field missing: ${item.id || 'unknown'}:${field}`);
    if (!fs.existsSync(path.join(root, item.skill_path, 'SKILL.md'))) errors.push(`theme adapter path missing: ${item.id}`);
    const themeSource = fs.existsSync(path.join(root, item.skill_path, 'SKILL.md')) ? fs.readFileSync(path.join(root, item.skill_path, 'SKILL.md'), 'utf8') : '';
    if (!themeSource.includes('Runtime boundary') || !themeSource.includes('legacy archive')) errors.push(`theme runtime boundary missing: ${item.id}`);
  }
  for (const item of (architecture.compatibility || []).filter((entry) => entry.adapter)) {
    if (item.legacy !== 'infocard-style-man-skill' && !adapterIds.includes(item.legacy)) errors.push(`missing theme adapter registry entry: ${item.legacy}`);
  }
  for (const id of adapterIds.filter((id, index) => adapterIds.indexOf(id) !== index)) errors.push(`duplicate theme adapter: ${id}`);
  const references = architecture.references || [];
  for (const ref of references.filter((item) => item.status === 'active')) {
    if (!ref.scope || !ref.trigger || !ref.updated || !Object.hasOwn(ref, 'replacement')) errors.push(`active reference metadata incomplete: ${ref.path}`);
  }
  const refRoot = path.join(root, '.agents', 'skills');
  let referenceCount = 0;
  for (const file of walkFiles(refRoot).filter((item) => item.includes(`${path.sep}references${path.sep}`))) {
    referenceCount += 1;
    const rel = path.relative(root, file).replaceAll(path.sep, '/');
    const record = references.find((item) => rel.endsWith(item.path));
    const rule = (architecture.reference_policy?.rules || []).find((candidate) => candidate.prefix ? rel.startsWith(`.agents/skills/${candidate.prefix}`) : candidate.pattern && new RegExp(candidate.pattern).test(rel));
    if (!record && !rule) errors.push(`unclassified reference: ${rel}`);
    if (rule && (!rule.kind || !rule.status || !rule.scope || !rule.trigger || !rule.updated || !Object.hasOwn(rule, 'replacement'))) errors.push(`reference rule metadata incomplete: ${rel}`);
  }
  return { errors, skillCount: names.length, legacyCount: compatibilityNames.size, themeCount: adapterIds.length, referenceCount };
}

function buildRunPlan(input = {}, options = {}) {
  // root 只能由可信调用方（发布管线/测试）通过 options 提供；quality/evidence 是用户输入，
  // 不能携带 root 或验证器选择，杜绝把「验证」指向伪造环境。
  const evidenceRoot = options.root || PROJECT_ROOT;
  const mode = input.mode || 'create';
  if (!TASK_MODES.has(mode)) throw new Error(`unsupported task mode: ${mode}`);
  const quality = input.quality || { status: 'pending' };
  const qualityIssues = quality.issues || [];
  const repairRound = input.repairRound || 0;
  const requestedMode = input.deliveryMode || (input.publishAuthorized ? 'direct' : 'preview');
  if (!DELIVERY_MODES.has(requestedMode)) throw new Error(`unsupported delivery mode: ${requestedMode}`);
  const hasCritical = qualityIssues.some((issue) => issue.level === 'Critical');
  const review = evaluateQuality({ issues: qualityIssues, repairRound });
  const declaredQualityAccepted = isDeclaredQualityAccepted(quality, review, repairRound, evidenceRoot);
  const declaredPendingReview = isDeclaredPendingReviewRelease(quality, review, repairRound, evidenceRoot);
  // releaseCleared = 验收完成（通过或用户接受）或已发布待审（RELEASED_PENDING_REVIEW，仍需人工审查）。
  const releaseCleared = declaredQualityAccepted || declaredPendingReview;
  if (mode === 'publish' && !releaseCleared) return { task: { mode, audience: input.audience || 'unspecified', output: 'preview' }, stages: stagesForMode(mode), source: sourcePlan(input), quality: { ...review, declared_status: quality.status }, delivery: { mode: requestedMode, status: 'blocked', publishes: false, actions: [], reason: 'publish requires VISUAL_PASSED quality, a complete explicit user acceptance, or a mechanically validated RELEASED_PENDING_REVIEW record (publish mode only)' } };
  if (hasCritical && !releaseCleared && requestedMode !== 'preview') return { task: { mode, audience: input.audience || 'unspecified', output: 'preview' }, stages: stagesForMode(mode), source: sourcePlan(input), quality: review, delivery: { mode: requestedMode, status: 'blocked', publishes: false, actions: [], reason: 'critical visual defect requires repair, a complete explicit user acceptance, or a mechanically validated RELEASED_PENDING_REVIEW record' } };
  if (review.status === 'blocked') return { task: { mode, audience: input.audience || 'unspecified', output: 'preview' }, stages: stagesForMode(mode), source: sourcePlan(input), quality: review, delivery: { mode: requestedMode, status: 'blocked', publishes: false, actions: [], reason: 'visual review requires its repair round and a final re-review' } };
  if (requestedMode === 'direct' && review.status !== 'passed' && !(mode === 'publish' && releaseCleared)) return { task: { mode, audience: input.audience || 'unspecified', output: 'preview' }, stages: ['infocard-publish'], quality: review, delivery: { mode: 'direct', status: 'blocked', publishes: false, actions: [], reason: 'publication requires passed quality, a declared explicit user acceptance, or a validated pending-review release (publish mode only)' } };
  if (requestedMode === 'direct' && !input.publishAuthorized) return { task: { mode, audience: input.audience || 'unspecified', output: 'preview' }, stages: ['infocard-publish'], quality: review, delivery: { mode: 'direct', status: 'blocked', publishes: false, actions: [], reason: 'publication authorization required' } };
  const delivery = { mode: requestedMode, publishes: requestedMode === 'direct' && Boolean(input.publishAuthorized) };
  if (requestedMode === 'preview') {
    delivery.actions = ['preview-artifact'];
    delivery.status = review.needs_human_review ? 'needs_human_review' : 'ready';
  }
  if (requestedMode === 'direct') delivery.actions = ['build', 'index', 'resource-smoke', 'public-url-smoke'];
  if (declaredPendingReview && requestedMode === 'direct') {
    // 已发布待人工审查：交付终态显式区分，不是验收完成，也不是视觉通过。
    delivery.release_disposition = 'RELEASED_PENDING_REVIEW';
    delivery.status = 'released_pending_review';
  }
  if (requestedMode === 'delegated') {
    delivery.actions = ['handoff-package'];
    delivery.publishes = false;
  }
  if (review.needs_human_review) delivery.result_protocol_header = '需要人工审核';
  return {
    task: { mode, audience: input.audience || 'unspecified', output: delivery.mode === 'preview' || requestedMode === 'delegated' ? 'preview' : 'published' },
    stages: stagesForMode(mode),
    source: sourcePlan(input),
    theme: { id: input.theme || 'recommended' },
    quality: review,
    delivery,
  };
}

function stagesForMode(mode) {
  if (mode === 'publish') return ['infocard-publish'];
  if (mode === 'repair') return ['infocard-router', 'infocard-author', 'infocard-publish'];
  return BASE_STAGES;
}

function sourcePlan(input = {}) {
  const risk = new Set(input.sourceRisk || []);
  const required_plugins = [];
  if (risk.has('social-rumor') || risk.has('public-dispute')) {
    required_plugins.push('social-source-boundary', 'infocard-metadata-provenance');
  }
  return { required_plugins };
}

function resolveLegacyRoute(architecture, name) {
  const route = (architecture.compatibility || []).find((item) => item.legacy === name);
  if (!route) throw new Error(`unknown legacy skill: ${name}`);
  return { ...route, contract: architecture.compatibility_contract?.id || 'legacy-adapter@1' };
}

// VISUAL_PASSED 对应 'passed'；VISUAL_DEFECTS_USER_ACCEPTED 对应 'user_accepted_defects'
// （要求结构化 user_acceptance 声明 + 真实证据引用（哈希链或跨门禁验证），Critical/Major 可被接受，
//   但接受是用户接受当前版本具体缺陷，不是视觉通过，状态不得标为 passed）。
// 纯 Minor 与视觉门禁（visual-exception-policy）一致：记录在案、不阻断、不单独触发接受路径。
// 旧的 'accepted_with_human_review'（两轮自动接受 Major）已退役：不再生成，也不再授权发布。
const HEX64 = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
// 模拟/演示确认不得作为真实发布证据（机械校验不能证明身份，但能拒绝自认模拟的来源）。
const SIMULATION_SOURCE = /(simulat|mock|fake|dummy|stub|示例|模拟|仿造|伪造)/i;
// 跨门禁验证只认真实的视觉门禁验证器；自造门禁名不算跨门禁证据。
const CROSS_GATE_VERIFIERS = new Set(['verify-visual-gate']);

// 当前项目根目录与真实视觉门禁验证器：发布判定必须对真实文件运行 verifyFile，
// 不能只核对调用方自带的哈希字符串、valid:true 或伪造的验证结果。
const { verifyFile } = require('../verify-visual-gate');
const crypto = require('node:crypto');
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const sha256File = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// 接受证据只能绑定仓库内真实存在的发布目标（docs/<slug>.html，仓库相对路径）。
function repoTarget(value) {
  if (typeof value !== 'string' || value.trim() === '' || path.isAbsolute(value) || value.includes('\\')) return null;
  const normalized = path.posix.normalize(value.replace(/^\.\/+/, ''));
  return /^docs\/[A-Za-z0-9._-]+\.html$/.test(normalized) ? normalized : null;
}

// 核对 quality 声明的 html_sha256 是否等于当前项目里真实目标文件的实际哈希。
// 文件缺失、路径非法或哈希不符都返回 null（失败关闭），绝不采信自声明哈希。
function realTargetHash(quality, root) {
  const target = repoTarget(quality && quality.target);
  if (!target) return null;
  let actual;
  try { actual = sha256File(path.join(root, target)); } catch { return null; }
  return HEX64(quality.html_sha256) && quality.html_sha256 === actual ? { target, actual } : null;
}

// D2：所有接受证据（哈希链或跨门禁引用）共用同一 release 门禁校验：状态机亲自对真实
// 目标文件运行 verify-visual-gate（release 模式），核对 manifest 的用户接受状态与接受清单
// 逐条一致。真实 HTML + 自造哈希链 + 无 manifest 在这里失败关闭（verifyFile 找不到合法
// manifest 即 invalid），自声明哈希永远不能单独构成授权。
function verifiedAcceptanceManifest(quality, root) {
  const bound = realTargetHash(quality, root);
  if (!bound) return null;
  let result;
  try { result = verifyFile(bound.target, root, { mode: 'release', requireEvidence: true }); } catch { return null; }
  if (!result || result.valid !== true || typeof result.manifest !== 'string') return null;
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(root, result.manifest), 'utf8')); } catch { return null; }
  // release 模式下该 manifest 的状态必须是用户接受（不是 VISUAL_PASSED——接受不是视觉通过）。
  const status = manifest.review_status || manifest.status || manifest.visual_status;
  if (status !== 'VISUAL_DEFECTS_USER_ACCEPTED') return null;
  // 接受清单必须与 manifest 真实接受的缺陷逐条一致（防遗漏、防顶替）。
  const manifestIds = new Set((Array.isArray(manifest.accepted_defects) ? manifest.accepted_defects : [])
    .map((defect) => defect && typeof defect.id === 'string' ? defect.id : null).filter(Boolean));
  const declared = [...new Set(quality.accepted_defects || [])].sort();
  if (manifestIds.size === 0 || declared.length !== manifestIds.size || declared.some((id) => !manifestIds.has(id))) return null;
  return bound;
}

function hasRealAcceptanceEvidence(quality, ua, root = PROJECT_ROOT) {
  if (!quality || !ua || !ua.evidence || typeof ua.evidence !== 'object') return false;
  const ev = ua.evidence;
  // D2：哈希链证据不再可自声明放行——除绑定真实目标文件的哈希链（before/after 反映真实
  // 修复轮）外，必须通过与跨门禁完全相同的 release 门禁校验。调用方可自造 before_hash，
  // 但无法伪造 verify-visual-gate 对真实 manifest 的校验结果。
  if (ev.kind === 'hash_chain') {
    const verified = verifiedAcceptanceManifest(quality, root);
    if (!verified) return false;
    return HEX64(ev.html_sha256) && HEX64(ev.before_hash) && HEX64(ev.after_hash)
      && ev.html_sha256 === verified.actual
      && ev.after_hash === verified.actual
      && ev.before_hash !== ev.after_hash;
  }
  // D2：跨门禁证据同样由状态机亲自对当前项目目标运行真实 verify-visual-gate（release 模式）。
  // ev 上自带的 valid/release_authorized/status/result/回调等字段一律忽略，不能伪造。
  if (ev.kind === 'cross_gate') {
    if (!CROSS_GATE_VERIFIERS.has(ev.gate) || typeof ev.reference !== 'string' || ev.reference.trim() === '') return false;
    return verifiedAcceptanceManifest(quality, root) !== null;
  }
  return false;
}

function validUserAcceptance(quality, root = PROJECT_ROOT) {
  const ua = quality && quality.user_acceptance;
  if (!ua || typeof ua !== 'object' || ua.accepted !== true || typeof ua.accepted_by !== 'string' || !ua.accepted_by.trim() || typeof ua.source !== 'string' || !ua.source.trim()) return false;
  if (SIMULATION_SOURCE.test(ua.source)) return false;
  if (!hasRealAcceptanceEvidence(quality, ua, root)) return false;
  if (!Array.isArray(quality.accepted_defects) || quality.accepted_defects.length === 0 || quality.accepted_defects.some((id) => typeof id !== 'string' || !id.trim())) return false;
  const declared = [...new Set(quality.accepted_defects)].sort();
  // 与视觉门禁一致：接受清单逐条对应复审 Critical/Major 缺陷；Minor 记录在案，不在接受集合内。
  const found = [...new Set((quality.issues || []).filter((issue) => issue.level === 'Critical' || issue.level === 'Major').map((issue) => issue.check))].sort();
  if (declared.length !== found.length || declared.some((id, index) => id !== found[index])) return false;
  return true;
}

function isDeclaredQualityAccepted(quality, review, repairRound, root = PROJECT_ROOT) {
  if (!quality) return false;
  if (quality.status === 'passed' && review.status === 'passed') return true;
  if (quality.status === 'user_accepted_defects') {
    if (repairRound < 1) return false;
    if (review.status !== 'user_acceptance_required') return false;
    return validUserAcceptance(quality, root);
  }
  return false;
}

// RELEASED_PENDING_REVIEW（已发布待人工审查）：预算耗尽后的有条件放行，不是用户接受、
// 更不是视觉通过。与用户接受同级失败关闭：状态机亲自对真实目标文件运行 verify-visual-gate
// release 校验，manifest 必须是 RELEASED_PENDING_REVIEW 且写明 pending_review_reason；
// 预算记录（首次检查 + 最多两条有新证据的失败尝试）由机械门禁 checkReleasedPendingReview 校验。
function verifiedPendingReviewManifest(quality, root) {
  const bound = realTargetHash(quality, root);
  if (!bound) return null;
  let result;
  try { result = verifyFile(bound.target, root, { mode: 'release', requireEvidence: true }); } catch { return null; }
  if (!result || result.valid !== true || typeof result.manifest !== 'string') return null;
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(root, result.manifest), 'utf8')); } catch { return null; }
  const status = manifest.review_status || manifest.status || manifest.visual_status;
  if (status !== 'RELEASED_PENDING_REVIEW') return null;
  if (typeof manifest.pending_review_reason !== 'string' || !manifest.pending_review_reason.trim()) return null;
  return bound;
}

function isDeclaredPendingReviewRelease(quality, review, repairRound, root = PROJECT_ROOT) {
  if (!quality || quality.status !== 'released_pending_review') return false;
  if (repairRound < 1) return false;
  if (review.status !== 'user_acceptance_required') return false;
  return verifiedPendingReviewManifest(quality, root) !== null;
}

function evaluateQuality({ issues = [], repairRound = 0 } = {}) {
  const required = ['level', 'check', 'category', 'evidence', 'impact', 'repairer', 'recheck'];
  for (const issue of issues) {
    if (!QUALITY_LEVELS.has(issue.level)) throw new Error(`unsupported quality level: ${issue.level}`);
    for (const field of required) if (!issue[field]) throw new Error(`quality issue missing ${field}`);
  }
  const critical = issues.find((issue) => issue.level === 'Critical');
  const major = issues.find((issue) => issue.level === 'Major');
  const minor = issues.find((issue) => issue.level === 'Minor');
  if (!critical && !major) {
    // 纯 Minor（或无缺陷）：与视觉门禁一致——Minor 记录在案、不阻断、不单独触发接受路径
    // （visual-exception-policy 的接受清单只接受 critical/major，VISUAL_PASSED 不因 Minor 阻断）。
    const minors = issues.filter((issue) => issue.level === 'Minor');
    return { status: 'passed', critical: [], majors: [], minors, needs_human_review: false, next: 'infocard-publish', review_attempt: repairRound };
  }
  const selected = critical || major;
  if (repairRound >= 1) {
    // 复审仍失败：任何 Critical/Major 都进入用户接受待决，不得自动放行，也不得永久阻断。
    return { status: 'user_acceptance_required', critical: issues.filter((issue) => issue.level === 'Critical'), majors: issues.filter((issue) => issue.level === 'Major'), minors: issues.filter((issue) => issue.level === 'Minor'), next: null, recheck: null, needs_human_review: true, review_attempt: 2 };
  }
  return {
    status: 'blocked',
    critical: issues.filter((issue) => issue.level === 'Critical'),
    majors: issues.filter((issue) => issue.level === 'Major'),
    minors: issues.filter((issue) => issue.level === 'Minor'),
    next: selected.repairer || 'infocard-author',
    recheck: 'infocard-publish',
    review_attempt: repairRound + 1,
  };
}

function walkFiles(root) {
  if (!fs.existsSync(root)) return [];
  const out = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full)); else out.push(full);
  }
  return out;
}

function runStages(input = {}, handlers = {}, options = {}) {
  const plan = buildRunPlan(input, options);
  const state = { task: plan.task, theme: plan.theme, quality: plan.quality, delivery: plan.delivery, artifacts: { ...(input.artifacts || {}) }, stages: [] };
  for (const stage of plan.stages) {
    if (stage === 'infocard-publish') {
      const accepted = isDeclaredQualityAccepted(input.quality, state.quality, input.repairRound || 0, options.root || PROJECT_ROOT)
        || isDeclaredPendingReviewRelease(input.quality, state.quality, input.repairRound || 0, options.root || PROJECT_ROOT);
      if (!accepted || !state.artifacts.acceptedArtifact || input.visualReviewCompleted !== true) {
        return { ...state, status: 'blocked', stopped_at: stage, error: 'publish requires passed quality, a complete explicit user acceptance, or a validated RELEASED_PENDING_REVIEW record, plus acceptedArtifact and completed visual review' };
      }
    }
    const result = typeof handlers[stage] === 'function' ? handlers[stage](state) : { status: 'blocked', summary: `${stage} handler unavailable`, artifacts: {}, issues: [{ code: 'STAGE_HANDLER_UNAVAILABLE', stage }], next: null };
    const required = ['status', 'summary', 'artifacts', 'issues', 'next'];
    if (!result || typeof result !== 'object') {
      return { ...state, status: 'blocked', stopped_at: stage, error: `${stage} returned invalid result` };
    }
    if (result.status === 'completed' && required.some((field) => !Object.hasOwn(result, field))) {
      return { ...state, status: 'blocked', stopped_at: stage, error: `${stage} returned malformed completed result` };
    }
    state.stages.push({ stage, ...result });
    if (result.status !== 'completed') return { ...state, status: result.status, stopped_at: stage };
    Object.assign(state.artifacts, result.artifacts || {});
  }
  return { ...state, status: 'completed' };
}

module.exports = { buildRunPlan, evaluateQuality, loadArchitecture, validateArchitecture, runStages, resolveLegacyRoute, isDeclaredPendingReviewRelease };
