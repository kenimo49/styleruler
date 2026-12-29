import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { fixture, runCli } from './helpers.js';

const PROPS = ['fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'letterSpacing', 'color', 'combo', 'sizeLineHeight', 'roleLineHeight', 'colorPair'];
const FILES = ['basic.html', 'hidden.html', 'colors.html', 'lazy.html'];

let run;
const pageOf = (name, width = 1366) => {
  const url = pathToFileURL(fixture(name)).href;
  const p = run.json.pages.find((x) => x.url === url && x.width === width);
  assert.ok(p, `${name} (${width}) が pages に無い`);
  return p;
};

before(async () => {
  // --widths を付けない (既定の 1366 と 390)。--delay を長くしても file:// は待たない
  run = await runCli([...FILES.map(fixture), '--delay', '600000', '--json']);
}, { timeout: 60_000 });

test('--json で version・generatedAt・widths・pages・errors・summary・findings・groups の形を出し、指摘があるので終了コードは 2', () => {
  assert.equal(run.code, 2, run.stderr);
  const r = run.json;
  assert.deepEqual(Object.keys(r), ['version', 'generatedAt', 'widths', 'pages', 'errors', 'summary', 'findings', 'groups']);
  assert.equal(r.version, 1);
  assert.match(r.generatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.deepEqual(r.widths, [1366, 390]);
  assert.deepEqual(r.errors, []);
  for (const p of r.pages) {
    assert.deepEqual(Object.keys(p), ['url', 'width', 'status', 'totalChars', 'hiddenChars', 'stats', 'hiddenStats', 'examples', 'bodyTexts', 'theme']);
    assert.equal(p.status, 200);
    for (const key of ['stats', 'hiddenStats', 'examples']) assert.deepEqual(Object.keys(p[key]), PROPS);
  }
});

test('--widths を指定しないと、1つのページが width 1366 と 390 の2件出る', () => {
  const url = pathToFileURL(fixture('basic.html')).href;
  assert.deepEqual(run.json.pages.filter((p) => p.url === url).map((p) => p.width), [1366, 390]);
  assert.equal(run.json.pages.length, FILES.length * 2);
  // 幅ごとに別の context で開いている (390px では media query で 20px になる)
  assert.equal(pageOf('basic.html', 1366).stats.fontSize['18px'], 5);
  assert.equal(pageOf('basic.html', 390).stats.fontSize['20px'], 5);
});

test('本文 17px・<small> の 11.2px・10px の札が文字数つきで出る', () => {
  for (const width of [1366, 390]) {
    const { stats } = pageOf('basic.html', width);
    assert.equal(stats.fontSize['17px'], 16);
    assert.equal(stats.fontSize['11.2px'], 17);
    assert.equal(stats.fontSize['10px'], 5);
  }
  const p = pageOf('basic.html');
  assert.deepEqual(p.examples.fontSize['10px'], [
    { selector: 'span.badge', text: '根拠：計測', hidden: false, placeholder: false },
  ]);
  assert.equal(p.stats.fontFamily['Noto Sans JP'], 50);
  assert.equal(p.stats.fontWeight['700'], 5);
  assert.equal(p.stats.lineHeight['1.75'], 50);
  assert.equal(p.stats.letterSpacing.normal, 58);
  assert.equal(p.stats.color['rgb(51, 51, 51)'], 45);
  assert.equal(p.stats.combo['17px/400/Noto Sans JP'], 16);
  assert.equal(p.stats.combo['10px/700/Noto Sans JP'], 5);
});

test('script・style・noscript・template・svg・<head> の中は数えない', () => {
  const p = pageOf('basic.html');
  assert.equal(p.totalChars, 16 + 17 + 5 + 7 + 8 + 5);
  const texts = PROPS.flatMap((prop) => Object.values(p.examples[prop]).flat().map((x) => x.text));
  for (const t of ['スクリプト', 'スタイル', 'テンプレート', '図の', '基本の値']) {
    assert.ok(!texts.some((x) => x.includes(t)), t);
  }
});

test('display:none の中の 9px の文字が数えられ、例は hidden: true', () => {
  const p = pageOf('basic.html');
  assert.equal(p.stats.fontSize['9px'], 7);
  assert.equal(p.hiddenStats.fontSize['9px'], 7);
  assert.equal(p.hiddenChars, 7);
  assert.deepEqual(p.examples.fontSize['9px'], [
    { selector: '#menu', text: '隠れたメニュー', hidden: true, placeholder: false },
  ]);
  // 見えない文字だけを数えた hiddenStats には、見える文字の値は出ない
  assert.equal(p.hiddenStats.fontSize['17px'], undefined);
});

test('textarea の placeholder の文字が数えられ、例は placeholder: true', () => {
  const p = pageOf('basic.html');
  assert.equal(p.stats.fontSize['13px'], 8);
  assert.equal(p.stats.color['rgb(154, 161, 155)'], 5 + 8);
  assert.deepEqual(p.examples.fontSize['13px'], [
    { selector: '#memo', text: 'ここにメモを書く', hidden: false, placeholder: true },
  ]);
});

test('visibility:hidden・大きさ0・閉じた details の中は hidden、summary・開いた details・display:contents は見える', () => {
  const p = pageOf('hidden.html');
  const hiddenOf = (size) => p.examples.fontSize[size].map((x) => [x.selector, x.hidden]);
  assert.deepEqual(hiddenOf('16px'), [['#shown', false]]);
  assert.deepEqual(hiddenOf('15px'), [['#vis', true]]);
  assert.deepEqual(hiddenOf('21px'), [['#back', false]]);
  assert.deepEqual(hiddenOf('14px'), [['#clip', true]]);
  assert.deepEqual(hiddenOf('13px'), [['#zero', true]]);
  assert.deepEqual(hiddenOf('12px'), [['#summary', false], ['summary', false]]);
  assert.deepEqual(hiddenOf('11px'), [['#closed', true]]);
  assert.deepEqual(hiddenOf('18px'), [['#opened', false]]);
  assert.deepEqual(hiddenOf('19px'), [['#contents', false]]);
  // 値が入っている input の placeholder は出ないので hidden
  assert.deepEqual(p.examples.fontSize['20px'], [
    { selector: '#filled', text: '値あり', hidden: true, placeholder: true },
  ]);
  assert.equal(p.totalChars, 38);
  assert.equal(p.hiddenChars, 4 + 4 + 4 + 5 + 3);
  assert.deepEqual(p.hiddenStats.fontSize, { '15px': 4, '14px': 4, '13px': 4, '11px': 5, '20px': 3 });
});

test('色は 8bit の rgb()/rgba() にそろえる (oklch・oklab・display-p3)', () => {
  assert.deepEqual(pageOf('colors.html').stats.color, {
    'rgb(51, 102, 153)': 3,
    'rgb(106, 114, 130)': 2,
    'rgba(0, 0, 0, 0.6)': 3,
    'rgb(255, 0, 0)': 3,
  });
});

test('最下部までスクロールしてから測るので、遅延描画の文字も数える', () => {
  assert.equal(pageOf('lazy.html').stats.fontSize['15px'], 7);
});

const runRoles = (...names) => Promise.all(names.map((name) => runCli([fixture(`roles/${name}`), '--widths', '1366', '--json'])));
const J1 = (r) => r.json.findings.filter((f) => f.id === 'J1');

test('文字ごとに役割 (見出し・本文・操作) を決め、"<役割> <サイズ>/<行間>" の組を roleLineHeight に数える。J1 は同じ役割の中で比べる', async () => {
  const [heading, body] = await runRoles('heading.html', 'body.html');

  // 同じ 16px の h2 (1.375) と p (1.625) だけのページ: 役割で分けているので J1 は出ない
  const [h] = heading.json.pages;
  assert.deepEqual(Object.keys(h.stats.sizeLineHeight), ['16px/1.38', '16px/1.63']);
  assert.deepEqual(Object.keys(h.stats.roleLineHeight), ['heading 16px/1.38', 'body 16px/1.63']);
  assert.deepEqual(h.examples.roleLineHeight['heading 16px/1.38'].map((x) => x.selector), ['h2', 'h2']);
  assert.deepEqual(J1(heading), []);

  // 同じ 16px の p が 1.625 と 2.0: 本文の J1 が1件
  assert.deepEqual(J1(body).map((f) => [f.value, f.message]), [['16px (本文): 1.63 / 2.00', '同じ 16px の本文で行間が 2 種類']]);
  assert.deepEqual(J1(body)[0].examples.map((x) => [x.value, x.selector]), [['body 16px/1.63', 'p'], ['body 16px/2.00', 'p.loose']]);
  // p の中の font-weight: 700 の span は、ブロック (p) が太字でないので本文に数える
  const [b] = body.json.pages;
  assert.deepEqual(Object.keys(b.stats.roleLineHeight), ['body 16px/1.63', 'body 16px/2.00']);
  assert.deepEqual(b.examples.roleLineHeight['body 16px/1.63'].map((x) => [x.selector, x.text]), [
    ['p', '本文の行間は 1.625 です。'], ['span.strong', '太字の札'],
  ]);
});

test('J1 の見出しの太さはブロックで見る: 太字 (700) のブロックは見出し、本文の段落の中の太字 (b) は本文に数え、見出しの J1 を作らない', async () => {
  const [bold] = await runRoles('bold.html');
  const [p] = bold.json.pages;
  // display: block の span と p が font-weight: 700 (1.375) なら見出し、行間 2.0 の p の中の b は本文
  assert.deepEqual(p.stats.roleLineHeight, { 'heading 16px/1.38': 12, 'body 16px/2.00': 25 });
  assert.deepEqual(p.examples.roleLineHeight['heading 16px/1.38'].map((x) => x.selector), ['span.title', 'p.lead']);
  assert.deepEqual(p.examples.roleLineHeight['body 16px/2.00'].map((x) => [x.selector, x.text]), [
    ['p', '本文の行間は 2 です。'], ['b', '本文の中の太字'],
  ]);
  // b を見出しに数えると「16px の見出しで 1.38 / 2.00」になるが、本文なので J1 は出ない
  assert.deepEqual(J1(bold), []);
});

test('自分か祖先が button・label・summary・[role=button] などの字 (placeholder も) は roleLineHeight で control に数え、J1 には出さない', async () => {
  const [control] = await runRoles('control.html');
  const [p] = control.json.pages;
  assert.deepEqual(Object.keys(p.stats.roleLineHeight).sort(), ['body 16px/1.63', 'control 16px/1.50', 'control 16px/normal']);
  assert.deepEqual(p.examples.roleLineHeight['control 16px/1.50'].map((x) => [x.selector, x.text]), [
    ['label.font-bold', '名前'], ['#submit', '送る'], ['b', '消す'], ['summary.flex', 'くわしく'],
  ]);
  assert.deepEqual(p.examples.roleLineHeight['control 16px/normal'].map((x) => [x.selector, x.placeholder]), [['input', true]]);
  // 開いた details の中の p は本文のまま
  assert.deepEqual(p.examples.roleLineHeight['body 16px/1.63'].map((x) => x.text), ['本文の行間は 1.625 です。', '開いた中身は本文です。']);
  // 操作 (1.50) と本文 (1.63) は比べないので、同じ 16px でも J1 は出ない
  assert.deepEqual(Object.keys(p.stats.sizeLineHeight).sort(), ['16px/1.50', '16px/1.63', '16px/normal']);
  assert.deepEqual(J1(control), []);
});

test('読み込めない URL は errors に入り、他のページの結果は出て、終了コードは 1', async () => {
  const missing = fixture('missing.html');
  const r = await runCli([fixture('basic.html'), missing, '--json']);
  assert.equal(r.code, 1);
  assert.deepEqual(r.json.pages.map((p) => p.width), [1366, 390]);
  assert.ok(r.json.pages.every((p) => p.url === pathToFileURL(fixture('basic.html')).href));
  assert.deepEqual(r.json.errors.map((e) => [e.url, e.width]), [
    [pathToFileURL(missing).href, 1366],
    [pathToFileURL(missing).href, 390],
  ]);
  for (const e of r.json.errors) assert.match(e.message, /ERR_FILE_NOT_FOUND/);
});
