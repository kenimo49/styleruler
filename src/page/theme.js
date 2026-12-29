// ページの中で動く関数。page.evaluate(readTheme) で渡すので、外の変数を使わないこと。
// ページが読み込んだ CSS のテーマ (CSS 変数) を、そのページ・幅で <html> に効いている計算値で読む (var() は解けた値)。
// 名前は、読めたシートのルート向けのセレクタ (@media などの中も) にある --* と、<html> の計算値に出ている --*。
// 読めないシート (別オリジンで CORS なし、file:// のページの <link>) は飛ばして、skipped に URL を残す。
// rootFontSize は <html> の文字サイズ (px の数。rem はこの値で px になる)。
// {colors: {名前: rgb()}, sizes: {名前: px}, lengths: {名前: 値}, rootFontSize: px, skipped: [URL]}
export function readTheme() {
  // Tailwind (--tw-*)・UnoCSS (--un-*) が全要素に置く内部の値はテーマに入れない
  const INTERNAL = /^--(?:tw|un)-/;
  // 文字サイズの目盛りの候補にする名前。fs は offset などに当たらないよう、区切りで分かれているときだけ
  const SIZE_NAME = /text|font|size|leading|(?:^--|[-_])fs(?:[-_\d]|$)/i;
  const LENGTH = /^-?(?:\d+|\d*\.\d+)(?:px|rem|em)$/;
  const KEYWORD = /^(?:inherit|initial|unset|revert|revert-layer|currentcolor)$/i;
  // 成分だけの色 (shadcn/ui の 222.2 84% 4.9% は hsl、Bootstrap の --bs-primary-rgb の 13, 110, 253 は rgb)
  const HSL_PARTS = /^([\d.]+(?:deg)?)(?:\s*,\s*|\s+)([\d.]+%)(?:\s*,\s*|\s+)([\d.]+%)$/;
  const RGB_PARTS = /^([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*,\s*|\s+)([\d.]+)$/;
  // ルート向けのセレクタ: html・:root・:host か、テーマを切り替える属性 ([data-theme…])・クラス (.dark・.light) で始まり、
  // 子孫・子・兄弟の組み合わせが無いもの
  const ROOT = /^(?:html|:root|:host)(?![\w-])|^\[data-[\w-]*theme|^\.(?:dark|light)(?![\w-])/i;
  const isRootSelector = (s) => {
    const sel = s.trim();
    return ROOT.test(sel) && !/[\s>+~]/.test(sel.replace(/\([^)]*\)|\[[^\]]*\]/g, ''));
  };

  // 色は 8bit の rgb()/rgba() にそろえる (src/page/measure.js と同じ方法)
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const toRgb = (c) => {
    if (/^rgba?\(/.test(c)) return c;
    const m = c.match(/^(.*?)\s*\/\s*([^)]+)\)$/);
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = m ? m[1] + ')' : c;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return m && Number(m[2]) !== 1 ? `rgba(${r}, ${g}, ${b}, ${m[2]})` : `rgb(${r}, ${g}, ${b})`;
  };

  const names = new Set();
  const skipped = [];
  const readSheet = (sheet) => {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      if (sheet.href && !skipped.includes(sheet.href)) skipped.push(sheet.href);
      return;
    }
    walk(rules);
  };
  const walk = (rules) => {
    for (const rule of rules) {
      if (rule.styleSheet) readSheet(rule.styleSheet); // @import
      if (rule.selectorText && rule.selectorText.split(/,(?![^(]*\))/).some(isRootSelector)) {
        for (const name of rule.style) if (name.startsWith('--')) names.add(name);
      }
      if (rule.cssRules) walk(rule.cssRules); // @media・@supports・@layer・入れ子
    }
  };
  for (const sheet of document.styleSheets) readSheet(sheet);
  const root = getComputedStyle(document.documentElement);
  for (const name of root) if (name.startsWith('--')) names.add(name);

  // 値は <html> の直下に置いた見えない要素で解かせる (rem・em・% は <html> の font-size、vw はその幅で px になる)
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden';
  document.documentElement.append(probe);
  const resolve = (prop, value) => {
    probe.style.setProperty(prop, value, 'important');
    return getComputedStyle(probe).getPropertyValue(prop);
  };
  const colorOf = (value) => {
    const hsl = value.match(HSL_PARTS);
    const rgb = value.match(RGB_PARTS);
    let v = value;
    if (hsl) v = `hsl(${hsl[1]} ${hsl[2]} ${hsl[3]})`;
    else if (rgb && rgb.slice(1).every((n) => Number(n) <= 255)) v = `rgb(${rgb[1]} ${rgb[2]} ${rgb[3]})`;
    return CSS.supports('color', v) ? toRgb(resolve('color', v)) : null;
  };

  const colors = {}, sizes = {}, lengths = {};
  for (const name of names) {
    if (INTERNAL.test(name)) continue;
    const value = root.getPropertyValue(name).trim();
    if (!value || KEYWORD.test(value)) continue;
    const color = colorOf(value);
    if (color) colors[name] = color;
    else if (LENGTH.test(value)) lengths[name] = value;
    if (!color && SIZE_NAME.test(name) && CSS.supports('font-size', value)) sizes[name] = resolve('font-size', value);
  }
  probe.remove();
  return { colors, sizes, lengths, rootFontSize: parseFloat(root.fontSize), skipped };
}
