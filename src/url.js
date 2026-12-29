import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

// 引数を開く URL にする。http/https/file の URL はそのまま、それ以外はローカルのファイルとして file:// に変える
export function toPageUrl(arg) {
  if (/^(https?|file):\/\//i.test(arg)) return new URL(arg).href;
  return pathToFileURL(resolve(arg)).href;
}

export function isLocalHost(url) {
  return LOCAL_HOSTS.has(new URL(url).hostname);
}

// file:// と手元のサーバ (127.0.0.1・localhost) は外部として扱わない (間隔を空けない)
export function isLocal(url) {
  return new URL(url).protocol === 'file:' || isLocalHost(url);
}
