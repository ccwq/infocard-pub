'use strict';
// 已确认规则：旧 VISUAL_EXCEPTION_AFTER_BUDGET 不能绕过新发布；历史读取与真实放行清晰分离。
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib'),os=require('node:os');
const {main}=require('../verify-visual-gate');
const sha256Buf=(buf)=>crypto.createHash('sha256').update(buf).digest('hex');

// 构造真实 PNG（8-bit RGB），保证集成测试里的截图证据是真实可读图像文件。
function crc32(buf){if(!crc32.table){crc32.table=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);crc32.table[n]=c>>>0;}}let c=0xffffffff;for(const b of buf)c=crc32.table[(c^b)&0xff]^(c>>>8);return(c^0xffffffff)>>>0;}
function pngChunk(type,data){const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const body=Buffer.concat([Buffer.from(type,'latin1'),data]);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(body));return Buffer.concat([len,body,crc]);}
function makePng(width=96,height=64){const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2;const row=Buffer.alloc(1+width*3);const raw=Buffer.concat(Array.from({length:height},()=>row));return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),pngChunk('IHDR',ihdr),pngChunk('IDAT',zlib.deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))]);}

const budgetChecks=(hash)=>['desktop','mobile'].map(viewport=>({id:viewport,viewport,html_sha256:hash,status:'tool_exhausted',remaining_defects:[],attempts:[1,2,3].map(attempt=>({attempt,type:'infrastructure_failure',error_category:'503',error:'fixture unavailable',strategy:'test-'+attempt,evidence_gap:true}))}));
test('publisher gate: legacy budget exception blocked for new publish; historical read allowed but never authorizes; theme gate stays independent',()=>{
 const root=fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(),'visual-budget-e2e-'));
 try {
  fs.mkdirSync(path.join(root,'docs'));fs.writeFileSync(path.join(root,'docs/test.html'),'<html><body>test</body></html>');
  const hash=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'docs/test.html'))).digest('hex');
  const dir=path.join(root,'.visual-evidence/test');fs.mkdirSync(dir,{recursive:true});
  const m={target:'docs/test.html',html_sha256:hash,review_status:'VISUAL_EXCEPTION_AFTER_BUDGET',theme_match:true,checks:budgetChecks(hash)};
  const save=()=>fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(m));
  save();
  // 新发布（默认 release 模式）：旧工具耗尽例外一律阻断
  assert.equal(main(['docs/test.html'],root).code,1);
  // 历史读取模式：完整预算校验通过，但明确不授权发布
  const historical=main(['--read-historical','docs/test.html'],root);
  assert.equal(historical.code,0);
  assert.equal(historical.output.mode,'historical');
  assert.equal(historical.output.release_authorized,false);
  // 预算不足（初始+两次重试未耗尽）：历史读取也拒绝
  m.checks[1].attempts.pop();save();
  assert.equal(main(['--read-historical','docs/test.html'],root).code,1);
  m.checks[1].attempts.push({...m.checks[0].attempts[2]});
  // 主题契约失败独立于任何例外模式阻断
  m.theme_match=false;save();
  assert.equal(main(['--read-historical','docs/test.html'],root).code,1);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

// 构造带真实截图文件的用户接受 fixture，供 main() 与真实 CLI 测试共用。
function userAcceptanceRoot(rootPrefix){
 const root=fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(),rootPrefix));
 const {stableDefectId:id}=require('../lib/visual-exception-policy');
 const defect=(severity,description,impact)=>({id:id(severity,description),severity,description,impact});
 const grid=defect('critical','mobile grid stays two-column','text clipped at 390px');
 const overlap=defect('major','hero title overlap','title hidden');
 fs.mkdirSync(path.join(root,'docs'));fs.writeFileSync(path.join(root,'docs/test.html'),'<html><body>test</body></html>');
 const hash=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'docs/test.html'))).digest('hex');
 const dir=path.join(root,'.visual-evidence/test');fs.mkdirSync(dir,{recursive:true});
 const initialPng=makePng(80,60);const finalPng=makePng();
 fs.writeFileSync(path.join(dir,'initial.png'),initialPng);
 fs.writeFileSync(path.join(dir,'final.png'),finalPng);
 const m={target:'docs/test.html',html_sha256:hash,review_status:'VISUAL_DEFECTS_USER_ACCEPTED',theme_match:true,
  initial_review:{critical:1,major:1,screenshot_path:'initial.png',html_sha256:'a'.repeat(64),screenshot_sha256:sha256Buf(initialPng)},
  repair_rounds:[{round:1,change_made:true,change_description:'collapse mobile grid',before_hash:'a'.repeat(64),after_hash:hash,review:{critical:1,major:1,screenshot_path:'final.png',screenshot_sha256:sha256Buf(finalPng)}}],
  final_review:{critical:1,major:1,screenshot_path:'final.png',html_sha256:hash,screenshot_sha256:sha256Buf(finalPng),defects:[grid,overlap]},
  accepted_defects:[grid,overlap],
  user_acceptance:{accepted:true,accepted_by:'user',source:'2026-11-15 chat confirmation of listed defects'}};
 const save=()=>fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(m));
 save();
 return {root,m,save,dir,finalPng,initialPng,grid,overlap};
}

test('publisher gate: user acceptance binds item-by-item to re-review defect records with stable ids',()=>{
 const fx=userAcceptanceRoot('visual-accept-e2e-');
 const {stableDefectId}=require('../lib/visual-exception-policy');
 try {
  const {root,m,save,grid,overlap}=fx;
  // 接受集合与复审集合逐条一致：放行（非视觉 PASS 的真实授权路径）。
  assert.equal(main(['docs/test.html'],root).code,0);
  // 复审报两条，只接受一条（数量检查挡不住的旧问题）：拒绝。
  m.accepted_defects=[grid];save();
  assert.equal(main(['docs/test.html'],root).code,1);
  // 条数一致但换成了复审未报的缺陷（旧数量检查完全放行）：拒绝。
  m.accepted_defects=[grid,{id:stableDefectId('major','minor spacing nitpick'),severity:'major',description:'minor spacing nitpick',impact:'barely visible'}];save();
  assert.equal(main(['docs/test.html'],root).code,1);
  // 复审只有聚合计数、没有逐条缺陷记录：拒绝，防缺失记录绕过。
  m.accepted_defects=[grid,overlap];delete m.final_review.defects;save();
  assert.equal(main(['docs/test.html'],root).code,1);
  // 复审缺陷描述变了但 ID 没重算（变更哈希防顶替）：拒绝。
  m.final_review.defects=[grid,{...overlap,description:'hero title overlap '}];save();
  assert.equal(main(['docs/test.html'],root).code,1);
 }finally{fs.rmSync(fx.root,{recursive:true,force:true});}
});

test('real CLI: release mode authorizes only with complete evidence; tampering flips exit code',()=>{
 const {spawnSync}=require('node:child_process');
 const cli=path.resolve(__dirname,'..','verify-visual-gate.js');
 const fx=userAcceptanceRoot('visual-cli-e2e-');
 try {
  // 正向：真实 CLI 进程、完整证据 → exit 0 且 release_authorized=true。
  const ok=spawnSync(process.execPath,[cli,'docs/test.html'],{cwd:fx.root,encoding:'utf8'});
  assert.equal(ok.status,0,ok.stderr||ok.stdout);
  const okOut=JSON.parse(ok.stdout);
  assert.equal(okOut.release_authorized,true);
  assert.equal(okOut.mode,'release');

  // 反向：换掉一条已接受缺陷 → exit 1 且不授权。
  fx.m.accepted_defects=[fx.grid];fx.save();
  const bad=spawnSync(process.execPath,[cli,'docs/test.html'],{cwd:fx.root,encoding:'utf8'});
  assert.equal(bad.status,1);
  assert.equal(JSON.parse(bad.stdout).release_authorized,false);

  // --help：明确历史模式 exit 0 仅为读取校验成功，不是发布授权。
  const help=spawnSync(process.execPath,[cli,'--help'],{cwd:fx.root,encoding:'utf8'});
  assert.equal(help.status,2);
  assert.match(help.stdout,/never authorizes/);
 }finally{fs.rmSync(fx.root,{recursive:true,force:true});}
});

test('real CLI: historical mode validates legacy records without authorizing release',()=>{
 const {spawnSync}=require('node:child_process');
 const cli=path.resolve(__dirname,'..','verify-visual-gate.js');
 const root=fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(),'visual-cli-hist-'));
 try {
  fs.mkdirSync(path.join(root,'docs'));fs.writeFileSync(path.join(root,'docs/test.html'),'<html><body>test</body></html>');
  const hash=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'docs/test.html'))).digest('hex');
  const dir=path.join(root,'.visual-evidence/test');fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({target:'docs/test.html',html_sha256:hash,review_status:'VISUAL_EXCEPTION_AFTER_BUDGET',theme_match:true,checks:budgetChecks(hash)}));
  const historical=spawnSync(process.execPath,[cli,'--read-historical','docs/test.html'],{cwd:root,encoding:'utf8'});
  assert.equal(historical.status,0,historical.stderr||historical.stdout);
  const parsed=JSON.parse(historical.stdout);
  assert.equal(parsed.mode,'historical');
  assert.equal(parsed.release_authorized,false);
  assert.match(parsed.notice,/never authorizes/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
