// --version と -h / --help: 測らずに版・ヘルプを stdout に出して終了コード 0。誤りのときは今までどおり stderr に USAGE で 1
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture, runCli } from './helpers.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));

const USAGE_LINES = [/^usage: styleruler <url\|file\|\/path>\.\.\. \[--serve <dir>\].*\[--json \| --markdown\]$/m,
  /^ {7}styleruler src <dir> \[--min-token-ratio <0〜1>\] \[--json \| --markdown\]$/m];

test('--version は package.json の version だけを1行で stdout に出し、終了コード 0。ほかの引数があっても版だけ', async () => {
  for (const args of [['--version'], ['--version', '--nope'], ['https://example.com/', '--version', '--json'],
    ['src', fixture('source'), '--version'], ['--help', '--version']]) {
    const r = await runCli(args, { json: false });
    assert.equal(r.code, 0, args.join(' '));
    assert.equal(r.stdout, `${pkg.version}\n`, args.join(' '));
    assert.equal(r.stderr, '', args.join(' '));
  }
});

test('-h・--help・src -h・src --help は同じヘルプ (USAGE の2行・例 3つ・終了コード) を stdout に出し、終了コード 0', async () => {
  const runs = await Promise.all([['-h'], ['--help'], ['src', '-h'], ['src', '--help']].map((args) => runCli(args, { json: false })));
  for (const r of runs) {
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stderr, '');
    assert.equal(r.stdout, runs[0].stdout);
  }
  const help = runs[0].stdout;
  for (const line of USAGE_LINES) assert.match(help, line);
  // 例は sitemap を測る・build したフォルダを --serve で測る・--baseline で比べるの3つ
  const examples = help.split('\n').filter((l) => /^ {2}styleruler /.test(l));
  assert.equal(examples.length, 3, help);
  assert.ok(examples[0].includes('--sitemap') && !examples[0].includes('--serve'), examples[0]);
  assert.ok(examples[1].includes('--serve') && !examples[1].includes('--baseline'), examples[1]);
  assert.ok(examples[2].includes('--baseline'), examples[2]);
  assert.match(help, /^終了コード: 0 = .+ \/ 2 = .+ \/ 1 = .+$/m);
});

test('知らないオプション・引数なしは、今までどおり stderr にメッセージと USAGE を出して終了コード 1 (ヘルプの例は出さない)', async () => {
  const runs = await Promise.all([['--nope'], [], ['src', '--nope']].map((args) => runCli(args, { json: false })));
  for (const r of runs) {
    assert.equal(r.code, 1, r.stderr);
    assert.equal(r.stdout, '');
    for (const line of USAGE_LINES) assert.match(r.stderr, line);
    assert.ok(!r.stderr.includes('例:'), r.stderr);
  }
  assert.match(runs[0].stderr, /^styleruler: Unknown option '--nope'/m);
  assert.match(runs[1].stderr, /^styleruler: URL・ファイル・--sitemap のどれかを指定してください$/m);
  assert.match(runs[2].stderr, /^styleruler: Unknown option '--nope'/m);
});
