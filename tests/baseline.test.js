// --baseline: 前に保存した --json の結果 (基準) と比べ、増えた値・新しい指摘・増えたページ・消えたページを出す
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { analyze } from '../src/analyze.js';
import { compareBaseline } from '../src/baseline.js';
import { fixture, runCli, serve } from './helpers.js';

const PAGES = ['index.html', 'learn.html', 'article.html'];
const WIDTHS = [1366, 390];
const NOTHING = { fontSize: [], lineHeight: [], color: [], combo: [], sizeLineHeight: [] };
const NOTE_15PX = (html) => html.replace('</main>', '<p style="font-size: 15px">十五ピクセルの注記です。</p></main>');
const SKIPPED = ['T2', 'T3', 'C3', 'C4'];
const SKIPPED_LINE = '基準にテーマの情報が無いので、T2・T3・C3・C4 は比べていません。基準を今の版で取り直してください';
const ROLE_SKIPPED_LINE = '基準に役割 (見出し・本文) ごとの行間の情報が無いので、J1 は比べていません。基準を今の版で取り直してください';

let dir, baseFile, legacyFile, blogFile, wideFile;
const site = (name, files = PAGES) => files.map((f) => join(dir, name, f));
// 基準のサイト (fixtures/blog/base/) と、それにページを1つ足したサイト (fixtures/blog/added/ の同じページ + 足したページ)
const BLOG = ['index.html', 'post.html'];
const blog = (name, files) => files.map((f) => fixture(`blog/${name}/${f}`));
// (URL, 幅) の並び。計測結果の pages と同じ、幅ごとにページの順
const pagesOf = (paths) => WIDTHS.flatMap((width) => paths.map((p) => ({ url: pathToFileURL(p).href, width })));
const compare = (inputs, opts) => runCli([...inputs, '--baseline', baseFile, '--json'], opts);

// テーマを読む前の版 (#7 より前) の --json の形にして dir/name に書く。ページの theme と、stats・hiddenStats・examples の colorPair を消す
function writeLegacy(name, json) {
  const pages = json.pages.map((p) => {
    const q = structuredClone(p);
    delete q.theme;
    for (const key of ['stats', 'hiddenStats', 'examples']) delete q[key].colorPair;
    return q;
  });
  const file = join(dir, name);
  writeFileSync(file, JSON.stringify({ ...json, pages }));
  return file;
}

// 役割を見る前の版 (#19 より前) の --json の形にして dir/name に書く。stats・hiddenStats・examples の roleLineHeight を消す
function writeNoRoles(name, json) {
  const pages = json.pages.map((p) => {
    const q = structuredClone(p);
    for (const key of ['stats', 'hiddenStats', 'examples']) delete q[key].roleLineHeight;
    return q;
  });
  const file = join(dir, name);
  writeFileSync(file, JSON.stringify({ ...json, pages }));
  return file;
}

// kusamitori の fixtures を dir/name に写し (main と PR の worktree の代わり)、edits のファイルを書き換える
function copySite(name, edits = {}) {
  cpSync(fixture('kusamitori'), join(dir, name), { recursive: true });
  for (const [file, edit] of Object.entries(edits)) {
    const path = join(dir, name, file);
    writeFileSync(path, edit(readFileSync(path, 'utf8')));
  }
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'styleruler-baseline-'));
  copySite('main');
  copySite('same');
  copySite('added', { 'index.html': NOTE_15PX });
  copySite('removed', { 'article.html': (html) => html.replace('<span class="badge">根拠：計測</span>', '') });
  // 記事を測らず、15px の注記のある new.html を足すサイト
  copySite('moved');
  writeFileSync(join(dir, 'moved/new.html'), NOTE_15PX(readFileSync(fixture('kusamitori/index.html'), 'utf8')));
  const base = await runCli([...site('main'), '--json']);
  assert.equal(base.code, 2, base.stderr);
  baseFile = join(dir, 'base.json');
  writeFileSync(baseFile, base.stdout);
  legacyFile = writeLegacy('legacy.json', base.json);
  // blog の基準は、ずれの無いトップ・記事と、それに1行 60 字の記事 (J3) を足したもの
  blogFile = join(dir, 'blog.json');
  wideFile = join(dir, 'blog-wide.json');
  const blogs = await Promise.all([
    runCli([...blog('base', BLOG), '--output', blogFile, '--json']),
    runCli([...blog('base', [...BLOG, 'wide.html']), '--output', wideFile, '--json']),
  ]);
  assert.deepEqual(blogs.map((r) => r.json.groups.map((g) => [g.id, g.value])), [[], [['J3', 60]]]);
}, { timeout: 60_000 });

after(() => rmSync(dir, { recursive: true, force: true }));

test('基準と同じページ・同じ中身を測ると、増えた値も新しい指摘も 0 件で、終了コードは 0 (前からあるずれでは落ちない)', async () => {
  // 同じファイルと、別のディレクトリに写したもの (worktree が違う)
  const results = await Promise.all([compare(site('main')), compare(site('same'))]);
  for (const r of results) {
    assert.equal(r.code, 0, r.stderr);
    assert.ok(r.json.groups.length > 0);
    assert.equal(Object.keys(r.json).at(-1), 'baseline');
    assert.deepEqual(r.json.baseline, {
      file: baseFile, added: NOTHING, removed: NOTHING, newGroups: [], pagesAdded: [], pagesRemoved: [],
    });
  }
});

test('基準に無い 15px を足すと、added.fontSize に 15px、newGroups に F3 15px が入り、終了コードは 2', async () => {
  const r = await compare(site('added'));
  assert.equal(r.code, 2, r.stderr);
  const { baseline } = r.json;
  assert.deepEqual(baseline.added, { ...NOTHING, fontSize: ['15px'], combo: ['15px/400/Noto Sans JP'], sizeLineHeight: ['15px/1.80'] });
  assert.deepEqual(baseline.removed, NOTHING);
  // 前からある F3 (17px など)・F7・J1・P1 は入らない
  assert.deepEqual(baseline.newGroups.map((g) => [g.id, g.value, g.pages]), [['F3', '15px', []]]);
  assert.equal(baseline.newGroups[0].examples[0].page, pathToFileURL(site('added')[0]).href);
  assert.deepEqual([baseline.pagesAdded, baseline.pagesRemoved], [[], []]);
});

test('基準にあった値が無くなると removed に入り、それだけでは終了コードは 2 にならない', async () => {
  const r = await compare(site('removed'));
  assert.equal(r.code, 0, r.stderr);
  const { baseline } = r.json;
  assert.deepEqual(baseline.removed, {
    ...NOTHING, fontSize: ['10px'], lineHeight: ['1.00'], combo: ['10px/700/Noto Sans JP'], sizeLineHeight: ['10px/1.00'],
  });
  assert.deepEqual(baseline.added, NOTHING);
  // 記事のサイズは 8 → 7 種類、組み合わせも 8 → 7 種類に減るが、新しい指摘にはしない
  assert.deepEqual(baseline.newGroups, []);
  // 前からあるずれは今回の groups に残る
  assert.ok(r.json.groups.some((g) => g.id === 'F3' && g.value === '17px'));
});

test('ページの集合が違うと pagesAdded・pagesRemoved に出し、値と指摘は両方にあるページと増えたページで比べる (消えたページは比べない)', async () => {
  const r = await compare(site('moved', ['index.html', 'learn.html', 'new.html']));
  assert.equal(r.code, 2, r.stderr);
  const { baseline } = r.json;
  assert.deepEqual(baseline.pagesAdded, pagesOf([join(dir, 'moved/new.html')]));
  assert.deepEqual(baseline.pagesRemoved, pagesOf(site('main', ['article.html'])));
  // 足したページだけの 15px は増えた値・新しい指摘に入る。消えた記事だけにあった 17px・10px などは比べない
  assert.deepEqual(baseline.added, { ...NOTHING, fontSize: ['15px'], combo: ['15px/400/Noto Sans JP'], sizeLineHeight: ['15px/1.80'] });
  assert.deepEqual(baseline.removed, NOTHING);
  assert.deepEqual(baseline.newGroups.map((g) => [g.id, g.value]), [['F3', '15px']]);
});

test('http(s) は origin を除いた path+search で突き合わせ、status 400 以上のページは無いページとして扱う', async () => {
  const [a, b] = await Promise.all([serve(), serve()]);
  try {
    const paths = ['/learn/', '/learn/a/', '/gone/', '/missing/'];
    const base = await runCli([...paths.map((p) => a.origin + p), '--widths', '1366', '--json']);
    assert.deepEqual(base.json.pages.map((p) => p.status), [200, 200, 404, 404]);
    // 基準では /learn/a/ が 404、/gone/ が 200 だったことにする (/missing/ は両方 404)
    base.json.pages[1].status = 404;
    base.json.pages[2].status = 200;
    const file = join(dir, 'http.json');
    writeFileSync(file, JSON.stringify(base.json));
    // 別のポートで測る
    const r = await runCli([...paths.map((p) => b.origin + p), '--widths', '1366', '--baseline', file, '--json']);
    assert.equal(r.code, 0, r.stderr);
    const { baseline } = r.json;
    assert.deepEqual(baseline.pagesAdded, [{ url: `${b.origin}/learn/a/`, width: 1366 }]);
    assert.deepEqual(baseline.pagesRemoved, [{ url: `${a.origin}/gone/`, width: 1366 }]);
    // 比べるのは両方にある /learn/ と増えた /learn/a/ (中身は同じ) だけ (404 のページの値は比べない)
    assert.deepEqual([baseline.added, baseline.removed, baseline.newGroups], [NOTHING, NOTHING, []]);
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
});

test('両方にあるページが無いと「基準と同じページがありません」と出し、増えたページ・消えたページを出して終了コードは 1', async () => {
  const r = await compare([fixture('basic.html')]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /基準と同じページがありません/);
  assert.deepEqual(r.json.baseline.pagesAdded, pagesOf([fixture('basic.html')]));
  assert.deepEqual(r.json.baseline.pagesRemoved, pagesOf(site('main')));
});

test('基準のファイルが読めない・JSON でない・形が違うと、測らずに終了コード 1 で理由を出す', async () => {
  const write = (name, text) => {
    const file = join(dir, name);
    writeFileSync(file, text);
    return file;
  };
  const cases = [
    [join(dir, 'no-such.json'), /基準のファイルを読めません \(.*no-such\.json\)/],
    [write('broken.json', '{"version": 1, "pages": ['), /基準のファイルが JSON ではありません/],
    [write('array.json', '[]'), /基準のファイルの形が違います \(.*\): オブジェクトでない/],
    [write('version.json', '{"pages": []}'), /基準のファイルの形が違います \(.*\): version が 1 でない/],
    [write('no-pages.json', '{"version": 1}'), /基準のファイルの形が違います \(.*\): pages が配列でない/],
    [write('bad-page.json', JSON.stringify({ version: 1, pages: [{ url: 'x', width: 1366 }] })), /基準のファイルの形が違います \(.*\): pages\[0\] に/],
  ];
  const results = await Promise.all(cases.map(([file]) => runCli([fixture('basic.html'), '--baseline', file, '--json'], { json: false })));
  for (const [i, r] of results.entries()) {
    assert.equal(r.code, 1, cases[i][0]);
    assert.match(r.stderr, cases[i][1]);
    assert.equal(r.stdout, '');
  }
});

test('表 (既定) と --markdown は、最後に「基準との比較」の節 (増えた値・新しい指摘) を出す', async () => {
  const [md, table] = await Promise.all([
    runCli([...site('added'), '--baseline', baseFile, '--markdown'], { json: false }),
    runCli([...site('same'), '--baseline', baseFile], { json: false }),
  ]);
  assert.equal(md.code, 2, md.stderr);
  const lines = md.stdout.split('\n');
  const start = lines.indexOf(`## 基準との比較 (${baseFile})`);
  assert.ok(start > lines.indexOf('## 指摘 (10 件)'), md.stdout);
  assert.deepEqual(lines.slice(start + 2, start + 9), [
    '### 増えた値 (3 件)', '', '| 観点 | 値 |', '|---|---|',
    '| 文字サイズ | 15px |', '| 組み合わせ | 15px/400/Noto Sans JP |', '| サイズ/行間 | 15px/1.80 |',
  ]);
  assert.ok(lines.includes('### 新しい指摘 (1 件)'), md.stdout);
  assert.ok(lines.some((l) => l.startsWith('| F3 | サイト全体 | - | 15px | 目盛りに無いサイズ (2 ページ・幅に出ている) |')), md.stdout);

  assert.equal(table.code, 0, table.stderr);
  assert.ok(table.stdout.endsWith(`== 基準との比較 (${baseFile}) ==\n基準に無かった値・指摘はありません\n`), table.stdout);
});

test('基準のページに theme・colorPair が無い (テーマを読む前の版) と、T2・T3・C3・C4 は比べずに skippedChecks に出し、終了コードは 0', async () => {
  const server = await serve();
  try {
    // kusamitori (file:// でシートを読めないので T2、薄い日付の C4) と、テーマのあるサイト (T3・C3・C4)
    const theme = [`${server.origin}/theme/index.html`];
    const themeBase = await runCli([...theme, '--json']);
    const results = await Promise.all([
      runCli([...site('same'), '--baseline', legacyFile, '--json']),
      runCli([...theme, '--baseline', writeLegacy('legacy-theme.json', themeBase.json), '--json']),
    ]);
    for (const [i, r] of results.entries()) {
      assert.equal(r.code, 0, r.stderr);
      // 今回の指摘には出ているが、新しい指摘にはしない
      const ids = new Set(r.json.groups.map((g) => g.id));
      assert.ok([['T2', 'C4'], ['T3', 'C3', 'C4']][i].every((id) => ids.has(id)), [...ids].join(' '));
      const { baseline } = r.json;
      assert.deepEqual(baseline.skippedChecks, SKIPPED);
      assert.deepEqual(baseline.newGroups, []);
      assert.deepEqual([baseline.added, baseline.removed, baseline.pagesAdded, baseline.pagesRemoved], [NOTHING, NOTHING, [], []]);
    }
  } finally {
    await server.close();
  }
});

test('基準のページに roleLineHeight が無い (役割を見る前の版) と、J1 は比べずに skippedChecks に J1 を出し、終了コードは 0', async () => {
  const file = writeNoRoles('no-roles.json', JSON.parse(readFileSync(baseFile, 'utf8')));
  const r = await runCli([...site('same'), '--baseline', file, '--json']);
  assert.equal(r.code, 0, r.stderr);
  // 今回の J1 は役割つきの組で数えるので、基準の役割の無い組とは比べない
  assert.deepEqual(r.json.groups.filter((g) => g.id === 'J1').map((g) => g.value), ['14px (本文): 1.43 / 1.50 / 1.70']);
  const { baseline } = r.json;
  assert.deepEqual(baseline.skippedChecks, ['J1']);
  assert.deepEqual(baseline.newGroups, []);
  assert.deepEqual([baseline.added, baseline.removed, baseline.pagesAdded, baseline.pagesRemoved], [NOTHING, NOTHING, [], []]);
});

test('表と --markdown は、比べなかった観点を「基準との比較」の節の1行で知らせる', async () => {
  const [md, table] = await Promise.all([
    runCli([...site('same'), '--baseline', legacyFile, '--markdown'], { json: false }),
    runCli([...site('added'), '--baseline', legacyFile], { json: false }),
  ]);
  assert.equal(md.code, 0, md.stderr);
  assert.ok(md.stdout.endsWith(`## 基準との比較 (${legacyFile})\n\n${SKIPPED_LINE}\n\n基準に無かった値・指摘はありません\n`), md.stdout);

  // 値の比較は変えないので、15px は増えた値・新しい指摘 (F3) に出て、終了コードは 2
  assert.equal(table.code, 2, table.stderr);
  const lines = table.stdout.split('\n');
  const start = lines.indexOf(`== 基準との比較 (${legacyFile}) ==`);
  assert.ok(start >= 0, table.stdout);
  assert.deepEqual(lines.slice(start + 1, start + 4), [SKIPPED_LINE, '', '-- 増えた値 (3 件) --']);
  assert.ok(lines.includes('-- 新しい指摘 (1 件) --'), table.stdout);
});

test('表と --markdown は、J1 だけを比べなかったときはテーマの理由を出さず、役割の理由の1行だけを出す', async () => {
  const base = JSON.parse(readFileSync(baseFile, 'utf8'));
  // テーマ・色の組はあり、roleLineHeight だけが無い基準と、どちらも無い基準
  const noRoles = writeNoRoles('no-roles-shown.json', base);
  const neither = writeLegacy('legacy-no-roles.json', JSON.parse(readFileSync(noRoles, 'utf8')));
  const [md, table, both] = await Promise.all([
    runCli([...site('same'), '--baseline', noRoles, '--markdown'], { json: false }),
    runCli([...site('same'), '--baseline', noRoles], { json: false }),
    runCli([...site('same'), '--baseline', neither], { json: false }),
  ]);
  for (const r of [md, table, both]) {
    assert.equal(r.code, 0, r.stderr);
  }
  assert.ok(md.stdout.endsWith(`## 基準との比較 (${noRoles})\n\n${ROLE_SKIPPED_LINE}\n\n基準に無かった値・指摘はありません\n`), md.stdout);
  assert.ok(table.stdout.endsWith(`== 基準との比較 (${noRoles}) ==\n${ROLE_SKIPPED_LINE}\n基準に無かった値・指摘はありません\n`), table.stdout);
  for (const r of [md, table]) assert.ok(!r.stdout.includes('テーマの情報'), r.stdout);

  // どちらも無いときは、理由ごとに1行ずつ
  assert.ok(both.stdout.endsWith(`== 基準との比較 (${neither}) ==\n${SKIPPED_LINE}\n${ROLE_SKIPPED_LINE}\n基準に無かった値・指摘はありません\n`), both.stdout);
});

test('基準に無いページ (新しく足した記事) も比べ、そのページだけにある基準に無い 17px は added.fontSize と newGroups に入り、終了コードは 2', async () => {
  const r = await runCli([...blog('added', [...BLOG, 'new.html']), '--baseline', blogFile, '--json']);
  assert.equal(r.code, 2, r.stderr);
  const { baseline } = r.json;
  assert.deepEqual(baseline.pagesAdded, pagesOf(blog('added', ['new.html'])));
  assert.deepEqual(baseline.pagesRemoved, []);
  assert.deepEqual(baseline.added, { ...NOTHING, fontSize: ['17px'], combo: ['17px/400/Noto Sans JP'], sizeLineHeight: ['17px/1.75'] });
  assert.deepEqual(baseline.removed, NOTHING);
  // テーマに目盛りがあるので F3 でなく T3
  assert.deepEqual(baseline.newGroups.map((g) => [g.id, g.value]), [['T3', '17px']]);
  const added = pathToFileURL(blog('added', ['new.html'])[0]).href;
  assert.ok(baseline.newGroups[0].examples.every((ex) => ex.page === added), JSON.stringify(baseline.newGroups[0].examples));
});

test('足したページが基準と同じ値だけで組まれ、ページごとの指摘も無ければ、pagesAdded に出すだけで終了コードは 0', async () => {
  const r = await runCli([...blog('added', [...BLOG, 'same.html']), '--baseline', blogFile, '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.baseline, {
    file: blogFile, added: NOTHING, removed: NOTHING, newGroups: [], pagesAdded: pagesOf(blog('added', ['same.html'])), pagesRemoved: [],
  });
});

test('足したページだけに 40 字超の本文 (J3) があると、基準のページに 40 字超が無くても、もっと長い行があっても、新しい指摘にして終了コードは 2', async () => {
  const long = pathToFileURL(blog('added', ['long.html'])[0]).href;
  const results = await Promise.all([
    runCli([...blog('added', [...BLOG, 'long.html']), '--baseline', blogFile, '--json']),
    // 基準の記事には 1行 60 字がある (45 字の新しい記事は、基準のページの最大とは比べない)
    runCli([...blog('added', [...BLOG, 'wide.html', 'long.html']), '--baseline', wideFile, '--json']),
  ]);
  for (const r of results) {
    assert.equal(r.code, 2, r.stderr);
    const { baseline } = r.json;
    assert.deepEqual(baseline.newGroups.map((g) => [g.id, g.value, g.pages, g.widths]), [['J3', 45, [long], [1366]]]);
    assert.deepEqual([baseline.added, baseline.removed], [NOTHING, NOTHING]);
    assert.deepEqual(baseline.pagesAdded, pagesOf(blog('added', ['long.html'])));
  }
  // 基準からある 60 字の記事は、今回の groups にだけ出る
  assert.deepEqual(results[1].json.groups.map((g) => [g.id, g.value]), [['J3', 60], ['J3', 45]]);
});

test('--baseline を付けて --max-pages を書かないと sitemap のページを全部測り、--max-pages を書けばその数に選ぶ (--baseline なしの既定は 30 のまま)', async () => {
  // どれも blog のトップと同じ中身の 31 ページのサイトを --serve で配る
  const root = join(dir, 'many');
  mkdirSync(root);
  cpSync(fixture('blog/base/style.css'), join(root, 'style.css'));
  const paths = Array.from({ length: 31 }, (_, i) => `/p${String(i).padStart(2, '0')}.html`);
  for (const p of paths) cpSync(fixture('blog/base/index.html'), join(root, p));
  writeFileSync(join(root, 'sitemap.xml'), `<urlset>${paths.map((p) => `<url><loc>https://example.com${p}</loc></url>`).join('')}</urlset>`);
  const args = ['--serve', root, '--sitemap', '/sitemap.xml', '--widths', '1366', '--json'];
  const pathsOf = (pages) => pages.map((p) => new URL(p.url).pathname);

  const file = join(dir, 'many.json');
  const first = await runCli([...args, '--output', file]);
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(pathsOf(first.json.pages), paths.slice(0, 30));

  const [all, two] = await Promise.all([
    runCli([...args, '--baseline', file]),
    runCli([...args, '--baseline', file, '--max-pages', '2']),
  ]);
  assert.equal(all.code, 0, all.stderr);
  assert.deepEqual(pathsOf(all.json.pages), paths);
  assert.deepEqual(pathsOf(all.json.baseline.pagesAdded), ['/p30.html']);
  assert.equal(two.code, 0, two.stderr);
  assert.deepEqual(pathsOf(two.json.pages), paths.slice(0, 2));
  assert.equal(two.json.baseline.pagesRemoved.length, 28);
});

// ここから下は compareBaseline に計測結果を直接渡す (ブラウザを使わない)
const TEXT = { fontSize: '16px', fontFamily: 'Noto Sans JP', fontWeight: '400', lineHeight: '1.75', color: 'rgb(51, 51, 51)', chars: 10, role: 'body' };

// 文字の並びから、src/page/measure.js と同じ形のページを作る
function page(url, texts = [{}], width = 1366) {
  const stats = {}, examples = {};
  let totalChars = 0;
  for (const t of texts) {
    const x = { ...TEXT, ...t };
    const values = {
      fontSize: x.fontSize, fontFamily: x.fontFamily, lineHeight: x.lineHeight, color: x.color,
      combo: `${x.fontSize}/${x.fontWeight}/${x.fontFamily}`, sizeLineHeight: `${x.fontSize}/${x.lineHeight}`,
      roleLineHeight: `${x.role} ${x.fontSize}/${x.lineHeight}`,
    };
    totalChars += x.chars;
    for (const [prop, v] of Object.entries(values)) {
      (stats[prop] ||= {})[v] = (stats[prop][v] || 0) + x.chars;
      ((examples[prop] ||= {})[v] ||= []).push({ selector: 'p', text: 'テキスト', hidden: false, placeholder: false });
    }
  }
  return { url, width, status: 200, totalChars, hiddenChars: 0, stats, hiddenStats: {}, examples, bodyTexts: [] };
}

const BEFORE = 'http://127.0.0.1:4321';
const AFTER = 'http://127.0.0.1:4322';
const diff = (before, after) => compareBaseline({ version: 1, pages: before }, { pages: after });
const newOf = (d) => d.newGroups.map((g) => [g.id, g.value]);
// 基準と比べない、ふつうの指摘のグループ
const groupsOf = (pages) => analyze({ pages }).groups.map((g) => [g.id, g.value]);

test('P1・F1 は、同じページ・幅の数が基準より増えたときだけ新しい指摘にする', () => {
  // 組み合わせが a・b・c 種類の3ページ (太さだけ違う)
  const weights = (n) => Array.from({ length: n }, (_, i) => ({ fontWeight: String(100 * (i + 1)) }));
  const three = (origin, a, b, c) => [page(`${origin}/`, weights(a)), page(`${origin}/learn/`, weights(b)), page(`${origin}/article/`, weights(c))];
  // 基準は中央値 5 × 1.5 = 7.5 で記事 (7) は P1 でない。今回はほかが減って中央値 4 × 1.5 = 6 になり、記事 (7 のまま) が P1 になる
  assert.deepEqual(groupsOf(three(BEFORE, 5, 5, 7)), []);
  assert.deepEqual(groupsOf(three(AFTER, 4, 4, 7)), [['P1', 7]]);
  const shifted = diff(three(BEFORE, 5, 5, 7), three(AFTER, 4, 4, 7));
  assert.deepEqual(newOf(shifted), []);
  assert.deepEqual(shifted.added, NOTHING);
  // 記事の組み合わせが 7 → 8 に増えたら新しい
  assert.deepEqual(newOf(diff(three(BEFORE, 5, 5, 7), three(AFTER, 4, 4, 8))), [['P1', 8]]);

  const sizes = (...px) => px.map((n) => ({ fontSize: `${n}px` }));
  const ten = sizes(12, 14, 16, 18, 20, 24, 30, 36, 48, 60);
  assert.deepEqual(groupsOf([page(`${AFTER}/`, ten.slice(0, 9))]), [['F1', 9]]);
  assert.deepEqual(newOf(diff([page(`${BEFORE}/`, ten)], [page(`${AFTER}/`, ten.slice(0, 9))])), []);
  assert.deepEqual(newOf(diff([page(`${BEFORE}/`, ten.slice(0, 9))], [page(`${AFTER}/`, ten)])), [['F1', 10]]);
});

test('F1・J3・P1 は、基準に無いページ (増えたページ) では比べる基準が無いので、出たら全部新しい指摘にする', () => {
  // F1: 基準のトップは 10 種類。9 種類の新しい記事は、基準のどのページより少なくても新しい
  const sizes = (...px) => px.map((n) => ({ fontSize: `${n}px` }));
  const ten = sizes(12, 14, 16, 18, 20, 24, 30, 36, 48, 60);
  const sized = diff([page(`${BEFORE}/`, ten)], [page(`${AFTER}/`, ten), page(`${AFTER}/new/`, ten.slice(0, 9))]);
  assert.deepEqual(newOf(sized), [['F1', 9]]);
  assert.deepEqual([sized.common, sized.pagesAdded], [1, [{ url: `${AFTER}/new/`, width: 1366 }]]);
  assert.deepEqual(sized.added, NOTHING);

  // J3: 基準の記事に 1行 65 字があっても、新しい記事の 50 字は新しい
  const lines = (url, n) => ({ ...page(url), bodyTexts: [{ chars: 80, jaRatio: 1, contentWidth: n * 16, fontSize: '16px', lineHeight: '1.75', hidden: false }] });
  assert.deepEqual(newOf(diff([lines(`${BEFORE}/article/`, 65)], [lines(`${AFTER}/article/`, 65), lines(`${AFTER}/new/`, 50)])), [['J3', 50]]);

  // P1: 組み合わせが 4・4 種類のページに、7 種類の新しい記事 (中央値 4 × 1.5 = 6 を超える)
  const weights = (n) => Array.from({ length: n }, (_, i) => ({ fontWeight: String(100 * (i + 1)) }));
  const two = (origin) => [page(`${origin}/`, weights(4)), page(`${origin}/learn/`, weights(4))];
  assert.deepEqual(newOf(diff(two(BEFORE), [...two(AFTER), page(`${AFTER}/new/`, weights(7))])), [['P1', 7]]);
});

test('F4 は書体の数が増えたときだけ、J1 は同じ役割・同じサイズに基準に無かった行間が出たときだけ新しい指摘にする', () => {
  const families = (...names) => names.map((fontFamily) => ({ fontFamily }));
  const one = (origin, texts) => [page(`${origin}/`, texts)];
  assert.deepEqual(groupsOf(one(AFTER, families('A', 'B', 'C', 'D'))), [['F4', 4]]);
  assert.deepEqual(newOf(diff(one(BEFORE, families('A', 'B', 'C', 'D', 'E')), one(AFTER, families('A', 'B', 'C', 'D')))), []);
  assert.deepEqual(newOf(diff(one(BEFORE, families('A', 'B', 'C', 'D')), one(AFTER, families('A', 'B', 'C', 'D', 'E')))), [['F4', 5]]);

  const lineHeights = (...lhs) => lhs.map((lineHeight) => ({ lineHeight }));
  const before = one(BEFORE, lineHeights('1.50', '1.60', '1.75'));
  assert.deepEqual(groupsOf(one(AFTER, lineHeights('1.50', '1.60'))), [['J1', '16px (本文): 1.50 / 1.60']]);
  assert.deepEqual(newOf(diff(before, one(AFTER, lineHeights('1.50', '1.60')))), []);
  assert.deepEqual(newOf(diff(before, one(AFTER, lineHeights('1.50', '1.60', '1.75')))), []);
  assert.deepEqual(newOf(diff(before, one(AFTER, lineHeights('1.50', '1.80')))), [['J1', '16px (本文): 1.50 / 1.80']]);
  // 基準で見出しにあった行間でも、本文に出たら新しい
  const heading = (lineHeight) => ({ role: 'heading', lineHeight });
  assert.deepEqual(newOf(diff(one(BEFORE, [{ lineHeight: '1.50' }, heading('1.80')]), one(AFTER, [...lineHeights('1.50', '1.80'), heading('1.80')]))),
    [['J1', '16px (本文): 1.50 / 1.80']]);
});

test('ページは (URL, 幅) の組で突き合わせ、file:// はパスの違いを先頭の1か所の置き換えとみなす', () => {
  const file = (path) => page(`file://${path}`);
  // 別の worktree で、ページを1つ足した
  const moved = diff(
    [file('/wt/main/dist/blog/a.html'), file('/wt/main/dist/blog/b.html')],
    [file('/wt/pr/dist/blog/a.html'), file('/wt/pr/dist/blog/b.html'), file('/wt/pr/dist/about.html')],
  );
  assert.deepEqual([moved.common, moved.pagesAdded, moved.pagesRemoved], [2, [{ url: 'file:///wt/pr/dist/about.html', width: 1366 }], []]);
  // 同じ worktree なら置き換えない
  const same = diff([file('/wt/dist/blog/a.html')], [file('/wt/dist/blog/a.html'), file('/wt/dist/about.html')]);
  assert.deepEqual([same.common, same.pagesAdded.map((p) => p.url)], [1, ['file:///wt/dist/about.html']]);
  // 幅が違えば別のページ。http(s) は search まで見る
  const widths = diff(
    [page(`${BEFORE}/learn/?p=2`)],
    [page(`${AFTER}/learn/?p=2`), page(`${AFTER}/learn/?p=2`, [{}], 390), page(`${AFTER}/learn/`)],
  );
  assert.equal(widths.common, 1);
  assert.deepEqual(widths.pagesAdded, [{ url: `${AFTER}/learn/?p=2`, width: 390 }, { url: `${AFTER}/learn/`, width: 1366 }]);
});

// テーマを読んだ版のページ (テーマの色・文字サイズは TEXT の色と 16px)
const THEME = { colors: { '--color-ink': 'rgb(51, 51, 51)' }, sizes: { '--text-base': '16px' }, lengths: {}, rootFontSize: 16, skipped: [] };
const themed = (p) => ({ ...p, theme: THEME, stats: { ...p.stats, colorPair: {} } });

test('両方にある基準のページに1つでも theme か colorPair が無ければ T2・T3・C3・C4 を比べず、どちらもあれば比べる', () => {
  const two = (origin, texts) => [themed(page(`${origin}/`, texts)), themed(page(`${origin}/learn/`))];
  // 今回はトップにテーマに無い 13px・青の字が出る
  const now = two(AFTER, [{}, { fontSize: '13px', color: 'rgb(0, 0, 255)' }]);
  const compared = diff(two(BEFORE), now);
  assert.deepEqual(newOf(compared), [['T3', '13px'], ['C3', 'rgb(0, 0, 255)']]);
  assert.equal('skippedChecks' in compared, false);

  const [top, learn] = two(BEFORE);
  for (const other of [{ ...learn, theme: undefined }, { ...learn, stats: { ...learn.stats, colorPair: undefined } }]) {
    const skipped = diff([top, other], now);
    assert.deepEqual(skipped.skippedChecks, SKIPPED);
    assert.deepEqual(newOf(skipped), []);
    // 値の比較は変えない
    assert.deepEqual([skipped.added, skipped.removed], [compared.added, compared.removed]);
    assert.deepEqual(skipped.added.fontSize, ['13px']);
  }
  // 両方に無いページ (消えたページ) の theme は見ない
  assert.equal('skippedChecks' in diff([...two(BEFORE), page(`${BEFORE}/gone/`)], now), false);
});

test('両方にある基準のページに1つでも roleLineHeight が無ければ J1 を比べずに skippedChecks に J1 を足し、あれば比べる', () => {
  const lineHeights = (...lhs) => lhs.map((lineHeight) => ({ lineHeight }));
  const two = (origin, texts) => [themed(page(`${origin}/`, texts)), themed(page(`${origin}/learn/`))];
  const noRoles = (p) => ({ ...p, stats: { ...p.stats, roleLineHeight: undefined } });
  // 今回は本文の 16px に基準に無い 1.80 が出る
  const now = two(AFTER, lineHeights('1.75', '1.80'));
  const compared = diff(two(BEFORE, lineHeights('1.75', '1.50')), now);
  assert.deepEqual(newOf(compared), [['J1', '16px (本文): 1.75 / 1.80']]);
  assert.equal('skippedChecks' in compared, false);

  const [top, learn] = two(BEFORE, lineHeights('1.75', '1.50'));
  const skipped = diff([top, noRoles(learn)], now);
  assert.deepEqual(skipped.skippedChecks, ['J1']);
  assert.deepEqual(newOf(skipped), []);
  // 今回の指摘には出ていて、値の比較は変えない
  assert.deepEqual(groupsOf(now), [['J1', '16px (本文): 1.75 / 1.80']]);
  assert.deepEqual([skipped.added, skipped.removed], [compared.added, compared.removed]);
  assert.deepEqual(skipped.added.sizeLineHeight, ['16px/1.80']);
  // テーマも無ければ、テーマの観点の後ろに J1
  assert.deepEqual(diff([top, noRoles(learn)].map((p) => ({ ...p, theme: undefined })), now).skippedChecks, [...SKIPPED, 'J1']);
  // 両方に無いページ (消えたページ) は見ない
  assert.equal('skippedChecks' in diff([top, learn, noRoles(themed(page(`${BEFORE}/gone/`)))], now), false);
});
