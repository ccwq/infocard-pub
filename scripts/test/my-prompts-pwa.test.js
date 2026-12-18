'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const cardPath = path.join(repoRoot, 'docs', '20261115-my-prompts.html');
const manifestPath = path.join(repoRoot, 'docs', 'my-prompts.webmanifest');

const read = (p) => fs.readFileSync(p, 'utf8');
const card = read(cardPath);
const manifest = JSON.parse(read(manifestPath));

test('my-prompts PWA manifest: independent id, entry, standalone display', () => {
  assert.equal(manifest.name, '我的提示词');
  assert.equal(manifest.short_name, '我的提示词');
  assert.equal(manifest.display, 'standalone');
  // 独立 id，不能与站点 PWA（id=/infocard-pub/）相同
  assert.equal(manifest.id, '/infocard-pub/docs/my-prompts');
  assert.notEqual(manifest.id, '/infocard-pub/');
  // start_url 必须落在 scope 内
  assert.ok(manifest.start_url.startsWith(manifest.scope));
  assert.equal(manifest.start_url, '/infocard-pub/docs/20261115-my-prompts.html');
  assert.equal(manifest.scope, '/infocard-pub/docs/20261115-my-prompts.html');
  assert.ok(!'/infocard-pub/docs/20261110-sag2-sagwiki.html'.startsWith(manifest.scope));
  assert.ok(!'/infocard-pub/'.startsWith(manifest.scope));
});

test('my-prompts PWA manifest icons exist on disk and are declared', () => {
  const purposes = manifest.icons.map((i) => i.purpose);
  assert.ok(purposes.includes('any'));
  assert.ok(purposes.includes('maskable'));
  for (const icon of manifest.icons) {
    const rel = icon.src.replace('/infocard-pub/', '');
    assert.ok(fs.existsSync(path.join(repoRoot, rel)), `missing icon file: ${icon.src}`);
    if (icon.sizes.includes('x')) {
      const [w] = icon.sizes.split('x').map(Number);
      assert.ok(w >= 192, `icon ${icon.src} too small for install: ${w}`);
    }
  }
});

test('my-prompts card links its own manifest and theme assets', () => {
  assert.match(card, /<link rel="manifest" href="my-prompts\.webmanifest">/);
  assert.match(card, /<meta name="theme-color" content="#17324d">/);
  assert.match(card, /<link rel="apple-touch-icon" href="my-prompts-icon-512\.png">/);
  assert.match(card, /<meta name="apple-mobile-web-app-title" content="我的提示词">/);
});

test('my-prompts card reuses the site service worker and adds no new worker file', () => {
  assert.match(card, /navigator\.serviceWorker\.register\('\/infocard-pub\/sw\.js'/);
  // 不得走 docs/sw.js：根目录下的 sw.js 才是当前全站 SW（docs/sw.js 为过期 v2，且跨目录 scope 会被 Pages 头拒绝）
  assert.ok(!card.includes("'./sw.js'"));
  assert.ok(fs.existsSync(path.join(repoRoot, 'sw.js')), 'site sw.js must remain in place');
  // 本次任务不新增任何 per-card worker（docs/sw.js 为他人既有文件，不属于本卡）
  assert.ok(!fs.existsSync(path.join(repoRoot, 'docs', 'my-prompts-sw.js')), 'no per-card service worker file');
  // 不修改全站 SW：站点 sw.js 不出现本卡路径的预缓存条目
  const siteSw = read(path.join(repoRoot, 'sw.js'));
  assert.ok(!siteSw.includes('my-prompts'));
});

test('my-prompts card install entry handles prompt, iOS and standalone states', () => {
  assert.match(card, /id="install-btn"/);
  assert.match(card, /addEventListener\('beforeinstallprompt'/);
  assert.match(card, /addEventListener\('appinstalled'/);
  assert.match(card, /deferredInstallPrompt\.prompt\(\)/);
  assert.match(card, /id="install-ios"/);
  assert.match(card, /添加到主屏幕/);
  assert.match(card, /display-mode: standalone/);
});

test('my-prompts install entries sit in first-screen hero and last-line footer', () => {
  // 三个入口按钮：首屏 hero、中部 toolbar（原有）、最后一行 footer（不含 JS 选择器引用）
  const triggers = card.match(/<button[^>]*data-install-trigger/g) || [];
  assert.equal(triggers.length, 3, 'install trigger button count must be exactly 3');
  const heroStart = card.indexOf('<section class="hero"');
  const heroEnd = card.indexOf('</section>', heroStart);
  const footStart = card.indexOf('<footer class="foot">');
  const footEnd = card.indexOf('</footer>', footStart);
  assert.ok(heroStart > -1 && footStart > -1);
  assert.ok(card.slice(heroStart, heroEnd).includes('data-install-trigger'), 'hero must carry an install trigger');
  assert.ok(card.slice(heroStart, heroEnd).includes('添加到主屏幕'), 'hero must carry the iOS manual hint');
  assert.ok(card.slice(footStart, footEnd).includes('data-install-trigger'), 'footer must carry an install trigger');
  assert.ok(card.slice(footStart, footEnd).includes('添加到主屏幕'), 'footer must carry the iOS manual hint');
  // footer 是页面最后一个内容区块
  const lastBlock = card.lastIndexOf('</footer>');
  assert.ok(card.slice(lastBlock).indexOf('<footer') === -1);
});

test('my-prompts install buttons are hidden by default (no inert default button)', () => {
  // 首屏与页尾按钮必须带 hidden 初始属性，仅在 beforeinstallprompt / iOS 说明时出现
  assert.match(card, /<button[^>]*data-install-trigger hidden>/);
  // JS 初始化即隐藏全部触发按钮，事件驱动显示
  assert.match(card, /setInstallVisible\(false\)/);
  assert.match(card, /function setInstallVisible/);
});

test('my-prompts card keeps existing localStorage copy-count import/export intact', () => {
  assert.match(card, /id="export-btn"/);
  assert.match(card, /id="import-btn"/);
  assert.match(card, /KEY = 'infocard-my-prompts:copy-counts:v1:20261115-my-prompts'/);
  assert.match(card, /format: 'infocard-my-prompts-copy-counts'/);
  // 计数/导入导出逻辑体量未被 PWA 改动破坏
  assert.match(card, /function handleImport\(text\)/);
});

test('my-prompts card first-screen revision remains in place', () => {
  assert.match(card, /\.hero\{padding:20px min\(5vw,44px\) 14px/);
  assert.match(card, /'copy-btn small'/);
  assert.match(card, /使用指数 · 27 项按复制次数降序/);
});

test('my-prompts retro entry copies retro + writing-for-agents from both entry points', () => {
  // 基线回退：prompt-refine 与 txsum 不再作为条目收录（仅存在于维护者注记文字中）
  const data = JSON.parse(card.match(/<script id="prompt-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const data_has = (id) => data.order.includes(id) || Object.prototype.hasOwnProperty.call(data.blocks, id);
  assert.ok(!data_has('txsum'));
  assert.ok(!data_has('prompt-refine'));
  assert.ok(!card.includes('id="p-txsum"'));
  assert.ok(!card.includes('id="p-prompt-refine"'));
  // retro 条目存在且编号 27，按钮旁有依赖说明
  assert.match(card, /id="p-retro" data-id="retro"/);
  assert.match(card, /<span class="item-no">27<\/span>retro</);
  assert.match(card, /含依赖：一并复制 writing-for-agents</);
  // 两处复制入口共用 payloadFor：retro 组合 writing-for-agents 完整标签块
  assert.match(card, /function payloadFor\(id\)/);
  assert.match(card, /if \(id === 'retro' && BLOCKS\[RETRO_DEP\]\) return BLOCKS\[id\] \+ '\\n' \+ BLOCKS\[RETRO_DEP\];/);
  assert.match(card, /copyText\(payloadFor\(id\)\)/);
  assert.match(card, /aria-label="复制 retro \+ writing-for-agents 的完整标签块"/);
  assert.match(card, /'复制 retro \+ writing-for-agents 的完整标签块'/);
  // prompt-data：27 项，retro 归第三方
  assert.equal(data.order.length, 27);
  assert.equal(data.order[data.order.length - 1], 'retro');
  assert.equal(data.category.retro, '第三方');
  assert.ok(data.blocks.retro.startsWith('<agent-skill:retro>'));
  assert.ok(data.blocks.retro.endsWith('</agent-skill:retro>'));
  assert.equal(Object.keys(data.blocks).length, 27);
});

test('my-prompts baseline: all 26 non-retro entries are verbatim to the first-publication 26-item snapshot (infocard-pub 9f4ea33a)', () => {
  // 哈希锁：由 scripts/gen_hash_lock.py 对 9f4ea33a 快照生成；防止后来修订（如 4c00b78c 的 reptlite/来源链接改写）再次混入
  const SNAPSHOT_ARTICLE_SHA256 = {
  'nano-prompt': '3a1223804d475ff65c73dd401ae9c2c5654554e6e613d3974d43e6affa794957',
  'progressive-doc': '09a467d39cd29369b7c7acacb2fc31c4b61541458417308f7d4815989eec41ca',
  'wechat-headlines': '248f65a46647d3b5e423e230481a3bd676b6cc2dbd498e9149a8591519096980',
  'skill-to-prompt': '960007394246b14818bb6a475c83df9e4366939f567a87314903190399fbcfd7',
  'tutor-man': '4fc96176486abcf79fe20299cb019c567f1a6f5aa84010cf23b4676960036b8e',
  'pro-grilling': '59045fd3beacd44a53a892f95391786276092096fad41db260f0d4d440669197',
  'engineering-method-selector': '8bac63c4db5d9b35f08c16cc54917bdeadf29219881548b408649330bbcaecab',
  'agent-human-debug': '5e4d54c8e430a131fd8f0b1c20d4de5216dde2085f95726b38445083048ac258',
  'joint-debugging': '26ae1fc19ad8ffabca2fea9563296cc91f21b8697d048b0ff979fcf813ad7e1b',
  'network-debug': 'a1c0c4c7db231cc2355ba6e9aa52f95c39a5f65eec240f2b40abfc79969013c7',
  'handoff-portable': 'd868eab0a6f471181d7ceb28112c08feef17cafaf054fb6b66b7d3c2154633dc',
  'debug-instrumentation': 'b1c3b86420e284e40bbc17f15ed82c07d63ef27b70a73a5305af0e63fcefe06b',
  'ntl-script-descriptions': '806dc95a601c5421fb674138226d9cff505bcb983c983ea4557a869f4ba46027',
  'claude-proj-skill-linker': 'aecebeef626b5b83c691e40e0c8cd85b79aef52699ae40a09e4af44c228dc449',
  'deep-investigation': 'b4395665c66dadd0913630def13cdfe9ae92020f9ef8a6a82a1633734a8aa8fb',
  'dockerhub-mirror': 'd563901cc3e842a5d51640ad5a835947c3d232b35644d9332c0cf410b92375c2',
  'software-license-checker': '7e58fb9de4458fd44dc215a2eb620720f7526970eabc64813510c0039adbe39e',
  'tool-evaluator': 'bb02d4f15845a0bfd11219a57ca2783d6175d5d43e3c66d0ff35391fc596a10f',
  'reptlite': '2653b03e1a2423e4fc8d15598bc539b410e6dceba8c34762778b899e072eeae2',
  'ste': 'a49ee450ae4d98a3bff211d80665a609b6531afc608854b8802a0d91dbccc9de',
  'wayfinder': 'a0f1c5b31e1c703bcee115991c8674fac212f49893a32e492a8f399c556b162c',
  'grilling': '56a03db1629e88e6da302dd1484e7835f1fdc064eb66b85a445515174a07d63d',
  'humanizer-zh': '14de06969dfd0719222576434e65104f912c579c72889a57220a5b41dbf92b4a',
  'infocard-white-purple-style': 'd932a5fc80ed4d3fbce3bc12e13c923fddac45b331d834078ecf10f71c9c87bc',
  'infocard-bigwhite-style': '921a7e5e879352a60f4305225320f92134d5caec4fa535a19fe66b4bf9aa46a0',
  'writing-for-agents': 'c9e6dccbcca6be497f486c2f5044ed98f4f6fc6d6de48b7c346cf1f977ffcc08',
};
const SNAPSHOT_ISLAND_SHA256 = {
  'nano-prompt': '61a8723f99f1ea5b5b52edef665a533b7e787ca13d49b61064d73bd915ef2c17',
  'progressive-doc': '0a2187ed9d8636aab2c7215b334e4562faa8b9be555b092f7c7d601210372111',
  'wechat-headlines': '9dc9b1b6f3149ed67ecd2913d27ff66e3999b959a23729fb8faedc0c69526b95',
  'skill-to-prompt': '261b611cee1cfd82c7a93b89c34217807bd3d3335bfdadf6e166c653bcc3dd74',
  'tutor-man': '4da1f3c49474038fbf724beedca0b8078b787e3a7f7fac7b056fdedf61b1c712',
  'pro-grilling': 'ce95d12eb17f483b58e30be70143a59724d17b56042042424e650314be4dc72a',
  'engineering-method-selector': 'cc08f7531b07e78967bd3290516ad9b146f2579496a79ed3c3da41dd03f1da09',
  'agent-human-debug': '8b4fe5e80bbd2aec83e924baad03796909987a0f7595410f5eff9e9d92de0547',
  'joint-debugging': '14c6444957310fe5ddfcddbe81179d80826aa27af71ba35f51b257bd15815e29',
  'network-debug': 'b346f9be4bbf5b7b1ac54965e2e66b5df8a51988fdecaef896f520477346dc29',
  'handoff-portable': 'e056c56e7e007296c147e8eda120b4d0a4a02553cf780af71934fbc167bee799',
  'debug-instrumentation': '6e94fe0404737642ee83ce817a0a3845db7dbacdb87d0a2331e729af7914d022',
  'ntl-script-descriptions': 'e5343ef1c07a9ba3c8729ca3063eadc7f58dd3cf8883b3eacf68755dbf885504',
  'claude-proj-skill-linker': 'e001266257dee8d53aa0ef2ba729ad7b01d0278578f845ea2236211d2587f648',
  'deep-investigation': '26ecf223059b5041de7d178a9e0e32beba08df993726ab3fed60230ab1998c28',
  'dockerhub-mirror': 'c3f1483f349f529a6c95c03c2af6009ad14b4313e7d0d5bf98fd4ea64419eeaf',
  'software-license-checker': '28823fafa392f4d99cd19ada5709a86a34eb4d6cf13a57556f56ab7d7b1136c9',
  'tool-evaluator': 'f7590d789983e2272e0eb81740cd2df2c02bcac8f40c1f398c8df5589e51a7b7',
  'reptlite': '0ae33ae0412c428c38bfaffdbac0b78171c2c1208f37f56d2581bd2db22c500d',
  'ste': '28dc02a3cb8301aa6307aaf79d77423edb71fa49d6ed19fa155e38ee9b0b9361',
  'wayfinder': '1b1098175c6ab9a8578ec86ca78b3f57c468b8f16beec3f2461ff4e0fa549cf8',
  'grilling': '8917691679823974556037bff33a3b4228446aa9655446159a1610da7e886e93',
  'humanizer-zh': '0ba0677168ce19a8d85cdeb25faeb4db2e6106c84b52dd974c143b2a6fc5788a',
  'infocard-white-purple-style': 'e41a78f3b529e3191eca19be4437eb2b53f036892d519721f9c7173de8d55fbf',
  'infocard-bigwhite-style': '5fbfc45f7cfd3380da6e3c231b0532138772ccea1edb8d1721845a884423c179',
  'writing-for-agents': '678cca390126995537a703a885e556ead57400b0e9c87a40b555b652b3359cc5',
};
const SNAPSHOT_ORDER = ["nano-prompt", "progressive-doc", "wechat-headlines", "skill-to-prompt", "tutor-man", "pro-grilling", "engineering-method-selector", "agent-human-debug", "joint-debugging", "network-debug", "handoff-portable", "debug-instrumentation", "ntl-script-descriptions", "claude-proj-skill-linker", "deep-investigation", "dockerhub-mirror", "software-license-checker", "tool-evaluator", "reptlite", "ste", "wayfinder", "grilling", "humanizer-zh", "infocard-white-purple-style", "infocard-bigwhite-style", "writing-for-agents"]

  const articleRe = /<article class="prompt-item" id="p-([\w-]+)" data-id="[\w-]+">[\s\S]*?<\/article>/g;
  const crypto = require('node:crypto');
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
  const seen = {};
  for (const m of card.matchAll(articleRe)) {
    const art = m[0];
    const id = art.match(/data-id="([\w-]+)"/)[1];
    seen[id] = art;
  }
  const baselineIds = SNAPSHOT_ORDER;
  for (const id of baselineIds) {
    assert.ok(seen[id], `missing baseline article: ${id}`);
    assert.equal(sha(seen[id]), SNAPSHOT_ARTICLE_SHA256[id], `article ${id} drifted from 9f4ea33a snapshot`);
  }
  const data = JSON.parse(card.match(/<script id="prompt-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  for (const id of baselineIds) {
    assert.equal(sha(data.blocks[id]), SNAPSHOT_ISLAND_SHA256[id], `prompt-data block ${id} drifted from snapshot`);
    assert.equal(data.order.filter((x) => x === id).length, 1);
  }
  assert.equal(data.order.length, 27);
  assert.deepEqual(data.order, [...baselineIds, 'retro']);
  // 基线不含 4c00b78c 的来源链接改写
  assert.ok(!card.includes('blob/4c00b78c'));
});
