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
  assert.match(card, /使用指数 · 29 项按复制次数降序/);
});

const sourceOrder = ["nano-prompt", "progressive-doc", "wechat-headlines", "txsum", "skill-to-prompt", "prompt-refine", "tutor-man", "pro-grilling", "engineering-method-selector", "agent-human-debug", "network-debug", "handoff-portable", "debug-by-trace-piont", "ntl-script-descriptions", "claude-proj-skill-linker", "deep-investigation", "dockerhub-mirror", "software-license-checker", "tool-evaluator", "reptlite", "auq", "ste", "wayfinder", "grilling", "humanizer-zh", "infocard-white-purple-style", "infocard-bigwhite-style", "writing-for-agents", "retro"];
const sourceHashes = {
  "nano-prompt": "61a8723f99f1ea5b5b52edef665a533b7e787ca13d49b61064d73bd915ef2c17",
  "progressive-doc": "0a2187ed9d8636aab2c7215b334e4562faa8b9be555b092f7c7d601210372111",
  "wechat-headlines": "9dc9b1b6f3149ed67ecd2913d27ff66e3999b959a23729fb8faedc0c69526b95",
  "txsum": "43203d7f1924bfe6d7ee425f4eb8b36d716d776da0dc1d68fd93ab527a751418",
  "skill-to-prompt": "261b611cee1cfd82c7a93b89c34217807bd3d3335bfdadf6e166c653bcc3dd74",
  "prompt-refine": "3f6f70d3a0b262eee8d51c0f9ab34eab650d65bd2b978fe8c02cc85349368e4e",
  "tutor-man": "4da1f3c49474038fbf724beedca0b8078b787e3a7f7fac7b056fdedf61b1c712",
  "pro-grilling": "ce95d12eb17f483b58e30be70143a59724d17b56042042424e650314be4dc72a",
  "engineering-method-selector": "cc08f7531b07e78967bd3290516ad9b146f2579496a79ed3c3da41dd03f1da09",
  "agent-human-debug": "bec7cf78593cb611ad2e8a25c79b2267d513dcd857839e8bdbca583838bc750f",
  "network-debug": "b346f9be4bbf5b7b1ac54965e2e66b5df8a51988fdecaef896f520477346dc29",
  "handoff-portable": "e056c56e7e007296c147e8eda120b4d0a4a02553cf780af71934fbc167bee799",
  "debug-by-trace-piont": "23986fd2307615f1f83bae3d9bb1bfa2e0fa355d8781314396d412b9c404baf3",
  "ntl-script-descriptions": "e5343ef1c07a9ba3c8729ca3063eadc7f58dd3cf8883b3eacf68755dbf885504",
  "claude-proj-skill-linker": "e001266257dee8d53aa0ef2ba729ad7b01d0278578f845ea2236211d2587f648",
  "deep-investigation": "26ecf223059b5041de7d178a9e0e32beba08df993726ab3fed60230ab1998c28",
  "dockerhub-mirror": "c3f1483f349f529a6c95c03c2af6009ad14b4313e7d0d5bf98fd4ea64419eeaf",
  "software-license-checker": "28823fafa392f4d99cd19ada5709a86a34eb4d6cf13a57556f56ab7d7b1136c9",
  "tool-evaluator": "f7590d789983e2272e0eb81740cd2df2c02bcac8f40c1f398c8df5589e51a7b7",
  "reptlite": "1ea051751e36edb2d91b9471d6bd4019aa42b8998e2c443227e4fe78d1b4503d",
  "auq": "926785ccc564995a3379d6bbc479ed340dd3b3a1cd8225364b81611e0e9d9449",
  "ste": "28dc02a3cb8301aa6307aaf79d77423edb71fa49d6ed19fa155e38ee9b0b9361",
  "wayfinder": "1b1098175c6ab9a8578ec86ca78b3f57c468b8f16beec3f2461ff4e0fa549cf8",
  "grilling": "8917691679823974556037bff33a3b4228446aa9655446159a1610da7e886e93",
  "humanizer-zh": "0ba0677168ce19a8d85cdeb25faeb4db2e6106c84b52dd974c143b2a6fc5788a",
  "infocard-white-purple-style": "e41a78f3b529e3191eca19be4437eb2b53f036892d519721f9c7173de8d55fbf",
  "infocard-bigwhite-style": "5fbfc45f7cfd3380da6e3c231b0532138772ccea1edb8d1721845a884423c179",
  "writing-for-agents": "678cca390126995537a703a885e556ead57400b0e9c87a40b555b652b3359cc5",
  "retro": "bcb73f3693aaadc77bd79bf384400eb7a6b807fc21cdbd686abfd77491099dce"
};
const data = JSON.parse(card.match(/<script id="prompt-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
test('my-prompts verbatim frozen source 5af72bb5: exact order, rendered blocks and copy data', () => {
  assert.deepEqual(data.order, sourceOrder);
  assert.deepEqual(Object.keys(data.blocks), sourceOrder);
  const articles = [...card.matchAll(/<article class="prompt-item" id="p-([\w-]+)" data-id="\1">[\s\S]*?<pre><code>([\s\S]*?)<\/code><\/pre>/g)];
  assert.deepEqual(articles.map(m => m[1]), sourceOrder);
  const sha = s => require('node:crypto').createHash('sha256').update(s).digest('hex');
  for (const [_, id, text] of articles) {
    const decoded = text.replace(/&(lt|gt|amp|quot|#x27);/g, (_, e) => ({lt:'<',gt:'>',amp:'&',quot:'"','#x27':"'"})[e]);
    assert.equal(decoded, data.blocks[id]);
    assert.equal(sha(decoded), sourceHashes[id], id);
  }
});
test('retro still copies both full blocks via the shared handler', () => {
  const vm = require('node:vm');
  const payload = card.match(/function payloadFor\(id\) \{[\s\S]*?\n  \}/)[0];
  const value = vm.runInNewContext(payload + '; payloadFor("retro")', {BLOCKS: data.blocks, RETRO_DEP: 'writing-for-agents'});
  assert.equal(value, data.blocks.retro + '\n' + data.blocks['writing-for-agents']);
  assert.match(card, /copyText\(payloadFor\(id\)\)/);
  assert.match(card, /aria-label="复制 retro \+ writing-for-agents 的完整标签块"/);
});
