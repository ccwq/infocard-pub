'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateVisualBudgetException:v,validateVisualUserAcceptance:u,stableDefectId:id}=require('../lib/visual-exception-policy');
const h='d'.repeat(64);
const pass=()=>({id:'desktop',viewport:'desktop',html_sha256:h,status:'passed',review:{critical:0,major:0,screenshot_path:'desktop.png'}});
const tool=()=>({id:'mobile',viewport:'mobile',html_sha256:h,status:'tool_exhausted',remaining_defects:[],attempts:[1,2,3].map(attempt=>({attempt,type:'infrastructure_failure',error_category:'503',error:'busy',strategy:'region-'+attempt,evidence_gap:true}))});
test('three actual tool errors allow budget exception',()=>assert.deepEqual(v({checks:[pass(),tool()]},h),[]));
test('two errors do not exhaust initial plus two retries',()=>{let t=tool();t.attempts.pop();assert(v({checks:[pass(),t]},h).length)});
test('stale current hash blocked',()=>assert(v({checks:[pass(),tool()]},'e'.repeat(64)).length));
test('fabricated review on tool failure blocked',()=>{let t=tool();t.attempts[0].review={};assert(v({checks:[pass(),t]},h).length)});
test('three real chained repair failures accepted',()=>{let t={id:'mobile',viewport:'mobile',html_sha256:h,status:'repairs_exhausted',initial_review:{critical:0,major:1,screenshot_path:'initial.png'},remaining_defects:[{description:'clipped',impact:'unreadable'}],repairs:[1,2,3].map((round,i)=>({round,change_made:true,change_description:'layout repair',before_hash:'abc'[i].repeat(64),after_hash:i===2?h:'abc'[i+1].repeat(64),review:{critical:0,major:1,screenshot_path:'round-'+round+'.png'}}))};assert.deepEqual(v({checks:[pass(),t]},h),[]);t.repairs[1].change_made=false;assert(v({checks:[pass(),t]},h).length)});

// --- VISUAL_DEFECTS_USER_ACCEPTED: 复审失败后用户明确接受具体缺陷 ---
// 稳定缺陷 ID：VU-<sha256(severity+'\n'+description) 前12位>，由缺陷内容决定，与顺序无关。
const defect=(severity,description,impact)=>({id:id(severity,description),severity,description,impact});
const gridDefect=()=>defect('critical','mobile grid stays two-column','text clipped at 390px');
const reReview=(defects,critical,major)=>({critical,major,screenshot_path:'final.png',defects});
const acceptance=()=>{
  const before='a'.repeat(64);
  return {
  html_sha256:h,
  initial_review:{critical:1,major:0,screenshot_path:'initial.png',html_sha256:before,screenshot_sha256:'b'.repeat(64)},
  repair_rounds:[{round:1,change_made:true,change_description:'collapse mobile grid',before_hash:before,after_hash:h,review:{critical:1,major:0,screenshot_path:'final.png',screenshot_sha256:'c'.repeat(64)}}],
  final_review:{...reReview([gridDefect()],1,0),html_sha256:h,screenshot_sha256:'c'.repeat(64)},
  accepted_defects:[gridDefect()],
  user_acceptance:{accepted:true,accepted_by:'user',source:'2026-11-15 chat: user accepted the listed defects'},
};};
test('stable defect id is deterministic, content-bound and order-independent',()=>{
  assert.equal(id('critical','clip'),id('critical','clip'));
  assert.notEqual(id('critical','clip'),id('major','clip'));
  assert.notEqual(id('critical','clip'),id('critical','clip '));
  assert.match(id('critical','clip'),/^VU-[0-9a-f]{12}$/);
});
test('user acceptance requires first defect review, one real repair, failing re-review, bound defects, traceable confirmation',()=>assert.deepEqual(u(acceptance(),h),[]));
test('tool failure can never be released by user acceptance',()=>{
  const m=acceptance();
  delete m.initial_review;delete m.repair_rounds;delete m.final_review;delete m.accepted_defects;
  m.visual_failure_attempts=[1,2,3].map(attempt=>({attempt,type:'infrastructure_failure',error_category:'503',error:'busy',strategy:'region-'+attempt,evidence_gap:true}));
  assert(u(m,h).some(e=>/user_acceptance|infrastructure/.test(e.field+e.message)));
});
test('clean re-review is a visual pass, not an acceptance',()=>{const m=acceptance();m.final_review={critical:0,major:0,screenshot_path:'final.png'};assert(u(m,h).some(e=>e.field==='manifest.final_review'))});
test('more than one repair round violates repair-once',()=>{const m=acceptance();m.repair_rounds.push({...m.repair_rounds[0],round:2});assert(u(m,h).some(e=>e.field==='manifest.repair_rounds'))});
test('acceptance must bind to current HTML hash',()=>{const m=acceptance();assert(u(m,'e'.repeat(64)).some(e=>e.field==='manifest.html_sha256'));m.repair_rounds[0].after_hash='f'.repeat(64);assert(u(m,h).some(e=>e.field==='manifest.repair_rounds[0].after_hash'))});
test('acceptance without traceable source is rejected',()=>{const m=acceptance();delete m.user_acceptance.source;assert(u(m,h).some(e=>e.field==='manifest.user_acceptance'));m.user_acceptance.accepted=false;assert(u(m,h).some(e=>e.field==='manifest.user_acceptance'))});
test('no defects in first review cannot justify acceptance',()=>{const m=acceptance();m.initial_review={critical:0,major:0,screenshot_path:'initial.png'};assert(u(m,h).some(e=>e.field==='manifest.initial_review'))});
test('repair re-review counts must not be negative',()=>{const m=acceptance();m.repair_rounds[0].review={critical:-1,major:0,screenshot_path:'r.png'};assert(u(m,h).some(e=>e.field==='manifest.repair_rounds[0].review'))});

// --- 复审必须逐条列出缺陷记录，accepted_defects 必须与复审集合逐条绑定 ---
test('re-review must list a defect record per critical/major defect; omission cannot bypass binding',()=>{
  // 缺失 defects 记录不能绕过逐条绑定。
  const m=acceptance();delete m.final_review.defects;
  assert(u(m,h).some(e=>e.field==='manifest.final_review.defects'));
  const n=acceptance();n.final_review.defects=[];
  assert(u(n,h).some(e=>e.field==='manifest.final_review.defects'));
});
test('listed defect records must match the reported critical/major counts',()=>{
  const m=acceptance();m.final_review.critical=2;
  assert(u(m,h).some(e=>e.field==='manifest.final_review.defects'));
  const n=acceptance();n.final_review=reReview([gridDefect(),defect('critical','hero overlap','title hidden')],1,1);
  assert(u(n,h).some(e=>e.field==='manifest.final_review.defects'));
  const ok=acceptance();ok.final_review={...reReview([gridDefect(),defect('major','button misaligned','tap target shifted')],1,1),html_sha256:h,screenshot_sha256:'c'.repeat(64)};ok.repair_rounds[0].review={critical:1,major:1,screenshot_path:'final.png',screenshot_sha256:'c'.repeat(64)};ok.accepted_defects=[gridDefect(),defect('major','button misaligned','tap target shifted')];
  assert.deepEqual(u(ok,h),[]);
});
test('each re-review defect needs severity, description, impact and a valid stable id',()=>{
  const m=acceptance();
  m.final_review.defects=[{severity:'critical',description:'mobile grid stays two-column',impact:'text clipped at 390px'}];
  assert(u(m,h).some(e=>e.field==='manifest.final_review.defects[0].id'));
  const n=acceptance();n.final_review.defects=[{...gridDefect(),id:id('critical','a different defect')}];
  assert(u(n,h).some(e=>e.field==='manifest.final_review.defects[0].id'));
  const s=acceptance();s.final_review.defects=[{...gridDefect(),severity:'blocker'}];
  assert(u(s,h).some(e=>e.field==='manifest.final_review.defects[0].severity'));
  const d=acceptance();d.final_review.defects=[{...gridDefect(),impact:'  '}];
  assert(u(d,h).some(e=>e.field==='manifest.final_review.defects[0].impact'));
});
test('duplicate defect ids in the re-review are rejected',()=>{
  const m=acceptance();
  m.final_review=reReview([gridDefect(),gridDefect()],2,0);
  assert(u(m,h).some(e=>e.field==='manifest.final_review.defects[1].id'));
});
test('accepted set must cover every re-review defect id with no gaps',()=>{
  const extra=defect('major','button misaligned','tap target shifted');
  const m=acceptance();
  m.final_review=reReview([gridDefect(),extra],1,1);
  assert(u(m,h).some(e=>e.field==='manifest.accepted_defects'));
});
test('accepted set must not invent defects absent from the re-review',()=>{
  const m=acceptance();
  m.accepted_defects=[gridDefect(),defect('major','button misaligned','tap target shifted')];
  assert(u(m,h).some(e=>e.field==='manifest.accepted_defects[1].id'));
});
test('each accepted entry must restate the re-review defect exactly',()=>{
  const m=acceptance();
  m.accepted_defects=[{...gridDefect(),description:'a much milder issue'}];
  assert(u(m,h).some(e=>e.field==='manifest.accepted_defects[0].description'));
  const n=acceptance();n.accepted_defects=[{...gridDefect(),severity:'major'}];
  assert(u(n,h).some(e=>e.field==='manifest.accepted_defects[0].severity'));
  const d=acceptance();d.accepted_defects=[{...gridDefect(),impact:'barely noticeable'}];
  assert(u(d,h).some(e=>e.field==='manifest.accepted_defects[0].impact'));
});
test('accepted entries need severity and a non-duplicated stable id',()=>{
  const m=acceptance();
  m.accepted_defects=[{id:gridDefect().id,description:'mobile grid stays two-column',impact:'text clipped at 390px'}];
  assert(u(m,h).some(e=>e.field==='manifest.accepted_defects[0].severity'));
  const n=acceptance();
  n.final_review=reReview([gridDefect(),defect('major','hero overlap','title hidden')],1,1);
  n.accepted_defects=[gridDefect(),{...gridDefect(),severity:'major',description:'hero overlap',impact:'title hidden'}];
  assert(u(n,h).some(e=>e.field==='manifest.accepted_defects[1].id'));
});
test('accepted entries must be specific with impacts',()=>{const m=acceptance();m.accepted_defects=[];assert(u(m,h).some(e=>e.field==='manifest.accepted_defects'));m.accepted_defects=[{description:'x'}];assert(u(m,h).some(e=>e.field==='manifest.accepted_defects'))});

// --- 证据契约哈希链：initial_review.html_sha256 = repair_rounds[0].before_hash；
// final_review.html_sha256 = 当前 HTML SHA-256；双复审记录不得矛盾 ---
test('hash chain: initial review must bind the repair-round before-hash',()=>{
  const m=acceptance();m.initial_review.html_sha256='e'.repeat(64);
  assert(u(m,h).some(e=>e.field==='manifest.initial_review.html_sha256'));
  const n=acceptance();delete n.initial_review.html_sha256;
  assert(u(n,h).some(e=>e.field==='manifest.initial_review'));
});
test('hash chain: final_review must bind the current HTML sha256',()=>{
  const m=acceptance();m.final_review.html_sha256='e'.repeat(64);
  assert(u(m,h).some(e=>e.field==='manifest.final_review.html_sha256'));
  const n=acceptance();delete n.final_review.html_sha256;
  assert(u(n,h).some(e=>e.field==='manifest.final_review'));
});
test('dual re-review records must agree on counts and screenshot',()=>{
  // 双记录矛盾：修复轮复审与权威 final_review 结论不一致。
  const m=acceptance();m.repair_rounds[0].review={critical:2,major:0,screenshot_path:'final.png',screenshot_sha256:'c'.repeat(64)};
  assert(u(m,h).some(e=>e.field==='manifest.final_review'&&/conflict/.test(e.message)));
  // final_review 是唯一权威复审记录：截图必须与修复轮复审一致。
  const n=acceptance();n.repair_rounds[0].review={...n.repair_rounds[0].review,screenshot_path:'other.png'};
  assert(u(n,h).some(e=>e.field==='manifest.final_review.screenshot_path'));
});
test('each review must record the screenshot content hash for evidence binding',()=>{
  const m=acceptance();delete m.final_review.screenshot_sha256;
  assert(u(m,h).some(e=>e.field==='manifest.final_review'));
  const n=acceptance();n.initial_review.screenshot_sha256='nothex';
  assert(u(n,h).some(e=>e.field==='manifest.initial_review'));
});
test('simulated confirmations are rejected as real release evidence',()=>{
  const m=acceptance();m.user_acceptance.source='simulated acceptance generated by the test harness';
  assert(u(m,h).some(e=>e.field==='manifest.user_acceptance.source'));
  const n=acceptance();n.user_acceptance.source='模拟确认，仅用于演示';
  assert(u(n,h).some(e=>e.field==='manifest.user_acceptance.source'));
});
