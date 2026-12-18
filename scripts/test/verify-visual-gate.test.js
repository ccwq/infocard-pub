'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const test = require('node:test');
const { main } = require('../verify-visual-gate');

const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sha256Buf = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Build a real PNG image (8-bit RGB) so fixture screenshots are genuine, readable PNG files.
const zlib = require('node:zlib');
function crc32(buf) {
  if (!crc32.table) { crc32.table = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); crc32.table[n] = c >>> 0; } }
  let c = 0xffffffff;
  for (const b of buf) c = crc32.table[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function makePng(width = 96, height = 64) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit, truecolor RGB
  const row = Buffer.alloc(1 + width * 3); // filter byte 0 + grey pixels
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeFixture({ status = 'VISUAL_PASSED', attempts = [], rounds = [], theme_match = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-gate-'));
  const htmlRel = 'docs/sample.html';
  const htmlPath = path.join(root, htmlRel);
  fs.mkdirSync(path.dirname(htmlPath), { recursive: true });
  fs.writeFileSync(htmlPath, '<!doctype html><html><body>sample</body></html>');
  const currentHash = hash(htmlPath);
  const dir = path.join(root, '.visual-evidence/sample');
  fs.mkdirSync(dir, { recursive: true });
  const manifest = { target: htmlRel, html_sha256: currentHash, review_status: status, theme_match };
  if (status === 'VISUAL_PASSED') {
    // 通过状态与用户接受同级：截图必须真实存在并绑定内容哈希。
    const desktopPng = makePng(96, 64);
    const mobilePng = makePng(64, 96);
    fs.writeFileSync(path.join(dir, 'desktop.png'), desktopPng);
    fs.writeFileSync(path.join(dir, 'mobile.png'), mobilePng);
    manifest.desktop = { critical: 0, major: 0, minor: 0, screenshot_path: 'desktop.png', screenshot_sha256: sha256Buf(desktopPng) };
    manifest.mobile = { critical: 0, major: 0, minor: 0, screenshot_path: 'mobile.png', screenshot_sha256: sha256Buf(mobilePng) };
  } else {
    manifest.visual_failure_attempts = attempts;
    if (rounds !== undefined) manifest.repair_rounds = rounds;
  }
  const manifestPath = path.join(dir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  return { root, htmlRel, htmlPath, manifestPath, currentHash };
}

// 构造完整有效的 light route 证据：真实 PNG 文件 + 内容哈希绑定 + 双视口 regions/contact sheets + geometry。
function lightEvidenceFixture(f, { critical = 0 } = {}) {
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  const dir = path.join(f.root, '.visual-evidence/sample');
  const shot = (name) => { const buf = makePng(); fs.writeFileSync(path.join(dir, name), buf); return sha256Buf(buf); };
  manifest.route = 'light';
  manifest.capture_plan = { desktop: ['hero', 'complex'], mobile: ['hero', 'complex'], geometry: true, complex_region: { name: 'body', reason: 'risk_signal_tables', signals: ['tables_or_matrix'] }, conditional_regions: [] };
  for (const vp of ['desktop', 'mobile']) {
    manifest[vp] = { regions: ['hero', 'complex'].map((region) => ({ region, critical, major: 0, minor: 0, screenshot_path: `${vp}-${region}.png`, screenshot_sha256: shot(`${vp}-${region}.png`) })) };
  }
  manifest.contact_sheets = {};
  for (const vp of ['desktop', 'mobile']) {
    manifest.contact_sheets[vp] = { screenshot_path: `${vp}-sheet.png`, screenshot_sha256: shot(`${vp}-sheet.png`), panels: ['hero', 'complex'].map((region) => ({ label: `${vp} / ${region}`, region, critical, major: 0, minor: 0 })) };
  }
  manifest.geometry = { desktop: { scrollWidth: 1280, clientWidth: 1280 }, mobile: { scrollWidth: 390, clientWidth: 390 } };
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  return manifest;
}

const attempt = (name, type = 'visual_defect', extra = {}) => ({ name, type, outcome: 'failed', ...extra });
const round = (f, n, extra = {}) => ({
  attempt: n, repair_completed: true, change_made: true,
  before_html_sha256: 'before-' + n, html_sha256: f.currentHash,
  desktop: { critical: 1, major: 0, minor: 0, screenshot_path: `desktop-${n}.png` },
  mobile: { critical: 1, major: 0, minor: 0, screenshot_path: `mobile-${n}.png` },
  review: { critical: 1, major: 0, disposition: `review-${n}` },
  ...extra,
});

function exceptionFixture(count = 3, options = {}) {
  const f = makeFixture({ status: 'VISUAL_EXCEPTION_AFTER_MAX_REPAIRS', ...options });
  const attempts = options.attempts || Array.from({ length: count }, (_, i) => attempt(`attempt-${i + 1}`));
  const rounds = options.rounds === undefined ? Array.from({ length: count }, (_, i) => round(f, i + 1)) : options.rounds;
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  manifest.visual_failure_attempts = attempts;
  manifest.repair_rounds = rounds;
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  return f;
}

test('clean VISUAL_PASSED remains accepted', () => {
  const f = makeFixture();
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 0);
});

test('exception accepts exactly two recorded visual failures', () => {
  const f = exceptionFixture(2);
  assert.equal(main(['--read-historical', f.htmlRel], f.root).code, 0);
});

test('exception rejects more than two recorded visual failures', () => {
  const f = exceptionFixture(3);
  assert.equal(main([f.htmlRel], f.root).code, 1);
});

test('infrastructure failure counts, requires evidence gap, and has no screenshot/review', () => {
  const f = exceptionFixture(2, { attempts: [
    attempt('capture-1', 'infrastructure_failure', { evidence_gap: true, error_category: 'capture_timeout' }),
    attempt('review-1', 'infrastructure_failure', { evidence_gap: true, error_category: 'vision_503' }),
  ] });
  assert.equal(main(['--read-historical', f.htmlRel], f.root).code, 0);
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  manifest.visual_failure_attempts[0].screenshot_path = 'fabricated.png';
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  assert.equal(main(['--read-historical', f.htmlRel], f.root).code, 1);
});

test('fewer than two recorded failures is rejected even with repair records', () => {
  const f = exceptionFixture(1, { rounds: [] });
  assert.equal(main([f.htmlRel], f.root).code, 1);
});

test('missing or malformed attempt records are rejected', () => {
  const f = exceptionFixture(2, { attempts: [attempt('a'), {}] });
  assert.equal(main([f.htmlRel], f.root).code, 1);
});

test('completed repair requires real change, fresh evidence, and review', () => {
  const f = exceptionFixture(2);
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  delete manifest.repair_rounds[0].change_made;
  assert.ok(fs.writeFileSync(f.manifestPath, JSON.stringify(manifest)) === undefined);
  assert.equal(main([f.htmlRel], f.root).code, 1);
});

test('VISUAL_PENDING and unknown statuses remain rejected', () => {
  const f = makeFixture({ status: 'VISUAL_PENDING' });
  assert.equal(main([f.htmlRel], f.root).code, 1);
  const g = makeFixture({ status: 'VISUAL_BLOCKED' });
  assert.equal(main([g.htmlRel], g.root).code, 1);
});

test('manifest without any review status cannot authorize a release', () => {
  // Given：manifest 只绑定 hash，不声明任何 review_status。
  // When：release 模式运行机械门禁。
  // Then：拒绝；缺失状态的 manifest 不能仅凭 hash 匹配获得发布授权。
  const f = makeFixture();
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  delete manifest.review_status;
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 1);
  assert.equal(result.output.release_authorized, false);
  assert.ok(result.output.results[0].errors.some((e) => e.field === 'manifest.review_status'));
});

test('missing manifest blocks release even with --no-require-evidence', () => {
  // Given：目标 HTML 没有任何 visual manifest。
  // When：以 --no-require-evidence 在 release 模式运行。
  // Then：仍然拒绝且不授权发布；该开关只放宽 historical 读取，不能绕过发布证据要求。
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-gate-noev-'));
  const htmlRel = 'docs/sample.html';
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, htmlRel), '<!doctype html><html><body>sample</body></html>');
  const result = main(['--no-require-evidence', htmlRel], root);
  assert.equal(result.code, 1);
  assert.equal(result.output.release_authorized, false);
  assert.ok(result.output.results[0].errors.some((e) => /manifest/.test(e.field + e.message)));
});

test('non-visual theme gate remains blocking under exception', () => {
  const f = exceptionFixture(2, { theme_match: false });
  assert.equal(main([f.htmlRel], f.root).code, 1);
});

test('stale HTML binding remains blocking', () => {
  const f = exceptionFixture(2);
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  manifest.repair_rounds[0].html_sha256 = 'stale';
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  assert.equal(main([f.htmlRel], f.root).code, 1);
});

test('light route requires capture plan and desktop/mobile geometry', () => {
  /**
   * Given：VISUAL_PASSED manifest 声明为 light route。
   * When：缺失 capture plan/geometry，或 geometry 显示横向溢出。
   * Then：视觉机械门禁拒绝；补齐双视口计划与无溢出 geometry 后通过。
   * 防回归：light route 的提速不能删除 desktop/mobile geometry 证据。
   */
  const f = makeFixture();
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  manifest.route = 'light';
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  assert.equal(main([f.htmlRel], f.root).code, 1);
  lightEvidenceFixture(f);
  const complete = JSON.parse(fs.readFileSync(f.manifestPath));
  complete.geometry.mobile.scrollWidth = 391;
  fs.writeFileSync(f.manifestPath, JSON.stringify(complete));
  assert.equal(main([f.htmlRel], f.root).code, 1);
  complete.geometry.mobile.scrollWidth = 390;
  fs.writeFileSync(f.manifestPath, JSON.stringify(complete));
  assert.equal(main([f.htmlRel], f.root).code, 0);
});

test('light route rejects aggregate contact-sheet disposition and missing panel labels', () => {
  /**
   * Given：light route 只有 contact sheet 总体结论，或 panel 缺少 viewport/region 标签。
   * When：运行视觉机械门禁。
   * Then：门禁拒绝该 evidence manifest。
   * 防回归：一次 aggregate pass 不能隐藏单个复杂区域缺陷。
   */
  const f = makeFixture();
  lightEvidenceFixture(f);
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  manifest.contact_sheets.desktop.panels[1].critical = 1;
  manifest.contact_sheets.mobile.panels[1].label = 'missing label';
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  assert.equal(main([f.htmlRel], f.root).code, 1);
});

test('light route passing evidence must be real, bound screenshot files', () => {
  /**
   * Given：light route VISUAL_PASSED 的 regions/contact sheets 引用截图文件。
   * When：引用的文件缺失、内容不是真实 PNG 或哈希未绑定。
   * Then：门禁拒绝伪造通过；文件真实且哈希一致时才放行。
   */
  const f = makeFixture();
  lightEvidenceFixture(f);
  assert.equal(main([f.htmlRel], f.root).code, 0);
  // 缺失：region 引用的截图文件不存在。
  fs.unlinkSync(path.join(f.root, '.visual-evidence/sample', 'mobile-complex.png'));
  const missing = main([f.htmlRel], f.root);
  assert.equal(missing.code, 1);
  assert.ok(missing.output.results[0].errors.some((e) => /screenshot_path/.test(e.field) && /exist/.test(e.message)));
  // 伪造：contact sheet 文件不是真实 PNG。
  fs.writeFileSync(path.join(f.root, '.visual-evidence/sample', 'mobile-complex.png'), makePng());
  fs.writeFileSync(path.join(f.root, '.visual-evidence/sample', 'desktop-sheet.png'), 'pretend png');
  const fake = main([f.htmlRel], f.root);
  assert.equal(fake.code, 1);
  assert.ok(fake.output.results[0].errors.some((e) => /PNG/.test(e.message)));
  // 未绑定：region 缺少截图内容哈希。
  fs.writeFileSync(path.join(f.root, '.visual-evidence/sample', 'desktop-sheet.png'), makePng());
  const m = JSON.parse(fs.readFileSync(f.manifestPath));
  delete m.desktop.regions[0].screenshot_sha256;
  fs.writeFileSync(f.manifestPath, JSON.stringify(m));
  const unbound = main([f.htmlRel], f.root);
  assert.equal(unbound.code, 1);
  assert.ok(unbound.output.results[0].errors.some((e) => e.field === 'manifest.desktop.regions[0].screenshot_sha256'));
});

test('fabricated VISUAL_PASSED screenshots cannot authorize a release', () => {
  /**
   * Given：VISUAL_PASSED manifest 的 desktop/mobile disposition 引用截图。
   * When：文件缺失、内容伪造、哈希失配或根本没有绑定哈希。
   * Then：全部拒绝——通过状态与用户接受同级的截图文件真实性、绑定与哈希核验。
   */
  // 缺失：引用的截图文件不存在。
  const missing = makeFixture();
  fs.unlinkSync(path.join(missing.root, '.visual-evidence/sample', 'desktop.png'));
  const missingResult = main([missing.htmlRel], missing.root);
  assert.equal(missingResult.code, 1);
  assert.ok(missingResult.output.results[0].errors.some((e) => /screenshot_path/.test(e.field) && /exist/.test(e.message)));
  // 伪造：文件存在但不是真实 PNG。
  const fake = makeFixture();
  fs.writeFileSync(path.join(fake.root, '.visual-evidence/sample', 'desktop.png'), 'pretend this is a screenshot');
  const fakeResult = main([fake.htmlRel], fake.root);
  assert.equal(fakeResult.code, 1);
  assert.ok(fakeResult.output.results[0].errors.some((e) => /PNG/.test(e.message)));
  // 失配：记录的 screenshot_sha256 与实际文件内容不符。
  const stale = makeFixture();
  withManifest(stale, (m) => { m.desktop.screenshot_sha256 = 'f'.repeat(64); });
  const staleResult = main([stale.htmlRel], stale.root);
  assert.equal(staleResult.code, 1);
  assert.ok(staleResult.output.results[0].errors.some((e) => e.field === 'manifest.desktop.screenshot_sha256'));
  // 未绑定：不记录内容哈希也不能通过。
  const unbound = makeFixture();
  withManifest(unbound, (m) => { delete m.desktop.screenshot_sha256; });
  const unboundResult = main([unbound.htmlRel], unbound.root);
  assert.equal(unboundResult.code, 1);
  assert.ok(unboundResult.output.results[0].errors.some((e) => e.field === 'manifest.desktop.screenshot_sha256'));
});

test('light route card with valid user acceptance publishes without deadlock', () => {
  /**
   * Given：light 卡片走完「首审→修复一次→复审仍失败→用户接受」完整链，且 light 结构证据齐全。
   * When：release 模式运行门禁。
   * Then：接受链与 light 结构证据都有效 → 放行；0/0 硬约束只属于通过路径，不得与用户接受死锁。
   * 防回归：light 结构约束本身不放松——panel 缺 label 或 geometry 溢出仍拒绝。
   */
  const f = makeFixture({ status: 'VISUAL_DEFECTS_USER_ACCEPTED' });
  const manifest = lightEvidenceFixture(f, { critical: 1 });
  const dir = path.join(f.root, '.visual-evidence/sample');
  const { stableDefectId } = require('../lib/visual-exception-policy');
  const defect = (severity, description, impact) => ({ id: stableDefectId(severity, description), severity, description, impact });
  const grid = defect('critical', 'mobile grid stays two-column', 'text clipped at 390px');
  const initialPng = makePng(80, 60);
  const finalPng = makePng(120, 80);
  fs.writeFileSync(path.join(dir, 'initial.png'), initialPng);
  fs.writeFileSync(path.join(dir, 'final.png'), finalPng);
  manifest.initial_review = { critical: 1, major: 0, screenshot_path: 'initial.png', html_sha256: 'a'.repeat(64), screenshot_sha256: sha256Buf(initialPng) };
  manifest.repair_rounds = [{
    round: 1, change_made: true, change_description: 'collapse mobile grid',
    before_hash: 'a'.repeat(64), after_hash: f.currentHash,
    desktop: { critical: 1, major: 0, screenshot_path: 'r1-desktop.png' },
    mobile: { critical: 1, major: 0, screenshot_path: 'r1-mobile.png' },
    review: { critical: 1, major: 0, screenshot_path: 'final.png', screenshot_sha256: sha256Buf(finalPng), disposition: 'still-failing' },
  }];
  manifest.final_review = { critical: 1, major: 0, screenshot_path: 'final.png', html_sha256: f.currentHash, screenshot_sha256: sha256Buf(finalPng), defects: [grid] };
  manifest.accepted_defects = [grid];
  manifest.user_acceptance = { accepted: true, accepted_by: 'user', source: '2026-11-15 chat confirmation of listed defects' };
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  assert.equal(main([f.htmlRel], f.root).code, 0);
  // light 结构约束保留：panel 缺 label 仍拒绝。
  const broken = JSON.parse(fs.readFileSync(f.manifestPath));
  delete broken.contact_sheets.desktop.panels[1].label;
  fs.writeFileSync(f.manifestPath, JSON.stringify(broken));
  assert.equal(main([f.htmlRel], f.root).code, 1);
});

// --- 已确认规则：历史例外不能放行新发布；历史读取与真实放行分离；用户接受具体缺陷可发布 ---

function budgetManifestFixture() {
  const f = makeFixture({ status: 'VISUAL_EXCEPTION_AFTER_BUDGET' });
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  delete manifest.visual_failure_attempts;
  manifest.checks = ['desktop', 'mobile'].map((viewport) => ({
    id: viewport, viewport, html_sha256: f.currentHash, status: 'tool_exhausted', remaining_defects: [],
    attempts: [1, 2, 3].map((n) => ({ attempt: n, type: 'infrastructure_failure', error_category: '503', error: 'busy', strategy: 'region-' + n, evidence_gap: true })),
  }));
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  return f;
}

function userAcceptanceFixture() {
  const f = makeFixture({ status: 'VISUAL_DEFECTS_USER_ACCEPTED' });
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  const { stableDefectId } = require('../lib/visual-exception-policy');
  const defect = (severity, description, impact) => ({ id: stableDefectId(severity, description), severity, description, impact });
  const grid = defect('critical', 'mobile grid stays two-column', 'text clipped at 390px');
  const evidenceDir = path.join(f.root, '.visual-evidence/sample');
  const initialPng = makePng(80, 60);
  const finalPng = makePng();
  fs.writeFileSync(path.join(evidenceDir, 'initial.png'), initialPng);
  fs.writeFileSync(path.join(evidenceDir, 'final.png'), finalPng);
  manifest.initial_review = { critical: 1, major: 0, screenshot_path: 'initial.png', html_sha256: 'a'.repeat(64), screenshot_sha256: sha256Buf(initialPng) };
  manifest.repair_rounds = [{
    round: 1, change_made: true, change_description: 'collapse mobile grid',
    before_hash: 'a'.repeat(64), after_hash: f.currentHash,
    desktop: { critical: 1, major: 0, screenshot_path: 'r1-desktop.png' },
    mobile: { critical: 1, major: 0, screenshot_path: 'r1-mobile.png' },
    review: { critical: 1, major: 0, screenshot_path: 'final.png', screenshot_sha256: sha256Buf(finalPng), disposition: 'still-failing' },
  }];
  manifest.final_review = { critical: 1, major: 0, screenshot_path: 'final.png', html_sha256: f.currentHash, screenshot_sha256: sha256Buf(finalPng), defects: [grid] };
  manifest.accepted_defects = [grid];
  manifest.user_acceptance = { accepted: true, accepted_by: 'user', source: '2026-11-15 chat confirmation of listed defects' };
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  return { ...f, evidenceDir, finalPng, initialPng };
}

test('legacy tool/repair budget exception cannot authorize a new publish (release mode)', () => {
  const f = budgetManifestFixture();
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 1);
  assert.ok(result.output.results[0].errors.some((e) => /historical/.test(e.message)));
  const g = exceptionFixture(2);
  assert.equal(main([g.htmlRel], g.root).code, 1);
});

test('read-historical validates legacy records without authorizing release', () => {
  const f = budgetManifestFixture();
  const result = main(['--read-historical', f.htmlRel], f.root);
  assert.equal(result.code, 0);
  assert.equal(result.output.mode, 'historical');
  assert.equal(result.output.release_authorized, false);
  const invalid = budgetManifestFixture();
  const manifest = JSON.parse(fs.readFileSync(invalid.manifestPath));
  manifest.checks[1].attempts.pop();
  fs.writeFileSync(invalid.manifestPath, JSON.stringify(manifest));
  assert.equal(main(['--read-historical', invalid.htmlRel], invalid.root).code, 1);
  const legacyRepairs = exceptionFixture(2);
  const historical = main(['--read-historical', legacyRepairs.htmlRel], legacyRepairs.root);
  assert.equal(historical.code, 0);
  assert.equal(historical.output.release_authorized, false);
});

test('user-accepted specific defects publish without being a visual pass', () => {
  const f = userAcceptanceFixture();
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 0);
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  assert.notEqual(manifest.review_status, 'VISUAL_PASSED');
  const fresh = userAcceptanceFixture();
  const m = JSON.parse(fs.readFileSync(fresh.manifestPath));
  m.final_review = { critical: 0, major: 0, screenshot_path: 'final.png' };
  fs.writeFileSync(fresh.manifestPath, JSON.stringify(m));
  assert.equal(main([fresh.htmlRel], fresh.root).code, 1);
});

test('accepted defects must bind item-by-item to the re-review defect records', () => {
  /**
   * Given：复审报告两条真实缺陷，但接受清单只接受其中一条，或换成了复审未报的缺陷。
   * When：release 模式运行视觉机械门禁。
   * Then：逐条绑定失败即拒绝发布；接受集合与复审集合完全一致时才放行。
   * 防回归：只数数量不比缺陷内容无法证明用户接受的就是复审报出的缺陷。
   */
  const { stableDefectId } = require('../lib/visual-exception-policy');
  const defect = (severity, description, impact) => ({ id: stableDefectId(severity, description), severity, description, impact });
  const grid = defect('critical', 'mobile grid stays two-column', 'text clipped at 390px');
  const overlap = defect('major', 'hero title overlap', 'title hidden');
  // 双缺陷复审记录保持哈希链与截图绑定完整，只改变待验证的绑定面。
  // final_review 是唯一权威复审记录：修复轮复审引用同一截图与同一结论。
  const twoDefectFinalReview = (f, defects) => {
    const review = { critical: 1, major: defects.length - 1, screenshot_path: 'final.png', screenshot_sha256: sha256Buf(f.finalPng), disposition: 'still-failing' };
    const m = JSON.parse(fs.readFileSync(f.manifestPath));
    m.repair_rounds[0].review = review;
    fs.writeFileSync(f.manifestPath, JSON.stringify(m));
    return { ...review, html_sha256: f.currentHash, defects };
  };

  // 缺一条：复审报两条，只接受一条。
  const partial = userAcceptanceFixture();
  const pm = JSON.parse(fs.readFileSync(partial.manifestPath));
  pm.final_review = twoDefectFinalReview(partial, [grid, overlap]);
  pm.accepted_defects = [grid];
  fs.writeFileSync(partial.manifestPath, JSON.stringify(pm));
  const partialResult = main([partial.htmlRel], partial.root);
  assert.equal(partialResult.code, 1);
  assert.ok(partialResult.output.results[0].errors.some((e) => /not accepted/.test(e.message)));

  // 顶替一条：接受清单条数一致，但内容不是复审报出的缺陷。
  const swapped = userAcceptanceFixture();
  const sm = JSON.parse(fs.readFileSync(swapped.manifestPath));
  sm.final_review = twoDefectFinalReview(swapped, [grid, overlap]);
  sm.accepted_defects = [grid, defect('major', 'minor spacing nitpick', 'barely visible')];
  fs.writeFileSync(swapped.manifestPath, JSON.stringify(sm));
  const swappedResult = main([swapped.htmlRel], swapped.root);
  assert.equal(swappedResult.code, 1);
  assert.ok(swappedResult.output.results[0].errors.some((e) => e.field === 'manifest.accepted_defects[1].id'));

  // 改写一条已接受缺陷的严重级别：ID 与内容不再一致，拒绝。
  const relabeled = userAcceptanceFixture();
  const rm = JSON.parse(fs.readFileSync(relabeled.manifestPath));
  rm.accepted_defects = [{ ...grid, severity: 'major' }];
  fs.writeFileSync(relabeled.manifestPath, JSON.stringify(rm));
  const relabeledResult = main([relabeled.htmlRel], relabeled.root);
  assert.equal(relabeledResult.code, 1);
  assert.ok(relabeledResult.output.results[0].errors.some((e) => e.field === 'manifest.accepted_defects[0].severity'));

  // 逐条一致时才放行。
  const exact = userAcceptanceFixture();
  const exactFinalReview = twoDefectFinalReview(exact, [grid, overlap]);
  const em = JSON.parse(fs.readFileSync(exact.manifestPath));
  em.final_review = exactFinalReview;
  em.accepted_defects = [grid, overlap];
  fs.writeFileSync(exact.manifestPath, JSON.stringify(em));
  assert.equal(main([exact.htmlRel], exact.root).code, 0);
});

test('re-review without per-defect records cannot bypass item binding', () => {
  // Given：复审只有聚合计数，没有逐条缺陷记录。
  // When：release 模式运行视觉机械门禁。
  // Then：拒绝；缺失 defects 记录不能绕过逐条绑定。
  const f = userAcceptanceFixture();
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  delete manifest.final_review.defects;
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 1);
  assert.ok(result.output.results[0].errors.some((e) => e.field === 'manifest.final_review.defects'));
});

test('infrastructure-only failures cannot be released via user acceptance', () => {
  const f = userAcceptanceFixture();
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  delete manifest.initial_review;
  delete manifest.repair_rounds;
  delete manifest.final_review;
  delete manifest.accepted_defects;
  manifest.visual_failure_attempts = [1, 2, 3].map((n) => ({ attempt: n, type: 'infrastructure_failure', error_category: '503', error: 'busy', strategy: 'region-' + n, evidence_gap: true }));
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  assert.equal(main([f.htmlRel], f.root).code, 1);
});

// --- 证据契约：截图必须真实存在、可读、PNG、无路径穿越、symlink 不逃逸、内容哈希绑定 ---

function withManifest(f, mutate) {
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  mutate(manifest);
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  return manifest;
}

test('missing or non-PNG screenshot files are rejected as review evidence', () => {
  // 缺失：引用的截图文件不存在。
  const missing = userAcceptanceFixture();
  fs.unlinkSync(path.join(missing.evidenceDir, 'final.png'));
  const missingResult = main([missing.htmlRel], missing.root);
  assert.equal(missingResult.code, 1);
  assert.ok(missingResult.output.results[0].errors.some((e) => /screenshot_path/.test(e.field) && /exist/.test(e.message)));

  // 不可读：文件存在但不是真实 PNG 图像。
  const fake = userAcceptanceFixture();
  fs.writeFileSync(path.join(fake.evidenceDir, 'final.png'), 'pretend this is a screenshot');
  const fakeResult = main([fake.htmlRel], fake.root);
  assert.equal(fakeResult.code, 1);
  assert.ok(fakeResult.output.results[0].errors.some((e) => /PNG/.test(e.message)));

  // 空文件同样拒绝。
  const empty = userAcceptanceFixture();
  fs.writeFileSync(path.join(empty.evidenceDir, 'initial.png'), '');
  assert.equal(main([empty.htmlRel], empty.root).code, 1);
});

test('screenshot path traversal and absolute paths are rejected', () => {
  // 路径穿越：../ 逃出证据目录。
  const escape = userAcceptanceFixture();
  fs.writeFileSync(path.join(escape.root, 'outside.png'), escape.finalPng);
  withManifest(escape, (m) => { m.final_review.screenshot_path = '../outside.png'; });
  const escapeResult = main([escape.htmlRel], escape.root);
  assert.equal(escapeResult.code, 1);
  assert.ok(escapeResult.output.results[0].errors.some((e) => /relative path inside the evidence directory/.test(e.message)));

  // 绝对路径同样拒绝。
  const absolute = userAcceptanceFixture();
  withManifest(absolute, (m) => { m.final_review.screenshot_path = path.join(absolute.evidenceDir, 'final.png'); });
  assert.equal(main([absolute.htmlRel], absolute.root).code, 1);
});

test('symlinked screenshots must resolve inside the evidence directory', () => {
  // symlink 逃逸：证据目录内的符号链接指向目录外的真实文件。
  const escape = userAcceptanceFixture();
  const outside = path.join(escape.root, 'real-final.png');
  fs.writeFileSync(outside, escape.finalPng);
  fs.unlinkSync(path.join(escape.evidenceDir, 'final.png'));
  fs.symlinkSync(outside, path.join(escape.evidenceDir, 'final.png'));
  const escapeResult = main([escape.htmlRel], escape.root);
  assert.equal(escapeResult.code, 1);
  assert.ok(escapeResult.output.results[0].errors.some((e) => /symlink/.test(e.message)));

  // 指向证据目录内部文件的符号链接是允许的（真实、可读、被哈希绑定）。
  const inside = userAcceptanceFixture();
  fs.unlinkSync(path.join(inside.evidenceDir, 'final.png'));
  fs.symlinkSync(path.join(inside.evidenceDir, 'initial.png'), path.join(inside.evidenceDir, 'final.png'));
  withManifest(inside, (m) => {
    const bound = sha256Buf(inside.initialPng);
    m.final_review.screenshot_sha256 = bound;
    m.repair_rounds[0].review.screenshot_sha256 = bound;
  });
  assert.equal(main([inside.htmlRel], inside.root).code, 0);
});

test('recorded screenshot_sha256 must match the actual screenshot file content', () => {
  const f = userAcceptanceFixture();
  withManifest(f, (m) => { m.final_review.screenshot_sha256 = 'f'.repeat(64); });
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 1);
  assert.ok(result.output.results[0].errors.some((e) => e.field === 'manifest.final_review.screenshot_sha256'));
});

test('dual re-review records that contradict final_review are rejected', () => {
  const f = userAcceptanceFixture();
  withManifest(f, (m) => { m.repair_rounds[0].review.critical = 2; });
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 1);
  assert.ok(result.output.results[0].errors.some((e) => e.field === 'manifest.final_review' && /conflict/.test(e.message)));
  const g = userAcceptanceFixture();
  withManifest(g, (m) => { m.repair_rounds[0].review.screenshot_path = 'r1-other.png'; });
  assert.equal(main([g.htmlRel], g.root).code, 1);
});

test('simulated confirmation sources are rejected by the real gate', () => {
  const f = userAcceptanceFixture();
  withManifest(f, (m) => { m.user_acceptance.source = 'simulated acceptance generated by the test harness'; });
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 1);
  assert.ok(result.output.results[0].errors.some((e) => e.field === 'manifest.user_acceptance.source'));
});

test('historical mode never authorizes and states so in help and output', () => {
  // --help 明确：历史模式 exit 0 仅为读取校验成功，不是发布授权。
  const help = main(['--help'], process.cwd());
  assert.equal(help.code, 2);
  assert.match(help.output.errors[0].message, /never authorizes/);
  assert.match(help.output.errors[0].message, /--read-historical/);

  const f = budgetManifestFixture();
  const historical = main(['--read-historical', f.htmlRel], f.root);
  assert.equal(historical.code, 0);
  assert.equal(historical.output.mode, 'historical');
  assert.equal(historical.output.release_authorized, false);
  assert.match(historical.output.notice, /never authorizes/);
});

// ---- RELEASED_PENDING_REVIEW（已发布待人工审查）：预算耗尽后的有条件放行，不是视觉通过 ----

const { stableDefectId } = require('../lib/visual-exception-policy');

const infraAttempt = (name, errorCategory, extra = {}) => ({ name, type: 'infrastructure_failure', outcome: 'failed', evidence_gap: true, error_category: errorCategory, ...extra });

function pendingReviewFixture({ attempts, rounds = [], extra = {}, mutate } = {}) {
  const f = makeFixture({
    status: 'RELEASED_PENDING_REVIEW',
    attempts: attempts || [infraAttempt('capture-1', 'capture_timeout'), infraAttempt('review-1', 'vision_503')],
    rounds,
  });
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  manifest.pending_review_reason = 'visual tool exhausted after the initial check plus two evidence-backed retries';
  Object.assign(manifest, extra);
  if (mutate) mutate(manifest);
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  return f;
}

test('RELEASED_PENDING_REVIEW tool-exhausted route authorizes a labeled pending-review release', () => {
  const f = pendingReviewFixture();
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 0, JSON.stringify(result.output));
  assert.equal(result.output.release_authorized, true);
  assert.equal(result.output.release_disposition, 'RELEASED_PENDING_REVIEW');
  assert.equal(result.output.results[0].disposition, 'RELEASED_PENDING_REVIEW');
});

test('RELEASED_PENDING_REVIEW defect route requires a real repair round and listed confirmed defects', () => {
  const f = makeFixture({
    status: 'RELEASED_PENDING_REVIEW',
    attempts: [attempt('initial-review'), attempt('re-review')],
    rounds: [],
  });
  const dir = path.join(f.root, '.visual-evidence/sample');
  const png = makePng();
  fs.writeFileSync(path.join(dir, 'final.png'), png);
  const defect = { id: stableDefectId('critical', 'mobile grid stays multi-column'), severity: 'critical', description: 'mobile grid stays multi-column', impact: 'layout unusable on phones' };
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  manifest.pending_review_reason = 'confirmed critical defect unresolved after the allowed repair budget';
  manifest.repair_rounds = [round(f, 1)];
  manifest.final_review = { critical: 1, major: 0, screenshot_path: 'final.png', screenshot_sha256: sha256Buf(png), html_sha256: f.currentHash, defects: [defect] };
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 0, JSON.stringify(result.output));
  assert.equal(result.output.release_disposition, 'RELEASED_PENDING_REVIEW');
});

test('RELEASED_PENDING_REVIEW defect route with a clean final review is rejected', () => {
  // 0/0 复审是视觉通过，不是待审发布；不得用 RELEASED_PENDING_REVIEW 伪装通过路径。
  const f = pendingReviewFixture({
    attempts: [attempt('initial-review'), attempt('re-review')],
    extra: { final_review: { critical: 0, major: 0, screenshot_path: 'final.png' } },
  });
  const manifest = JSON.parse(fs.readFileSync(f.manifestPath));
  manifest.repair_rounds = [round(f, 1)];
  fs.writeFileSync(f.manifestPath, JSON.stringify(manifest));
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 1);
  assert.ok(result.output.results[0].errors.some((e) => e.field === 'manifest.review_status'));
});

test('RELEASED_PENDING_REVIEW rejects fewer than two failure attempts', () => {
  const f = pendingReviewFixture({ attempts: [infraAttempt('capture-1', 'capture_timeout')] });
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 1);
  assert.equal(result.output.release_disposition, 'BLOCKED');
});

test('RELEASED_PENDING_REVIEW rejects fabricated evidence in infrastructure attempts', () => {
  const f = pendingReviewFixture({
    mutate: (m) => { m.visual_failure_attempts[0].screenshot_path = 'fabricated.png'; },
  });
  assert.equal(main([f.htmlRel], f.root).code, 1);
});

test('RELEASED_PENDING_REVIEW requires an honest pending_review_reason and forbids visual-pass claims', () => {
  const a = pendingReviewFixture({ mutate: (m) => { delete m.pending_review_reason; } });
  assert.equal(main([a.htmlRel], a.root).code, 1);
  const b = pendingReviewFixture({ mutate: (m) => { m.pending_review_reason = '  '; } });
  assert.equal(main([b.htmlRel], b.root).code, 1);
  const c = pendingReviewFixture({ mutate: (m) => { m.visual_pass = true; } });
  const result = main([c.htmlRel], c.root);
  assert.equal(result.code, 1);
  assert.ok(result.output.results[0].errors.some((e) => e.field === 'manifest.visual_pass'));
});

test('RELEASED_PENDING_REVIEW stays bound to the current HTML hash', () => {
  const f = pendingReviewFixture();
  fs.writeFileSync(f.htmlPath, '<!doctype html><html><body>sample changed</body></html>');
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 1);
  assert.equal(result.output.release_authorized, false);
});

test('VISUAL_PASSED releases keep the RELEASED_VERIFIED disposition', () => {
  const f = makeFixture();
  const result = main([f.htmlRel], f.root);
  assert.equal(result.code, 0);
  assert.equal(result.output.release_disposition, 'RELEASED_VERIFIED');
  assert.equal(result.output.results[0].disposition, 'RELEASED_VERIFIED');
});
