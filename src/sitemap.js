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

// 言語コードの形 (ja・en・pt-br・zh-hant)
const LANG = /^[a-z]{2}(-[a-z0-9]{2,8})?$/i;

const segments = (url) => new URL(url).pathname.split('/').filter(Boolean);
const levels = (segs) => (segs.length ? `/${segs.join('/')}/` : '/');

// URL の最初の階層 (/learn/・/words/、トップは /)
export function firstLevel(url) {
  return levels(segments(url).slice(0, 1));
}

// URL の言語 (/ja/・/pt-br/)。最初の階層が言語コードの形でなければ / (接頭辞なしも1つの言語として数える)
export function languageOf(url) {
  const [seg = ''] = segments(url);
  return LANG.test(seg) ? `/${seg}/` : '/';
}

// 選ぶときのグループ。depth を指定すれば先頭から depth 階層まで。指定しなければ、最初の階層が言語コードの形なら
// 2階層目まで (/ja/learn/、言語のトップは /ja/)、それ以外は最初の階層 (/learn/、トップは /)
export function groupOf(url, depth) {
  const segs = segments(url);
  return levels(segs.slice(0, depth ?? (LANG.test(segs[0] ?? '') ? 2 : 1)));
}

// keyOf で分けたグループの一覧。グループはキーの辞書順、各グループの中は urls の順のまま
const groupBy = (urls, keyOf) => {
  const groups = new Map();
  for (const url of urls) {
    const key = keyOf(url);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(url);
  }
  return [...groups.keys()].sort().map((key) => groups.get(key));
};

// 各一覧の先頭から、一覧を順に1件ずつ取った並び (max 件まで)
const interleave = (lists, max) => {
  const total = Math.min(max, lists.reduce((n, list) => n + list.length, 0));
  const picked = [];
  for (let i = 0; picked.length < total; i++) {
    for (const list of lists) {
      if (i < list.length && picked.length < total) picked.push(list[i]);
    }
  }
  return picked;
};

// max を超えるときは、グループ (groupOf) ごとに均等に選ぶ。各グループの中は URL の辞書順で先頭から、
// グループ (これも辞書順) を順に1件ずつ取る。言語の接頭辞があるサイトでは、言語 (辞書順) を順に1件ずつ回し、
// 各言語の中でグループを順に1件ずつ回す。groupDepth を指定したら言語は見ず、その階層までのグループを順に回す。
// max が 0 なら全部。結果は辞書順。
export function selectPages(urls, max, { groupDepth } = {}) {
  const all = [...new Set(urls)].sort();
  if (!max || all.length <= max) return all;
  const picked = groupDepth
    ? interleave(groupBy(all, (url) => groupOf(url, groupDepth)), max)
    : interleave(groupBy(all, languageOf).map((list) => interleave(groupBy(list, (url) => groupOf(url)), max)), max);
  return picked.sort();
}
