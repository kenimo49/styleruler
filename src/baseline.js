// 前に保存した --json の結果 (基準) と今回の計測を比べる (docs/DESIGN.md §3 の P4)。ブラウザは使わない。
// ページは (URL, 幅) で突き合わせる。http(s) は origin を除いた path+search、file:// はパスの違いを先頭の1か所の
// 置き換えとみなす。status 400 以上のページは無いページとして扱う。
// 値 (サイト全体の集合) と指摘のグループは、基準の側は両方にあるページだけ、今回の側は両方にあるページと増えたページ
// (基準に無いページ) で作り直して比べる。
// テーマを読む前の版の基準 (theme・stats.colorPair が無いページがある) とは、テーマ・色の組を使う観点を比べない。
// 役割つきの行間の組を測る前の版の基準 (stats.roleLineHeight が無いページがある) とは、J1 を比べない。
import { readFileSync } from 'node:fs';
import { analyze, pageCount, ROLES } from './analyze.js';

const ERROR_STATUS = 400; // 無いページとして扱う

// 比べる値 (サイト全体の集合)
export const VALUE_PROPS = ['fontSize', 'lineHeight', 'color', 'combo', 'sizeLineHeight'];

// テーマ (theme) か色の組 (stats.colorPair) を使う観点
export const THEME_CHECKS = ['T2', 'T3', 'C3', 'C4'];

// 役割つきの行間の組 (stats.roleLineHeight) を使う観点
export const ROLE_CHECKS = ['J1'];

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

const isPage = (p) => isObject(p) && typeof p.url === 'string' && URL.canParse(p.url) && Number.isInteger(p.width)
  && typeof p.totalChars === 'number' && isObject(p.stats) && isObject(p.hiddenStats) && isObject(p.examples)
  && (p.bodyTexts === undefined || Array.isArray(p.bodyTexts));

const shapeProblem = (base) => {
  if (!isObject(base)) return 'オブジェクトでない';
  if (base.version !== 1) return `version が 1 でない (${JSON.stringify(base.version)})`;
  if (!Array.isArray(base.pages)) return 'pages が配列でない';
  const i = base.pages.findIndex((p) => !isPage(p));
  return i < 0 ? null : `pages[${i}] に url・width・totalChars・stats・hiddenStats・examples が無い`;
};

// 基準のファイルを読む。読めない・JSON でない・形が違うときは、理由を添えて投げる
export function readBaseline(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    throw new Error(`基準のファイルを読めません (${file}): ${e.message}`);
  }
  let base;
  try {
    base = JSON.parse(text);
  } catch (e) {
    throw new Error(`基準のファイルが JSON ではありません (${file}): ${e.message}`);
  }
  const problem = shapeProblem(base);
  if (problem) throw new Error(`基準のファイルの形が違います (${file}): ${problem}。styleruler --json の結果を渡してください`);
  return base;
}

const comparable = (p) => !(p.status >= ERROR_STATUS);

const filePaths = (pages) => [...new Set(pages.map((p) => new URL(p.url))
  .filter((u) => u.protocol === 'file:').map((u) => u.pathname))];

// file:// のパスの違いを、先頭の1か所の置き換え (基準の from → 今回の to) とみなす。
// ファイル名から後ろがそろう組ごとに置き換えを作り、いちばん多くのページが一致するものを選ぶ (同じ数なら置き換えない)
function fileReplacement(basePaths, curPaths) {
  const cur = new Set(curPaths);
  const apply = ({ from, to }) => (path) => (path.startsWith(from) ? to + path.slice(from.length) : path);
  const matched = (r) => basePaths.filter((path) => cur.has(apply(r)(path))).length;
  let best = { from: '', to: '' };
  let bestN = matched(best);
  for (const b of basePaths) {
    for (const c of cur) {
      const [bs, cs] = [b.split('/'), c.split('/')];
      let k = 0;
      while (k < Math.min(bs.length, cs.length) - 1 && bs.at(-1 - k) === cs.at(-1 - k)) k++;
      if (!k || b === c) continue;
      const r = { from: `${bs.slice(0, -k).join('/')}/`, to: `${cs.slice(0, -k).join('/')}/` };
      const n = matched(r);
      if (n > bestN) [best, bestN] = [r, n];
    }
  }
  return apply(best);
}

const same = (path) => path;

// http(s) は origin を除いた path+search、file:// は置き換えた後のパスに、幅を添える
const keyOf = (url, width, replace = same) => {
  const u = new URL(url);
  return `${u.protocol === 'file:' ? `file:${replace(u.pathname)}` : `${u.pathname}${u.search}`} ${width}`;
};

const valuesOf = (pages, prop) => new Set(pages.flatMap((p) => Object.keys(p.stats[prop] ?? {})));

// 数で始まる値は数の順、それ以外は文字列の順
const byValue = (a, b) => parseFloat(a) - parseFloat(b) || (a < b ? -1 : a > b ? 1 : 0);
const minus = (a, b) => [...a].filter((v) => !b.has(v)).sort(byValue);

const hasTheme = (p) => isObject(p.theme) && isObject(p.stats.colorPair);
const hasRoles = (p) => isObject(p.stats.roleLineHeight);

// J1 の値 ("16px (本文): 1.50 / 1.75"、役割を見ないときは "16px: 1.50 / 1.75")
const J1_VALUE = /^(\S+)(?: \((\S+)\))?: (.+)$/;

// 基準 (読んだ --json) と今回の計測結果を比べる。
// {added, removed, newGroups, skippedChecks, pagesAdded, pagesRemoved, common} (common は両方にあるページ・幅の数)。
// skippedChecks は、両方にある基準のページに theme・colorPair が無いページがあるとき (THEME_CHECKS を比べない) と、
// roleLineHeight が無いページがあるとき (ROLE_CHECKS を比べない) だけ
export function compareBaseline(base, result, { scale } = {}) {
  const basePages = base.pages.filter(comparable);
  const curPages = result.pages.filter(comparable);
  const replace = fileReplacement(filePaths(basePages), filePaths(curPages));
  const baseByKey = new Map(basePages.map((p) => [keyOf(p.url, p.width, replace), p]));
  const curKeys = new Set(curPages.map((p) => keyOf(p.url, p.width)));
  const inBase = (p) => baseByKey.has(keyOf(p.url, p.width));
  const before = basePages.filter((p) => curKeys.has(keyOf(p.url, p.width, replace)));
  // 今回の側は、両方にあるページと増えたページ (新しく足した記事のずれも見る)。両方にあるページが無ければ比べない
  const common = curPages.filter(inBase).length;
  const after = common ? curPages : [];

  const added = {};
  const removed = {};
  const was = {};
  for (const prop of VALUE_PROPS) {
    was[prop] = valuesOf(before, prop);
    const now = valuesOf(after, prop);
    added[prop] = minus(now, was[prop]);
    removed[prop] = minus(was[prop], now);
  }
  was.roleLineHeight = valuesOf(before, 'roleLineHeight');

  // F1・J3・P1 は、同じページ・幅の数が基準より増えた指摘だけ残す。増えたページは比べる基準が無いので全部残す
  const counted = (id) => Object.hasOwn(pageCount, id);
  const grew = (f) => {
    if (!counted(f.id)) return true;
    const basePage = baseByKey.get(keyOf(f.page, f.width));
    return !basePage || f.value > pageCount[f.id](basePage);
  };
  const old = analyze({ pages: before }, { scale });
  const oldKeys = new Set(old.groups.map((g) => `${g.id} ${g.value}`));
  // F4 は書体の数が増えたとき、J1 は同じ役割・同じサイズに基準に無かった行間が出たとき、ほかは id・value が基準に無いとき
  const isNew = (g) => {
    if (counted(g.id)) return true;
    if (g.id === 'F4') return g.value > old.summary.fontFamilies;
    if (g.id === 'J1') {
      const [, size, label, lhs] = g.value.match(J1_VALUE);
      const role = Object.keys(ROLES).find((r) => ROLES[r] === label);
      const [prop, head] = role ? ['roleLineHeight', `${role} ${size}`] : ['sizeLineHeight', size];
      return lhs.split(' / ').some((lh) => !was[prop].has(`${head}/${lh}`));
    }
    return !oldKeys.has(`${g.id} ${g.value}`);
  };
  // 基準にテーマ・色の組の無いページがあれば、それを使う観点は比べない (前からあるずれが全部新しく見えるので)。
  // 役割つきの行間の組の無いページがあれば、J1 も比べない
  const skipped = [...(before.every(hasTheme) ? [] : THEME_CHECKS), ...(before.every(hasRoles) ? [] : ROLE_CHECKS)];
  const newGroups = analyze({ pages: after }, { scale, only: grew }).groups.filter((g) => !skipped.includes(g.id) && isNew(g));

  const page = (p) => ({ url: p.url, width: p.width });
  return {
    added,
    removed,
    newGroups,
    ...(skipped.length ? { skippedChecks: skipped } : {}),
    pagesAdded: curPages.filter((p) => !inBase(p)).map(page),
    pagesRemoved: basePages.filter((p) => !curKeys.has(keyOf(p.url, p.width, replace))).map(page),
    common,
  };
}
