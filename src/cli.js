#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { analyze } from './analyze.js';
import { compareBaseline, readBaseline } from './baseline.js';
import { formatMarkdown, formatTable } from './report.js';
import { measurePages } from './run.js';
import { serveDir } from './serve.js';
import { readSitemap, selectPages } from './sitemap.js';
import { analyzeSource } from './source.js';
import { formatSourceMarkdown, formatSourceTable } from './source-report.js';
import { toPageUrl } from './url.js';

const USAGE = 'usage: styleruler <url|file|/path>... [--serve <dir>] [--sitemap <url|/path>] [--widths 1366,390] [--max-pages 30]'
  + ' [--group-depth <n>] [--delay 3000] [--scale 12,14,16,...] [--baseline <前回の.json>] [--output <file>] [--json | --markdown]\n'
  + '       styleruler src <dir> [--min-token-ratio <0〜1>] [--json | --markdown]';

// -h / --help で stdout に出す (誤りのときは今までどおり USAGE だけを stderr に出す)
const HELP = `${USAGE}

例:
  # sitemap のページを測る (既定は 30 ページまで選ぶ)
  styleruler --sitemap https://example.com/sitemap-index.xml
  # build したフォルダ dist を配って全部のページを測り、結果の JSON を基準として書く
  styleruler --serve dist --sitemap /sitemap-index.xml --max-pages 0 --output styleruler-baseline.json
  # 基準と比べて、増えた値と新しい指摘を Markdown で出す
  styleruler --serve dist --sitemap /sitemap-index.xml --baseline styleruler-baseline.json --markdown

終了コード: 0 = 指摘なし / 2 = 指摘あり (--baseline なら増えた値か新しい指摘) / 1 = 測れない・読めない・引数の誤り
`;

// --max-pages を書かないときの既定。--baseline のときは sitemap のページを全部測る (新しい記事が選ばれずに通らないように)
const MAX_PAGES = 30;

class UsageError extends Error {}

const integer = (name, value, min = 0) => {
  if (!/^\d+$/.test(value) || Number(value) < min) {
    throw new UsageError(`--${name} は ${min} 以上の整数で指定してください: ${value}`);
  }
  return Number(value);
};

const positive = (name, value) => {
  if (!/^\d+(\.\d+)?$/.test(value) || !(Number(value) > 0)) {
    throw new UsageError(`--${name} は正の数 (px) のカンマ区切りで指定してください: ${value}`);
  }
  return Number(value);
};

const ratio = (name, value) => {
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(value) || Number(value) > 1) {
    throw new UsageError(`--${name} は 0〜1 の数で指定してください: ${value}`);
  }
  return Number(value);
};

function parse(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        serve: { type: 'string' },
        sitemap: { type: 'string' },
        widths: { type: 'string', default: '1366,390' },
        'max-pages': { type: 'string' },
        'group-depth': { type: 'string' },
        delay: { type: 'string', default: '3000' },
        scale: { type: 'string' },
        baseline: { type: 'string' },
        output: { type: 'string' },
        json: { type: 'boolean', default: false },
        markdown: { type: 'boolean', default: false },
      },
    });
  } catch (e) {
    throw new UsageError(e.message);
  }
  const { values, positionals } = parsed;
  const widths = values.widths.split(',').map((w) => integer('widths', w.trim(), 1));
  if (!positionals.length && !values.sitemap) throw new UsageError('URL・ファイル・--sitemap のどれかを指定してください');
  if (values.json && values.markdown) throw new UsageError('--json と --markdown は同時に指定できません');
  return {
    inputs: positionals,
    serve: values.serve,
    sitemap: values.sitemap,
    widths,
    // 書かなければ MAX_PAGES、--baseline のときは 0 (全部)
    maxPages: values['max-pages'] === undefined ? (values.baseline === undefined ? MAX_PAGES : 0)
      : integer('max-pages', values['max-pages']),
    groupDepth: values['group-depth'] === undefined ? undefined : integer('group-depth', values['group-depth'], 1),
    delay: integer('delay', values.delay),
    // 指定が無ければ undefined (テーマの目盛りか Tailwind の段を analyze が選ぶ)
    scale: values.scale?.split(',').map((s) => positive('scale', s.trim())),
    baseline: values.baseline,
    output: values.output,
    json: values.json,
    markdown: values.markdown,
  };
}

// styleruler src <dir>: ソースを読んで数える (画面は開かない)
function parseSource(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'min-token-ratio': { type: 'string' },
        json: { type: 'boolean', default: false },
        markdown: { type: 'boolean', default: false },
      },
    });
  } catch (e) {
    throw new UsageError(e.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) throw new UsageError('src にはディレクトリを1つ指定してください');
  if (values.json && values.markdown) throw new UsageError('--json と --markdown は同時に指定できません');
  const min = values['min-token-ratio'];
  return {
    dir: positionals[0],
    minTokenRatio: min === undefined ? undefined : ratio('min-token-ratio', min),
    json: values.json,
    markdown: values.markdown,
  };
}

async function mainSource(argv) {
  const opts = parseSource(argv);
  const result = await analyzeSource(opts.dir, { minTokenRatio: opts.minTokenRatio });
  if (opts.json) process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  else process.stdout.write(opts.markdown ? formatSourceMarkdown(result) : formatSourceTable(result));
  // 読めないファイルがあれば 1、T5 か --min-token-ratio を下回る性質 (T1) があれば 2
  if (result.errors.length) return 1;
  return result.findings.length ? 2 : 0;
}

// --serve のときは / で始まる引数を配ったサーバの URL にする (// で始まっても別のホストにはしない)。
// それ以外は今までどおり (/ で始まる位置引数はローカルのファイル)
const servedUrl = (served, arg, otherwise) => (served && arg.startsWith('/') ? new URL(served.origin + arg).href : otherwise(arg));

async function measureSite(opts, base, served) {
  const urls = [];
  const errors = [];
  for (const arg of opts.inputs) {
    try {
      urls.push(servedUrl(served, arg, toPageUrl));
    } catch (e) {
      errors.push({ url: arg, width: null, message: e.message });
    }
  }
  if (opts.sitemap) {
    const sitemap = servedUrl(served, opts.sitemap, (arg) => arg);
    const sm = await readSitemap(sitemap);
    errors.push(...sm.errors);
    if (sm.replaced.length) {
      const origin = new URL(sitemap).origin;
      console.error(`styleruler: sitemap の <loc> の ${sm.replaced.join(', ')} を ${origin} に置き換えて開きます`);
    }
    urls.push(...selectPages(sm.pages, opts.maxPages, { groupDepth: opts.groupDepth }));
  }
  const measured = await measurePages([...new Set(urls)], opts);
  // --serve で配ったページが 404 なら、測れなかったページにする (CI でパスを打ち間違えたまま通らないように)
  const missing = (p) => served && p.status === 404 && new URL(p.url).origin === served.origin;
  const result = {
    version: 1,
    generatedAt: new Date().toISOString(),
    widths: opts.widths,
    pages: measured.pages.filter((p) => !missing(p)),
    errors: [
      ...errors,
      ...measured.errors,
      ...measured.pages.filter(missing).map((p) => ({ url: p.url, width: p.width, message: `HTTP ${p.status}` })),
    ],
  };
  Object.assign(result, analyze(result, { scale: opts.scale }));
  const compared = base && compareBaseline(base, result, { scale: opts.scale });
  if (compared) {
    const { common, ...diff } = compared;
    result.baseline = { file: opts.baseline, ...diff };
  }
  const json = JSON.stringify(result, null, 2) + '\n';
  if (opts.json) process.stdout.write(json);
  else process.stdout.write(opts.markdown ? formatMarkdown(result) : formatTable(result));
  // --output: 標準出力は変えずに、--json と同じ JSON をファイルにも書く (次の --baseline に渡せる)
  if (opts.output !== undefined) {
    try {
      writeFileSync(opts.output, json);
    } catch (e) {
      throw new Error(`結果のファイルを書けません (${opts.output}): ${e.message}`);
    }
  }
  if (compared && !compared.common) console.error('styleruler: 基準と同じページがありません (増えたページ・消えたページを出します)');
  // 1ページでも測れなければ 1、指摘があれば 2。
  // 基準と比べるときは、両方にあるページが無ければ 1、増えた値か新しい指摘があれば 2 (前からあるずれでは 2 にしない)
  if (result.errors.length) return 1;
  if (compared) {
    if (!compared.common) return 1;
    const { added, newGroups } = compared;
    return newGroups.length || Object.values(added).some((vs) => vs.length) ? 2 : 0;
  }
  return result.findings.length ? 2 : 0;
}

async function main(argv) {
  // --version と -h / --help は、ほかの引数があっても (src のときも) 測らずに出す。両方あれば版
  if (argv.includes('--version')) {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    process.stdout.write(`${version}\n`);
    return 0;
  }
  if (argv.includes('-h') || argv.includes('--help')) {
    process.stdout.write(HELP);
    return 0;
  }
  if (argv[0] === 'src') return mainSource(argv.slice(1));
  const opts = parse(argv);
  // 基準は測る前に読む (読めなければ測らずに 1)
  const base = opts.baseline === undefined ? null : readBaseline(opts.baseline);
  // --serve: フォルダを配って測り、測り終えたら (落ちたときも) 止める。フォルダが無ければ測らずに 1
  const served = opts.serve === undefined ? null : await serveDir(opts.serve);
  try {
    return await measureSite(opts, base, served);
  } finally {
    await served?.close();
  }
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (e) => {
    console.error(`styleruler: ${e.message}`);
    if (e instanceof UsageError) console.error(USAGE);
    process.exitCode = 1;
  },
);
