// styleruler src <dir>: ソースの宣言とクラスを数える (T1・T4・T5)。ブラウザは使わない
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { analyzeSource, countFile } from '../src/source.js';
import { fixture, runCli } from './helpers.js';

const temps = [];
// 一時ディレクトリに {パス: 中身} のファイルを書く
const tempDir = (files = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'styleruler-src-'));
  temps.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
};

// 除くディレクトリの中に、数えると件数と T5 が変わるファイルを置く
// (node_modules は .gitignore で fixtures に置けないので、fixtures を写した一時ディレクトリに作る)
const EXCLUDED = {
  'node_modules/pkg/style.css': '.x { color: #123456; font-size: .85rem; padding: 7px; }\n',
  'dist/index.html': '<p class="text-[11px] bg-[#abcdef] rounded-[2px]">x</p>\n<style>.y { margin: .75rem; }</style>\n',
  'build/app.css': '.z { line-height: 1.71; }\n',
  '.astro/types.css': '.w { border-radius: 3px; }\n',
  '.git/x.css': '.v { gap: 12px; }\n',
};

let dir, result;
const counts = (token, literal, ratio) => ({ token, literal, ratio });

before(async () => {
  dir = tempDir(EXCLUDED);
  cpSync(fixture('source'), dir, { recursive: true });
  result = await runCli(['src', dir, '--json']);
});

after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

test('--json は dir・files・errors・summary・ranking・findings を出し、T5 があるので終了コードは 2', () => {
  assert.equal(result.code, 2, result.stderr);
  assert.deepEqual(Object.keys(result.json), ['version', 'generatedAt', 'dir', 'files', 'errors', 'summary', 'ranking', 'findings']);
  assert.equal(result.json.dir, dir);
  assert.deepEqual(result.json.errors, []);
  assert.deepEqual(Object.keys(result.json.summary), ['color', 'fontSize', 'lineHeight', 'spacing', 'radius']);
});

test('node_modules・dist・build・.astro・.git の中と、対象の拡張子でないファイル (.md) は読まない', () => {
  assert.deepEqual(result.json.files.map((f) => f.file), [
    'components/Button.tsx', 'components/Card.astro', 'pages/index.astro', 'styles/global.css',
  ]);
  // 除くディレクトリの直書き (#123456・11px・.75rem など) は件数にも T5 にも入らない
  const all = JSON.stringify(result.json.findings);
  for (const v of ['#123456', '#abcdef', '11px', '.75rem', '1.71', '7px']) assert.ok(!all.includes(v), v);
});

test('T1: 性質ごとの変数・直書きの件数と割合 (サイト全体)', () => {
  assert.deepEqual(result.json.summary, {
    color: counts(10, 5, 0.6667),
    fontSize: counts(4, 6, 0.4),
    lineHeight: counts(1, 4, 0.2),
    spacing: counts(3, 7, 0.3),
    radius: counts(2, 4, 0.3333),
  });
});

test('T1: ファイルごとの件数と割合 (CSS の変数と直書き、Tailwind のテーマのクラスと任意値)', () => {
  const byFile = Object.fromEntries(result.json.files.map((f) => [f.file, f.counts]));
  // CSS だけ: var() は変数、#9AA19B・1rem・1.7・.74rem 1rem・4px と font の .85rem/1.6 は直書き。inherit・transparent・0 は数えない
  assert.deepEqual(byFile['styles/global.css'], {
    color: counts(3, 1, 0.75), fontSize: counts(0, 2, 0), lineHeight: counts(0, 2, 0),
    spacing: counts(0, 1, 0), radius: counts(0, 1, 0),
  });
  // Tailwind のクラスと <style>: text-lead (@theme の --text-lead)・text-sm は文字サイズの変数、text-[1.0625rem] は直書き、
  // text-[var(--x)] は色の変数。三項演算子の両側 (rounded-[1px] bg-acc / rounded-sm bg-[#fff]) を数える
  assert.deepEqual(byFile['pages/index.astro'], {
    color: counts(5, 1, 0.8333), fontSize: counts(2, 2, 0.5), lineHeight: counts(1, 0, 1),
    spacing: counts(1, 2, 0.3333), radius: counts(1, 1, 0.5),
  });
  // class:list の配列とテンプレートリテラル (${} の中の文字列も)
  assert.deepEqual(byFile['components/Card.astro'], {
    color: counts(1, 3, 0.25), fontSize: counts(0, 2, 0), lineHeight: counts(0, 1, 0),
    spacing: counts(1, 4, 0.2), radius: counts(0, 2, 0),
  });
  // className の文字列と cn(…) の中の文字列。text-[length:var(--x)] は文字サイズの変数
  assert.deepEqual(byFile['components/Button.tsx'], {
    color: counts(1, 0, 1), fontSize: counts(2, 0, 1), lineHeight: counts(0, 1, 0),
    spacing: counts(1, 0, 1), radius: counts(1, 0, 1),
  });
});

test('text-[1.0625rem] は文字サイズの直書き、text-sm は文字サイズの変数、text-[var(--x)] は色の変数', () => {
  const of = (cls, names) => countFile('a.astro', `<p class="${cls}"></p>`, names).map((e) => [e.property, e.kind, e.values]);
  assert.deepEqual(of('text-[1.0625rem]'), [['fontSize', 'literal', ['1.0625rem']]]);
  assert.deepEqual(of('text-sm'), [['fontSize', 'token', []]]);
  assert.deepEqual(of('text-[var(--x)]'), [['color', 'token', []]]);
  assert.deepEqual(of('text-[length:var(--x)]'), [['fontSize', 'token', []]]);
  assert.deepEqual(of('bg-paper bg-[#fff] text-left'), [['color', 'token', []], ['color', 'literal', ['#fff']]]);
  // text-<名前> は、既定のサイズ名でも @theme の --text-<名前> でもなければ色
  assert.deepEqual(of('text-lead'), [['color', 'token', []]]);
  assert.deepEqual(of('text-lead', new Set(['lead'])), [['fontSize', 'token', []]]);
  // 前置き (sm:・hover:) は外して読み、text-sm/[1.7] の / の後ろは行間
  assert.deepEqual(of('sm:text-[2.125rem] hover:text-acc text-sm/[1.7]'), [
    ['fontSize', 'literal', ['2.125rem']], ['color', 'token', []], ['fontSize', 'token', []], ['lineHeight', 'literal', ['1.7']],
  ]);
  // 余白・角丸・行間のテーマのクラスと任意値。0・auto と、mt-grid のような自前のクラスは数えない
  assert.deepEqual(of('mt-4 p-[3px] mx-auto p-0 mt-grid rounded-sm rounded-[1px] leading-snug leading-[2.6]'), [
    ['spacing', 'token', []], ['spacing', 'literal', ['3px']], ['radius', 'token', []], ['radius', 'literal', ['1px']],
    ['lineHeight', 'token', []], ['lineHeight', 'literal', ['2.6']],
  ]);
});

test('class={…}・className={…}・class:list・Vue の :class は、式の中の文字列リテラルを全部読む (行番号も付ける)', () => {
  const of = (name, text) => countFile(name, text).map((e) => [e.property, e.kind, e.line]);
  assert.deepEqual(of('a.astro', "<p class={hit\n  ? 'rounded-[1px]'\n  : 'rounded-sm'}></p>"), [['radius', 'literal', 2], ['radius', 'token', 3]]);
  assert.deepEqual(of('a.astro', '<p class={`basis-0 ${on ? "text-[13px]" : ""} p-2`}></p>'), [['fontSize', 'literal', 1], ['spacing', 'token', 1]]);
  assert.deepEqual(of('a.astro', "<p class:list={['p-2', { 'bg-[#fff]': on }]}></p>"), [['spacing', 'token', 1], ['color', 'literal', 1]]);
  assert.deepEqual(of('a.vue', `<p :class="{ 'text-[13px]': on }" class="p-2"></p>`), [['fontSize', 'literal', 1], ['spacing', 'token', 1]]);
  assert.deepEqual(of('a.tsx', 'const x = "text-[13px]";\n<p className={cn("p-2", on && "bg-[#fff]")} />'), [['spacing', 'token', 2], ['color', 'literal', 2]]);
});

test('CSS: まとめ書き (border・font・outline) と row-gap・column-gap も数え、キーワード・影・fill は数えない', () => {
  const of = (css) => countFile('a.css', css).map((e) => [e.property, e.kind]);
  assert.deepEqual(of('a { border: 1px solid #e5e5e5; border-top: 1px solid var(--line); outline: 2px solid white; border: none; }'),
    [['color', 'literal'], ['color', 'token'], ['color', 'literal']]);
  assert.deepEqual(of('a { font: 600 13px/1.4 sans-serif; font: 300 12px "IBM Plex Mono", monospace; }'),
    [['fontSize', 'literal'], ['lineHeight', 'literal'], ['fontSize', 'literal']]);
  assert.deepEqual(of('a { row-gap: 13px; column-gap: var(--gap); margin: 0 auto; padding: calc(100% - 2rem); }'),
    [['spacing', 'literal'], ['spacing', 'token'], ['spacing', 'literal']]);
  assert.deepEqual(of('a { line-height: 1.7; line-height: normal; color: hsl(0 0% 20%); color: oklch(0.7 0.1 200); }'),
    [['lineHeight', 'literal'], ['color', 'literal'], ['color', 'literal']]);
  assert.deepEqual(of('a { color: inherit; color: currentColor; background: transparent; font-size: 0; box-shadow: 0 2px 6px #000; fill: #fff; }'), []);
  // コメントの中と、@theme・:root の変数の定義は数えない
  assert.deepEqual(of('/* color: #fff; */ :root { --x: 12px; } @theme { --color-a: #fff; }'), []);
});

test('T4: 直書きの件数の多い順にファイルが並び、性質ごとの件数と合計が付く', () => {
  assert.deepEqual(result.json.ranking, [
    { file: 'components/Card.astro', literal: { color: 3, fontSize: 2, lineHeight: 1, spacing: 4, radius: 2 }, total: 12 },
    { file: 'styles/global.css', literal: { color: 1, fontSize: 2, lineHeight: 2, spacing: 1, radius: 1 }, total: 7 },
    { file: 'pages/index.astro', literal: { color: 1, fontSize: 2, lineHeight: 0, spacing: 2, radius: 1 }, total: 6 },
    { file: 'components/Button.tsx', literal: { color: 0, fontSize: 0, lineHeight: 1, spacing: 0, radius: 0 }, total: 1 },
  ]);
});

test('T5: .85rem と 0.85rem、.74rem と .76rem (差 0.32px)、#fff と white が組になり、ファイル名と行番号が付く', () => {
  assert.deepEqual(result.json.findings, [
    {
      id: 'T5', property: 'color', value: '#fff / white', message: '同じ色の別表記 (rgb(255, 255, 255))',
      examples: [{ file: 'pages/index.astro', line: 9, value: '#fff' }, { file: 'components/Card.astro', line: 11, value: 'white' }],
    },
    {
      id: 'T5', property: 'fontSize', value: '.85rem / 0.85rem', message: '同じ値の別表記 (13.6px)',
      examples: [{ file: 'styles/global.css', line: 21, value: '.85rem' }, { file: 'pages/index.astro', line: 16, value: '0.85rem' }],
    },
    {
      id: 'T5', property: 'spacing', value: '.74rem / .76rem', message: '差が 0.32px の近い値 (0.5px 未満)',
      examples: [{ file: 'styles/global.css', line: 22, value: '.74rem' }, { file: 'pages/index.astro', line: 17, value: '.76rem' }],
    },
  ]);
});

test('T5: rem は 16px として px と比べ、em は em どうしだけ、性質をまたがない。色は ΔE 3 未満を組にする', async () => {
  const d = tempDir({
    'a.css': [
      '.a { font-size: 12px; margin: .5em; }',
      '.b { font-size: .75rem; padding: 8px; }',
      '.c { margin-top: .52em; border-radius: 13.6px; }',
      '.d { color: #9AA19B; background: #9AA19C; border-color: #F2F1EA; }',
    ].join('\n'),
    'b.astro': '<p class="text-[13.6px] rounded-[.85rem]"></p>\n',
  });
  const r = await analyzeSource(d);
  assert.deepEqual(r.findings.map((f) => [f.property, f.value, f.message]), [
    ['color', '#9AA19B / #9AA19C', 'ΔE 0.5 の近い色 (3 未満)'], // ΔE 0.55 (小数1桁に切り捨てる)
    ['fontSize', '.75rem / 12px', '同じ値の別表記 (12px)'],
    // 13.6px (文字サイズ) と .85rem (角丸) は性質が違うので組にしない。.5em と 8px も組にしない
    ['spacing', '.5em / .52em', '差が 0.02em の近い値 (1em = 16px として 0.32px、0.5px 未満)'],
    ['radius', '.85rem / 13.6px', '同じ値の別表記 (13.6px)'],
  ]);
  assert.deepEqual(r.findings[1].examples, [{ file: 'a.css', line: 2, value: '.75rem' }, { file: 'a.css', line: 1, value: '12px' }]);
});

test('T5: ΔE は小数1桁に切り捨てて出す (2.98 は 3.0 でなく 2.9)', async () => {
  // #4c4c4c (rgb(76, 76, 76)) と #535353 (rgb(83, 83, 83)) は ΔE 2.98
  const r = await analyzeSource(tempDir({ 'a.css': '.a { color: #4c4c4c; background: #535353; }\n' }));
  assert.deepEqual(r.findings.map((f) => [f.property, f.value, f.message]), [['color', '#4c4c4c / #535353', 'ΔE 2.9 の近い色 (3 未満)']]);
});

test('--min-token-ratio を下回る性質は T1 の指摘になり、終了コードは 2。数えるものが無い性質は判定しない', async () => {
  const d = tempDir({ 'a.css': '.a { color: var(--a); font-size: 12px; }\n' });
  const plain = await runCli(['src', d, '--json']);
  assert.equal(plain.code, 0, plain.stderr);
  assert.deepEqual(plain.json.findings, []);
  assert.equal(plain.json.summary.lineHeight.ratio, null);

  const r = await runCli(['src', d, '--min-token-ratio', '1', '--json']);
  assert.equal(r.code, 2, r.stderr);
  assert.deepEqual(r.json.findings, [{
    id: 'T1', property: 'fontSize', value: 0,
    message: '変数の割合が 0% (--min-token-ratio 1 を下回る。直書き 1 件)', examples: [{ file: 'a.css', literal: 1 }],
  }]);

  // fixtures: 色 (66.7%) は 0.5 以上、ほかの4つは下回る
  const fx = await runCli(['src', dir, '--min-token-ratio', '0.5', '--json']);
  assert.equal(fx.code, 2, fx.stderr);
  const t1 = fx.json.findings.filter((f) => f.id === 'T1');
  assert.deepEqual(t1.map((f) => [f.property, f.value]), [['fontSize', 0.4], ['lineHeight', 0.2], ['spacing', 0.3], ['radius', 0.3333]]);
  assert.deepEqual(t1[0].examples.map((x) => x.file), ['components/Card.astro', 'styles/global.css', 'pages/index.astro']);
});

test('--markdown は Markdown の表で、T1 (サイト全体・ファイルごと) → T4 → 指摘の順に出す', async () => {
  const r = await runCli(['src', dir, '--markdown'], { json: false });
  assert.equal(r.code, 2, r.stderr);
  const lines = r.stdout.split('\n');
  const at = (s) => lines.indexOf(s);
  assert.equal(at('## テーマの使用率 (T1、4 ファイル)'), 0, r.stdout);
  assert.ok(at('### ファイルごと') > 0 && at('### ファイルごと') < at('## 直書きの多いファイル (T4、4 ファイル)'), r.stdout);
  assert.ok(at('## 直書きの多いファイル (T4、4 ファイル)') < at('## 指摘 (3 件)'), r.stdout);
  for (const row of [
    '| 性質 | 変数 | 直書き | 変数の割合 |',
    '| 色 | 10 | 5 | 66.7% |',
    '| 文字サイズ | 4 | 6 | 40% |',
    '| pages/index.astro | 83.3% (5/6) | 50% (2/4) | 100% (1/1) | 33.3% (1/3) | 50% (1/2) |',
    '| 1 | components/Card.astro | 3 | 2 | 1 | 4 | 2 | 12 |',
    '| 4 | components/Button.tsx | 0 | 0 | 1 | 0 | 0 | 1 |',
    '### T5 ほぼ同じ値の書き分け (3 件)',
    '| 文字サイズ | .85rem / 0.85rem | 同じ値の別表記 (13.6px) | .85rem: styles/global.css:21; 0.85rem: pages/index.astro:16 |',
    '| 余白 | .74rem / .76rem | 差が 0.32px の近い値 (0.5px 未満) | .74rem: styles/global.css:22; .76rem: pages/index.astro:17 |',
  ]) assert.ok(lines.includes(row), `${row}\n${r.stdout}`);
  // T4 の行は直書きの多い順
  const ranks = lines.filter((l) => /^\| \d+ \| /.test(l)).map((l) => l.split(' | ')[1]);
  assert.deepEqual(ranks, ['components/Card.astro', 'styles/global.css', 'pages/index.astro', 'components/Button.tsx']);
});

test('既定は端末の表で、指摘が無ければ「指摘はありません」と出し、終了コードは 0', async () => {
  const d = tempDir({ 'a.css': '.a { color: var(--a); margin: var(--s) 0; }\n', 'notes.md': 'color: #fff;\n' });
  const r = await runCli(['src', d], { json: false });
  assert.equal(r.code, 0, r.stderr);
  assert.throws(() => JSON.parse(r.stdout));
  assert.ok(r.stdout.startsWith('== テーマの使用率 (T1、1 ファイル) =='), r.stdout);
  assert.match(r.stdout, /^色 +1 +0 +100%$/m);
  assert.match(r.stdout, /^行間 +0 +0 +-$/m);
  assert.match(r.stdout, /== 直書きの多いファイル \(T4、0 ファイル\) ==\n直書きはありません/);
  assert.match(r.stdout, /== 指摘 \(0 件\) ==\n指摘はありません/);
});

test('対象のファイルが無い・ディレクトリが無いときは、終了コード 1', async () => {
  const empty = tempDir({ 'README.md': '# x\n', 'dist/a.css': '.a { color: #fff; }\n' });
  const r = await runCli(['src', empty, '--json'], { json: false });
  assert.equal(r.code, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /対象のファイル .* がありません/);

  const missing = await runCli(['src', join(empty, 'nope')], { json: false });
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /ディレクトリを読めません/);
});

test('読めないファイルは「読めなかったファイル」に出し、終了コード 1', { skip: process.getuid?.() === 0 }, async () => {
  const d = tempDir({ 'a.css': '.a { color: var(--a); }\n', 'b.css': '.b { color: #fff; }\n' });
  chmodSync(join(d, 'b.css'), 0o000);
  const r = await runCli(['src', d, '--json']);
  assert.equal(r.code, 1, r.stderr);
  assert.deepEqual(r.json.errors.map((e) => e.file), ['b.css']);
  assert.deepEqual(r.json.files.map((f) => f.file), ['a.css']);
});

test('src の引数の誤り (ディレクトリ無し・--min-token-ratio が 0〜1 でない・--json と --markdown) は終了コード 1', async () => {
  for (const args of [['src'], ['src', dir, '--min-token-ratio', '2'], ['src', dir, '--min-token-ratio', 'abc'], ['src', dir, '--json', '--markdown']]) {
    const r = await runCli(args, { json: false });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /styleruler src <dir>/, args.join(' '));
  }
});
