// --serve <dir>: build したフォルダを 127.0.0.1 で配って測り、測り終えたら止める
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { get } from 'node:http';
import { connect } from 'node:net';
import { contentType, serveDir } from '../src/serve.js';
import { fixture, runCli } from './helpers.js';

// 絶対パスの CSS (/assets/site.css) と sitemap (<loc> は https://example.com) を持つサイト。CSS で本文は 18px
const SITE = fixture('served');
const OUTSIDE = readFileSync(fixture('basic.html'), 'utf8');

let server;
before(async () => { server = await serveDir(SITE); });
after(() => server.close());

// パスをそのまま (.. や %2e%2e を正規化せずに) 送る
const request = (origin, path) => new Promise((resolve, reject) => {
  get(origin + path, (res) => {
    let body = '';
    res.setEncoding('utf8').on('data', (d) => { body += d; });
    res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }));
  }).on('error', reject);
});

// 送ったパスが new URL で正規化されないように、http.get にパスを渡す
const raw = (origin, path) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(origin);
  get({ hostname, port, path }, (res) => {
    let body = '';
    res.setEncoding('utf8').on('data', (d) => { body += d; });
    res.on('end', () => resolve({ status: res.statusCode, body }));
  }).on('error', reject);
});

// ポートに繋げなければ (ECONNREFUSED) true
const closed = (origin) => new Promise((resolve) => {
  const { hostname, port } = new URL(origin);
  const socket = connect(Number(port), hostname);
  socket.on('connect', () => { socket.destroy(); resolve(false); });
  socket.on('error', (e) => resolve(e.code === 'ECONNREFUSED'));
});

const originOf = (url) => new URL(url).origin;
const urlsOf = (r) => r.json.pages.map((p) => p.url);

test('パスはそのままのファイル → 末尾が / なら index.html、そうでなければ <パス>.html → <パス>/index.html の順に探し、無ければ 404', async () => {
  const page = (name) => readFileSync(fixture(`served/${name}`), 'utf8');
  const cases = [
    ['/', 'index.html'], ['/index.html', 'index.html'], ['/?q=1', 'index.html'],
    ['/learn/', 'learn/index.html'], ['/learn', 'learn/index.html'],
    ['/about', 'about.html'], ['/about.html', 'about.html'],
  ];
  for (const [path, name] of cases) {
    const r = await request(server.origin, path);
    assert.equal(r.status, 200, path);
    assert.equal(r.type, 'text/html; charset=utf-8', path);
    assert.equal(r.body, page(name), path);
  }
  const css = await request(server.origin, '/assets/site.css');
  assert.deepEqual([css.status, css.type], [200, 'text/css; charset=utf-8']);
  const xml = await request(server.origin, '/sitemap.xml');
  assert.deepEqual([xml.status, xml.type], [200, 'application/xml; charset=utf-8']);
  for (const path of ['/nope/', '/nope', '/assets/', '/learn/x/', '/about/']) {
    assert.equal((await request(server.origin, path)).status, 404, path);
  }
});

test('.. (エンコードした %2e%2e・%2f も) で <dir> の外を指すパスは 404 で、外のファイルを返さない', async () => {
  for (const path of ['/../basic.html', '/%2e%2e/basic.html', '/%2E%2E/basic.html', '/learn/../../basic.html',
    '/learn/%2e%2e%2f%2e%2e%2fbasic.html', '/..%2fbasic.html', '/..%5cbasic.html', '/%2e%2e%5cbasic.html']) {
    const r = await raw(server.origin, path);
    assert.equal(r.status, 404, path);
    assert.notEqual(r.body, OUTSIDE, path);
  }
});

test('Content-Type は拡張子で付け、知らない拡張子は application/octet-stream', () => {
  const types = {
    'a.html': 'text/html; charset=utf-8', 'a.css': 'text/css; charset=utf-8', 'a.js': 'text/javascript; charset=utf-8',
    'a.mjs': 'text/javascript; charset=utf-8', 'a.json': 'application/json; charset=utf-8',
    'a.xml': 'application/xml; charset=utf-8', 'a.txt': 'text/plain; charset=utf-8', 'a.svg': 'image/svg+xml',
    'a.png': 'image/png', 'a.jpg': 'image/jpeg', 'a.jpeg': 'image/jpeg', 'a.gif': 'image/gif', 'a.webp': 'image/webp',
    'a.avif': 'image/avif', 'a.ico': 'image/x-icon', 'a.woff': 'font/woff', 'a.woff2': 'font/woff2',
    'A.PNG': 'image/png', 'a.wasm': 'application/octet-stream', 'a': 'application/octet-stream',
  };
  for (const [file, type] of Object.entries(types)) assert.equal(contentType(file), type, file);
});

test('<dir> が無い・ディレクトリでないときは理由を添えて投げ、close の後はポートが閉じる', async () => {
  await assert.rejects(serveDir(fixture('no-such-dir')), /配るフォルダを開けません \(.*no-such-dir\)/);
  await assert.rejects(serveDir(fixture('basic.html')), /配るフォルダがディレクトリではありません \(.*basic\.html\)/);
  const s = await serveDir(SITE);
  assert.equal((await request(s.origin, '/')).status, 200);
  await s.close();
  assert.ok(await closed(s.origin));
});

test('--serve <dir> / は配ったサーバの / を測り、絶対パスの CSS が効いた文字サイズ (18px) が出る', async () => {
  const r = await runCli(['--serve', SITE, '/', '/learn/', '--widths', '1366', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const origin = originOf(r.json.pages[0].url);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.deepEqual(urlsOf(r), [`${origin}/`, `${origin}/learn/`]);
  assert.deepEqual(r.json.errors, []);
  for (const p of r.json.pages) {
    assert.equal(p.status, 200);
    // 本文は CSS の 18px (CSS が効かなければブラウザの既定の 16px)
    assert.deepEqual(Object.keys(p.stats.fontSize).sort(), ['14px', '18px', '30px'], p.url);
    assert.ok(p.stats.fontSize['18px'] > 0);
  }
});

test('--serve <dir> --sitemap /sitemap.xml は配ったサーバの sitemap を読み、<loc> の本番のドメインを置き換えて測る', async () => {
  const r = await runCli(['--serve', SITE, '--sitemap', '/sitemap.xml', '--widths', '1366', '--json']);
  // /about には目盛りに無い 15px がある
  assert.equal(r.code, 2, r.stderr);
  const origin = originOf(r.json.pages[0].url);
  assert.deepEqual(urlsOf(r), [`${origin}/`, `${origin}/about`, `${origin}/learn/`]);
  assert.deepEqual(r.json.errors, []);
  for (const p of r.json.pages) assert.ok(p.stats.fontSize['18px'] > 0, p.url);
  assert.deepEqual(r.json.groups.map((g) => [g.id, g.value]), [['T3', '15px']]);
  assert.equal(r.stderr, `styleruler: sitemap の <loc> の https://example.com を ${origin} に置き換えて開きます\n`);
});

test('--serve で無いパスを指すと、そのページは errors に入って pages には入らず、終了コード 1', async () => {
  const r = await runCli(['--serve', SITE, '/', '/nope/', '--json']);
  assert.equal(r.code, 1, r.stderr);
  const origin = originOf(r.json.pages[0].url);
  assert.deepEqual(urlsOf(r), [`${origin}/`, `${origin}/`]);
  assert.deepEqual(r.json.errors, [1366, 390].map((width) => ({ url: `${origin}/nope/`, width, message: 'HTTP 404' })));
});

test('--serve の <dir> が無い・ディレクトリでないときは、測らずに理由を出して終了コード 1', async () => {
  for (const dir of [fixture('no-such-dir'), fixture('basic.html')]) {
    const r = await runCli(['--serve', dir, '/', '--json'], { json: false });
    assert.equal(r.code, 1, dir);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /^styleruler: 配るフォルダ(を開けません|がディレクトリではありません) \(/, dir);
  }
});

test('測り終えた後は、終了コード 0・1・2 のどれでも (書けずに落ちたときも) サーバのポートが閉じている', async () => {
  const runs = [
    [['/'], 0],
    [['/nope/'], 1],
    [['/about'], 2],
    // 測った後に --output を書けずに投げる
    [['/', '--output', fixture('no-such-dir/result.json')], 1],
  ];
  for (const [args, code] of runs) {
    const r = await runCli(['--serve', SITE, ...args, '--widths', '1366', '--json']);
    assert.equal(r.code, code, `${args.join(' ')}\n${r.stderr}`);
    const [{ url }] = [...r.json.pages, ...r.json.errors];
    assert.ok(await closed(originOf(url)), args.join(' '));
  }
});
