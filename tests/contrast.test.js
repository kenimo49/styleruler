import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, runCli } from './helpers.js';

// 文字色 × 背景色の組 (stats.colorPair) と C4
let run;
const page = () => run.json.pages[0];
const selectors = (key) => (page().examples.colorPair[key] ?? []).map((x) => x.selector);
const of = (id) => run.json.findings.filter((f) => f.id === id);
const WHITE = 'rgb(255, 255, 255)';

before(async () => {
  run = await runCli([fixture('contrast.html'), '--widths', '1366', '--json']);
}, { timeout: 60_000 });

test('背景がグラデーションの上の文字と、祖先でない層 (カバーの背景・画像・::before) が重なる文字は C4 で判定せず、字数が summary.c4Skipped に入る', () => {
  assert.equal(run.code, 2, run.stderr);
  const skipped = `${WHITE} on (unknown)`;
  assert.deepEqual(selectors(skipped), ['p', 'p', 'h2', 'p']);
  assert.deepEqual(page().examples.colorPair[skipped].map((x) => x.text), ['グラデーション', 'カバー', '写真', 'ヒーロー']);
  assert.equal(run.json.summary.c4Skipped, 7 + 3 + 2 + 4);
  // 判定しない白い字は、白地の上として C4 に出ない
  assert.ok(!of('C4').some((f) => f.value.startsWith(`${WHITE} on`)), JSON.stringify(of('C4')));
  // 文字に重ならない ::before (箇条書きの点) は判定を止めない
  assert.deepEqual(selectors(`rgb(31, 41, 55) on ${WHITE}`), ['li']);
});

test('透明度のある文字色・背景色は下の背景に重ねてから組にする', () => {
  // rgba(0, 0, 0, 0.38) の字は白地の上で rgb(158, 158, 158)。半透明の白は #2563eb の上で rgb(146, 177, 245)
  assert.deepEqual(selectors(`rgb(158, 158, 158) on ${WHITE}`), ['p.soft']);
  assert.deepEqual(selectors('rgb(31, 41, 55) on rgb(146, 177, 245)'), ['p']);
});

test('C4: WCAG の比が 4.5 未満の組を比の低い順に1件ずつ出し、大きい字 (24px 以上・18.66px 以上の太字) は 3 未満だけ', () => {
  const c4 = of('C4');
  assert.deepEqual(c4.map((f) => [f.page, f.width, f.value, f.hiddenOnly]), [
    [null, null, `rgb(158, 158, 158) on ${WHITE}`, false],
    [null, null, `rgb(148, 148, 148) on ${WHITE}`, false],
  ]);
  assert.match(c4[0].message, /^コントラスト 2\.68:1 \(4\.5:1 未満、1 ページ・幅に出ている\)$/);
  // 3.03:1 の灰色: 普通の字は出て、同じ組の大きい字 (24px・19px の太字) は例に入らない
  assert.match(c4[1].message, /^コントラスト 3\.03:1 /);
  assert.deepEqual(c4[1].examples.map((x) => x.selector), ['p.gray']);
  assert.deepEqual(selectors(`rgb(148, 148, 148) on ${WHITE} (large)`), ['p.gray.big', 'p.gray.bold']);
});
