// src/analyze.js に計測結果の JSON を直接渡す (ブラウザを使わない)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { formatMarkdown, formatTable } from '../src/report.js';

const PROPS = ['fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'letterSpacing', 'color', 'combo', 'sizeLineHeight'];
const TEXT = {
  fontSize: '16px', fontFamily: 'Noto Sans JP', fontWeight: '400', lineHeight: '1.75', letterSpacing: 'normal',
  color: 'rgb(51, 51, 51)', chars: 10, hidden: false, selector: 'p', role: 'body',
};
const BODY = { selector: 'p', fontSize: '16px', lineHeight: '1.75', contentWidth: 576, chars: 120, jaRatio: 0.9, hidden: false };

// 文字の並びから、src/page/measure.js と同じ形のページを作る。
// roles が無ければ、役割つきの行間の組 (stats.roleLineHeight) を測る前の版の形
function page({ url = 'http://127.0.0.1/', width = 1366, status = 200, texts = [{}], bodyTexts = [], roles = false } = {}) {
  const props = roles ? [...PROPS, 'roleLineHeight'] : PROPS;
  const byProp = () => Object.fromEntries(props.map((p) => [p, {}]));
  const stats = byProp(), hiddenStats = byProp(), examples = byProp();
  let totalChars = 0, hiddenChars = 0;
  for (const t of texts) {
    const x = { ...TEXT, ...t };
    const values = {
      ...Object.fromEntries(PROPS.map((p) => [p, x[p]])),
      combo: `${x.fontSize}/${x.fontWeight}/${x.fontFamily}`,
      sizeLineHeight: `${x.fontSize}/${x.lineHeight}`,
      roleLineHeight: `${x.role} ${x.fontSize}/${x.lineHeight}`,
    };
    totalChars += x.chars;
    if (x.hidden) hiddenChars += x.chars;
    for (const p of props) {
      const v = values[p];
      stats[p][v] = (stats[p][v] || 0) + x.chars;
      if (x.hidden) hiddenStats[p][v] = (hiddenStats[p][v] || 0) + x.chars;
      (examples[p][v] ||= []).push({ selector: x.selector, text: 'テキスト', hidden: x.hidden, placeholder: false });
    }
  }
  return {
    url, width, status, totalChars, hiddenChars, stats, hiddenStats, examples,
    bodyTexts: bodyTexts.map((b) => ({ ...BODY, ...b })),
  };
}

const measured = (pages) => ({
  version: 1, generatedAt: '2026-12-29T00:00:00.000Z', widths: [...new Set(pages.map((p) => p.width))], pages, errors: [],
});
const run = (pages, opts) => analyze(measured(pages), opts);
const of = (r, id) => r.findings.filter((f) => f.id === id);
const sizes = (...px) => px.map((n) => ({ fontSize: `${n}px` }));

test('指摘は id・page・width・value・message・hiddenOnly・examples の形で、入力の JSON は書き換えない', () => {
  const input = [page({ texts: sizes(17, 11) }), page({ url: 'http://127.0.0.1/a/', texts: sizes(17) })];
  const before = structuredClone(input);
  const r = run(input);
  assert.ok(r.findings.length > 0);
  for (const f of r.findings) {
    assert.deepEqual(Object.keys(f), ['id', 'page', 'width', 'value', 'message', 'hiddenOnly', 'examples']);
    assert.equal(typeof f.hiddenOnly, 'boolean');
    assert.ok(Array.isArray(f.examples) && f.examples.length > 0, f.id);
  }
  assert.deepEqual(input, before);
});

test('F1: 1ページ (1幅) のサイズが 8 種類を超えると指摘し、サイト全体の種類数を summary に出す', () => {
  const nine = run([page({ texts: sizes(12, 14, 16, 18, 20, 24, 30, 36, 48) })]);
  assert.deepEqual(of(nine, 'F1').map((f) => [f.page, f.width, f.value, f.hiddenOnly]), [['http://127.0.0.1/', 1366, 9, false]]);
  const eight = run([
    page({ texts: sizes(12, 14, 16, 18, 20, 24, 30, 36) }),
    page({ url: 'http://127.0.0.1/a/', texts: sizes(48, 60) }),
  ]);
  assert.deepEqual(of(eight, 'F1'), []);
  assert.equal(eight.summary.fontSizes, 10);
  assert.equal(eight.summary.pageMax.fontSizes, 8);
});

test('F2: 差が 0.5px 未満の別のサイズの組を、サイト全体で指摘する', () => {
  const r = run([page({ texts: sizes(12.16) }), page({ url: 'http://127.0.0.1/a/', texts: sizes(12.25) })]);
  const [f] = of(r, 'F2');
  assert.equal(of(r, 'F2').length, 1);
  assert.deepEqual([f.page, f.width, f.value, f.hiddenOnly], [null, null, '12.16px / 12.25px', false]);
  assert.deepEqual(f.examples.map((x) => [x.value, x.page]), [['12.16px', 'http://127.0.0.1/'], ['12.25px', 'http://127.0.0.1/a/']]);
  // 差がちょうど 0.5px、同じサイズは組にしない
  assert.deepEqual(of(run([page({ texts: sizes(12, 12.5, 14) }), page({ url: 'http://127.0.0.1/a/', texts: sizes(14) })]), 'F2'), []);
});

test('F3: 目盛りに無いサイズを、出ているページ・例とともに指摘する', () => {
  const r = run([
    page({ texts: sizes(16, 17) }),
    page({ url: 'http://127.0.0.1/a/', texts: sizes(17) }),
    page({ url: 'http://127.0.0.1/a/', width: 390, texts: sizes(16) }),
  ]);
  assert.deepEqual(of(r, 'F3').map((f) => [f.page, f.width, f.value]), [[null, null, '17px']]);
  assert.deepEqual(of(r, 'F3')[0].examples.map((x) => [x.page, x.width, x.selector]), [
    ['http://127.0.0.1/', 1366, 'p'],
    ['http://127.0.0.1/a/', 1366, 'p'],
  ]);
  assert.deepEqual(of(run([page({ texts: sizes(12, 14, 16, 18, 20, 24, 30, 36) })]), 'F3'), []);
});

test('F3: scale を渡すと目盛りが差し替わる (既定の目盛りに足すのではない)', () => {
  const input = [page({ texts: sizes(14.4, 16, 17.6) })];
  assert.deepEqual(of(run(input), 'F3').map((f) => f.value), ['14.4px', '17.6px']);
  assert.deepEqual(of(run(input, { scale: [14.4, 17.6] }), 'F3').map((f) => f.value), ['16px']);
});

test('F4: サイト全体の書体が 3 種類を超えると指摘する', () => {
  const families = (...names) => names.map((fontFamily) => ({ fontFamily }));
  const four = run([page({ texts: families('A', 'B', 'C') }), page({ url: 'http://127.0.0.1/a/', texts: families('D') })]);
  assert.deepEqual(of(four, 'F4').map((f) => [f.page, f.value]), [[null, 4]]);
  assert.equal(four.summary.fontFamilies, 4);
  const three = run([page({ texts: families('A', 'B') }), page({ url: 'http://127.0.0.1/a/', texts: families('C') })]);
  assert.deepEqual(of(three, 'F4'), []);
});

test('F6: 組み合わせ (サイズ/太さ/書体) の種類数を summary に出し、いくつあっても指摘にはしない', () => {
  const r = run([page({
    texts: ['100', '200', '300', '400', '500', '600', '700', '800', '900']
      .flatMap((fontWeight) => ['A', 'B'].flatMap((fontFamily) => sizes(14, 16, 18)
        .map((t) => ({ ...t, fontWeight, fontFamily })))),
  })]);
  assert.equal(r.summary.combos, 54);
  assert.equal(r.summary.pageMax.combos, 54);
  assert.deepEqual(of(r, 'F6'), []);
  assert.equal(run([page()]).summary.combos, 1);
});

test('F7: 12px 未満の文字を、ページごとの割合と例で指摘する', () => {
  const r = run([page({ texts: [{ fontSize: '11px', chars: 5, selector: 'small' }, { fontSize: '16px', chars: 15 }] })]);
  const [f] = of(r, 'F7');
  assert.deepEqual([f.page, f.width, f.value, f.hiddenOnly], ['http://127.0.0.1/', 1366, '25.0%', false]);
  assert.deepEqual(f.examples.map((x) => [x.value, x.selector]), [['11px', 'small']]);
  assert.deepEqual(of(run([page({ texts: sizes(12, 16) })]), 'F7'), []);
});

test('J1: 行間の種類数を summary に出し、同じサイズなのに行間が違う組を指摘する', () => {
  const hit = run([
    page({ texts: [{ lineHeight: '1.50' }] }),
    page({ url: 'http://127.0.0.1/a/', texts: [{ lineHeight: '1.75' }, { fontSize: '14px', lineHeight: '1.75' }] }),
  ]);
  assert.deepEqual(of(hit, 'J1').map((f) => [f.page, f.value]), [[null, '16px: 1.50 / 1.75']]);
  assert.deepEqual(of(hit, 'J1')[0].examples.map((x) => x.value), ['16px/1.50', '16px/1.75']);
  assert.equal(hit.summary.lineHeights, 2);
  const miss = run([page({ texts: [{ lineHeight: '1.50' }, { fontSize: '14px', lineHeight: '1.75' }] })]);
  assert.deepEqual(of(miss, 'J1'), []);
  assert.equal(miss.summary.lineHeights, 2);
});

test('J1: stats.roleLineHeight があれば、同じ役割 (見出し・本文)・同じサイズの中で行間が2種類以上のときだけ指摘する', () => {
  const heading = { role: 'heading', lineHeight: '1.38', selector: 'h2' };
  // 同じ 16px でも、見出し 1.38・本文 1.63 は役割が違うので出さない
  const split = run([page({ roles: true, texts: [heading, { lineHeight: '1.63' }] })]);
  assert.deepEqual(of(split, 'J1'), []);
  assert.equal(split.summary.lineHeights, 2);

  const r = run([
    page({ roles: true, texts: [{ lineHeight: '1.63' }, heading, { ...heading, lineHeight: '1.20', selector: 'h3' }] }),
    page({ roles: true, url: 'http://127.0.0.1/a/', texts: [{ lineHeight: '2.00' }, { lineHeight: '1.63', fontSize: '14px' }] }),
  ]);
  // サイズの順、同じサイズは見出し → 本文
  assert.deepEqual(of(r, 'J1').map((f) => [f.page, f.value, f.message, f.hiddenOnly]), [
    [null, '16px (見出し): 1.20 / 1.38', '同じ 16px の見出しで行間が 2 種類', false],
    [null, '16px (本文): 1.63 / 2.00', '同じ 16px の本文で行間が 2 種類', false],
  ]);
  assert.deepEqual(of(r, 'J1')[1].examples.map((x) => [x.page, x.value]), [
    ['http://127.0.0.1/', 'body 16px/1.63'], ['http://127.0.0.1/a/', 'body 16px/2.00'],
  ]);
  // 3種類なら「3 種類」。見えない文字の行間を除くと2種類にならなければ hiddenOnly
  const three = run([page({ roles: true, texts: [{ lineHeight: '1.50' }, { lineHeight: '1.63' }, { lineHeight: '2.00', hidden: true }] })]);
  assert.deepEqual(of(three, 'J1').map((f) => [f.value, f.message, f.hiddenOnly]), [
    ['16px (本文): 1.50 / 1.63 / 2.00', '同じ 16px の本文で行間が 3 種類', false],
  ]);
  const hidden = run([page({ roles: true, texts: [{ lineHeight: '1.50' }, { lineHeight: '2.00', hidden: true }] })]);
  assert.deepEqual(of(hidden, 'J1').map((f) => f.hiddenOnly), [true]);
});

test('J1: 操作 (control) の字は数えない。操作どうしで行間が違っても、本文と行間が違っても出さない', () => {
  const control = (lineHeight, selector) => ({ role: 'control', lineHeight, selector });
  const r = run([page({ roles: true, texts: [{ lineHeight: '1.63' }, control('1.50', '#submit'), control('2.00', 'label')] })]);
  assert.deepEqual(of(r, 'J1'), []);
  assert.equal(r.summary.lineHeights, 3);
  // 本文の J1 の例にも操作の字は入らない
  const body = run([page({ roles: true, texts: [{ lineHeight: '1.63' }, { lineHeight: '2.00' }, control('1.50', '#submit')] })]);
  assert.deepEqual(of(body, 'J1').map((f) => [f.value, f.examples.map((x) => x.value)]), [
    ['16px (本文): 1.63 / 2.00', ['body 16px/1.63', 'body 16px/2.00']],
  ]);
});

test('J1: stats.roleLineHeight の無い計測結果 (前の版の --json) では、今までどおり役割を見ずにサイズごとに数える', () => {
  const texts = [{ role: 'heading', lineHeight: '1.38', selector: 'h2' }, { lineHeight: '1.63' }];
  assert.deepEqual(of(run([page({ roles: true, texts })]), 'J1'), []);
  const old = run([page({ texts })]);
  assert.deepEqual(of(old, 'J1').map((f) => [f.value, f.message]), [['16px: 1.38 / 1.63', '同じ 16px で行間が 2 種類']]);
  assert.deepEqual(of(old, 'J1')[0].examples.map((x) => [x.value, x.selector]), [['16px/1.38', 'h2'], ['16px/1.63', 'p']]);
  // 1ページでも roleLineHeight が無ければ、役割を見ない
  const mixed = run([page({ roles: true, texts: texts.slice(0, 1) }), page({ url: 'http://127.0.0.1/a/', texts: texts.slice(1) })]);
  assert.deepEqual(of(mixed, 'J1').map((f) => f.value), ['16px: 1.38 / 1.63']);
});

test('J2: 日本語の本文の行間が 1.5 未満・2.0 超・normal なら指摘する', () => {
  const r = run([page({
    bodyTexts: [{ lineHeight: '1.30' }, { lineHeight: '2.10' }, { lineHeight: 'normal', selector: 'p.lead' }, { lineHeight: '1.30' }],
  })]);
  assert.deepEqual(of(r, 'J2').map((f) => [f.page, f.width, f.value, f.examples.length]), [
    ['http://127.0.0.1/', 1366, '1.30', 2],
    ['http://127.0.0.1/', 1366, '2.10', 1],
    ['http://127.0.0.1/', 1366, 'normal', 1],
  ]);
  assert.equal(of(r, 'J2')[2].examples[0].selector, 'p.lead');
});

test('J2: 1.5〜2.0 の行間、日本語でない段落、30 字未満の段落は指摘しない', () => {
  const r = run([page({
    bodyTexts: [
      { lineHeight: '1.50' },
      { lineHeight: '2.00' },
      { lineHeight: '1.20', jaRatio: 0.4 },
      { lineHeight: '1.20', chars: 29 },
    ],
  })]);
  assert.deepEqual(of(r, 'J2'), []);
});

test('J3: 日本語の本文で 1行 (min(字数, 内容の幅 ÷ font-size)) が 40 字を超えると指摘する', () => {
  const r = run([page({ bodyTexts: [{ contentWidth: 800, chars: 120 }, { contentWidth: 656, chars: 60, selector: 'li' }] })]);
  const [f] = of(r, 'J3');
  assert.deepEqual([f.page, f.width, f.value, f.hiddenOnly], ['http://127.0.0.1/', 1366, 50, false]);
  assert.deepEqual(f.examples.map((x) => [x.selector, x.lineChars]), [['p', 50], ['li', 41]]);
  const miss = run([page({
    bodyTexts: [
      { contentWidth: 640, chars: 120 }, // 1行 40 字
      { contentWidth: 1200, chars: 35 }, // 広い箱でも 35 字の文は 35 字
      { contentWidth: 1200, chars: 120, jaRatio: 0.3 }, // 日本語でない
    ],
  })]);
  assert.deepEqual(of(miss, 'J3'), []);
});

test('C1: 文字色の種類数をサイト全体・1ページで summary に出し、いくつあっても指摘にはしない', () => {
  const colors = (...cs) => cs.map((color) => ({ color }));
  const r = run([
    page({ texts: colors('rgb(0, 0, 0)', 'rgb(255, 0, 0)', 'rgb(0, 0, 255)') }),
    page({ url: 'http://127.0.0.1/a/', texts: colors('rgb(0, 128, 0)') }),
  ]);
  assert.equal(r.summary.colors, 4);
  assert.equal(r.summary.pageMax.colors, 3);
  assert.deepEqual(of(r, 'C1'), []);
  const many = run([page({ texts: Array.from({ length: 30 }, (_, i) => ({ color: `rgb(${i * 8}, 0, 0)` })) })]);
  assert.equal(many.summary.colors, 30);
  assert.deepEqual(of(many, 'C1'), []);
});

test('C2: ΔE (CIE76) が 3 未満の別の色の組を指摘し、透明度の違う色どうしは比べない', () => {
  const colors = (...cs) => cs.map((color) => ({ color }));
  const r = run([page({
    texts: colors('rgb(51, 51, 51)', 'rgb(53, 53, 53)', 'rgb(102, 102, 102)', 'rgba(0, 0, 0, 0.6)', 'rgba(2, 2, 2, 0.6)', 'rgb(0, 0, 0)', 'rgba(0, 0, 0, 0)'),
  })]);
  assert.deepEqual(of(r, 'C2').map((f) => [f.page, f.value]), [
    [null, 'rgb(51, 51, 51) / rgb(53, 53, 53)'],
    [null, 'rgba(0, 0, 0, 0.6) / rgba(2, 2, 2, 0.6)'],
  ]);
  assert.match(of(r, 'C2')[0].message, /^ΔE 0\.\d/);
  assert.deepEqual(of(run([page({ texts: colors('rgb(51, 51, 51)', 'rgb(102, 102, 102)', 'rgb(51, 102, 153)') })]), 'C2'), []);
});

test('C2: ΔE は小数1桁に切り捨てて出す (2.98 は 3.0 でなく 2.9)。判定は切り捨てる前の値', () => {
  // rgb(76, 76, 76) と rgb(83, 83, 83) は ΔE 2.98
  const r = run([page({ texts: [{ color: 'rgb(76, 76, 76)' }, { color: 'rgb(83, 83, 83)' }] })]);
  assert.deepEqual(of(r, 'C2').map((f) => [f.value, f.message]), [
    ['rgb(76, 76, 76) / rgb(83, 83, 83)', 'ΔE 2.9 の別の色 (3 未満)'],
  ]);
  // rgb(76, 76, 76) と rgb(84, 84, 84) は ΔE 3.4 なので出ない
  assert.deepEqual(of(run([page({ texts: [{ color: 'rgb(76, 76, 76)' }, { color: 'rgb(84, 84, 84)' }] })]), 'C2'), []);
});

// 組み合わせが n 種類のページ
const combos = (n, opts) => page({ ...opts, texts: Array.from({ length: n }, (_, i) => ({ fontSize: `${12 + i}px` })) });

test('P1: 組み合わせの数が、同じ幅のページの中央値の 1.5 倍を超えるページを指摘する', () => {
  const r = run([
    combos(4, { url: 'http://127.0.0.1/a/' }),
    combos(4, { url: 'http://127.0.0.1/b/' }),
    combos(10, { url: 'http://127.0.0.1/c/' }),
    // 390 幅は 390 幅どうしで比べる (中央値 4 の 1.5 倍 = 6 を超えない)
    combos(4, { url: 'http://127.0.0.1/a/', width: 390 }),
    combos(4, { url: 'http://127.0.0.1/b/', width: 390 }),
    combos(6, { url: 'http://127.0.0.1/c/', width: 390 }),
  ]);
  assert.deepEqual(of(r, 'P1').map((f) => [f.page, f.width, f.value, f.hiddenOnly]), [['http://127.0.0.1/c/', 1366, 10, false]]);
  // 例は同じ幅のほかのページに無い組み合わせ
  assert.equal(of(r, 'P1')[0].examples.length, 6);
});

test('P1: status 400 以上のページは、中央値の計算にも判定にも入れない', () => {
  const r = run([
    combos(4, { url: 'http://127.0.0.1/a/' }),
    combos(5, { url: 'http://127.0.0.1/b/' }),
    combos(10, { url: 'http://127.0.0.1/c/' }),
    combos(20, { url: 'http://127.0.0.1/gone/', status: 404 }),
    combos(20, { url: 'http://127.0.0.1/broken/', status: 500 }),
  ]);
  // 404・500 を入れると中央値は 10 で /c/ は出ず、20 の 2 ページが出る。入れなければ中央値 5 で /c/ だけ
  assert.deepEqual(of(r, 'P1').map((f) => [f.page, f.value]), [['http://127.0.0.1/c/', 10]]);
  assert.match(of(r, 'P1')[0].message, /中央値 5 /);
  // ほかの観点の集計には入れる
  assert.equal(r.summary.fontSizes, 20);
});

test('見えない文字だけから出た指摘には hiddenOnly: true が付く', () => {
  const r = run([page({
    texts: [
      { fontSize: '17px' },
      { fontSize: '9px', hidden: true, selector: '#menu' },
      { fontSize: '16px', lineHeight: '1.50', hidden: true },
      { color: 'rgb(53, 53, 53)', hidden: true },
    ],
    bodyTexts: [{ lineHeight: '1.20', hidden: true }, { lineHeight: '1.75', contentWidth: 800, hidden: true }],
  })]);
  const flags = (id) => of(r, id).map((f) => [f.value, f.hiddenOnly]);
  assert.deepEqual(flags('F3'), [['9px', true], ['17px', false]]);
  assert.deepEqual(flags('F7'), [['25.0%', true]]);
  assert.deepEqual(flags('J1'), [['16px: 1.50 / 1.75', true]]);
  assert.deepEqual(flags('J2'), [['1.20', true]]);
  assert.deepEqual(flags('J3'), [[50, true]]);
  assert.deepEqual(flags('C2'), [['rgb(51, 51, 51) / rgb(53, 53, 53)', true]]);
  assert.deepEqual(of(r, 'F3')[0].examples.map((x) => [x.selector, x.hidden]), [['#menu', true]]);

  // 見える文字だけで 8 種類を超えないなら F1 は hiddenOnly、超えるなら false
  const hiddenNinth = run([page({ texts: [...sizes(12, 14, 16, 18, 20, 24, 30, 36), { fontSize: '48px', hidden: true }] })]);
  assert.deepEqual(of(hiddenNinth, 'F1').map((f) => f.hiddenOnly), [true]);
  assert.deepEqual(of(run([page({ texts: [...sizes(12, 14, 16, 18, 20, 24, 30, 36, 48), { fontSize: '60px', hidden: true }] })]), 'F1')
    .map((f) => f.hiddenOnly), [false]);
});

// groups: 同じ id・value で page・width だけが違う指摘をまとめる
const A = 'http://127.0.0.1/', B = 'http://127.0.0.1/a/', C = 'http://127.0.0.1/b/';
const groupsOf = (r, id) => r.groups.filter((g) => g.id === id);

// kusamitori の再現: 11.2px のフッターが全ページ・2幅に、10px の札が記事 (C) だけに出る
const footer = { fontSize: '11.2px', chars: 17, selector: 'small' };
const badge = { fontSize: '10px', chars: 5, selector: 'span.badge' };
const kusamitori = () => [1366, 390].flatMap((width) => [
  page({ url: A, width, texts: [{ chars: 80 }, footer] }),
  page({ url: B, width, texts: [{ chars: 38 }, footer] }),
  page({ url: C, width, texts: [{ chars: 119 }, badge, footer] }),
]);

test('groups: 同じ id・value でページ・幅だけが違う指摘を1つにまとめ、{id, value, message, count, pages, widths, hiddenOnly, examples} の形で出す', () => {
  const r = run([
    page({ bodyTexts: [{ lineHeight: '1.30' }, { lineHeight: '1.30', selector: 'li' }, { lineHeight: '1.20' }] }),
    page({ url: B, bodyTexts: [{ lineHeight: '1.30' }] }),
    page({ url: B, width: 390, bodyTexts: [{ lineHeight: '1.30', selector: 'p.lead' }] }),
  ]);
  assert.ok(r.groups.length > 0);
  for (const g of r.groups) {
    assert.deepEqual(Object.keys(g), ['id', 'value', 'message', 'count', 'pages', 'widths', 'hiddenOnly', 'examples']);
  }
  const [lh130, lh120] = groupsOf(r, 'J2');
  assert.equal(groupsOf(r, 'J2').length, 2);
  // 要素の数がページ・幅で違うので、最小〜最大で出す。例はページ・幅ごとに1件
  assert.deepEqual({ ...lh130, examples: lh130.examples.map((x) => [x.page, x.width, x.selector]) }, {
    id: 'J2', value: '1.30', message: '日本語の本文の行間が 1.30 (1.5〜2.0 の外、1〜2 要素)', count: 3,
    pages: [A, B], widths: [1366, 390], hiddenOnly: false,
    examples: [[A, 1366, 'p'], [B, 1366, 'p'], [B, 390, 'p.lead']],
  });
  // 1件だけのグループは、指摘の説明・例のまま
  const [only] = of(r, 'J2').filter((f) => f.value === '1.20');
  assert.deepEqual(lh120, {
    id: 'J2', value: '1.20', message: only.message, count: 1, pages: [A], widths: [1366], hiddenOnly: false, examples: only.examples,
  });
});

test('groups を足しても findings は1件ずつのまま (件数と中身が変わらない)', () => {
  const input = kusamitori();
  const r = run(input);
  assert.deepEqual(Object.keys(r), ['summary', 'findings', 'groups']);
  assert.deepEqual(r.findings.map((f) => [f.id, f.page, f.width, f.value]), [
    ['F3', null, null, '10px'],
    ['F3', null, null, '11.2px'],
    ['F7', A, 1366, '17.5%'],
    ['F7', B, 1366, '30.9%'],
    ['F7', C, 1366, '15.6%'],
    ['F7', A, 390, '17.5%'],
    ['F7', B, 390, '30.9%'],
    ['F7', C, 390, '15.6%'],
  ]);
  const ex = (url, width, value, selector) => ({ page: url, width, value, selector, text: 'テキスト', hidden: false, placeholder: false });
  assert.deepEqual(of(r, 'F7')[2], {
    id: 'F7', page: C, width: 1366, value: '15.6%', message: '12px 未満の文字が 22 字 (全 141 字のうち。10px・11.2px)',
    hiddenOnly: false, examples: [ex(C, 1366, '10px', 'span.badge'), ex(C, 1366, '11.2px', 'small')],
  });
  assert.deepEqual(of(r, 'F7')[0].message, '12px 未満の文字が 17 字 (全 97 字のうち。11.2px)');
  // サイト全体の指摘は、そのまま1グループ (ページ・幅は無い)
  assert.deepEqual(groupsOf(r, 'F3').map((g) => [g.value, g.count, g.pages, g.widths, g.message]),
    of(r, 'F3').map((f) => [f.value, 1, [], [], f.message]));
  assert.deepEqual(groupsOf(r, 'F3').map((g) => g.examples), of(r, 'F3').map((f) => f.examples));
});

test('groups: F7 は 12px 未満の値ごとにまとめ、割合 (その値の字数 ÷ 全字数) は最小〜最大で出す', () => {
  const r = run(kusamitori());
  assert.deepEqual(groupsOf(r, 'F7').map((g) => [g.value, g.message, g.count, g.pages, g.widths, g.hiddenOnly]), [
    ['11.2px', '12px 未満の文字が 17 字 (全字数の 12.1%〜30.9%)', 6, [A, B, C], [1366, 390], false],
    ['10px', '12px 未満の文字が 5 字 (全字数の 3.5%)', 2, [C], [1366, 390], false],
  ]);
  // 例はその値の字だけで、ページ・幅ごとに1件 (最大5件)
  const [small, tag] = groupsOf(r, 'F7');
  assert.deepEqual(small.examples.map((x) => [x.page, x.width, x.value]),
    [[A, 1366, '11.2px'], [B, 1366, '11.2px'], [C, 1366, '11.2px'], [A, 390, '11.2px'], [B, 390, '11.2px']]);
  assert.deepEqual(tag.examples.map((x) => [x.page, x.width, x.selector]), [[C, 1366, 'span.badge'], [C, 390, 'span.badge']]);
  // 値ごとに数えるので、groups の count の合計は F7 の指摘の件数 (6) と合わない
  assert.equal(groupsOf(r, 'F7').reduce((n, g) => n + g.count, 0), 8);
});

const menu = (hidden) => ({ fontSize: '11px', chars: 5, selector: '#menu', hidden });

test('groups: まとめた指摘のうち1つでも見える文字から出ていれば hiddenOnly は false、全部見えない文字だけなら true', () => {
  const mixed = run([
    page({ texts: [{}, menu(true)] }),
    page({ url: B, texts: [{}, menu(true)] }),
    page({ width: 390, texts: [{}, menu(false)] }),
  ]);
  assert.deepEqual(of(mixed, 'F7').map((f) => f.hiddenOnly), [true, true, false]);
  const [g] = groupsOf(mixed, 'F7');
  assert.deepEqual([g.value, g.count, g.hiddenOnly], ['11px', 3, false]);
  // 例は見える文字のページ・幅を先に
  assert.deepEqual(g.examples.map((x) => [x.page, x.width, x.hidden]), [[A, 390, false], [A, 1366, true], [B, 1366, true]]);

  const hidden = run([page({ texts: [{}, menu(true)] }), page({ url: B, texts: [{}, menu(true)] })]);
  assert.deepEqual(groupsOf(hidden, 'F7').map((x) => [x.count, x.hiddenOnly]), [[2, true]]);

  // F7 の hiddenOnly は値ごと: 10px が見えない文字だけなら、11px が見えていても 10px のグループは true
  const perValue = run([page({ texts: [{}, menu(false), { fontSize: '10px', hidden: true }] })]);
  assert.deepEqual(of(perValue, 'F7').map((f) => f.hiddenOnly), [false]);
  assert.deepEqual(groupsOf(perValue, 'F7').map((x) => [x.value, x.hiddenOnly]), [['10px', true], ['11px', false]]);
});

test('groups: 値と字数の例 (F1・P1) は、まとめた指摘の例を同じ値を重ねずに交互に最大5件並べる', () => {
  // 記事 (/c/) が 1366・390 の両方で浮いている。見出しの組み合わせが幅で違う
  const article = (width, h1, h2) => page({
    url: 'http://127.0.0.1/c/', width,
    texts: [{ fontSize: '17px', chars: 77 }, { fontSize: h1, fontWeight: '700', chars: 10 }, { fontSize: h2, fontWeight: '700', chars: 8 },
      { fontSize: '10px', fontWeight: '700', chars: 5 }],
  });
  const r = run([1366, 390].flatMap((width) => [
    page({ url: A, width }), page({ url: B, width }),
    width === 1366 ? article(width, '34px', '24px') : article(width, '28px', '22px'),
  ]));
  const [g] = groupsOf(r, 'P1');
  assert.equal(groupsOf(r, 'P1').length, 1);
  assert.deepEqual([g.value, g.count, g.pages, g.widths], [4, 2, ['http://127.0.0.1/c/'], [1366, 390]]);
  assert.equal(g.message, '組み合わせが 4 種類 (幅 1366・390 の中央値 1 の 1.5 倍超)');
  assert.deepEqual(g.examples.map((x) => x.value), [
    '17px/400/Noto Sans JP', '34px/700/Noto Sans JP', '28px/700/Noto Sans JP', '24px/700/Noto Sans JP', '22px/700/Noto Sans JP',
  ]);
  // 1件だけなら、指摘の例をそのまま
  const one = run([page({ url: A }), page({ url: B }), article(1366, '34px', '24px')]);
  assert.deepEqual(groupsOf(one, 'P1')[0].examples, of(one, 'P1')[0].examples);
});

// 表・Markdown (src/report.js) に analyze の結果を直接渡す
const report = (pages) => {
  const m = measured(pages);
  return { ...m, ...analyze(m) };
};
// text を含む行のうち、サイト全体の指摘 (F3 など) の行を除いたもの
const rowsWith = (out, text) => out.split('\n').filter((l) => l.includes(text) && !/^(\| )?サイト全体/.test(l));

test('表と Markdown: まとめた指摘を1行ずつ出し、2件以上なら「N ページ・幅」とページの一覧を出す', () => {
  const pages = [1366, 390].flatMap((width) => [
    page({ url: A, width, texts: [{ chars: 80 }, footer] }),
    page({ url: B, width, texts: [{ chars: 38 }, footer] }),
  ]);
  const table = formatTable(report(pages));
  assert.match(table, /-- F7 小さすぎる字 \(1 件\) --/);
  const rows = rowsWith(table, '11.2px');
  assert.equal(rows.length, 1, table);
  assert.match(rows[0], /^4 ページ・幅: http:\/\/127\.0\.0\.1\/・http:\/\/127\.0\.0\.1\/a\/ +1366・390 +11\.2px +12px 未満の文字が 17 字 \(全字数の 17\.5%〜30\.9%\) /);
  const md = formatMarkdown(report(pages));
  assert.deepEqual(rowsWith(md, '| 11.2px |'),
    [`| 4 ページ・幅: ${A}・${B} | 1366・390 | 11.2px | 12px 未満の文字が 17 字 (全字数の 17.5%〜30.9%) | `
      + `11.2px small「テキスト」 @ ${A} (1366); 11.2px small「テキスト」 @ ${B} (1366); 11.2px small「テキスト」 @ ${A} (390); ほか 1 件 |`]);
  assert.ok(md.includes('### F7 小さすぎる字 (1 件)'), md);
});

test('表と Markdown: 全部の幅に出ていないページにだけ幅を添え、ページが多ければ先頭5件と「ほか N 件」', () => {
  // /a/ は 390 だけ、/b/ は 1366 だけ、/ は両方
  const md = formatMarkdown(report([
    page({ url: A, texts: [{}, menu(false)] }), page({ url: C, texts: [{}, menu(false)] }),
    page({ url: A, width: 390, texts: [{}, menu(false)] }), page({ url: B, width: 390, texts: [{}, menu(false)] }),
  ]));
  assert.ok(md.includes(`| 4 ページ・幅: ${A}・${C} (1366)・${B} (390) | 1366・390 | 11px |`), md);

  const urls = Array.from({ length: 7 }, (_, i) => `http://127.0.0.1/p${i}/`);
  const many = report(urls.map((url) => page({ url, texts: [{}, menu(false)] })));
  const list = `7 ページ・幅: ${urls.slice(0, 5).join('・')} ほか 2 件`;
  assert.deepEqual(rowsWith(formatMarkdown(many), '| 11px |').map((l) => l.startsWith(`| ${list} | 1366 | 11px |`)), [true]);
  assert.deepEqual(rowsWith(formatTable(many), '11px').map((l) => l.startsWith(`${list}  1366  11px`)), [true]);
});

test('表と Markdown: 見える指摘の行に見えない文字だけの指摘が混ざれば、見える文字が出ている幅を添えて見えない分の数を書き足す', () => {
  // スマホ用メニューの 11px が、1366 では display:none、390 では見える
  const r = report([1366, 390].flatMap((width) => [A, B].map((url) => page({ url, width, texts: [{}, menu(width === 1366)] }))));
  assert.deepEqual(groupsOf(r, 'F7').map((g) => [g.count, g.widths, g.hiddenOnly]), [[4, [1366, 390], false]]);
  const md = formatMarkdown(r);
  assert.ok(md.includes(`| 4 ページ・幅 (うち見えない文字だけ 2): ${A} (390)・${B} (390) | 1366・390 | 11px |`), md);
  // 見える指摘の節に出て、見えない文字だけの節には出ない (F3 の 11px も見える文字があるので同じ)
  assert.ok(!md.includes('見えない文字だけの指摘'), md);
  // 見える文字の無いページは「見えない」と添える
  const partly = formatMarkdown(report([
    page({ url: A, texts: [{}, menu(false)] }), page({ url: B, texts: [{}, menu(true)] }),
  ]));
  assert.ok(partly.includes(`| 2 ページ・幅 (うち見えない文字だけ 1): ${A}・${B} (見えない) | 1366 | 11px |`), partly);
  // 全部見えない文字だけなら、見えない文字だけの節に、数を書き足さずに出す
  const hidden = formatMarkdown(report([page({ url: A, texts: [{}, menu(true)] }), page({ url: B, texts: [{}, menu(true)] })]));
  assert.ok(hidden.slice(hidden.indexOf('## 見えない文字だけの指摘')).includes(`| 2 ページ・幅: ${A}・${B} | 1366 | 11px |`), hidden);
});

// テーマ (src/page/theme.js の形) を持つページ
const themed = (theme, opts) => ({ ...page(opts), theme: { colors: {}, sizes: {}, lengths: {}, skipped: [], ...theme } });

test('T2・T3・C3: theme の無いページ (段1 の計測結果) だけなら出さず、F3 は Tailwind の段のまま', () => {
  const r = run([page({ texts: sizes(16, 17) })]);
  assert.deepEqual(['T2', 'T3', 'C3'].flatMap((id) => of(r, id)), []);
  assert.deepEqual(of(r, 'F3').map((f) => f.value), ['17px']);
});

test('T2: テーマに色・文字サイズが無ければサイト全体で1件ずつ。テーマを読んだページが status 400 以上だけなら出さない', () => {
  const r = run([themed({ sizes: { '--text-base': '16px' } }), themed({}, { url: B })]);
  assert.deepEqual(of(r, 'T2').map((f) => [f.page, f.width, f.value, f.message, f.examples]), [
    [null, null, 'colors', 'テーマに色の定義が無いので、揃えようがない', []],
  ]);
  assert.deepEqual(of(run([themed({}, { status: 404 })]), 'T2'), []);
  assert.deepEqual(of(run([themed({}), themed({}, { url: B, status: 404 })]), 'T2').map((f) => f.value), ['colors', 'sizes']);
  // 色も文字サイズも無ければ F3 のまま、C3 は出さない
  const none = run([themed({}, { texts: [{ fontSize: '17px', color: 'rgb(1, 2, 3)' }] })]);
  assert.deepEqual([of(none, 'F3').map((f) => f.value), of(none, 'T3'), of(none, 'C3')], [['17px'], [], []]);
});

test('T3・C3: ページ (幅) ごとに、そのページのテーマ (無ければサイト全体のテーマ) と比べる。scale を渡せば F3', () => {
  const ink = 'rgb(51, 51, 51)', red = 'rgb(255, 0, 0)';
  const input = [
    themed({ sizes: { '--text-base': '16px' }, colors: { '--ink': ink } }, { texts: [{}, { fontSize: '20px', color: red }] }),
    themed({ sizes: { '--text-base': '16px', '--text-title': '20px' }, colors: { '--ink': ink, '--red': red } },
      { width: 390, texts: [{ fontSize: '20px', color: red }] }),
    // テーマを読めなかったページはサイト全体のテーマ (16px・20px、2色) と比べる
    themed({}, { url: B, texts: [{ fontSize: '20px', color: red }, { fontSize: '13px', hidden: true }] }),
  ];
  const r = run(input);
  assert.deepEqual(of(r, 'F3'), []);
  assert.deepEqual(of(r, 'T3').map((f) => [f.value, f.message, f.hiddenOnly, f.examples.map((x) => [x.page, x.width])]), [
    ['13px', 'テーマの目盛りに無いサイズ (1 ページ・幅に出ている)', true, [[B, 1366]]],
    ['20px', 'テーマの目盛りに無いサイズ (1 ページ・幅に出ている)', false, [[A, 1366]]],
  ]);
  assert.deepEqual(of(r, 'C3').map((f) => [f.value, f.message, f.examples.map((x) => [x.page, x.width])]), [
    [red, 'テーマの色に無い文字色 (1 ページ・幅に出ている)', [[A, 1366]]],
  ]);
  assert.deepEqual(of(run(input, { scale: [16] }), 'F3').map((f) => f.value), ['13px', '20px']);
  assert.deepEqual(of(run(input, { scale: [16] }), 'T3'), []);
});

test('T3: そのページ・幅の <html> の文字サイズ (theme.rootFontSize) も目盛りに入れる。テーマに文字サイズが無ければ F3 のまま', () => {
  // テーマに --text-base が無く、本文が <html> の既定の 16px
  const r = run([
    themed({ sizes: { '--text-sm': '14px' }, rootFontSize: 16 }, { texts: sizes(16, 14, 10) }),
    themed({ sizes: { '--text-sm': '14px' }, rootFontSize: 10 }, { url: B, texts: sizes(10, 16) }),
  ]);
  // 10px は B では目盛りにあるが A には無い。16px は A では目盛りにあるが B には無い
  assert.deepEqual(of(r, 'T3').map((f) => [f.value, f.examples.map((x) => x.page)]), [['10px', [A]], ['16px', [B]]]);
  // rootFontSize の無い計測結果は、テーマの目盛りだけと比べる
  assert.deepEqual(of(run([themed({ sizes: { '--text-sm': '14px' } }, { texts: sizes(16) })]), 'T3').map((f) => f.value), ['16px']);
  // テーマに文字サイズが無ければ、<html> の文字サイズがあっても T2 と F3 (Tailwind の段)
  const none = run([themed({ rootFontSize: 17 }, { texts: sizes(17) })]);
  assert.deepEqual([of(none, 'T2').map((f) => f.value), of(none, 'F3').map((f) => f.value), of(none, 'T3')], [['colors', 'sizes'], ['17px'], []]);
});

// 文字色 × 背景色の組 (src/page/measure.js の stats.colorPair) を足したページ。pairs は [組, 字数, 見えない字か]
const paired = (pairs, opts) => {
  const p = page(opts);
  for (const key of ['stats', 'hiddenStats', 'examples']) p[key].colorPair = {};
  for (const [pair, chars, hidden = false] of pairs) {
    p.stats.colorPair[pair] = chars;
    if (hidden) p.hiddenStats.colorPair[pair] = chars;
    p.examples.colorPair[pair] = [{ selector: 'p.date', text: 'テキスト', hidden, placeholder: false }];
  }
  return p;
};

test('C4: 組ごとに WCAG の比を出し、4.5 未満 (大きい字は 3 未満) の組を比の低い順に、ページが複数でも1件で出す', () => {
  const dim = 'rgb(154, 161, 155) on rgb(242, 241, 234)';
  const r = run([
    paired([
      [dim, 20],
      ['rgb(118, 118, 118) on rgb(255, 255, 255)', 5], // 4.54:1
      ['rgb(148, 148, 148) on rgb(255, 255, 255) (large)', 10], // 3.03:1 の大きい字
      ['rgb(170, 170, 170) on rgb(255, 255, 255) (large)', 4], // 2.32:1 の大きい字
      ['rgb(200, 200, 200) on rgb(255, 255, 255)', 3, true],
      ['rgb(255, 255, 255) on (unknown)', 7],
    ]),
    paired([[dim, 6], ['rgb(255, 255, 255) on (unknown)', 2]], { url: B }),
  ]);
  assert.deepEqual(of(r, 'C4').map((f) => [f.page, f.value, f.message, f.hiddenOnly]), [
    [null, 'rgb(200, 200, 200) on rgb(255, 255, 255)', 'コントラスト 1.6:1 (4.5:1 未満、1 ページ・幅に出ている)', true],
    [null, 'rgb(170, 170, 170) on rgb(255, 255, 255)', 'コントラスト 2.3:1 (大きい字で 3:1 未満、1 ページ・幅に出ている)', false],
    [null, dim, 'コントラスト 2.3:1 (4.5:1 未満、2 ページ・幅に出ている)', false],
  ]);
  assert.deepEqual(of(r, 'C4')[2].examples.map((x) => [x.page, x.value]), [[A, dim], [B, dim]]);
  assert.equal(r.summary.c4Skipped, 9);
  assert.equal(run([page()]).summary.c4Skipped, 0);
});

test('C4: 比は小数1桁に切り捨てて出す (4.48 は 4.5 でなく 4.4)。判定は切り捨てる前の値', () => {
  const r = run([paired([
    ['rgb(119, 119, 119) on rgb(255, 255, 255)', 5], // 4.48:1
    ['rgb(118, 118, 118) on rgb(255, 255, 255)', 5], // 4.54:1
  ])]);
  assert.deepEqual(of(r, 'C4').map((f) => [f.value, f.message]), [
    ['rgb(119, 119, 119) on rgb(255, 255, 255)', 'コントラスト 4.4:1 (4.5:1 未満、1 ページ・幅に出ている)'],
  ]);
});

test('表と Markdown: T2・T3・C3・C4 の節に観点の名前を出す', () => {
  const pages = [
    themed({ sizes: { '--text-base': '16px' }, colors: { '--ink': 'rgb(51, 51, 51)' } }, { texts: [{}, { fontSize: '17px', color: 'rgb(1, 2, 3)' }] }),
    { ...paired([['rgb(154, 161, 155) on rgb(242, 241, 234)', 5]], { url: B }), theme: { colors: {}, sizes: {}, lengths: {}, skipped: [] } },
  ];
  const md = formatMarkdown(report(pages));
  for (const heading of ['### T3 テーマ外のサイズ (1 件)', '### C3 テーマ外の色 (1 件)', '### C4 コントラスト (1 件)']) {
    assert.ok(md.includes(heading), md);
  }
  assert.ok(formatTable(report([themed({})])).includes('-- T2 テーマに無い性質 (2 件) --'));
  assert.doesNotMatch(md, /undefined/);
});
