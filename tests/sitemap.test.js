import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { firstLevel, groupOf, languageOf, selectPages } from '../src/sitemap.js';
import { SITEMAP_PATHS, runCli, serve } from './helpers.js';

let server;
const urlsOf = (r) => r.json.pages.map((p) => p.url);
const at = (...paths) => paths.map((p) => server.origin + p);
const local = (...paths) => paths.map((p) => `http://127.0.0.1:8000${p}`);

// 言語の接頭辞 /ja/ だけのサイト (/ja/ 1 件・/ja/learn/ 3 件・/ja/words/ 2 件)
const JA = local('/ja/learn/c/', '/ja/words/x/', '/ja/', '/ja/learn/a/', '/ja/words/y/', '/ja/learn/b/');
// 接頭辞なし・/en/・/pt-br/ が混ざるサイト
const MIXED = local(
  '/', '/about/', '/products/a/', '/products/b/',
  '/en/', '/en/blog/a/', '/en/blog/b/', '/en/docs/x/',
  '/pt-br/', '/pt-br/blog/a/', '/pt-br/blog/b/', '/pt-br/docs/x/',
);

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

test('最初の階層が言語コードの形ならグループは2階層目まで (言語のトップは /ja/)、それ以外は最初の階層', () => {
  const o = 'http://127.0.0.1:8000';
  assert.equal(groupOf(`${o}/ja/learn/a/`), '/ja/learn/');
  assert.equal(groupOf(`${o}/ja/`), '/ja/');
  assert.equal(groupOf(`${o}/ja`), '/ja/');
  assert.equal(groupOf(`${o}/pt-br/blog/x/?q=1`), '/pt-br/blog/');
  // 大文字小文字は区別しない
  assert.equal(groupOf(`${o}/EN/blog/x/`), '/EN/blog/');
  assert.equal(groupOf(`${o}/zh-Hant/docs/`), '/zh-Hant/docs/');
  // 言語コードの形でない
  assert.equal(groupOf(`${o}/`), '/');
  assert.equal(groupOf(`${o}/learn/a/b/`), '/learn/');
  assert.equal(groupOf(`${o}/eng/blog/`), '/eng/');
  assert.equal(groupOf(`${o}/en-x/blog/`), '/en-x/');
  assert.equal(groupOf(`${o}/e1/blog/`), '/e1/');
  // depth を指定したら言語の判定はしない
  assert.equal(groupOf(`${o}/ja/learn/a/`, 1), '/ja/');
  assert.equal(groupOf(`${o}/learn/a/b/`, 2), '/learn/a/');
  assert.equal(groupOf(`${o}/learn/`, 2), '/learn/');
  assert.equal(groupOf(`${o}/`, 2), '/');
  // 言語は接頭辞、接頭辞がなければ /
  assert.equal(languageOf(`${o}/pt-br/blog/x/`), '/pt-br/');
  assert.equal(languageOf(`${o}/learn/a/`), '/');
  assert.equal(languageOf(`${o}/`), '/');
});

test('言語の接頭辞があるサイトで max を超えると、2階層目ごとに均等に選ぶ', () => {
  // 最初の階層だけで分けると全部が /ja/ の1グループになり、3 件なら /ja/・/ja/learn/a/・/ja/learn/b/ になる
  assert.deepEqual(selectPages(JA, 3), local('/ja/', '/ja/learn/a/', '/ja/words/x/'));
  assert.deepEqual(selectPages(JA, 5), local('/ja/', '/ja/learn/a/', '/ja/learn/b/', '/ja/words/x/', '/ja/words/y/'));
  assert.deepEqual(selectPages([...JA].reverse(), 5), selectPages(JA, 5));
});

test('/pt-br/ と /en/ と接頭辞なしが混ざると、言語を順に1件ずつ回し、各言語の中では2階層目のグループを順に1件ずつ回す', () => {
  // 言語ごと・2階層目ごとに別のグループ
  assert.deepEqual([...new Set(MIXED.map(languageOf))], ['/', '/en/', '/pt-br/']);
  assert.deepEqual([...new Set(MIXED.map((url) => groupOf(url)))],
    ['/', '/about/', '/products/', '/en/', '/en/blog/', '/en/docs/', '/pt-br/', '/pt-br/blog/', '/pt-br/docs/']);
  // 各言語から2件ずつ
  assert.deepEqual(selectPages(MIXED, 6), local('/', '/about/', '/en/', '/en/blog/a/', '/pt-br/', '/pt-br/blog/a/'));
  // 各言語から3件ずつ。同じグループの2件目 (/en/blog/b/) より先に、別のグループ (/en/docs/x/) から取る
  assert.deepEqual(selectPages(MIXED, 9), local(
    '/', '/about/', '/en/', '/en/blog/a/', '/en/docs/x/', '/products/a/', '/pt-br/', '/pt-br/blog/a/', '/pt-br/docs/x/',
  ));
  assert.deepEqual(selectPages([...MIXED].reverse(), 9), selectPages(MIXED, 9));
});

test('groupDepth を指定したら言語の判定はせず、その階層までのグループを辞書順に1件ずつ回す', () => {
  // 1 なら言語の接頭辞があっても最初の階層だけで分ける (/ja/ の1グループの辞書順の先頭から)
  assert.deepEqual(selectPages(JA, 3, { groupDepth: 1 }), local('/ja/', '/ja/learn/a/', '/ja/learn/b/'));
  // 最初の階層 (/・/about/・/en/・/products/・/pt-br/) を順に1件ずつ
  assert.deepEqual(selectPages(MIXED, 6, { groupDepth: 1 }),
    local('/', '/about/', '/en/', '/en/blog/a/', '/products/a/', '/pt-br/'));
  // 2 なら言語でない URL も2階層目で分ける
  const plain = local('/learn/a/1/', '/learn/a/2/', '/learn/b/1/', '/words/x/');
  assert.deepEqual(selectPages(plain, 3), local('/learn/a/1/', '/learn/a/2/', '/words/x/'));
  assert.deepEqual(selectPages(plain, 3, { groupDepth: 2 }), local('/learn/a/1/', '/learn/b/1/', '/words/x/'));
  // 言語ごとには回さないので、グループが辞書順で後ろの /pt-br/ は選ばれない
  assert.deepEqual(selectPages(MIXED, 6, { groupDepth: 2 }),
    local('/', '/about/', '/en/', '/en/blog/a/', '/en/docs/x/', '/products/a/'));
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

test('言語の接頭辞がある sitemap は、--max-pages を超えると2階層目ごとに選び、--group-depth 1 なら最初の階層だけで分ける', async () => {
  const args = ['--sitemap', `${server.origin}/sitemap-lang.xml`, '--max-pages', '6', '--widths', '1366', '--json'];
  const r = await runCli(args);
  assert.equal(r.code, 2, r.stderr);
  assert.deepEqual(urlsOf(r), at('/en/', '/en/blog/a/', '/en/docs/', '/pt-br/', '/pt-br/blog/a/', '/pt-br/docs/'));
  const depth1 = await runCli([...args, '--group-depth', '1']);
  assert.equal(depth1.code, 2, depth1.stderr);
  assert.deepEqual(urlsOf(depth1), at('/en/', '/en/blog/a/', '/en/blog/b/', '/pt-br/', '/pt-br/blog/a/', '/pt-br/blog/b/'));
});

test('--group-depth 2 なら、言語でない URL も2階層目で分ける', async () => {
  const r = await runCli(['--sitemap', `${server.origin}/sitemap-index.xml`, '--max-pages', '5', '--group-depth', '2',
    '--widths', '1366', '--json']);
  assert.equal(r.code, 2, r.stderr);
  // 最初の階層で分けると /words/y/ が入るが、/learn/a/・/learn/b/ が別のグループになる
  assert.deepEqual(urlsOf(r), at('/', '/about/', '/learn/', '/learn/a/', '/learn/b/'));
});

test('--group-depth に 1 以上の整数でない値を渡すと、使い方を出して終了コード 1', async () => {
  for (const args of [['--group-depth', '0'], ['--group-depth', 'abc'], ['--group-depth=1.5'], ['--group-depth=-1'],
    ['--group-depth=']]) {
    const r = await runCli([`${server.origin}/learn/`, ...args], { json: false });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /^styleruler: .*--group-depth/m, args.join(' '));
    assert.match(r.stderr, /^usage: styleruler .*\[--group-depth <n>\]/m, args.join(' '));
  }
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
