const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function test(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}`);
    throw err;
  }
}

test('shares the refreshed visual system across all top-level pages', () => {
  for (const file of ['index.html', 'generate.html', 'result.html', 'history.html']) {
    const html = read(file);
    assert.match(html, /<link rel="stylesheet" href="css\/site\.css">/);
    assert.match(html, /class="site-header"/);
    assert.match(html, /class="site-nav"/);
  }
});

test('routes Vercel KV requests through the same-origin proxy', () => {
  const share = read('js/share.js');
  const api = read('api/index.py');
  assert.match(share, /hostname\.endsWith\('\.vercel\.app'\)/);
  assert.match(share, /\/api\/kv/);
  assert.match(api, /@app\.route\('\/api\/kv\/<path:storage_key>'/);
  assert.match(api, /BadmintonLabVercelProxy/);
});

test('history links retain a local snapshot fallback', () => {
  const history = read('history.html');
  const share = read('js/share.js');
  assert.match(history, /function buildRecordShareUrl/);
  assert.match(history, /encodeURIComponent\(Share\.compressData\(snapshot\)\)/);
  assert.match(share, /encodeURIComponent\(compressData\(stampSnapshot\(data\)\)\)/);
  assert.match(history, /if \(url\) location\.href = url/);
});

test('match result score entry enforces badminton scoring rules', () => {
  const result = read('result.html');
  assert.match(result, /function validateBadmintonScore/);
  assert.match(result, /胜方至少 21 分/);
  assert.match(result, /20 平后需领先 2 分/);
});

test('blank spare player rows do not block match generation', () => {
  const generate = read('generate.html');
  assert.doesNotMatch(generate, /placeholder="输入队员姓名"[^>]*required/);
});
