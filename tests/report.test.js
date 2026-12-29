import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { fixture, runCli } from './helpers.js';

// kusamitori.com の既知のずれ (docs/DESIGN.md §5 の a〜d・f) を再現したサイトと、ずれの無いサイト
const KUSAMITORI = ['index.html', 'learn.html', 'article.html'].map((name) => fixture(`kusamitori/${name}`));
const CLEAN = ['index.html', 'about.html', 'post.html'].map((name) => fixture(`clean/${name}`));

let kusamitori, clean;
const of = (r, id) => r.json.findings.filter((f) => f.id === id);

before(async () => {
  [kusamitori, clean] = await Promise.all([runCli([...KUSAMITORI, '--json']), runCli([...CLEAN, '--json'])]);
}, { timeout: 60_000 });

test('--json は計測結果に summary・findings・groups を足し、指摘は id・page・width・value・hiddenOnly・examples を持つ', () => {
  const r = kusamitori.json;
  assert.deepEqual(Object.keys(r), ['version', 'generatedAt', 'widths', 'pages', 'errors', 'summary', 'findings', 'groups']);
  assert.deepEqual(Object.keys(r.summary), ['fontSizes', 'fontFamilies', 'combos', 'lineHeights', 'colors', 'pageMax', 'c4Skipped']);
  assert.ok(r.findings.length > 0);
  for (const f of r.findings) {
    for (const key of ['id', 'page', 'width', 'value', 'hiddenOnly', 'examples']) assert.ok(key in f, `${f.id} に ${key} が無い`);
  }
});

test('kusamitori を再現したサイト: F3 に 17px・34px (28px・22px)・11.2px・10px、F7 に 11.2px・10px、終了コードは 2', () => {
  assert.equal(kusamitori.code, 2, kusamitori.stderr);
  assert.deepEqual(of(kusamitori, 'F3').map((f) => f.value), ['10px', '11.2px', '17px', '22px', '28px', '34px']);
  assert.ok(of(kusamitori, 'F3').every((f) => f.page === null && !f.hiddenOnly));
  // c: フッターの © は全ページ・全幅に出る
  const footer = of(kusamitori, 'F3').find((f) => f.value === '11.2px');
  assert.equal(footer.examples.length, 6);
  assert.deepEqual(footer.examples[0].selector, 'small');
  // F7 はページ (幅) ごと。10px の札は記事だけ
  const f7 = of(kusamitori, 'F7');
  assert.equal(f7.length, 6);
  const smallSizes = (f) => [...new Set(f.examples.map((x) => x.value))];
  const article = pathToFileURL(KUSAMITORI[2]).href;
  for (const f of f7) assert.deepEqual(smallSizes(f), f.page === article ? ['10px', '11.2px'] : ['11.2px']);
});

test('kusamitori を再現したサイト: groups では F7 が 12px 未満の値ごとに1つ (11.2px は 6 ページ・幅)、P1 は記事の2幅で1つ', () => {
  const [index, learn, article] = KUSAMITORI.map((f) => pathToFileURL(f).href);
  const groups = (id) => kusamitori.json.groups.filter((g) => g.id === id).map((g) => [g.value, g.count, g.pages, g.widths, g.hiddenOnly]);
  assert.deepEqual(groups('F7'), [
    ['11.2px', 6, [index, learn, article], [1366, 390], false],
    ['10px', 2, [article], [1366, 390], false],
  ]);
  assert.deepEqual(groups('P1'), [[8, 2, [article], [1366, 390], false]]);
  // findings は1件ずつのまま
  assert.equal(of(kusamitori, 'F7').length, 6);
  assert.equal(of(kusamitori, 'P1').length, 2);
});

// 表・Markdown の ID の節の、データの行
const sectionRows = (out, heading, skip) => {
  const lines = out.split('\n');
  const start = lines.indexOf(heading);
  assert.ok(start >= 0, `${heading} が無い\n${out}`);
  const end = lines.indexOf('', start + skip);
  return lines.slice(start + skip, end < 0 ? undefined : end);
};

test('kusamitori を再現したサイト: 表 (既定) と --markdown は groups を1行ずつ出し、フッターの 11.2px の F7 は1行で「6 ページ・幅」', async () => {
  const [table, md] = await Promise.all([
    runCli(KUSAMITORI, { json: false }),
    runCli([...KUSAMITORI, '--markdown'], { json: false }),
  ]);
  assert.equal(table.code, 2, table.stderr);
  assert.equal(md.code, 2, md.stderr);
  const [index, learn, article] = KUSAMITORI.map((f) => pathToFileURL(f).href);
  const pagesOf11 = `6 ページ・幅: ${index}・${learn}・${article}`;

  // 表: 見出し・列名・区切りの次がデータの行
  const f7 = sectionRows(table.stdout, '-- F7 小さすぎる字 (2 件) --', 3);
  assert.equal(f7.length, 2, table.stdout);
  assert.equal(f7.filter((l) => l.includes('11.2px')).length, 1, table.stdout);
  assert.ok(f7[0].startsWith(pagesOf11), f7[0]);
  assert.match(f7[0], /1366・390 +11\.2px +12px 未満の文字が 17 字 \(全字数の 12\.1%〜30\.9%\)/);
  assert.ok(f7[1].startsWith(`2 ページ・幅: ${article} `), f7[1]);
  assert.equal(sectionRows(table.stdout, '-- P1 浮いているページ (1 件) --', 3).length, 1, table.stdout);
  assert.match(table.stdout, /^== 指摘 \(13 件\) ==$/m);

  // Markdown: 見出し・空行・列名・区切りの次がデータの行
  const mdF7 = sectionRows(md.stdout, '### F7 小さすぎる字 (2 件)', 4);
  assert.equal(mdF7.length, 2, md.stdout);
  assert.ok(mdF7[0].startsWith(`| ${pagesOf11} | 1366・390 | 11.2px | 12px 未満の文字が 17 字 (全字数の 12.1%〜30.9%) |`), mdF7[0]);
  assert.ok(mdF7[1].startsWith(`| 2 ページ・幅: ${article} | 1366・390 | 10px | 12px 未満の文字が 5 字 (全字数の 3.5%) |`), mdF7[1]);
  const mdP1 = sectionRows(md.stdout, '### P1 浮いているページ (1 件)', 4);
  assert.deepEqual(mdP1.map((l) => l.split(' | ').slice(0, 3)), [[`| 2 ページ・幅: ${article}`, '1366・390', '8']]);
  // 浮いている理由の見出しの組み合わせは、幅ごとに違うものが並ぶ
  assert.ok(mdP1[0].endsWith('| 17px/400/Noto Sans JP (77 字); 34px/700/Noto Sans JP (10 字); 28px/700/Noto Sans JP (10 字); ほか 2 件 |'), mdP1[0]);
});

test('kusamitori を再現したサイト: 行間がサイト全体で 12 種類、14px の本文の行間が 3 種類 (J1)', () => {
  assert.equal(kusamitori.json.summary.lineHeights, 12);
  assert.deepEqual(of(kusamitori, 'J1').map((f) => f.value), ['14px (本文): 1.43 / 1.50 / 1.70']);
});

test('kusamitori を再現したサイト: テーマ (CSS 変数) が無いので T2 が色・文字サイズで1件ずつ出て、F3 (Tailwind の段) は今までどおり', () => {
  assert.deepEqual(of(kusamitori, 'T2').map((f) => [f.page, f.width, f.value, f.message, f.hiddenOnly]), [
    [null, null, 'colors', 'テーマに色の定義が無いので、揃えようがない', false],
    [null, null, 'sizes', 'テーマに文字サイズの定義が無いので、揃えようがない', false],
  ]);
  assert.deepEqual(of(kusamitori, 'F3').map((f) => f.value), ['10px', '11.2px', '17px', '22px', '28px', '34px']);
  assert.deepEqual(of(kusamitori, 'T3'), []);
  assert.deepEqual(of(kusamitori, 'C3'), []);
  for (const p of kusamitori.json.pages) assert.deepEqual([p.theme.colors, p.theme.sizes], [{}, {}]);
});

test('kusamitori を再現したサイト: #9aa19b の字が #f2f1ea の地の上にある組を、要素・ページが複数でも C4 の1件で出す (e)', () => {
  const pair = 'rgb(154, 161, 155) on rgb(242, 241, 234)';
  const [index, , article] = KUSAMITORI.map((f) => pathToFileURL(f).href);
  assert.deepEqual(of(kusamitori, 'C4').map((f) => [f.page, f.width, f.value, f.hiddenOnly]), [[null, null, pair, false]]);
  const [c4] = of(kusamitori, 'C4');
  assert.match(c4.message, /^コントラスト 2\.3:1 \(4\.5:1 未満、4 ページ・幅に出ている\)$/);
  // 日付の札は一覧に2つ、記事に1つ
  assert.equal(kusamitori.json.pages.find((p) => p.url === index).examples.colorPair[pair].length, 2);
  assert.deepEqual(c4.examples.map((x) => [x.page, x.width, x.selector]), [
    [index, 1366, 'p.date'], [article, 1366, 'p.date'], [index, 390, 'p.date'], [article, 390, 'p.date'],
  ]);
  assert.equal(kusamitori.json.groups.filter((g) => g.id === 'C4').length, 1);
  assert.equal(kusamitori.json.summary.c4Skipped, 0);
});

test('日本語の本文の要素 (selector・fontSize・lineHeight・contentWidth・chars・jaRatio) と、サイズ/行間の組を測る', () => {
  const article = (width) => kusamitori.json.pages.find((p) => p.url === pathToFileURL(KUSAMITORI[2]).href && p.width === width);
  assert.deepEqual(article(1366).bodyTexts.map((b) => [b.selector, b.fontSize, b.lineHeight, b.contentWidth, b.hidden]), [
    ['p', '17px', '1.90', 640, false],
    ['p', '17px', '1.90', 640, false],
  ]);
  assert.deepEqual(article(390).bodyTexts.map((b) => b.contentWidth), [350, 350]);
  for (const b of article(1366).bodyTexts) assert.ok(b.chars >= 30 && b.jaRatio >= 0.5, JSON.stringify(b));
  assert.equal(article(1366).stats.sizeLineHeight['11.2px/1.79'], 17);
  // 30 字未満の段落しかないページには無い
  assert.deepEqual(kusamitori.json.pages.find((p) => p.url === pathToFileURL(KUSAMITORI[0]).href).bodyTexts, []);
});

test('ずれの無いサイト: 指摘は 0 件で、終了コードは 0', () => {
  assert.equal(clean.code, 0, clean.stderr);
  assert.deepEqual(clean.json.errors, []);
  assert.deepEqual(clean.json.findings, []);
  // J2・J3 も判定している (本文の要素はある)
  assert.ok(clean.json.pages.every((p) => p.bodyTexts.length === 2));
});

test('--scale を渡すと F3 の目盛りが差し替わる', async () => {
  const r = await runCli([...KUSAMITORI, '--scale', '10,11.2,12,14,17,18,20,22,24,28,30,34', '--json']);
  assert.equal(r.code, 2, r.stderr);
  // 既定で目盛り外の 17px などは出なくなり、Tailwind の段にある 16px が目盛り外になる
  assert.deepEqual(of(r, 'F3').map((f) => f.value), ['16px']);
});

test('--scale に数でない値を渡すと、終了コードは 1', async () => {
  const r = await runCli([KUSAMITORI[0], '--scale', '12,abc'], { json: false });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--scale/);
});

test('--json と --markdown は同時に指定できない', async () => {
  const r = await runCli([KUSAMITORI[0], '--json', '--markdown'], { json: false });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--json と --markdown/);
});

test('--markdown は Markdown の表 (| で始まる行と区切り行) で出す', async () => {
  const r = await runCli([...KUSAMITORI, '--markdown'], { json: false });
  assert.equal(r.code, 2, r.stderr);
  const lines = r.stdout.split('\n');
  assert.ok(lines.some((l) => /^\|(---\|)+$/.test(l)), r.stdout);
  assert.ok(lines.some((l) => l.startsWith('| F1 | サイズの種類 | 13 | 8 |')), r.stdout);
  assert.ok(lines.some((l) => l.startsWith('| サイト全体 | - | 17px |')), r.stdout);
  assert.ok(lines.includes('### F3 目盛り外のサイズ (6 件)'), r.stdout);
});

test('既定は端末の表で、サイト全体の数字 → 指摘 → 見えない文字だけの指摘の順に出す', async () => {
  // basic.html の 9px は display:none の中にだけある
  const r = await runCli([fixture('basic.html'), '--widths', '1366'], { json: false });
  assert.equal(r.code, 2, r.stderr);
  assert.throws(() => JSON.parse(r.stdout));
  const at = (s) => r.stdout.indexOf(s);
  assert.ok(at('== サイト全体の数字') === 0, r.stdout);
  assert.ok(at('== サイト全体の数字') < at('== 指摘') && at('== 指摘') < at('== 見えない文字だけの指摘'), r.stdout);
  const hiddenPart = r.stdout.slice(at('== 見えない文字だけの指摘'));
  assert.match(hiddenPart, /9px/);
  assert.doesNotMatch(hiddenPart, /17px/);
});

test('見えない文字だけから出た指摘 (display:none の中の 9px) は --json でも hiddenOnly: true', async () => {
  const r = await runCli([fixture('basic.html'), '--widths', '1366', '--json']);
  const flags = Object.fromEntries(of(r, 'F3').map((f) => [f.value, f.hiddenOnly]));
  assert.deepEqual(flags, { '9px': true, '10px': false, '11.2px': false, '13px': false, '17px': false });
});
