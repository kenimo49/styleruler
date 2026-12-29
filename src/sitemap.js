import { isLocalHost } from './url.js';

const TIMEOUT = 30_000;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const decode = (s) => s
  .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')
  .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] !== '#') return ENTITIES[e] ?? m;
    return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });

const failure = (e) => (e.cause?.message ? `${e.message}: ${e.cause.message}` : e.message);

// sitemap を読んでページの URL を集める。sitemap index は子の sitemap を辿る。
// 127.0.0.1・localhost から取った sitemap では、<loc> の origin を sitemap の origin に置き換える
// (手元で配った build の sitemap に本番の URL が書かれていても、手元を測れるように)。
export async function readSitemap(url) {
  const pages = [];
  const errors = [];
  const replaced = new Set();
  const seen = new Set();

  const visit = async (sitemapUrl) => {
    if (seen.has(sitemapUrl)) return;
    seen.add(sitemapUrl);
    let xml;
    try {
      const res = await fetch(sitemapUrl, { signal: AbortSignal.timeout(TIMEOUT) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      xml = await res.text();
    } catch (e) {
      errors.push({ url: sitemapUrl, width: null, message: failure(e) });
      return;
    }
    const base = new URL(sitemapUrl);
    const rewrite = isLocalHost(sitemapUrl);
    const locs = [];
    for (const [, raw] of xml.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/g)) {
      let loc;
      try {
        loc = new URL(decode(raw), base);
      } catch (e) {
        errors.push({ url: raw, width: null, message: e.message });
        continue;
      }
      if (rewrite && loc.origin !== base.origin) {
        replaced.add(loc.origin);
        loc = new URL(loc.pathname + loc.search + loc.hash, base.origin);
      }
      locs.push(loc.href);
    }
    if (/<sitemapindex[\s>]/.test(xml)) {
      for (const loc of locs) await visit(loc);
    } else {
      pages.push(...locs);
    }
  };

  await visit(url);
  return { pages, errors, replaced: [...replaced] };
}

// URL の最初の階層 (/learn/・/words/、トップは /)
export function firstLevel(url) {
  const seg = new URL(url).pathname.split('/').find(Boolean);
  return seg ? `/${seg}/` : '/';
}

// max を超えるときは、最初の階層ごとに均等に選ぶ。各グループの中は URL の辞書順で先頭から、
// グループ (これも辞書順) を順に1件ずつ取る。max が 0 なら全部。結果は辞書順。
export function selectPages(urls, max) {
  const all = [...new Set(urls)].sort();
  if (!max || all.length <= max) return all;
  const groups = new Map();
  for (const url of all) {
    const key = firstLevel(url);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(url);
  }
  const lists = [...groups.keys()].sort().map((key) => groups.get(key));
  const picked = [];
  for (let i = 0; picked.length < max; i++) {
    for (const list of lists) {
      if (i < list.length && picked.length < max) picked.push(list[i]);
    }
  }
  return picked.sort();
}
