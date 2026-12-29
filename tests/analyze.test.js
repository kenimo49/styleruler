// src/analyze.js に計測結果の JSON を直接渡す (ブラウザを使わない)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';

const PROPS = ['fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'letterSpacing', 'color', 'combo', 'sizeLineHeight'];
const TEXT = {
  fontSize: '16px', fontFamily: 'Noto Sans JP', fontWeight: '400', lineHeight: '1.75', letterSpacing: 'normal',
  color: 'rgb(51, 51, 51)', chars: 10, hidden: false, selector: 'p',
};
const BODY = { selector: 'p', fontSize: '16px', lineHeight: '1.75', contentWidth: 576, chars: 120, jaRatio: 0.9, hidden: false };

// 文字の並びから、src/page/measure.js と同じ形のページを作る
function page({ url = 'http://127.0.0.1/', width = 1366, status = 200, texts = [{}], bodyTexts = [] } = {}) {
  const byProp = () => Object.fromEntries(PROPS.map((p) => [p, {}]));
  const stats = byProp(), hiddenStats = byProp(), examples = byProp();
  let totalChars = 0, hiddenChars = 0;
  for (const t of texts) {
    const x = { ...TEXT, ...t };
    const values = {
      ...Object.fromEntries(PROPS.map((p) => [p, x[p]])),
      combo: `${x.fontSize}/${x.fontWeight}/${x.fontFamily}`,
      sizeLineHeight: `${x.fontSize}/${x.lineHeight}`,
    };
    totalChars += x.chars;
    if (x.hidden) hiddenChars += x.chars;
    for (const p of PROPS) {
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

const run = (pages, opts) => analyze({
  version: 1, generatedAt: '2026-12-29T00:00:00.000Z', widths: [...new Set(pages.map((p) => p.width))], pages, errors: [],
}, opts);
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
