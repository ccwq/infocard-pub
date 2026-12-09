'use strict';
// Per-card/check budgets; this validates evidence, never manufactures it.
const crypto = require('node:crypto');
function validateVisualBudgetException(m, currentHash) {
  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  if (!Array.isArray(m.checks) || !m.checks.length) return [{field:'manifest.checks',message:'non-empty per-check evidence required'}];
  const seen = new Set();
  for (const [i,c] of m.checks.entries()) {
    const p = `manifest.checks[${i}]`;
    if (!c || typeof c !== 'object') { add(p,'check object required'); continue; }
    if (!c.id || seen.has(c.id)) add(p+'.id','unique check id required');
    seen.add(c.id);
    if (!['desktop','mobile'].includes(c.viewport)) add(p+'.viewport','desktop or mobile required');
    if (c.html_sha256 !== currentHash) add(p+'.html_sha256','current hash required');
    if (c.status === 'passed') {
      if (!c.review || c.review.critical !== 0 || c.review.major !== 0 || !c.review.screenshot_path) add(p+'.review','zero-defect screenshot review required');
      continue;
    }
    if (c.status === 'tool_exhausted') {
      if (!Array.isArray(c.attempts) || c.attempts.length !== 3) { add(p+'.attempts','initial plus two retries required'); continue; }
      c.attempts.forEach((a,j)=>{
        if (!a || a.attempt !== j+1 || a.type !== 'infrastructure_failure' || !a.error_category || !a.error || !a.strategy || a.evidence_gap !== true) add(p+`.attempts[${j}]`,'ordered real tool error and strategy required');
        if (a && (a.review || a.critical !== undefined || a.major !== undefined)) add(p+`.attempts[${j}]`,'tool failure must not invent review');
      });
      if (!Array.isArray(c.remaining_defects)) add(p+'.remaining_defects','retain known defects, including empty list');
      continue;
    }
    if (c.status === 'repairs_exhausted') {
      if (!c.initial_review || !c.initial_review.screenshot_path || !(c.initial_review.critical > 0 || c.initial_review.major > 0)) add(p+'.initial_review','initial defect evidence required');
      if (!Array.isArray(c.repairs) || c.repairs.length !== 3) { add(p+'.repairs','exactly three repair rounds required'); continue; }
      c.repairs.forEach((r,j)=>{
        if (!r || r.round !== j+1 || r.change_made !== true || !r.change_description || !/^[a-f0-9]{64}$/.test(r.before_hash || '') || !/^[a-f0-9]{64}$/.test(r.after_hash || '') || r.before_hash === r.after_hash) add(p+`.repairs[${j}]`,'real change and different valid hashes required');
        if (r && j && r.before_hash !== c.repairs[j-1].after_hash) add(p+`.repairs[${j}]`,'hash chain broken');
        if (!r || !r.review || !r.review.screenshot_path || !Number.isInteger(r.review.critical) || !Number.isInteger(r.review.major) || r.review.critical < 0 || r.review.major < 0 || !(r.review.critical > 0 || r.review.major > 0)) add(p+`.repairs[${j}].review`,'fresh unresolved defect review required');
      });
      if (c.repairs[2].after_hash !== currentHash) add(p+'.repairs','last repair must match current HTML');
      if (!Array.isArray(c.remaining_defects) || !c.remaining_defects.length || c.remaining_defects.some(d=>!d || !d.description || !d.impact)) add(p+'.remaining_defects','remaining defects and impacts required');
      continue;
    }
    add(p+'.status','passed, tool_exhausted or repairs_exhausted required');
  }
  for (const v of ['desktop','mobile']) if (!m.checks.some(c=>c && c.viewport===v)) add('manifest.checks','both viewports required');
  if (!m.checks.some(c=>c && ['tool_exhausted','repairs_exhausted'].includes(c.status))) add('manifest.checks','clean pass is not an exception');
  return errors;
}

// VISUAL_DEFECTS_USER_ACCEPTED: 复审失败后用户明确接受具体缺陷。
// 这不是视觉 PASS：绑定当前 HTML 哈希与具体缺陷，确认来源可追溯。
// 前提是真实缺陷走完「首轮审查 → 修复一次 → 复审仍失败」；纯工具失败永远不能靠用户接受放行。
// 稳定缺陷 ID：由缺陷内容（severity + description）派生的 sha256 前缀，与列举顺序无关。
// 内容一旦变化（改描述、改级别），ID 随之变化，无法把接受清单顶替成另一批缺陷。
function stableDefectId(severity, description) {
  return 'VU-' + crypto.createHash('sha256').update(`${severity}\n${description}`, 'utf8').digest('hex').slice(0, 12);
}

const HEX64 = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
// 模拟/演示确认不得作为真实发布证据（机械校验不能证明身份，但能拒绝自认模拟的来源）。
const SIMULATION_SOURCE = /(simulat|mock|fake|dummy|stub|示例|模拟|仿造|伪造)/i;

function validateVisualUserAcceptance(m, currentHash) {
  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  // 审核记录必须引用截图并绑定 HTML 哈希与截图内容哈希（文件级真实性由 CLI 门禁核对）。
  const defectReview = (r) => r && typeof r === 'object' && Number.isInteger(r.critical) && Number.isInteger(r.major) && (r.critical > 0 || r.major > 0) && typeof r.screenshot_path === 'string' && r.screenshot_path.trim() !== '' && HEX64(r.html_sha256) && HEX64(r.screenshot_sha256);
  if (m.html_sha256 !== currentHash) add('manifest.html_sha256','acceptance must bind to the current HTML sha256');
  if (!defectReview(m.initial_review)) add('manifest.initial_review','first-round review must show real defects with a screenshot bound to the pre-repair HTML hash and screenshot content hash');
  const rounds = m.repair_rounds;
  if (!Array.isArray(rounds) || rounds.length !== 1) add('manifest.repair_rounds','exactly one repair round before re-review');
  else {
    const r = rounds[0];
    if (!r || typeof r !== 'object') add('manifest.repair_rounds[0]','repair round object required');
    else {
      if (r.round !== 1) add('manifest.repair_rounds[0].round','must be 1');
      if (r.change_made !== true) add('manifest.repair_rounds[0].change_made','a real repair is required before re-review');
      if (typeof r.change_description !== 'string' || !r.change_description.trim()) add('manifest.repair_rounds[0].change_description','describe the repair change');
      if (!/^[a-f0-9]{64}$/.test(r.before_hash || '') || !/^[a-f0-9]{64}$/.test(r.after_hash || '') || r.before_hash === r.after_hash) add('manifest.repair_rounds[0].hashes','different valid before/after hashes required');
      if (r.after_hash !== currentHash) add('manifest.repair_rounds[0].after_hash','the repair must land on the current HTML');
      if (!r.review || !Number.isInteger(r.review.critical) || !Number.isInteger(r.review.major) || r.review.critical < 0 || r.review.major < 0 || !r.review.screenshot_path || !HEX64(r.review.screenshot_sha256)) add('manifest.repair_rounds[0].review','fresh non-negative re-review after the repair is required, bound to a screenshot content hash');
    }
  }
  if (m.final_review && typeof m.final_review === 'object' && HEX64(m.final_review.html_sha256) && m.final_review.html_sha256 !== currentHash) add('manifest.final_review.html_sha256','must equal the current HTML sha256');
  // 哈希链：initial_review.html_sha256 必须等于修复轮 before_hash（修复前版本），
  // after_hash 与 final_review.html_sha256 都必须等于当前 HTML（修复后版本）。
  const r0 = Array.isArray(rounds) && rounds.length === 1 && rounds[0] && typeof rounds[0] === 'object' ? rounds[0] : null;
  if (m.initial_review && typeof m.initial_review === 'object' && HEX64(m.initial_review.html_sha256) && r0 && HEX64(r0.before_hash) && m.initial_review.html_sha256 !== r0.before_hash) {
    add('manifest.initial_review.html_sha256','must equal repair_rounds[0].before_hash (the reviewed pre-repair HTML)');
  }
  if (m.final_review && typeof m.final_review === 'object' && !HEX64(m.final_review.html_sha256)) add('manifest.final_review','must bind the current HTML sha256');
  // final_review 是唯一权威复审记录：兼容数据含修复轮 review 时，其哈希、截图、结论必须一致，冲突拒绝。
  if (r0 && r0.review && typeof r0.review === 'object' && m.final_review && typeof m.final_review === 'object') {
    const rr = r0.review;
    if (Number.isInteger(rr.critical) && Number.isInteger(rr.major) && Number.isInteger(m.final_review.critical) && Number.isInteger(m.final_review.major) && (rr.critical !== m.final_review.critical || rr.major !== m.final_review.major)) {
      add('manifest.final_review','dual re-review records conflict: repair-round review counts must match the authoritative final_review');
    }
    if (typeof rr.screenshot_path === 'string' && typeof m.final_review.screenshot_path === 'string' && rr.screenshot_path !== m.final_review.screenshot_path) {
      add('manifest.final_review.screenshot_path','final_review is the single authoritative re-review: its screenshot must match the repair-round re-review');
    }
  }
  if (!defectReview(m.final_review)) add('manifest.final_review','re-review must still show real defects; a clean re-review is a visual pass, not an acceptance');
  // 复审必须逐条列出缺陷记录：每条含稳定 ID、severity、description、impact，且数量与复审计数一致。
  // 缺失或清空 defects 记录不能绕过逐条绑定。
  let reViewDefects = null;
  if (m.final_review && typeof m.final_review === 'object') {
    const list = m.final_review.defects;
    if (!Array.isArray(list) || !list.length) {
      add('manifest.final_review.defects','each re-review defect must be listed with a stable id, severity, description and impact');
    } else {
      let listValid = true;
      const seenIds = new Set();
      let listedCritical = 0, listedMajor = 0;
      for (const [i,d] of list.entries()) {
        const p = `manifest.final_review.defects[${i}]`;
        if (!d || typeof d !== 'object') { add(p,'defect record required'); listValid = false; continue; }
        if (!['critical','major'].includes(d.severity)) { add(p+'.severity','critical or major required'); listValid = false; }
        else if (d.severity === 'critical') listedCritical += 1; else listedMajor += 1;
        if (typeof d.description !== 'string' || !d.description.trim()) { add(p+'.description','description required'); listValid = false; }
        if (typeof d.impact !== 'string' || !d.impact.trim()) { add(p+'.impact','impact required'); listValid = false; }
        if (typeof d.id !== 'string' || !d.id.trim()) { add(p+'.id','stable defect id required'); listValid = false; }
        else if (seenIds.has(d.id)) { add(p+'.id','duplicate defect id'); listValid = false; }
        else {
          seenIds.add(d.id);
          if (['critical','major'].includes(d.severity) && typeof d.description === 'string' && d.id !== stableDefectId(d.severity, d.description)) { add(p+'.id','id must be the stable hash of severity and description'); listValid = false; }
        }
      }
      if (Number.isInteger(m.final_review.critical) && Number.isInteger(m.final_review.major)) {
        if (listedCritical !== m.final_review.critical || listedMajor !== m.final_review.major) { add('manifest.final_review.defects',`listed defect records must match the re-review counts (${listedCritical} critical/${listedMajor} major listed vs ${m.final_review.critical}/${m.final_review.major} reported)`); listValid = false; }
      }
      if (listValid) reViewDefects = list;
    }
  }
  const accepted = m.accepted_defects;
  if (!Array.isArray(accepted) || !accepted.length || accepted.some(d=>!d || typeof d !== 'object' || typeof d.description !== 'string' || !d.description.trim() || typeof d.impact !== 'string' || !d.impact.trim())) add('manifest.accepted_defects','each accepted defect needs a description and an impact');
  // 接受清单必须与复审（final_review）缺陷集合逐条一致：按稳定 ID 集合相等，
  // 且每条接受的 severity/description/impact 与复审记录完全相同，防遗漏、防顶替、防重复。
  if (Array.isArray(accepted) && accepted.length && reViewDefects) {
    const byId = new Map(reViewDefects.map((d)=>[d.id, d]));
    const acceptedIds = new Set();
    for (const [i,a] of accepted.entries()) {
      const p = `manifest.accepted_defects[${i}]`;
      if (!a || typeof a !== 'object') { add(p,'accepted defect record required'); continue; }
      if (typeof a.id !== 'string' || !a.id.trim()) { add(p+'.id','stable defect id required'); continue; }
      if (acceptedIds.has(a.id)) { add(p+'.id','duplicate accepted defect id'); continue; }
      acceptedIds.add(a.id);
      const d = byId.get(a.id);
      if (!d) { add(p+'.id','accepted defect must reference a defect listed in the re-review'); continue; }
      if (a.severity !== d.severity) add(p+'.severity','must match the re-review defect severity');
      if (a.description !== d.description) add(p+'.description','must match the re-review defect description');
      if (a.impact !== d.impact) add(p+'.impact','must match the re-review defect impact');
    }
    for (const d of reViewDefects) if (!acceptedIds.has(d.id)) add('manifest.accepted_defects',`re-review defect ${d.id} (${d.severity}: ${d.description}) is not accepted`);
  }
  const ua = m.user_acceptance;
  if (!ua || typeof ua !== 'object' || ua.accepted !== true || typeof ua.accepted_by !== 'string' || !ua.accepted_by.trim() || typeof ua.source !== 'string' || !ua.source.trim()) add('manifest.user_acceptance','explicit user acceptance with traceable accepted_by and source required');
  else if (SIMULATION_SOURCE.test(ua.source)) add('manifest.user_acceptance.source','simulated or demo confirmations are not real release evidence; record the genuine user confirmation source');
  const attempts = m.visual_failure_attempts;
  if (Array.isArray(attempts) && attempts.length && attempts.every(a=>a && a.type === 'infrastructure_failure')) add('manifest.visual_failure_attempts','infrastructure failures cannot be released by user acceptance; working visual evidence is required');
  return errors;
}
module.exports = { validateVisualBudgetException, validateVisualUserAcceptance, stableDefectId };
