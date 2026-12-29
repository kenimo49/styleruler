// リポジトリのソースを読み、テーマ (CSS 変数・Tailwind のテーマのクラス) で書かれた割合を数える
// (docs/DESIGN.md §3 の T1・T4・T5)。画面は開かない。
// 数えるのは5つの性質 (色・文字サイズ・行間・余白・角丸) の、CSS の宣言 (.css・.scss と <style> の中) と、
// class 属性 (class・className・class:list・Vue の :class) の Tailwind のクラス。
// 値が var(--…) を含む宣言とテーマのクラス (text-sm・bg-paper) は token (変数)、
// #fff・12px・1.7・white・calc(…) と任意値 (text-[1.0625rem]・bg-[#fff]) は literal (直書き)。
// inherit・currentColor・transparent・auto・0 などのキーワードは数えない。
// 結果は {version, generatedAt, dir, files, errors, summary, ranking, findings}。
// files・summary は性質ごとの {token, literal, ratio} (T1)、ranking は直書きの多い順のファイル (T4)、
// findings は T5 (正規化すると同じか近い直書きの値) と、--min-token-ratio を下回る性質 (T1)。
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { deltaE, floor1, NEAR_COLOR_DE, NEAR_SIZE_PX, toLab } from './analyze.js';

// 性質 (summary・counts のキーの順) と表の名前
export const PROPERTIES = { color: '色', fontSize: '文字サイズ', lineHeight: '行間', spacing: '余白', radius: '角丸' };

const EXTENSIONS = ['.css', '.scss', '.astro', '.vue', '.svelte', '.html', '.jsx', '.tsx'];
const STYLESHEETS = new Set(['.css', '.scss']);
const SCRIPTS = new Set(['.jsx', '.tsx']); // <style> を読まない
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'build', '.astro']);
const ROOT_PX = 16; // rem と、em・%・単位の無い数を px に直すときの 1em
const MAX_T1_EXAMPLES = 5;

// CSS の色の名前 (transparent・currentColor はキーワードとして数えない)
const NAMED_COLORS = new Map(`
  aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4
  black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0
  chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff
  darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9
  darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000
  darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f
  darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969
  dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc
  ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080
  honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa
  lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff
  lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1
  lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899
  lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000
  mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371
  mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585
  midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080
  oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa
  palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f
  pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f
  royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee
  sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa
  springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0
  violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32
`.match(/[a-z]+ [0-9a-f]{6}/g).map((s) => s.split(' ')));

const NUMBER = /^([+-]?(?:\d+\.?\d*|\.\d+))([a-z]+|%)?$/i;
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION = /^([a-z-]+)\(([\s\S]*)\)$/i;
const COLOR_FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix', 'light-dark']);
const MATH_FUNCTIONS = new Set(['calc', 'clamp', 'min', 'max']);

const round = (n) => Number(n.toFixed(4));
const functionName = (t) => t.match(FUNCTION)?.[1].toLowerCase();
const hasVar = (v) => /var\(\s*--/.test(v);
const token = () => ({ kind: 'token', values: [] });

// 変数の割合の表示。直書きが1件でもあれば 100% と、変数が1件でもあれば 0% とは出さない
export const ratioLabel = (r) => {
  if (r === null) return '-';
  let n = Math.round(r * 1000) / 10;
  if (n === 100 && r < 1) n = 99.9;
  if (n === 0 && r > 0) n = 0.1;
  return `${n}%`;
};

// 値を、括弧と引用符の外の区切り (既定は空白・カンマ・/) で切る
const split = (value, seps = /[\s,/]/) => {
  const out = [];
  let depth = 0, quote = null, cur = '';
  for (const c of value) {
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '(') {
      depth++;
    } else if (c === ')') {
      depth--;
    } else if (depth === 0 && seps.test(c)) {
      if (cur) out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur) out.push(cur);
  return out;
};

const isColor = (t) => HEX.test(t) || NAMED_COLORS.has(t.toLowerCase()) || COLOR_FUNCTIONS.has(functionName(t));

// 値の中の色 (グラデーションなどの関数の中も見る。url() の中は見ない)
const colorsIn = (value) => split(value).flatMap((t) => {
  if (isColor(t)) return [t];
  const fn = t.match(FUNCTION);
  return fn && fn[1].toLowerCase() !== 'url' ? colorsIn(fn[2]) : [];
});

// 0 以外の数 (単位があってもなくても)
const isNumber = (t) => {
  const m = t.match(NUMBER);
  return Boolean(m) && Number(m[1]) !== 0;
};

// 値を {kind: 'token' | 'literal', values} にする (数えない値は null)。values は T5 で比べる直書きの値
const colorKind = (value) => {
  if (hasVar(value)) return token();
  const colors = colorsIn(value);
  return colors.length ? { kind: 'literal', values: colors } : null;
};

const lengthKind = (value) => {
  if (hasVar(value)) return token();
  const tokens = split(value);
  const values = tokens.filter(isNumber);
  return values.length || tokens.some((t) => MATH_FUNCTIONS.has(functionName(t))) ? { kind: 'literal', values } : null;
};

// 色は、名前のある4つの性質と、border・border-top など・outline のまとめ書き (と、その -color)
const COLOR_PROPS = /^(color|background|background-color|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?|outline(-color)?)$/;
const SPACING_PROPS = /^((margin|padding)(-(top|right|bottom|left|inline|block)(-(start|end))?)?|(row-|column-)?gap)$/;
const RADIUS_PROPS = /^border(-(top|bottom|start|end)-(left|right|start|end))?-radius$/;
// font のまとめ書きで、サイズの前に来るもの (スタイル・太さ・幅)
const FONT_PREFIX = /^(normal|italic|oblique|small-caps|bold|bolder|lighter|\d+|((ultra|extra|semi)-)?(condensed|expanded))$/i;

// 宣言 1つを、数える性質ごとの [性質, {kind, values} | null] にする
const classify = (prop, value) => {
  const v = value.replace(/!\s*important\s*$/i, '').trim();
  if (COLOR_PROPS.test(prop)) return [['color', colorKind(v)]];
  if (prop === 'font-size') return [['fontSize', lengthKind(v)]];
  if (prop === 'line-height') return [['lineHeight', lengthKind(v)]];
  if (SPACING_PROPS.test(prop)) return [['spacing', lengthKind(v)]];
  if (RADIUS_PROPS.test(prop)) return [['radius', lengthKind(v)]];
  if (prop === 'font') {
    // font: [スタイル・太さ] サイズ[/行間] 書体
    const t = split(v.replace(/\s*\/\s*/g, '/'), /[\s,]/).find((x) => !FONT_PREFIX.test(x));
    if (t === undefined) return [];
    const [size, lineHeight] = split(t, /\//);
    return [['fontSize', lengthKind(size)], ...(lineHeight === undefined ? [] : [['lineHeight', lengthKind(lineHeight)]])];
  }
  return [];
};

// 改行の外を空白にする (位置と行番号を変えない)
const blank = (s) => s.replace(/[^\n]/g, ' ');

// CSS の宣言 {prop, value, offset}。コメント (/* */ と、行頭か空白の後の //) は空白にしてから読む
function* declarations(css) {
  const text = css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, blank).replace(/(^|[ \t])\/\/[^\n]*/gm, blank);
  for (const m of text.matchAll(/(?<![\w$@-])([a-z-]+)\s*:([^;{}]*)(?=[;}]|$)/gi)) {
    yield { prop: m[1].toLowerCase(), value: m[2], offset: m.index };
  }
}

// @theme の --text-<名前> (Tailwind の text-<名前> を文字サイズとして読む)
const themeTextNames = (css) => [...css.matchAll(/@theme\b[^{]*\{([^}]*)\}/g)]
  .flatMap((m) => [...m[1].matchAll(/--text-([\w-]+?)(?:--[\w-]+)?\s*:/g)].map((x) => x[1]));

// JS の式を close まで読み、中の文字列リテラル ('…'・"…" と、`…` の ${} の外側) を out に {text, offset} で足す。
// ${} の中も式として読む。返すのは close の次の位置
function scanExpression(src, i, close, out, limit = src.length) {
  let depth = 0;
  while (i < limit) {
    const c = src[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < limit && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      out.push({ text: src.slice(i + 1, j), offset: i + 1 });
      i = j + 1;
    } else if (c === '`') {
      i = scanTemplate(src, i + 1, out, limit);
    } else if (c === close && depth === 0) {
      return i + 1;
    } else {
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth--;
      i++;
    }
  }
  return i;
}

function scanTemplate(src, i, out, limit) {
  let start = i;
  while (i < limit && src[i] !== '`') {
    if (src[i] === '\\') {
      i += 2;
    } else if (src[i] === '$' && src[i + 1] === '{') {
      out.push({ text: src.slice(start, i), offset: start });
      start = i = scanExpression(src, i + 2, '}', out, limit);
    } else {
      i++;
    }
  }
  out.push({ text: src.slice(start, i), offset: start });
  return i + 1;
}

// class 属性の値のクラス {cls, offset}。値が {…} の式 (と、Vue の :class の "…") なら中の文字列リテラルを全部読む
const CLASS_ATTR = /(?<![\w.:-])(v-bind:class|class:list|className|:class|class)\s*=\s*/g;
function* classesIn(markup) {
  for (const m of markup.matchAll(CLASS_ATTR)) {
    const i = m.index + m[0].length;
    const q = markup[i];
    const strings = [];
    if (q === '{') {
      scanExpression(markup, i + 1, '}', strings);
    } else if (q === '"' || q === "'") {
      const end = markup.indexOf(q, i + 1);
      const j = end < 0 ? markup.length : end;
      if (m[1].endsWith(':class')) scanExpression(markup, i + 1, null, strings, j);
      else strings.push({ text: markup.slice(i + 1, j), offset: i + 1 });
    } else {
      strings.push({ text: markup.slice(i).match(/^[^\s>]*/)[0], offset: i });
    }
    for (const s of strings) {
      for (const t of s.text.matchAll(/\S+/g)) yield { cls: t[0], offset: s.offset + t.index };
    }
  }
}

// hover:・sm:・[&>p]: などの前置きと、! (important) を外す
const baseClass = (cls) => {
  let depth = 0, start = 0;
  for (let i = 0; i < cls.length; i++) {
    const c = cls[i];
    if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === ':' && depth === 0) start = i + 1;
  }
  return cls.slice(start).replace(/^!|!$/g, '');
};

// 最後の / (括弧の外) の前と後ろ。後ろは文字サイズなら行間、色なら不透明度
const splitModifier = (rest) => {
  let depth = 0;
  for (let i = rest.length - 1; i >= 0; i--) {
    const c = rest[i];
    if (c === ']' || c === ')') depth++;
    else if (c === '[' || c === '(') depth--;
    else if (c === '/' && depth === 0) return [rest.slice(0, i), rest.slice(i + 1)];
  }
  return [rest, null];
};

// ユーティリティの値: 名前 {name}、[任意値] {hint, raw}、(--変数) {hint, raw: 'var(--変数)'}。hint は length: などの型
const utilityValue = (v) => {
  const m = v.match(/^\[([\s\S]+)\]$/) ?? v.match(/^\(([\s\S]+)\)$/);
  if (!m) return { name: v };
  const raw = m[1].replace(/_/g, ' ');
  const h = raw.match(/^([a-z-]+):([\s\S]+)$/);
  const [hint, body] = h ? [h[1], h[2]] : [null, raw];
  return { hint, raw: v[0] === '(' ? `var(${body})` : body };
};

const kindOf = (value) => (value.name !== undefined ? token() : lengthKind(value.raw));

const TEXT_SIZES = new Set(['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl', '6xl', '7xl', '8xl', '9xl']);
const SIZE_HINTS = new Set(['length', 'percentage', 'absolute-size', 'relative-size', 'number']);
const COLOR_KEYWORDS = new Set(['inherit', 'current', 'transparent']);
// 色の場所 (text・bg・border・outline・divide) で、色でないユーティリティ
const TEXT_OTHER = /^(left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|(shadow|opacity)(-.+)?)$/;
const COLOR_UTILITIES = [
  [/^bg-(.+)$/, /^(fixed|local|scroll|auto|cover|contain|none|center|top|bottom|left|right|(left|right)-(top|bottom)|(top|bottom)-(left|right)|no-repeat|(repeat|clip|origin|blend|gradient|linear|radial|conic|opacity|size|position)(-.+)?)$/],
  [/^border(?:-[xytrblse])?-(.+)$/, /^([xytrblse]|\d+|solid|dashed|dotted|double|hidden|none|collapse|separate|(spacing|opacity)(-.+)?)$/],
  [/^outline-(.+)$/, /^(\d+|none|hidden|solid|dashed|dotted|double|offset-.+)$/],
  [/^divide-(.+)$/, /^([xy](-.+)?|solid|dashed|dotted|double|none|opacity-.+)$/],
];
const SPACING = /^-?(p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|space-[xy])-(.+)$/;
const RADIUS = /^rounded(?:-(?:t|r|b|l|s|e|tl|tr|br|bl|ss|se|es|ee))?(?:-(.+))?$/;

// 任意値が色か (型が color、または型が無く var() だけの値か色1つ)。Tailwind は型の分からない var() を色として扱う
const isColorValue = (value) => (value.hint ? value.hint === 'color'
  : /^var\(/.test(value.raw.trim()) || (split(value.raw).length === 1 && isColor(value.raw.trim())));

const colorOf = (value) => {
  if (value.name !== undefined) return COLOR_KEYWORDS.has(value.name) ? [] : [['color', token()]];
  return isColorValue(value) ? [['color', colorKind(value.raw)]] : [];
};

// Tailwind のクラス 1つを、数える性質ごとの [性質, {kind, values} | null] にする。
// text-<名前> は、既定のサイズ名か @theme の --text-<名前> (textNames) なら文字サイズ、それ以外は色
function tailwindClass(cls, textNames = new Set()) {
  const c = baseClass(cls);
  let m;
  // [color:#fff] のような任意の性質は、CSS の宣言と同じに読む
  if ((m = c.match(/^\[([a-z-]+):([\s\S]+)\]$/))) return classify(m[1], m[2].replace(/_/g, ' '));
  if ((m = c.match(/^text-(.+)$/))) {
    const [v, mod] = splitModifier(m[1]);
    const value = utilityValue(v);
    const size = value.name !== undefined ? TEXT_SIZES.has(value.name) || textNames.has(value.name)
      : value.hint ? SIZE_HINTS.has(value.hint) : !isColorValue(value);
    if (size) return [['fontSize', kindOf(value)], ...(mod === null ? [] : [['lineHeight', kindOf(utilityValue(mod))]])];
    return value.name !== undefined && TEXT_OTHER.test(value.name) ? [] : colorOf(value);
  }
  for (const [prefix, other] of COLOR_UTILITIES) {
    if (!(m = c.match(prefix))) continue;
    const value = utilityValue(splitModifier(m[1])[0]);
    return value.name !== undefined && other.test(value.name) ? [] : colorOf(value);
  }
  if ((m = c.match(/^leading-(.+)$/))) return [['lineHeight', kindOf(utilityValue(m[1]))]];
  if ((m = c.match(SPACING))) {
    // 名前は数か px だけ (mt-grid のような自前のクラスを数えない)。0 は数えない
    const value = utilityValue(m[2]);
    if (value.name !== undefined && !(/^(\d*\.)?\d+$/.test(value.name) && Number(value.name) !== 0) && value.name !== 'px') return [];
    return [['spacing', kindOf(value)]];
  }
  if ((m = c.match(RADIUS))) {
    if (m[1] === 'none') return [];
    return [['radius', m[1] === undefined ? token() : kindOf(utilityValue(m[1]))]];
  }
  return [];
}

// ファイルの CSS (.css・.scss の全体、ほかは <style> の中) と、class 属性を読むところ (<style> の外)。
// 読まない所は空白にして、位置と行番号をそのままにする
const splitSource = (name, text) => {
  const ext = extname(name).toLowerCase();
  if (STYLESHEETS.has(ext)) return { css: text, markup: '' };
  if (SCRIPTS.has(ext)) return { css: '', markup: text };
  let css = '', markup = '', last = 0;
  for (const m of text.matchAll(/(<style\b[^>]*>)([\s\S]*?)<\/style\s*>/gi)) {
    const start = m.index + m[1].length;
    const end = start + m[2].length;
    css += blank(text.slice(last, start)) + m[2];
    markup += text.slice(last, start) + blank(m[2]);
    last = end;
  }
  return { css: css + blank(text.slice(last)), markup: markup + text.slice(last) };
};

// 位置 → 行番号 (1 から)
const lineIndex = (text) => {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return (offset) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
};

// 1ファイルの、数える宣言とクラス {property, kind, line, values}
export function countFile(name, text, textNames = new Set()) {
  const { css, markup } = splitSource(name, text);
  const lineAt = lineIndex(text);
  const out = [];
  const add = (pairs, offset) => {
    for (const [property, k] of pairs) {
      if (k) out.push({ property, kind: k.kind, line: lineAt(offset), values: k.values });
    }
  };
  for (const d of declarations(css)) add(classify(d.prop, d.value), d.offset);
  for (const c of classesIn(markup)) add(tailwindClass(c.cls, textNames), c.offset);
  return out;
}

const ratioOf = ({ token: t, literal: l }) => (t + l ? t / (t + l) : null);

const countsOf = (entries) => Object.fromEntries(Object.keys(PROPERTIES).map((p) => {
  const c = { token: 0, literal: 0 };
  for (const e of entries) if (e.property === p) c[e.kind]++;
  const r = ratioOf(c);
  return [p, { ...c, ratio: r === null ? null : round(r) }];
}));

// hsl → rgb (0〜255)
const hslToRgb = (h, s, l) => {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
  };
  return [f(0), f(8), f(4)];
};

// 色の書き方 → {r, g, b, alpha} (#…・名前・rgb()・hsl() だけ。ほかは null)
const toRgb = (raw) => {
  const t = raw.trim().toLowerCase();
  const hex = NAMED_COLORS.get(t) ?? (HEX.test(t) ? t.slice(1) : null);
  if (hex) {
    const h = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const [r, g, b, a = 255] = h.match(/../g).map((x) => parseInt(x, 16));
    return { r, g, b, alpha: round(a / 255) };
  }
  const fn = t.match(FUNCTION);
  if (!fn || !/^(rgba?|hsla?)$/.test(fn[1])) return null;
  const args = fn[2].split(/[\s,/]+/).filter(Boolean);
  if (args.length < 3 || args.length > 4 || !args.every((x) => /^[+-]?(\d+\.?\d*|\.\d+)(%|deg)?$/.test(x))) return null;
  const num = (x, scale) => (x.endsWith('%') ? parseFloat(x) / 100 * scale : parseFloat(x));
  // hsl の s・l は % (単位の無い数も % として読む)
  const rgb = fn[1].startsWith('rgb')
    ? args.slice(0, 3).map((x) => num(x, 255))
    : hslToRgb(((parseFloat(args[0]) % 360) + 360) % 360, parseFloat(args[1]) / 100, parseFloat(args[2]) / 100);
  const [r, g, b] = rgb.map((x) => Math.round(Math.min(255, Math.max(0, x))));
  return { r, g, b, alpha: args[3] === undefined ? 1 : round(num(args[3], 1)) };
};

const rgbLabel = ({ r, g, b, alpha }) => (alpha === 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`);

// em・%・単位の無い数は、同じ単位どうしで 1em = 16px として比べる
const RELATIVE = { em: ROOT_PX, '': ROOT_PX, '%': ROOT_PX / 100 };

// 直書きの値を比べる形 {key, …} にする (比べられない値は null)。
// 長さ・数: px と rem は px (unit 'px') で、em・%・単位の無い数は同じ単位どうしで比べる。ほかの単位は同じ数だけを組にする。
// 色: rgb にそろえる
const normalize = (property, raw) => {
  if (property === 'color') {
    const rgb = toRgb(raw);
    return rgb && { key: rgbLabel(rgb), rgb, lab: toLab(rgb) };
  }
  const m = raw.match(NUMBER);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? '').toLowerCase();
  if (unit === 'px' || unit === 'rem') {
    const px = unit === 'rem' ? n * ROOT_PX : n;
    return { key: `px ${round(px)}`, unit: 'px', n: px, px };
  }
  return { key: `${unit} ${round(n)}`, unit, n, px: unit in RELATIVE ? n * RELATIVE[unit] : null };
};

const numberLabel = (n, unit) => `${round(n)}${unit}`;

// T5: 性質ごとに、比べる形が同じで書き方の違う値と、近い値 (差が 0.5px 未満、色は ΔE 3 未満) を組にする
function nearValues(files) {
  // 性質と比べる形ごとに {property, norm, spellings: Map(書き方 → 場所の一覧)}
  const clusters = new Map();
  for (const f of files) {
    for (const e of f.entries) {
      if (e.kind !== 'literal') continue;
      for (const raw of e.values) {
        const norm = normalize(e.property, raw);
        if (!norm) continue;
        const key = `${e.property} ${norm.key}`;
        if (!clusters.has(key)) clusters.set(key, { property: e.property, norm, spellings: new Map() });
        const { spellings } = clusters.get(key);
        if (!spellings.has(raw)) spellings.set(raw, []);
        const places = spellings.get(raw);
        if (!places.some((p) => p.file === f.file && p.line === e.line)) places.push({ file: f.file, line: e.line, value: raw });
      }
    }
  }
  const spellingsOf = (c) => [...c.spellings.keys()].sort();
  const examplesOf = (...list) => list.flatMap((c) => spellingsOf(c).flatMap((s) => c.spellings.get(s)));
  const finding = (property, value, message, examples) => ({ id: 'T5', property, value, message, examples });

  const findings = [];
  for (const property of Object.keys(PROPERTIES)) {
    const list = [...clusters.values()].filter((c) => c.property === property)
      .sort((a, b) => (property === 'color' ? (a.norm.key < b.norm.key ? -1 : 1)
        : a.norm.unit.localeCompare(b.norm.unit) || a.norm.n - b.norm.n));
    for (const c of list) {
      if (c.spellings.size < 2) continue;
      const label = property === 'color' ? `同じ色の別表記 (${c.norm.key})`
        : `同じ値の別表記 (${numberLabel(c.norm.n, c.norm.unit)})`;
      findings.push(finding(property, spellingsOf(c).join(' / '), label, examplesOf(c)));
    }
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const [a, b] = [list[i].norm, list[j].norm];
        let message;
        if (property === 'color') {
          if (a.rgb.alpha !== b.rgb.alpha) continue;
          const de = deltaE(a.lab, b.lab);
          if (de >= NEAR_COLOR_DE) continue;
          message = `ΔE ${floor1(de)} の近い色 (${NEAR_COLOR_DE} 未満)`;
        } else {
          if (a.unit !== b.unit || a.px === null) continue;
          const px = Math.abs(a.px - b.px);
          if (px >= NEAR_SIZE_PX) continue;
          message = a.unit === 'px' ? `差が ${round(px)}px の近い値 (${NEAR_SIZE_PX}px 未満)`
            : `差が ${numberLabel(Math.abs(a.n - b.n), a.unit)} の近い値 (1em = ${ROOT_PX}px として ${round(px)}px、${NEAR_SIZE_PX}px 未満)`;
        }
        const value = `${spellingsOf(list[i]).join('・')} / ${spellingsOf(list[j]).join('・')}`;
        findings.push(finding(property, value, message, examplesOf(list[i], list[j])));
      }
    }
  }
  return findings;
}

// dir の下の対象のファイル (除くディレクトリの中は見ない)。読めないサブディレクトリは errors に入れる
async function findFiles(root) {
  const paths = [];
  const errors = [];
  const rel = (path) => relative(root, path).split(sep).join('/');
  const walk = async (dir) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (dir === root) throw new Error(`ディレクトリを読めません: ${root} (${e.code ?? e.message})`);
      errors.push({ file: `${rel(dir)}/`, message: e.message });
      return;
    }
    for (const e of entries) {
      const path = join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(path);
      } else if (e.isFile() && EXTENSIONS.includes(extname(e.name).toLowerCase())) {
        paths.push(path);
      }
    }
  };
  await walk(root);
  return { files: paths.map((path) => ({ path, file: rel(path) })).sort((a, b) => (a.file < b.file ? -1 : 1)), errors };
}

export async function analyzeSource(dir, { minTokenRatio } = {}) {
  const found = await findFiles(dir);
  const { errors } = found;
  if (!found.files.length && !errors.length) {
    throw new Error(`対象のファイル (${EXTENSIONS.join('・')}) がありません: ${dir}`);
  }
  const sources = [];
  for (const { path, file } of found.files) {
    try {
      sources.push({ file, text: await readFile(path, 'utf8') });
    } catch (e) {
      errors.push({ file, message: e.message });
    }
  }
  const textNames = new Set(sources.flatMap((s) => themeTextNames(splitSource(s.file, s.text).css)));
  const files = sources.map((s) => ({ file: s.file, entries: countFile(s.file, s.text, textNames) }));
  const props = Object.keys(PROPERTIES);
  const counted = files.map((f) => ({ file: f.file, counts: countsOf(f.entries) }));
  const summary = countsOf(files.flatMap((f) => f.entries));

  // T4: 直書きの多い順 (同じ数ならパスの順)
  const ranking = counted
    .map((f) => ({ file: f.file, literal: Object.fromEntries(props.map((p) => [p, f.counts[p].literal])) }))
    .map((r) => ({ ...r, total: props.reduce((n, p) => n + r.literal[p], 0) }))
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total);

  // T1: 変数の割合が --min-token-ratio を下回る性質 (数える宣言・クラスが無い性質は判定しない)
  const findings = [];
  if (minTokenRatio !== undefined) {
    for (const p of props) {
      const r = ratioOf(summary[p]);
      if (r === null || r >= minTokenRatio) continue;
      const examples = ranking.filter((x) => x.literal[p] > 0).sort((a, b) => b.literal[p] - a.literal[p])
        .slice(0, MAX_T1_EXAMPLES).map((x) => ({ file: x.file, literal: x.literal[p] }));
      findings.push({
        id: 'T1', property: p, value: summary[p].ratio,
        message: `変数の割合が ${ratioLabel(r)} (--min-token-ratio ${minTokenRatio} を下回る。直書き ${summary[p].literal} 件)`,
        examples,
      });
    }
  }
  findings.push(...nearValues(files));

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    dir,
    files: counted,
    errors,
    summary,
    ranking,
    findings,
  };
}
