// ページの中で動く関数。page.evaluate(measure) で渡すので、外の変数を使わないこと。
// <body> の中の文字を全部 (見えない文字・placeholder も) 文字数で重みづけして数える。
export function measure() {
  const PROPS = ['fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'letterSpacing', 'color', 'combo', 'sizeLineHeight', 'roleLineHeight', 'colorPair'];
  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg']);
  const MAX_EXAMPLES = 5;
  // 日本語の本文 (J2・J3): かな・漢字が文字の半分以上で、30 字以上ある箱。analyze.js と同じ基準
  const BODY_MIN_CHARS = 30;
  const BODY_MIN_JA = 0.5;
  // C4 の大きい字 (24px 以上か 18.66px 以上の太字)。analyze.js と同じ基準
  const LARGE_PX = 24;
  const LARGE_BOLD_PX = 18.66;
  const BOLD = 700;
  // J1 の見出しの太さ (ブロックがこれ以上の太さなら、見出しの中でなくても見出しに数える)
  const HEADING_WEIGHT = 600;
  const HEADING = /^h[1-6]$/;
  // J1 で数えない操作 (自分か祖先がこれなら、周りの本文の行間を受け継いでいても操作に数える)
  const CONTROL = 'button, input, textarea, select, option, label, summary, [role="button"]';
  // C4 で、背景色・背景画像のほかに、文字の後ろに敷かれているかもしれない要素
  const MEDIA = new Set(['img', 'video', 'canvas', 'svg']);
  const OVERLAP_PX = 1; // これ以下の重なり (隣り合う箱の端) は重なりとみなさない
  const JA = /[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}ー]/gu;
  const byProp = () => Object.fromEntries(PROPS.map((p) => [p, {}]));
  const stats = byProp(), hiddenStats = byProp(), examples = byProp();
  let totalChars = 0, hiddenChars = 0;

  // 色は 8bit の rgb()/rgba() にそろえる。透明度は残し、背景とは合成しない
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const rgbCache = new Map();
  const toRgb = (c) => {
    if (/^rgba?\(/.test(c)) return c;
    if (rgbCache.has(c)) return rgbCache.get(c);
    const m = c.match(/^(.*?)\s*\/\s*([^)]+)\)$/);
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = m ? m[1] + ')' : c;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    const v = m && Number(m[2]) !== 1 ? `rgba(${r}, ${g}, ${b}, ${m[2]})` : `rgb(${r}, ${g}, ${b})`;
    rgbCache.set(c, v);
    return v;
  };

  // 大きさ0で overflow を切る祖先の中にあるか (高さ0のアコーディオンなど)
  const clipCache = new Map();
  const clippedAway = (el) => {
    if (!el || el === document.body) return false;
    if (clipCache.has(el)) return clipCache.get(el);
    const cs = getComputedStyle(el);
    let v = false;
    if (cs.display !== 'contents' && (cs.overflowX !== 'visible' || cs.overflowY !== 'visible')) {
      const r = el.getBoundingClientRect();
      v = r.width === 0 || r.height === 0;
    }
    v = v || clippedAway(el.parentElement);
    clipCache.set(el, v);
    return v;
  };
  // display:none・visibility:hidden・大きさ0・閉じた details の中
  const hiddenCache = new Map();
  const isHidden = (el) => {
    if (hiddenCache.has(el)) return hiddenCache.get(el);
    let box = el;
    while (box.parentElement && getComputedStyle(box).display === 'contents') box = box.parentElement;
    const r = box.getBoundingClientRect();
    const v = getComputedStyle(el).visibility !== 'visible' || !box.checkVisibility()
      || r.width === 0 || r.height === 0 || clippedAway(box.parentElement);
    hiddenCache.set(el, v);
    return v;
  };

  const selectorOf = (el) => {
    if (el.id) return '#' + CSS.escape(el.id);
    return el.localName + [...el.classList].slice(0, 3).map((c) => '.' + CSS.escape(c)).join('');
  };

  // C4: 文字色 × 背景色の組 ("rgb(…) on rgb(…)"、大きい字は " (large)" を足す)。
  // 背景色は、要素から祖先へ辿って透明でない背景色を重ねていき、不透明な色で止める (無ければ白)。
  // 文字色に透明度があれば、その背景に重ねる。背景画像・グラデーションの上と、後ろに祖先でない層が重なる文字は
  // 判定しない ("rgb(…) on (unknown)")
  const parseRgb = (c) => {
    const m = c.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
    return m && { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
  };
  const over = (top, under) => {
    const mix = (k) => top[k] * top.a + under[k] * (1 - top.a);
    return { r: mix('r'), g: mix('g'), b: mix('b'), a: 1 };
  };
  const rgbOf = ({ r, g, b }) => `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
  const WHITE = { r: 255, g: 255, b: 255, a: 1 };

  // {color: 重ねた背景色, base: 不透明な背景色を取った要素 (無ければ <html>)}。背景画像・グラデーションの上は null
  const bgCache = new Map();
  const backgroundOf = (el) => {
    if (bgCache.has(el)) return bgCache.get(el);
    const cs = getComputedStyle(el);
    const box = cs.display !== 'contents';
    const c = box ? parseRgb(toRgb(cs.backgroundColor)) : null;
    let v;
    if (box && cs.backgroundImage !== 'none') v = null;
    else if (c && c.a === 1) v = { color: c, base: el };
    else {
      const under = el.parentElement ? backgroundOf(el.parentElement) : { color: WHITE, base: el };
      v = under && c && c.a > 0 ? { color: over(c, under.color), base: under.base } : under;
    }
    bgCache.set(el, v);
    return v;
  };

  // 文字に重なるかもしれない層: 画像・動画・canvas・svg、背景色・背景画像のある要素、位置を決めて置いた ::before・::after
  const shown = (cs) => cs.visibility === 'visible' && cs.opacity !== '0';
  const paints = (cs) => cs.backgroundImage !== 'none' || parseRgb(toRgb(cs.backgroundColor))?.a > 0;
  const rectsOf = (list) => [...list].filter((r) => r.width > 0 && r.height > 0);
  // ::before・::after の矩形は計算値の位置と大きさから出す (transform は見ない)。
  // fixed は画面の左上から、absolute は位置を決めた祖先の padding の箱 (無ければ文書の左上) から
  const pseudoRect = (el, ps) => {
    const n = (v) => parseFloat(v) || 0;
    let x = 0, y = 0;
    if (ps.position === 'absolute') {
      let cb = el;
      while (cb && getComputedStyle(cb).position === 'static') cb = cb.parentElement;
      const r = cb ? cb.getBoundingClientRect() : { left: -scrollX, top: -scrollY };
      const s = cb ? getComputedStyle(cb) : {};
      x = r.left + n(s.borderLeftWidth);
      y = r.top + n(s.borderTopWidth);
    }
    const extra = (a, b) => (ps.boxSizing === 'border-box' ? 0
      : n(ps[`padding${a}`]) + n(ps[`padding${b}`]) + n(ps[`border${a}Width`]) + n(ps[`border${b}Width`]));
    const left = x + n(ps.left) + n(ps.marginLeft);
    const top = y + n(ps.top) + n(ps.marginTop);
    const width = n(ps.width) + extra('Left', 'Right');
    const height = n(ps.height) + extra('Top', 'Bottom');
    return { left, top, right: left + width, bottom: top + height, width, height };
  };
  let layers;
  const layersOf = () => {
    if (layers) return layers;
    layers = [];
    for (const el of document.querySelectorAll('*')) {
      const rects = rectsOf(el.getClientRects());
      if (!rects.length) continue;
      const cs = getComputedStyle(el);
      if (shown(cs) && (MEDIA.has(el.localName) || paints(cs))) layers.push({ el, rects });
      for (const which of ['::before', '::after']) {
        const ps = getComputedStyle(el, which);
        if (ps.content === 'none' || ps.content === 'normal' || ps.display === 'none'
          || (ps.position !== 'absolute' && ps.position !== 'fixed') || !shown(ps) || !paints(ps)) continue;
        const box = rectsOf([pseudoRect(el, ps)]);
        if (box.length) layers.push({ el, rects: box, pseudo: true });
      }
    }
    return layers;
  };
  const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > OVERLAP_PX
    && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > OVERLAP_PX;
  // 背景色を取った要素 (base) の中で、文字の祖先でも子孫でもない層 (::before・::after はどの要素のものでも) が文字に重なるか
  const covered = (el, rects, base) => layersOf().some((l) => l.rects.some((a) => rects.some((b) => overlaps(a, b)))
    && base.contains(l.el) && (l.pseudo || !(l.el.contains(el) || el.contains(l.el))));
  // 文字の矩形 (行ごと)。placeholder は入力欄の矩形
  const range = document.createRange();
  const textRects = (node) => {
    if (node.nodeType !== Node.TEXT_NODE) return rectsOf(node.getClientRects());
    range.selectNodeContents(node);
    return rectsOf(range.getClientRects());
  };
  const pairOf = (el, cs, node) => {
    const color = toRgb(cs.color);
    const fg = parseRgb(color);
    const bg = backgroundOf(el);
    if (!fg || !bg || covered(el, textRects(node), bg.base)) return `${color} on (unknown)`;
    const fs = parseFloat(cs.fontSize);
    const large = fs >= LARGE_PX || (fs >= LARGE_BOLD_PX && Number(cs.fontWeight) >= BOLD);
    return `${rgbOf(fg.a < 1 ? over(fg, bg.color) : fg)} on ${rgbOf(bg.color)}${large ? ' (large)' : ''}`;
  };

  // 行間は line-height ÷ font-size。指定が無ければ normal のまま
  const lineHeightOf = (cs) => {
    const px = parseFloat(cs.fontSize);
    return cs.lineHeight === 'normal' || !px ? cs.lineHeight : (parseFloat(cs.lineHeight) / px).toFixed(2);
  };

  // 文字を行に並べる箱 (いちばん近い、inline でない祖先か自分)。日本語の本文はこの単位で数える
  const INLINE = new Set(['inline', 'contents']);
  const blockCache = new Map();
  const blockOf = (el) => {
    if (blockCache.has(el)) return blockCache.get(el);
    const v = INLINE.has(getComputedStyle(el).display) && el.parentElement ? blockOf(el.parentElement) : el;
    blockCache.set(el, v);
    return v;
  };
  // J1 の役割: 自分か祖先が button・input・label・summary などなら操作。
  // いちばん近いブロックの祖先 (自分を含む) が h1〜h6 か [role=heading]、またはそのブロックの太さが 600 以上なら見出し
  // (本文の段落の中の太字は本文)、ほかは本文
  const roleOf = (el) => {
    if (el.closest(CONTROL)) return 'control';
    const block = blockOf(el);
    return HEADING.test(block.localName) || block.getAttribute('role') === 'heading'
      || Number(getComputedStyle(block).fontWeight) >= HEADING_WEIGHT ? 'heading' : 'body';
  };
  const blocks = new Map();
  const addToBlock = (el, text, hidden) => {
    const block = blockOf(el);
    const b = blocks.get(block) || { chars: 0, ja: 0, hidden: true };
    b.chars += [...text].length;
    b.ja += (text.match(JA) || []).length;
    b.hidden = b.hidden && hidden;
    blocks.set(block, b);
  };

  // node は文字の矩形を取るノード (テキストノード、placeholder は入力欄)
  const record = (el, cs, text, hidden, placeholder, node) => {
    const chars = [...text];
    const n = chars.length;
    const fs = cs.fontSize;
    const family = cs.fontFamily.split(',')[0].replace(/["']/g, '').trim();
    const lh = lineHeightOf(cs);
    const values = {
      fontSize: fs,
      fontFamily: family,
      fontWeight: cs.fontWeight,
      lineHeight: lh,
      letterSpacing: cs.letterSpacing,
      color: toRgb(cs.color),
      combo: `${fs}/${cs.fontWeight}/${family}`,
      sizeLineHeight: `${fs}/${lh}`,
      roleLineHeight: `${roleOf(el)} ${fs}/${lh}`,
      colorPair: pairOf(el, cs, node),
    };
    totalChars += n;
    if (hidden) hiddenChars += n;
    for (const p of PROPS) {
      const v = values[p];
      stats[p][v] = (stats[p][v] || 0) + n;
      if (hidden) hiddenStats[p][v] = (hiddenStats[p][v] || 0) + n;
      const list = (examples[p][v] ||= []);
      if (list.length < MAX_EXAMPLES && !list.some((x) => x.el === el && x.placeholder === placeholder)) {
        list.push({ el, selector: selectorOf(el), text: chars.slice(0, 20).join(''), hidden, placeholder });
      }
    }
  };

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.nodeType === Node.ELEMENT_NODE && SKIP.has(n.localName)
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.ELEMENT_NODE) {
      if ((n.localName === 'input' || n.localName === 'textarea') && n.getAttribute('placeholder')) {
        // 値が入っていれば placeholder は出ないので、見えない文字として数える
        const hidden = isHidden(n) || n.value !== '';
        record(n, getComputedStyle(n, '::placeholder'), n.getAttribute('placeholder'), hidden, true, n);
      }
      continue;
    }
    const text = n.data.replace(/\s+/g, ' ').trim();
    const el = n.parentElement;
    if (!text || !el) continue;
    const hidden = isHidden(el);
    record(el, getComputedStyle(el), text, hidden, false, n);
    addToBlock(el, text, hidden);
  }

  for (const p of PROPS) {
    for (const v of Object.keys(examples[p])) examples[p][v] = examples[p][v].map(({ el, ...x }) => x);
  }
  // 1行の字数は analyze.js で 内容の幅 ÷ font-size から出す
  const bodyTexts = [];
  for (const [el, b] of blocks) {
    if (b.chars < BODY_MIN_CHARS || b.ja / b.chars < BODY_MIN_JA) continue;
    const cs = getComputedStyle(el);
    bodyTexts.push({
      selector: selectorOf(el),
      fontSize: cs.fontSize,
      lineHeight: lineHeightOf(cs),
      contentWidth: Math.max(0, el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)),
      chars: b.chars,
      jaRatio: Number((b.ja / b.chars).toFixed(2)),
      hidden: b.hidden,
    });
  }
  return { totalChars, hiddenChars, stats, hiddenStats, examples, bodyTexts };
}
