// --output <file>: 標準出力は変えずに、--json と同じ結果の JSON をファイルにも書く (次の --baseline に渡せる)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture, runCli } from './helpers.js';

// 指摘のあるサイト (--baseline なしなら終了コード 2)
const PAGES = ['index.html', 'learn.html', 'article.html'].map((name) => fixture(`kusamitori/${name}`));

let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), 'styleruler-output-')); });
after(() => rmSync(dir, { recursive: true, force: true }));

const withoutTime = ({ generatedAt, ...rest }) => rest;
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

test('--output を付けても標準出力 (表・Markdown・JSON) は付けないときと同じで、ファイルには --json と同じ中身を書く', async () => {
  const files = { table: join(dir, 'table.json'), markdown: join(dir, 'markdown.json'), json: join(dir, 'json.json') };
  const [table, tableOut, markdown, markdownOut, json, jsonOut] = await Promise.all([
    runCli(PAGES, { json: false }),
    runCli([...PAGES, '--output', files.table], { json: false }),
    runCli([...PAGES, '--markdown'], { json: false }),
    runCli([...PAGES, '--markdown', '--output', files.markdown], { json: false }),
    runCli([...PAGES, '--json']),
    runCli([...PAGES, '--json', '--output', files.json]),
  ]);
  for (const r of [table, tableOut, markdown, markdownOut, json, jsonOut]) assert.equal(r.code, 2, r.stderr);
  assert.equal(tableOut.stdout, table.stdout);
  assert.equal(markdownOut.stdout, markdown.stdout);
  assert.deepEqual(withoutTime(jsonOut.json), withoutTime(json.json));
  assert.equal(tableOut.stderr, table.stderr);
  // ファイルの JSON は --json の標準出力と (generatedAt を除いて) 同じ。--json と一緒なら標準出力そのもの
  for (const file of [files.table, files.markdown]) assert.deepEqual(withoutTime(readJson(file)), withoutTime(json.json));
  assert.equal(readFileSync(files.json, 'utf8'), jsonOut.stdout);
});

test('--output の JSON は --baseline にそのまま渡せ、同じページを比べると終了コード 0。--baseline を付けたときは baseline も入る', async () => {
  const base = join(dir, 'base.json');
  const first = await runCli([...PAGES, '--output', base], { json: false });
  assert.equal(first.code, 2, first.stderr);
  const result = join(dir, 'result.json');
  const r = await runCli([...PAGES, '--baseline', base, '--output', result, '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.baseline.file, base);
  assert.deepEqual(r.json.baseline.newGroups, []);
  assert.deepEqual(readJson(result), r.json);
  // --baseline を付けた結果も次の基準に使える
  const again = await runCli([...PAGES, '--baseline', result], { json: false });
  assert.equal(again.code, 0, again.stderr);
});

test('--output のファイルを書けない (ディレクトリが無い) ときは、理由を出して終了コード 1', async () => {
  const file = join(dir, 'no-such-dir', 'result.json');
  const r = await runCli([PAGES[0], '--widths', '1366', '--output', file], { json: false });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes(`styleruler: 結果のファイルを書けません (${file}): ENOENT`), r.stderr);
});

test('styleruler src には --output を付けられない (使い方を出して終了コード 1)', async () => {
  const r = await runCli(['src', fixture('source'), '--output', join(dir, 'src.json')], { json: false });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^usage: styleruler .*--output <file>/m);
});
