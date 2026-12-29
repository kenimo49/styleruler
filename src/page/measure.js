// ページの中で動く関数。page.evaluate(measure) で渡すので、外の変数を使わないこと。
// <body> の中の文字を全部 (見えない文字・placeholder も) 文字数で重みづけして数える。
export function measure() {
  const PROPS = ['fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'letterSpacing', 'color', 'combo'];
  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg']);
  const MAX_EXAMPLES = 5;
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

  const record = (el, cs, text, hidden, placeholder) => {
    const chars = [...text];
    const n = chars.length;
    const fs = cs.fontSize;
    const px = parseFloat(fs);
    const family = cs.fontFamily.split(',')[0].replace(/["']/g, '').trim();
    const lh = cs.lineHeight === 'normal' || !px ? cs.lineHeight : (parseFloat(cs.lineHeight) / px).toFixed(2);
    const values = {
      fontSize: fs,
      fontFamily: family,
      fontWeight: cs.fontWeight,
      lineHeight: lh,
      letterSpacing: cs.letterSpacing,
      color: toRgb(cs.color),
      combo: `${fs}/${cs.fontWeight}/${family}`,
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
        record(n, getComputedStyle(n, '::placeholder'), n.getAttribute('placeholder'), hidden, true);
      }
      continue;
    }
    const text = n.data.replace(/\s+/g, ' ').trim();
    const el = n.parentElement;
    if (!text || !el) continue;
    record(el, getComputedStyle(el), text, isHidden(el), false);
  }

  for (const p of PROPS) {
    for (const v of Object.keys(examples[p])) examples[p][v] = examples[p][v].map(({ el, ...x }) => x);
  }
  return { totalChars, hiddenChars, stats, hiddenStats, examples };
}
