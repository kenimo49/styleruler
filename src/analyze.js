// 計測結果 (cli の --json の version・widths・pages・errors) から、画面だけで測れる観点
// (docs/DESIGN.md §3 の F1 F2 F3 F4 F6 F7 J1 J2 J3 C1 C2 P1) を判定する。ブラウザは使わない。
// 指摘は {id, page, width, value, message, hiddenOnly, examples}。サイト全体の指摘は page・width が null。
// hiddenOnly は、見えない文字を除くと出なくなる指摘。

// F3 の目盛りの既定 (Tailwind の段、px)
export const DEFAULT_SCALE = [12, 14, 16, 18, 20, 24, 30, 36, 48, 60, 72, 96, 128];

const MAX_SIZES_PER_PAGE = 8; // F1
const NEAR_SIZE_PX = 0.5; // F2
const MAX_FAMILIES = 3; // F4
const SMALL_PX = 12; // F7
const BODY_MIN_CHARS = 30; // 日本語の本文 (src/page/measure.js と同じ基準)
const BODY_MIN_JA = 0.5;
const BODY_LINE_HEIGHT = [1.5, 2.0]; // J2
const MAX_LINE_CHARS = 40; // J3
const NEAR_COLOR_DE = 3; // C2
const FLOAT_RATIO = 1.5; // P1
const ERROR_STATUS = 400; // P1 で比べないページ
const MAX_BODY_EXAMPLES = 5;

// summary のキーと、数える性質
const SUMMARY = { fontSizes: 'fontSize', fontFamilies: 'fontFamily', combos: 'combo', lineHeights: 'lineHeight', colors: 'color' };

const px = (v) => parseFloat(v);
const byPx = (a, b) => px(a) - px(b);
const round = (n) => Number(n.toFixed(2));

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
const siteExamples = (pages, prop, ...values) => {
  const lists = values.map((value) => pages.flatMap((p) => {
    const list = p.examples[prop]?.[value] ?? [];
    const ex = list.find((x) => !x.hidden) ?? list[0];
    return ex ? [{ page: p.url, width: p.width, value, ...ex }] : [];
  }));
  return Array.from({ length: Math.max(0, ...lists.map((l) => l.length)) }, (_, i) => lists.map((l) => l[i]))
    .flat().filter(Boolean);
};

// rgb()/rgba() → {r, g, b, alpha}
const parseColor = (c) => {
  const m = c.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
  return m && { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), alpha: m[4] === undefined ? 1 : Number(m[4]) };
};

// sRGB → CIE Lab (D65)
const toLab = ({ r, g, b }) => {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const f = (t) => (t > (6 / 29) ** 3 ? Math.cbrt(t) : t / (3 * (6 / 29) ** 2) + 4 / 29);
  const x = f((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047);
  const y = f(0.2126729 * R + 0.7151522 * G + 0.072175 * B);
  const z = f((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};

// CIE76
const deltaE = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

const isJapaneseBody = (b) => b.chars >= BODY_MIN_CHARS && b.jaRatio >= BODY_MIN_JA;

// 1行の字数 = min(要素の字数, 内容の幅 ÷ font-size)
const lineChars = (b) => Math.min(b.chars, Math.floor(b.contentWidth / px(b.fontSize)));

export function analyze(result, { scale = DEFAULT_SCALE } = {}) {
  const { pages } = result;
  const findings = [];

  // サイト全体の値ごとの文字数 (全部・見える文字だけ)
  const site = {};
  const siteOf = (prop) => (site[prop] ||= { all: sumCounts(pages, prop), visible: sumCounts(pages, prop, true) });
  const hiddenOnly = (prop, value) => !(value in siteOf(prop).visible);

  const summary = {};
  for (const [key, prop] of Object.entries(SUMMARY)) summary[key] = Object.keys(siteOf(prop).all).length;
  summary.pageMax = Object.fromEntries(Object.entries(SUMMARY).map(([key, prop]) => (
    [key, Math.max(0, ...pages.map((p) => Object.keys(countsOf(p, prop)).length))])));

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

  // F3: 目盛りに無いサイズ
  for (const v of sizes) {
    if (scale.some((s) => Math.abs(px(v) - s) < 0.01)) continue;
    const examples = siteExamples(pages, 'fontSize', v);
    findings.push(finding('F3', null, v, `目盛りに無いサイズ (${examples.length} ページ・幅に出ている)`,
      hiddenOnly('fontSize', v), examples));
  }

  // F4: サイト全体の書体の種類
  const families = siteOf('fontFamily');
  const nFamilies = Object.keys(families.all).length;
  if (nFamilies > MAX_FAMILIES) {
    findings.push(finding('F4', null, nFamilies, `書体が ${nFamilies} 種類 (目安 ${MAX_FAMILIES} 以下)`,
      Object.keys(families.visible).length <= MAX_FAMILIES, valueExamples(families.all)));
  }

  // F6 (組み合わせの種類) は summary.combos に出し、P1 で使う

  // F7: 12px 未満の文字
  for (const p of pages) {
    const counts = countsOf(p, 'fontSize');
    const small = Object.keys(counts).filter((v) => px(v) < SMALL_PX).sort(byPx);
    if (!small.length) continue;
    const n = small.reduce((sum, v) => sum + counts[v], 0);
    const visible = countsOf(p, 'fontSize', true);
    findings.push(finding('F7', p, `${(n / p.totalChars * 100).toFixed(1)}%`,
      `${SMALL_PX}px 未満の文字が ${n} 字 (全 ${p.totalChars} 字のうち。${small.join('・')})`,
      !small.some((v) => v in visible), small.flatMap((v) => pageExamples(p, 'fontSize', v))));
  }

  // J1: 同じサイズなのに行間が違う組 (行間の種類数は summary.lineHeights)
  const lineHeightsBySize = new Map();
  for (const key of Object.keys(siteOf('sizeLineHeight').all)) {
    const i = key.indexOf('/');
    const size = key.slice(0, i);
    if (!lineHeightsBySize.has(size)) lineHeightsBySize.set(size, []);
    lineHeightsBySize.get(size).push(key.slice(i + 1));
  }
  for (const size of [...lineHeightsBySize.keys()].sort(byPx)) {
    const lhs = lineHeightsBySize.get(size).sort((a, b) => (Number(a) || Infinity) - (Number(b) || Infinity));
    if (lhs.length < 2) continue;
    const visible = lhs.filter((lh) => !hiddenOnly('sizeLineHeight', `${size}/${lh}`));
    findings.push(finding('J1', null, `${size}: ${lhs.join(' / ')}`, `同じ ${size} で行間が ${lhs.length} 種類`,
      visible.length < 2, siteExamples(pages, 'sizeLineHeight', ...lhs.map((lh) => `${size}/${lh}`))));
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
      const message = lh === 'normal'
        ? `日本語の本文の行間が指定されていない (normal、${list.length} 要素)`
        : `日本語の本文の行間が ${lh} (${minLh}〜${maxLh.toFixed(1)} の外、${list.length} 要素)`;
      findings.push(finding('J2', p, lh, message, list.every((b) => b.hidden),
        list.slice(0, MAX_BODY_EXAMPLES).map((b) => ({ page: p.url, width: p.width, ...b }))));
    }
  }

  // J3: 日本語の本文で、1行の字数が 40 字超
  for (const p of pages) {
    const long = (p.bodyTexts ?? []).filter(isJapaneseBody)
      .map((b) => ({ page: p.url, width: p.width, ...b, lineChars: lineChars(b) }))
      .filter((b) => b.lineChars > MAX_LINE_CHARS)
      .sort((a, b) => b.lineChars - a.lineChars);
    if (!long.length) continue;
    findings.push(finding('J3', p, long[0].lineChars,
      `日本語の本文の1行が最大 ${long[0].lineChars} 字 (${MAX_LINE_CHARS} 字超が ${long.length} 要素)`,
      long.every((b) => b.hidden), long.slice(0, MAX_BODY_EXAMPLES)));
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
      findings.push(finding('C2', null, `${a.value} / ${b.value}`, `ΔE ${de.toFixed(1)} の別の色 (${NEAR_COLOR_DE} 未満)`,
        hiddenOnly('color', a.value) || hiddenOnly('color', b.value),
        siteExamples(pages, 'color', a.value, b.value)));
    }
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
      findings.push(finding('P1', p, n, `組み合わせが ${n} 種類 (幅 ${width} の中央値 ${med} の ${FLOAT_RATIO} 倍超)`,
        Object.keys(countsOf(p, 'combo', true)).length <= med * FLOAT_RATIO, valueExamples(own)));
    }
  }

  return { summary, findings };
}
