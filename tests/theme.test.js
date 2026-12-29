import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { runCli, serve } from './helpers.js';

// テーマ (CSS 変数) を持つサイト (fixtures/theme/)。theme.css は同じオリジン、remote.css は別のオリジン (localhost) から読む。
// root10.html はルートの文字サイズが 10px (62.5%) のページ。tailwind.html は --text-base が無く、本文が <html> の既定の 16px のページ
let server, run;
const url = (name) => `${server.origin}/theme/${name}`;
const pageOf = (name, width = 1366) => {
  const p = run.json.pages.find((x) => x.url === url(name) && x.width === width);
  assert.ok(p, `${name} (${width}) が pages に無い`);
  return p;
};
const of = (r, id) => r.json.findings.filter((f) => f.id === id);
const where = (f) => f.examples.map((x) => [x.page, x.width, x.selector]);

before(async () => {
  server = await serve();
  run = await runCli([url('index.html'), url('root10.html'), '--json']);
}, { timeout: 60_000 });
after(() => server.close());

test(':root の --color-* と --text-* を、各ページ・幅の theme.colors (rgb()) と theme.sizes (px) に読む', () => {
  assert.deepEqual(run.json.errors, []);
  // 画面の文字色と同じ方法で rgb() にそろえるので、var(--color-accent) の oklch のリンクの色と一致する
  const p = pageOf('index.html');
  const [accent] = Object.entries(p.examples.color).find(([, xs]) => xs.some((x) => x.selector === 'a'));
  assert.match(accent, /^rgb\(\d+, \d+, \d+\)$/);
  for (const width of [1366, 390]) {
    const { theme } = pageOf('index.html', width);
    assert.deepEqual(Object.keys(theme), ['colors', 'sizes', 'lengths', 'rootFontSize', 'skipped']);
    assert.deepEqual(theme.colors, {
      '--color-ink': 'rgb(51, 51, 51)', // .dark の値ではない
      '--color-accent': accent,
      '--color-link': accent, // var() は解けた値
      '--foreground': 'rgb(2, 8, 23)', // 成分だけの hsl
      '--brand-rgb': 'rgb(37, 99, 235)', // 成分だけの rgb
      '--color-remote': 'rgb(15, 118, 110)', // 中を読めない別オリジンのシートの値も、計算値から取れる
    });
    // 文字サイズは px。@media で変わる値・clamp() はその幅の値。行間・太さ (font-size にならない値) と --tw-* は入らない
    assert.deepEqual(theme.sizes, {
      '--text-sm': '14px', '--text-note': '15px', '--text-base': '16px',
      '--text-title': width === 1366 ? '24px' : '20px', '--text-fluid': width === 1366 ? '21.66px' : '16px',
      '--text-remote': '30px',
    });
    assert.deepEqual(theme.lengths, {
      '--text-sm': '0.875rem', '--text-note': '0.9375rem', '--text-base': '1rem',
      '--text-title': width === 1366 ? '1.5rem' : '1.25rem', '--spacing-4': '1rem', '--text-remote': '1.875rem',
    });
  }
});

test('rem・em は、そのページの <html> の文字サイズで px に直す (ルートが 10px なら 1.6rem は 16px)', () => {
  for (const width of [1366, 390]) {
    assert.deepEqual(pageOf('root10.html', width).theme.sizes, { '--fs-body': '16px', '--fs-small': '12px' });
  }
});

test('<html> の文字サイズを theme.rootFontSize (px) に残し、T3 の目盛りに足す (ルートが 10px なら 10px の字は T3 に出ない)', () => {
  for (const width of [1366, 390]) {
    assert.equal(pageOf('index.html', width).theme.rootFontSize, 16);
    const p = pageOf('root10.html', width);
    assert.equal(p.theme.rootFontSize, 10);
    // テーマの目盛りは 16px・12px だけで、10px の字 (.note) がある
    assert.deepEqual(Object.values(p.theme.sizes), ['16px', '12px']);
    assert.deepEqual(p.examples.fontSize['10px'].map((x) => x.selector), ['p.note']);
  }
  assert.deepEqual(of(run, 'T3').filter((f) => f.value === '10px'), []);
});

test('テーマに --text-base が無くても (Tailwind v4)、本文が <html> の既定の 16px なら T3 に出ない。目盛りに無いサイズは出る', async () => {
  const r = await runCli([url('tailwind.html'), '--json']);
  assert.equal(r.code, 2, r.stderr);
  for (const width of [1366, 390]) {
    const p = r.json.pages.find((x) => x.width === width);
    assert.deepEqual(p.theme.sizes, { '--text-sm': '14px', '--text-2xl': '24px' });
    assert.equal(p.theme.rootFontSize, 16);
    assert.deepEqual(p.examples.fontSize['16px'].map((x) => x.selector), ['p']);
  }
  assert.deepEqual(of(r, 'T2'), []);
  assert.deepEqual(of(r, 'F3'), []);
  assert.deepEqual(of(r, 'T3').map((f) => [f.page, f.value]), [[null, '13px']]);
});

test('別オリジンで読めないスタイルシートがあっても止まらず、その URL が theme.skipped に入る (同じオリジンのシートは入らない)', () => {
  assert.equal(run.code, 2, run.stderr);
  const remote = `http://localhost:${new URL(server.origin).port}/theme/remote.css`;
  for (const width of [1366, 390]) {
    assert.deepEqual(pageOf('index.html', width).theme.skipped, [remote]);
    assert.deepEqual(pageOf('root10.html', width).theme.skipped, []);
  }
});

test('テーマに文字サイズの目盛りがあれば F3 の代わりに T3: 目盛りに無いサイズは出て、目盛りにあるサイズは出ない', () => {
  assert.deepEqual(of(run, 'F3'), []);
  assert.deepEqual(of(run, 'T2'), []);
  const t3 = of(run, 'T3');
  // 15px (Tailwind の段には無いがテーマにある)・14px・16px・24px は出ない。18px (Tailwind の段にはある) は出る
  assert.deepEqual(t3.map((f) => [f.page, f.value, f.hiddenOnly]), [[null, '13px', false], [null, '18px', false], [null, '20px', false]]);
  // ページ・幅ごとのテーマと比べる: 20px は 390 幅では --text-title にあるので、1366 幅だけ
  assert.deepEqual(where(t3[2]), [[url('index.html'), 1366, 'h2']]);
  assert.match(t3[2].message, /1 ページ・幅に出ている/);
  assert.deepEqual(where(t3[0]), [[url('index.html'), 1366, 'p.date'], [url('index.html'), 390, 'p.date']]);
});

test('--scale を渡すと、テーマに目盛りがあっても T3 ではなく F3 で判定する', async () => {
  const r = await runCli([url('index.html'), '--scale', '14,16', '--json']);
  assert.equal(r.code, 2, r.stderr);
  assert.deepEqual(of(r, 'T3'), []);
  assert.deepEqual(of(r, 'F3').map((f) => f.value), ['13px', '15px', '18px', '20px', '24px']);
});

test('C3: テーマの色に無い文字色が出る (透明度まで同じ色だけを一致とみなす)', () => {
  const c3 = of(run, 'C3');
  // #333333 (--color-ink)・リンク (--color-link)・hsl(var(--foreground)) は出ない。--color-ink に透明度を足した色は出る
  assert.deepEqual(c3.map((f) => [f.page, f.value, f.hiddenOnly]), [[null, 'rgb(154, 161, 155)', false], [null, 'rgba(51, 51, 51, 0.6)', false]]);
  assert.deepEqual(where(c3[1]), [[url('index.html'), 1366, 'p.muted'], [url('index.html'), 390, 'p.muted']]);
  assert.match(c3[1].message, /^テーマの色に無い文字色 \(2 ページ・幅に出ている\)$/);
});
