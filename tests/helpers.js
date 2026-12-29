import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root)));
const fixtures = new URL('fixtures/', import.meta.url);

// package.json の bin を通して CLI を動かす
export const CLI = fileURLToPath(new URL(pkg.bin.styleruler, root));

export const fixture = (name) => fileURLToPath(new URL(name, fixtures));

// json: false なら stdout を JSON として読まない (表・Markdown の出力)
export function runCli(args, { json = true } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (!json) return resolve({ code, stdout, stderr });
      try {
        resolve({ code, stdout, stderr, json: JSON.parse(stdout) });
      } catch (e) {
        reject(new Error(`stdout が JSON でない (exit ${code}): ${e.message}\n${stdout}\n${stderr}`));
      }
    });
  });
}

const SITEMAPS = ['sitemap-index.xml', 'sitemap-0.xml', 'sitemap-1.xml', 'sitemap-lang.xml'];
const readFixture = (name) => readFileSync(new URL(name, fixtures), 'utf8');
const pathsIn = (names) => [...new Set(names
  .flatMap((name) => [...readFixture(name).matchAll(/\{\{origin\}\}([^<]*)<\/loc>/g)].map((m) => m[1])))];

// sitemap-index.xml から辿る sitemap の fixtures に書かれたページのパス
export const SITEMAP_PATHS = pathsIn(['sitemap-0.xml', 'sitemap-1.xml']);

// 言語の接頭辞があるサイトの sitemap (sitemap-lang.xml) に書かれたページのパス
const LANG_SITEMAP_PATHS = pathsIn(['sitemap-lang.xml']);

// テーマのサイト (fixtures/theme/) のファイルの種類
const THEME_TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8' };

// 127.0.0.1 の空きポートで fixtures を配る。sitemap の {{origin}} は locOrigin (既定はこのサーバ) に置き換える。
// sitemap に書かれたページには basic.html を返す。/theme/ の下は fixtures/theme/ のファイルを返し、
// {{localhost}} はこのサーバを別のオリジン (localhost) で指す URL に置き換える。それ以外は 404
export async function serve({ locOrigin } = {}) {
  let origin;
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, origin);
    const name = pathname.slice(1);
    if (SITEMAPS.includes(name)) {
      res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8' });
      res.end(readFixture(name).replaceAll('{{origin}}', locOrigin ?? origin));
    } else if (name.startsWith('theme/') && THEME_TYPES[extname(name)] && existsSync(new URL(name, fixtures))) {
      res.writeHead(200, { 'content-type': THEME_TYPES[extname(name)] });
      res.end(readFixture(name).replaceAll('{{localhost}}', `http://localhost:${server.address().port}`));
    } else if (SITEMAP_PATHS.includes(pathname) || LANG_SITEMAP_PATHS.includes(pathname)) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(readFixture('basic.html'));
    } else {
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html lang="ja"><body><p>見つかりません</p></body></html>');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    close: () => new Promise((r) => {
      server.closeAllConnections();
      server.close(r);
    }),
  };
}
