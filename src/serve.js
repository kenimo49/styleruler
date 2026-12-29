// --serve <dir>: build したフォルダを 127.0.0.1 の空いたポートで配る (file:// では /learn/ のようなリンクや CSS の絶対パスが壊れるので)
import { statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const NOT_FOUND = '<!doctype html><html lang="ja"><body><p>見つかりません</p></body></html>';

// 拡張子で決める Content-Type (知らない拡張子は application/octet-stream)
export const contentType = (file) => TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';

// URL のパスを root の下のファイルの候補にする。そのまま → 末尾が / なら index.html、そうでなければ <パス>.html → <パス>/index.html の順。
// デコードできない・.. を含む (%2e%2e も、デコードしてから見る) パスは root の外を指しうるので候補なし
function candidates(root, rawPath) {
  let path;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    return [];
  }
  if (!path.startsWith('/') || path.includes('\0') || path.split(/[/\\]/).includes('..')) return [];
  const list = path.endsWith('/') ? [path, `${path}index.html`] : [path, `${path}.html`, `${path}/index.html`];
  return list.map((p) => join(root, p));
}

async function readFirst(files) {
  for (const file of files) {
    try {
      if ((await stat(file)).isFile()) return { file, body: await readFile(file) };
    } catch {
      // 無い・読めない候補は飛ばす
    }
  }
  return null;
}

// dir を 127.0.0.1 の空いたポート (OS が選ぶ) で配る。{origin, close}。
// dir が無い・ディレクトリでないときは、理由を添えて投げる
export async function serveDir(dir) {
  const root = resolve(dir);
  let st;
  try {
    st = statSync(root);
  } catch (e) {
    throw new Error(`配るフォルダを開けません (${dir}): ${e.message}`);
  }
  if (!st.isDirectory()) throw new Error(`配るフォルダがディレクトリではありません (${dir})`);
  const server = createServer(async (req, res) => {
    const found = await readFirst(candidates(root, req.url.split(/[?#]/)[0]));
    if (!found) {
      res.writeHead(404, { 'content-type': TYPES['.html'] });
      res.end(NOT_FOUND);
      return;
    }
    res.writeHead(200, { 'content-type': contentType(found.file), 'content-length': found.body.length });
    res.end(found.body);
  });
  await new Promise((r, j) => {
    server.once('error', j);
    server.listen(0, '127.0.0.1', r);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((r) => {
      server.closeAllConnections();
      server.close(r);
    }),
  };
}
