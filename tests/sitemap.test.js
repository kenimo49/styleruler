import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { firstLevel, selectPages } from '../src/sitemap.js';
import { SITEMAP_PATHS, runCli, serve } from './helpers.js';

let server;
const urlsOf = (r) => r.json.pages.map((p) => p.url);
const at = (...paths) => paths.map((p) => server.origin + p);

before(async () => { server = await serve(); });
after(() => server.close());

test('URL の最初の階層 (トップは /)', () => {
  const o = 'http://127.0.0.1:8000';
  assert.equal(firstLevel(`${o}/`), '/');
  assert.equal(firstLevel(`${o}/learn/`), '/learn/');
  assert.equal(firstLevel(`${o}/learn/a/b/`), '/learn/');
  assert.equal(firstLevel(`${o}/words/x?q=1`), '/words/');
});

test('max を超えると、最初の階層ごとに辞書順で1件ずつ均等に選ぶ', () => {
  const o = 'http://127.0.0.1:8000';
  const urls = ['/words/z/', '/learn/b/', '/', '/learn/a/', '/words/y/', '/learn/c/', '/about/', '/learn/']
    .map((p) => o + p);
  assert.deepEqual(selectPages(urls, 5), ['/', '/about/', '/learn/', '/learn/a/', '/words/y/'].map((p) => o + p));
  assert.deepEqual(selectPages(urls, 3), ['/', '/about/', '/learn/'].map((p) => o + p));
  assert.deepEqual(selectPages([...urls].reverse(), 5), selectPages(urls, 5));
  // 0 なら全部 (重複は除く)、max 以下ならそのまま全部
  assert.equal(selectPages([...urls, urls[0]], 0).length, 8);
  assert.equal(selectPages(urls, 8).length, 8);
});

test('sitemap index から子の sitemap を辿り、全ページを測る (127.0.0.1 は間隔を空けない)', { timeout: 60_000 }, async () => {
  const r = await runCli(['--sitemap', `${server.origin}/sitemap-index.xml`, '--widths', '1366', '--delay', '600000', '--json']);
  assert.equal(r.code, 2, r.stderr);
  assert.deepEqual(urlsOf(r), at(...[...SITEMAP_PATHS].sort()));
  assert.equal(urlsOf(r).length, 8);
  assert.equal(r.stderr, '');
  for (const p of r.json.pages) assert.equal(p.stats.fontSize['17px'], 16);
});

test('--max-pages を超えるときは、最初の階層ごとに均等に、毎回同じ URL を選ぶ', async () => {
  const args = ['--sitemap', `${server.origin}/sitemap-index.xml`, '--max-pages', '5', '--widths', '1366', '--json'];
  const first = await runCli(args);
  const second = await runCli(args);
  assert.equal(first.code, 2, first.stderr);
  assert.deepEqual(urlsOf(first), at('/', '/about/', '/learn/', '/learn/a/', '/words/y/'));
  assert.deepEqual(urlsOf(second), urlsOf(first));
});

test('127.0.0.1 から取った sitemap は、<loc> の origin を sitemap の origin に置き換え、stderr に1行知らせる', async () => {
  const other = await serve({ locOrigin: 'http://localhost:1' });
  try {
    const r = await runCli(['--sitemap', `${other.origin}/sitemap-index.xml`, '--max-pages', '0', '--widths', '1366', '--json']);
    assert.equal(r.code, 2, r.stderr);
    assert.deepEqual(urlsOf(r), [...SITEMAP_PATHS].sort().map((p) => other.origin + p));
    const lines = r.stderr.trim().split('\n');
    assert.equal(lines.length, 1);
    assert.ok(lines[0].includes('http://localhost:1') && lines[0].includes(other.origin), lines[0]);
  } finally {
    await other.close();
  }
});

test('HTTP 404 のページも測って status のまま pages に入れ、errors には入れない', async () => {
  const r = await runCli([`${server.origin}/gone/`, '--widths', '1366', '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.errors, []);
  assert.equal(r.json.pages.length, 1);
  assert.equal(r.json.pages[0].status, 404);
  assert.ok(r.json.pages[0].totalChars > 0);
});

test('読めない sitemap は errors に入り、引数のページは測って、終了コードは 1', async () => {
  const r = await runCli([`${server.origin}/learn/`, '--sitemap', `${server.origin}/no-sitemap.xml`, '--widths', '1366', '--json']);
  assert.equal(r.code, 1);
  assert.deepEqual(urlsOf(r), at('/learn/'));
  assert.deepEqual(r.json.errors, [{ url: `${server.origin}/no-sitemap.xml`, width: null, message: 'HTTP 404' }]);
});
