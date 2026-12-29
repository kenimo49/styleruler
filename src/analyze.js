// 計測結果 (cli の --json の version・widths・pages・errors) から、画面とテーマで測れる観点
// (docs/DESIGN.md §3 の T2 T3 F1 F2 F3 F4 F6 F7 J1 J2 J3 C1 C2 C3 C4 P1) を判定する。ブラウザは使わない。
// 指摘は {id, page, width, value, message, hiddenOnly, examples}。サイト全体の指摘は page・width が null。
// hiddenOnly は、見えない文字を除くと出なくなる指摘。
// groups は、同じ id・value で page・width だけが違う指摘をまとめたもの
// {id, value, message, count, pages, widths, hiddenOnly, examples}。F7 は 12px 未満の値ごとにまとめる。

// F3 の目盛りの既定 (Tailwind の段、px)
export const DEFAULT_SCALE = [12, 14, 16, 18, 20, 24, 30, 36, 48, 60, 72, 96, 128];

const MAX_SIZES_PER_PAGE = 8; // F1
export const NEAR_SIZE_PX = 0.5; // F2 (T5 も同じ)
const MAX_FAMILIES = 3; // F4
const SMALL_PX = 12; // F7
// J1 で比べる役割 (src/page/measure.js の roleLineHeight の "<役割> <サイズ>/<行間>") と、指摘での呼び名。
// 操作 (control) は比べない
export const ROLES = { heading: '見出し', body: '本文' };
const BODY_MIN_CHARS = 30; // 日本語の本文 (src/page/measure.js と同じ基準)
const BODY_MIN_JA = 0.5;
const BODY_LINE_HEIGHT = [1.5, 2.0]; // J2
const MAX_LINE_CHARS = 40; // J3
export const NEAR_COLOR_DE = 3; // C2 (T5 も同じ)
const MIN_CONTRAST = 4.5; // C4
const MIN_CONTRAST_LARGE = 3; // C4 の大きい字 (24px 以上か 18.66px 以上の太字。src/page/measure.js で分ける)
const FLOAT_RATIO = 1.5; // P1
const ERROR_STATUS = 400; // P1 で比べないページ。T2 (テーマの有無) の決め手にもしない
const MAX_BODY_EXAMPLES = 5;
const MAX_GROUP_EXAMPLES = 5;

// summary のキーと、数える性質
const SUMMARY = { fontSizes: 'fontSize', fontFamilies: 'fontFamily', combos: 'combo', lineHeights: 'lineHeight', colors: 'color' };

const px = (v) => parseFloat(v);
const byPx = (a, b) => px(a) - px(b);
const samePx = (a, b) => Math.abs(px(a) - px(b)) < 0.01;
const round = (n) => Number(n.toFixed(2));
const percent = (n) => `${n.toFixed(1)}%`;
// しきい値と比べる値 (ΔE・コントラスト比) の表示。小数1桁に切り捨てて、しきい値未満の値がしきい値に見えないようにする
// (2.98 → 2.9)。判定は生の値で行う
export const floor1 = (n) => (Math.floor(n * 10) / 10).toFixed(1);

// 最小〜最大 (同じなら1つ)
const range = (xs, fmt = String) => {
  const [lo, hi] = [fmt(Math.min(...xs)), fmt(Math.max(...xs))];
  return lo === hi ? lo : `${lo}〜${hi}`;
};

// 並びから1つずつ交互に
const interleave = (lists) => Array.from({ length: Math.max(0, ...lists.map((l) => l.length)) }, (_, i) => lists.map((l) => l[i]))
  .flat().filter(Boolean);

// 見える文字の例を先に
const firstShown = (list) => list.find((x) => !x.hidden) ?? list[0];

// 値ごとの文字数。visible なら見えない文字の分を引き、見える文字の無い値は除く
const countsOf = (page, prop, visible = false) => {
  const all = page.stats[prop] ?? {};
  if (!visible) return all;
  const hidden = page.hiddenStats[prop] ?? {};
  return Object.fromEntries(Object.entries(all)
    .map(([v, n]) => [v, n - (hidden[v] || 0)])
    .filter(([, n]) => n > 0));
};

const sumCounts = (pages, prop, visible) => {
  const out = {};
  for (const p of pages) {
    for (const [v, n] of Object.entries(countsOf(p, prop, visible))) out[v] = (out[v] || 0) + n;
  }
  return out;
};

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const finding = (id, page, value, message, hiddenOnly, examples) => ({
  id, page: page?.url ?? null, width: page?.width ?? null, value, message, hiddenOnly, examples,
});

// 値と文字数の例 (文字数の多い順)
const valueExamples = (counts) => Object.entries(counts)
  .sort((a, b) => b[1] - a[1])
  .map(([value, chars]) => ({ value, chars }));

// 1ページ (1幅) の、値の要素の例
const pageExamples = (page, prop, value) => (page.examples[prop]?.[value] ?? [])
  .map((ex) => ({ page: page.url, width: page.width, value, ...ex }));

// 値が出ているページ・幅ごとに、要素の例を1つずつ (見える文字の例を先に)。
// 値が複数なら、どの値の例も先頭の方に来るよう交互に並べる
const siteExamples = (pages, prop, ...values) => interleave(values.map((value) => pages.flatMap((p) => {
  const ex = firstShown(p.examples[prop]?.[value] ?? []);
  return ex ? [{ page: p.url, width: p.width, value, ...ex }] : [];
})));

// まとめた指摘の、ページ・幅と hiddenOnly (表でページに幅を添えるのに使う。JSON には出さない)
const PARTS = new WeakMap();
export const partsOf = (group) => PARTS.get(group);

// まとめた指摘の例。1件ならその例のまま。2件以上なら、要素の例はページ・幅ごとに1件
// (見える文字のページ・幅を先に)、値と字数の例 (F1・P1) は同じ値を重ねずに交互に並べる。どちらも最大5件
const groupExamples = (list) => {
  if (list.length === 1) return list[0].examples;
  const lists = list.map((u) => u.examples);
  if (lists.flat().every((ex) => ex.page === undefined)) {
    const seen = new Set();
    return interleave(lists).filter((ex) => {
      if (seen.has(ex.value)) return false;
      seen.add(ex.value);
      return true;
    }).slice(0, MAX_GROUP_EXAMPLES);
  }
  return [...list].sort((a, b) => a.hiddenOnly - b.hiddenOnly)
    .flatMap((u) => (u.examples.length ? [firstShown(u.examples)] : []))
    .slice(0, MAX_GROUP_EXAMPLES);
};

// 同じ id・value で page・width だけが違う指摘を1つにまとめる。サイト全体の指摘はそのまま1グループ。
// 説明は、say があればページ・幅ごとの数 (nums) を最小〜最大にして作り直す
const groupFindings = (units) => {
  const byKey = new Map();
  for (const u of units) {
    const key = u.page === null ? u : `${u.id} ${u.value}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(u);
  }
  return [...byKey.values()].map((list) => {
    const [first] = list;
    const group = {
      id: first.id,
      value: first.value,
      message: first.say ? first.say(list.map((u) => u.nums)) : first.message,
      count: list.length,
      pages: [...new Set(list.map((u) => u.page).filter((p) => p !== null))],
      widths: [...new Set(list.map((u) => u.width).filter((w) => w !== null))],
      hiddenOnly: list.every((u) => u.hiddenOnly),
      examples: groupExamples(list),
    };
    PARTS.set(group, list.map(({ page, width, hiddenOnly }) => ({ page, width, hiddenOnly })));
    return group;
  });
};

// rgb()/rgba() → {r, g, b, alpha}
const parseColor = (c) => {
  const m = c.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
  return m && { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), alpha: m[4] === undefined ? 1 : Number(m[4]) };
};

// sRGB の成分 (0〜255) → 線形
const linear = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

// sRGB → CIE Lab (D65)
export const toLab = ({ r, g, b }) => {
  const [R, G, B] = [linear(r), linear(g), linear(b)];
  const f = (t) => (t > (6 / 29) ** 3 ? Math.cbrt(t) : t / (3 * (6 / 29) ** 2) + 4 / 29);
  const x = f((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047);
  const y = f(0.2126729 * R + 0.7151522 * G + 0.072175 * B);
  const z = f((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};

// CIE76
export const deltaE = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

// WCAG 2 のコントラスト比
const luminance = ({ r, g, b }) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// C4 の文字色 × 背景色の組 (src/page/measure.js の colorPair)。大きい字は " (large)" 付き。背景の分からない字の組は当たらない
const COLOR_PAIR = /^(rgb\([^)]*\)) on (rgb\([^)]*\))( \(large\))?$/;

const isJapaneseBody = (b) => b.chars >= BODY_MIN_CHARS && b.jaRatio >= BODY_MIN_JA;

// 1行の字数 = min(要素の字数, 内容の幅 ÷ font-size)
const lineChars = (b) => Math.min(b.chars, Math.floor(b.contentWidth / px(b.fontSize)));

// F1・J3・P1 で比べる、1ページ (1幅) の数 (サイズの種類・日本語の本文の1行の最大字数・組み合わせの種類)
export const pageCount = {
  F1: (p) => Object.keys(countsOf(p, 'fontSize')).length,
  J3: (p) => Math.max(0, ...(p.bodyTexts ?? []).filter(isJapaneseBody).map(lineChars)),
  P1: (p) => Object.keys(countsOf(p, 'combo')).length,
};

// scale は --scale の目盛り (px)。無ければテーマの文字サイズの目盛り (T3)、それも無ければ Tailwind の段 (F3)
// only を渡すと、それが true の指摘だけを findings に残してまとめる
export function analyze(result, { scale, only } = {}) {
  const { pages } = result;
  const findings = [];
  // 指摘 → まとめる単位 (無ければ指摘そのもの)。more は単位ごとの上書きで、F7 は 12px 未満の値ごとに分ける
  const units = new Map();
  const add = (f, ...more) => {
    findings.push(f);
    if (more.length) units.set(f, more.map((m) => ({ ...f, ...m })));
  };

  // サイト全体の値ごとの文字数 (全部・見える文字だけ)
  const site = {};
  const siteOf = (prop) => (site[prop] ||= { all: sumCounts(pages, prop), visible: sumCounts(pages, prop, true) });
  const hiddenOnly = (prop, value) => !(value in siteOf(prop).visible);

  const summary = {};
  for (const [key, prop] of Object.entries(SUMMARY)) summary[key] = Object.keys(siteOf(prop).all).length;
  summary.pageMax = Object.fromEntries(Object.entries(SUMMARY).map(([key, prop]) => (
    [key, Math.max(0, ...pages.map((p) => Object.keys(countsOf(p, prop)).length))])));
  summary.c4Skipped = 0; // C4 で判定しなかった字数 (背景画像・グラデーションの上、後ろに層が重なる字)

  // テーマ (src/page/theme.js)。theme の無いページ (段1 の計測結果など) だけなら T2・T3・C3 は見ない。
  // T3・C3 はページ (幅) ごとに、そのページのテーマの値 (無ければサイト全体の値) と比べる。
  // T3 の目盛りには、そのページ・幅の <html> の文字サイズ (theme.rootFontSize) も入れる
  // (Tailwind v4 は使ったクラスの変数しか出さないので、本文がブラウザの既定のままだと --text-base が無い)
  const themed = pages.filter((p) => p.theme);
  const themeOf = (p, key) => Object.values(p.theme?.[key] ?? {});
  const theme = Object.fromEntries(['colors', 'sizes'].map((key) => [key, [...new Set(themed.flatMap((p) => themeOf(p, key)))]]));
  const pageTheme = (p, key) => (themeOf(p, key).length ? themeOf(p, key) : theme[key]);
  const rootSize = (p) => (p.theme?.rootFontSize ? [p.theme.rootFontSize] : []);
  const offTheme = (id, prop, values, valuesOf, same, label) => {
    for (const v of values) {
      const off = pages.filter((p) => v in countsOf(p, prop) && !valuesOf(p).some((t) => same(v, t)));
      if (!off.length) continue;
      findings.push(finding(id, null, v, `${label} (${off.length} ページ・幅に出ている)`,
        !off.some((p) => v in countsOf(p, prop, true)), siteExamples(off, prop, v)));
    }
  };

  // T2: テーマに色・文字サイズの定義が無い。status 400 以上のページしかテーマを読んでいなければ決めない
  if (themed.some((p) => !(p.status >= ERROR_STATUS))) {
    for (const [key, what] of [['colors', '色'], ['sizes', '文字サイズ']]) {
      if (!theme[key].length) findings.push(finding('T2', null, key, `テーマに${what}の定義が無いので、揃えようがない`, false, []));
    }
  }

  // F1: 1ページ (1幅) のサイズの種類
  for (const p of pages) {
    const counts = countsOf(p, 'fontSize');
    const n = Object.keys(counts).length;
    if (n <= MAX_SIZES_PER_PAGE) continue;
    const visible = Object.keys(countsOf(p, 'fontSize', true)).length;
    findings.push(finding('F1', p, n, `サイズが ${n} 種類 (目安 ${MAX_SIZES_PER_PAGE} 以下)`,
      visible <= MAX_SIZES_PER_PAGE, valueExamples(counts)));
  }

  // F2: 差が 0.5px 未満の別のサイズ
  const sizes = Object.keys(siteOf('fontSize').all).sort(byPx);
  for (let i = 0; i < sizes.length; i++) {
    for (let j = i + 1; j < sizes.length && px(sizes[j]) - px(sizes[i]) < NEAR_SIZE_PX; j++) {
      const [a, b] = [sizes[i], sizes[j]];
      findings.push(finding('F2', null, `${a} / ${b}`, `差が ${round(px(b) - px(a))}px の別のサイズ`,
        hiddenOnly('fontSize', a) || hiddenOnly('fontSize', b),
        siteExamples(pages, 'fontSize', a, b)));
    }
  }

  // T3: テーマの文字サイズの目盛りに無いサイズ。--scale が無く、テーマに目盛りがあるときは F3 の代わりにこちら
  if (scale === undefined && theme.sizes.length) {
    offTheme('T3', 'fontSize', sizes, (p) => [...pageTheme(p, 'sizes'), ...rootSize(p)], samePx, 'テーマの目盛りに無いサイズ');
  } else {
    // F3: 目盛り (--scale、無ければ Tailwind の段) に無いサイズ
    for (const v of sizes) {
      if ((scale ?? DEFAULT_SCALE).some((s) => samePx(v, s))) continue;
      const examples = siteExamples(pages, 'fontSize', v);
      findings.push(finding('F3', null, v, `目盛りに無いサイズ (${examples.length} ページ・幅に出ている)`,
        hiddenOnly('fontSize', v), examples));
    }
  }

  // F4: サイト全体の書体の種類
  const families = siteOf('fontFamily');
  const nFamilies = Object.keys(families.all).length;
  if (nFamilies > MAX_FAMILIES) {
    findings.push(finding('F4', null, nFamilies, `書体が ${nFamilies} 種類 (目安 ${MAX_FAMILIES} 以下)`,
      Object.keys(families.visible).length <= MAX_FAMILIES, valueExamples(families.all)));
  }

  // F6 (組み合わせの種類) は summary.combos に出し、P1 で使う

  // F7: 12px 未満の文字。まとめるのは 12px 未満の値ごとで、割合・hiddenOnly・例はその値の字だけで決める
  const sayF7 = (ns) => `${SMALL_PX}px 未満の文字が ${range(ns.map((x) => x.chars))} 字`
    + ` (全字数の ${range(ns.map((x) => x.ratio), percent)})`;
  for (const p of pages) {
    const counts = countsOf(p, 'fontSize');
    const small = Object.keys(counts).filter((v) => px(v) < SMALL_PX).sort(byPx);
    if (!small.length) continue;
    const n = small.reduce((sum, v) => sum + counts[v], 0);
    const visible = countsOf(p, 'fontSize', true);
    const f = finding('F7', p, percent(n / p.totalChars * 100),
      `${SMALL_PX}px 未満の文字が ${n} 字 (全 ${p.totalChars} 字のうち。${small.join('・')})`,
      !small.some((v) => v in visible), small.flatMap((v) => pageExamples(p, 'fontSize', v)));
    add(f, ...small.map((v) => ({
      value: v, hiddenOnly: !(v in visible), examples: pageExamples(p, 'fontSize', v),
      nums: { chars: counts[v], ratio: counts[v] / p.totalChars * 100 }, say: sayF7,
    })));
  }

  // J1: 同じ役割 (見出し・本文)・同じサイズなのに行間が違う組 (行間の種類数は summary.lineHeights)。操作の字は数えない。
  // 役割つきの組 (stats.roleLineHeight) の無いページがあれば (前の版の計測結果)、今までどおり役割を見ずにサイズごとに比べる
  const roled = pages.every((p) => p.stats.roleLineHeight);
  const lhProp = roled ? 'roleLineHeight' : 'sizeLineHeight';
  const lineHeightsOf = new Map(); // "<役割> <サイズ>" (役割を見なければ "<サイズ>") → {head, role, size, lhs}
  for (const key of Object.keys(siteOf(lhProp).all)) {
    const i = key.indexOf('/');
    const head = key.slice(0, i);
    const [role, size] = roled ? head.split(' ') : [null, head];
    if (role && !Object.hasOwn(ROLES, role)) continue;
    if (!lineHeightsOf.has(head)) lineHeightsOf.set(head, { head, role, size, lhs: [] });
    lineHeightsOf.get(head).lhs.push(key.slice(i + 1));
  }
  // サイズの順、同じサイズは見出し → 本文
  const roleOrder = Object.keys(ROLES);
  const sameSize = [...lineHeightsOf.values()]
    .sort((a, b) => byPx(a.size, b.size) || roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role));
  for (const { head, role, size, lhs } of sameSize) {
    if (lhs.length < 2) continue;
    lhs.sort((a, b) => (Number(a) || Infinity) - (Number(b) || Infinity));
    const keys = lhs.map((lh) => `${head}/${lh}`);
    const visible = keys.filter((k) => !hiddenOnly(lhProp, k));
    const [label, where] = role ? [`${size} (${ROLES[role]})`, `${size} の${ROLES[role]}`] : [size, `${size} `];
    findings.push(finding('J1', null, `${label}: ${lhs.join(' / ')}`, `同じ ${where}で行間が ${lhs.length} 種類`,
      visible.length < 2, siteExamples(pages, lhProp, ...keys)));
  }

  // J2: 日本語の本文の行間が 1.5 未満か 2.0 超 (normal は指定が無いとして当てる)
  const [minLh, maxLh] = BODY_LINE_HEIGHT;
  for (const p of pages) {
    const groups = new Map();
    for (const b of (p.bodyTexts ?? []).filter(isJapaneseBody)) {
      const lh = b.lineHeight;
      if (lh !== 'normal' && Number(lh) >= minLh && Number(lh) <= maxLh) continue;
      if (!groups.has(lh)) groups.set(lh, []);
      groups.get(lh).push(b);
    }
    for (const [lh, list] of groups) {
      const say = (ns) => {
        const n = range(ns.map((x) => x.elements));
        return lh === 'normal'
          ? `日本語の本文の行間が指定されていない (normal、${n} 要素)`
          : `日本語の本文の行間が ${lh} (${minLh}〜${maxLh.toFixed(1)} の外、${n} 要素)`;
      };
      const nums = { elements: list.length };
      add(finding('J2', p, lh, say([nums]), list.every((b) => b.hidden),
        list.slice(0, MAX_BODY_EXAMPLES).map((b) => ({ page: p.url, width: p.width, ...b }))), { nums, say });
    }
  }

  // J3: 日本語の本文で、1行の字数が 40 字超
  for (const p of pages) {
    const long = (p.bodyTexts ?? []).filter(isJapaneseBody)
      .map((b) => ({ page: p.url, width: p.width, ...b, lineChars: lineChars(b) }))
      .filter((b) => b.lineChars > MAX_LINE_CHARS)
      .sort((a, b) => b.lineChars - a.lineChars);
    if (!long.length) continue;
    const say = (ns) => `日本語の本文の1行が最大 ${long[0].lineChars} 字`
      + ` (${MAX_LINE_CHARS} 字超が ${range(ns.map((x) => x.elements))} 要素)`;
    const nums = { elements: long.length };
    add(finding('J3', p, long[0].lineChars, say([nums]),
      long.every((b) => b.hidden), long.slice(0, MAX_BODY_EXAMPLES)), { nums, say });
  }

  // C1 (文字色の種類) は summary.colors・summary.pageMax.colors に出す

  // C2: ΔE (CIE76) が 3 未満の別の色。透明度が違う色どうしは比べない
  const colors = Object.keys(siteOf('color').all).sort()
    .map((value) => ({ value, rgb: parseColor(value) }))
    .filter((c) => c.rgb)
    .map((c) => ({ ...c, lab: toLab(c.rgb) }));
  for (let i = 0; i < colors.length; i++) {
    for (let j = i + 1; j < colors.length; j++) {
      const [a, b] = [colors[i], colors[j]];
      if (a.rgb.alpha !== b.rgb.alpha) continue;
      const de = deltaE(a.lab, b.lab);
      if (de >= NEAR_COLOR_DE) continue;
      findings.push(finding('C2', null, `${a.value} / ${b.value}`, `ΔE ${floor1(de)} の別の色 (${NEAR_COLOR_DE} 未満)`,
        hiddenOnly('color', a.value) || hiddenOnly('color', b.value),
        siteExamples(pages, 'color', a.value, b.value)));
    }
  }

  // C3: テーマの色に無い文字色 (透明度まで同じ色だけを一致とみなす)。テーマに色が無ければ T2 だけ
  if (theme.colors.length) {
    offTheme('C3', 'color', Object.keys(siteOf('color').all).sort(), (p) => pageTheme(p, 'colors'), (a, b) => a === b, 'テーマの色に無い文字色');
  }

  // C4: 文字色 × 背景色の組ごとのコントラスト。4.5 未満 (大きい字は 3 未満) の組を、比の低い順にサイト全体で1件ずつ
  const pairs = new Map();
  for (const [key, n] of Object.entries(siteOf('colorPair').all)) {
    const m = key.match(COLOR_PAIR);
    if (!m) {
      summary.c4Skipped += n;
      continue;
    }
    const pair = `${m[1]} on ${m[2]}`;
    if (!pairs.has(pair)) pairs.set(pair, { pair, ratio: contrast(parseColor(m[1]), parseColor(m[2])), normal: [], large: [] });
    pairs.get(pair)[m[3] ? 'large' : 'normal'].push(key);
  }
  const lowContrast = [...pairs.values()]
    .map((x) => ({ ...x, normal: x.ratio < MIN_CONTRAST ? x.normal : [], large: x.ratio < MIN_CONTRAST_LARGE ? x.large : [] }))
    .filter((x) => x.normal.length || x.large.length)
    .sort((a, b) => a.ratio - b.ratio || (a.pair < b.pair ? -1 : 1));
  for (const { pair, ratio, normal, large } of lowContrast) {
    const keys = [...normal, ...large];
    const n = pages.filter((p) => keys.some((k) => k in countsOf(p, 'colorPair'))).length;
    const min = normal.length ? `${MIN_CONTRAST}:1 未満` : `大きい字で ${MIN_CONTRAST_LARGE}:1 未満`;
    findings.push(finding('C4', null, pair, `コントラスト ${floor1(ratio)}:1 (${min}、${n} ページ・幅に出ている)`,
      keys.every((k) => hiddenOnly('colorPair', k)), siteExamples(pages, 'colorPair', ...keys)));
  }

  // P1: 組み合わせの数が、同じ幅のページの中央値の 1.5 倍を超える。status 400 以上のページは比べない
  for (const width of new Set(pages.map((p) => p.width))) {
    const targets = pages.filter((p) => p.width === width && !(p.status >= ERROR_STATUS));
    const combos = targets.map((p) => countsOf(p, 'combo'));
    const med = median(combos.map((c) => Object.keys(c).length));
    for (const [i, p] of targets.entries()) {
      const n = Object.keys(combos[i]).length;
      if (n <= med * FLOAT_RATIO) continue;
      // 例は、同じ幅のほかのページに無い組み合わせ
      const others = new Set(combos.filter((_, k) => k !== i).flatMap((c) => Object.keys(c)));
      const own = Object.fromEntries(Object.entries(combos[i]).filter(([v]) => !others.has(v)));
      const say = (ns) => `組み合わせが ${n} 種類 (幅 ${[...new Set(ns.map((x) => x.width))].join('・')}`
        + ` の中央値 ${range(ns.map((x) => x.median))} の ${FLOAT_RATIO} 倍超)`;
      const nums = { width, median: med };
      add(finding('P1', p, n, say([nums]),
        Object.keys(countsOf(p, 'combo', true)).length <= med * FLOAT_RATIO, valueExamples(own)), { nums, say });
    }
  }

  const kept = only ? findings.filter(only) : findings;
  return { summary, findings: kept, groups: groupFindings(kept.flatMap((f) => units.get(f) ?? [f])) };
}
