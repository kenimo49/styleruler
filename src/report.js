// 判定の結果 (analyze.js の summary・findings を足した計測結果) を、端末の表と Markdown の表にする。
// 並びは サイト全体の数字 → 指摘を ID ごと → 見えない文字だけの指摘 (→ 測れなかったページ)。

const TITLES = {
  F1: 'サイズの種類', F2: 'ほぼ同じサイズ', F3: '目盛り外のサイズ', F4: '書体の種類',
  F6: '組み合わせ (サイズ/太さ/書体)', F7: '小さすぎる字', J1: '行間の種類', J2: '本文の行間', J3: '1行の字数',
  C1: '文字色の種類', C2: 'ほぼ同じ色', P1: '浮いているページ',
};
const SUMMARY_ROWS = [['F1', 'fontSizes'], ['F4', 'fontFamilies'], ['F6', 'combos'], ['J1', 'lineHeights'], ['C1', 'colors']];
const MAX_EXAMPLES = 3;

const exampleLabel = (ex, siteWide) => {
  if (ex.selector === undefined) return `${ex.value} (${ex.chars} 字)`;
  const parts = [];
  if (ex.value !== undefined) parts.push(ex.value);
  parts.push(ex.text !== undefined ? `${ex.selector}「${ex.text}」` : ex.selector);
  if (ex.lineChars !== undefined) parts.push(`1行 ${ex.lineChars} 字`);
  if (ex.hidden) parts.push('(見えない)');
  if (siteWide) parts.push(`@ ${ex.page} (${ex.width})`);
  return parts.join(' ');
};

const examplesCell = (f) => {
  const labels = f.examples.slice(0, MAX_EXAMPLES).map((ex) => exampleLabel(ex, f.page === null));
  if (f.examples.length > MAX_EXAMPLES) labels.push(`ほか ${f.examples.length - MAX_EXAMPLES} 件`);
  return labels.join('; ');
};

const findingTables = (findings) => {
  const ids = [...new Set(findings.map((f) => f.id))];
  return ids.flatMap((id) => {
    const list = findings.filter((f) => f.id === id);
    return [
      { heading: `${id} ${TITLES[id]} (${list.length} 件)`, level: 2 },
      {
        header: ['ページ', '幅', '値', '説明', '例'],
        rows: list.map((f) => [f.page ?? 'サイト全体', f.width ?? '-', f.value, f.message, examplesCell(f)]),
      },
    ];
  });
};

// 見出し ({heading, level})・表 ({header, rows})・文 ({text}) の並び
function blocks(result) {
  const { summary, findings, pages, errors, widths } = result;
  const shown = findings.filter((f) => !f.hiddenOnly);
  const hidden = findings.filter((f) => f.hiddenOnly);
  const out = [
    { heading: `サイト全体の数字 (${new Set(pages.map((p) => p.url)).size} ページ、幅 ${widths.join('・')})`, level: 1 },
    {
      header: ['ID', '観点', 'サイト全体', '1ページの最大'],
      rows: SUMMARY_ROWS.map(([id, key]) => [id, TITLES[id], summary[key], summary.pageMax[key]]),
    },
    { heading: `指摘 (${shown.length} 件)`, level: 1 },
    ...(shown.length ? findingTables(shown) : [{ text: '指摘はありません' }]),
  ];
  if (hidden.length) out.push({ heading: `見えない文字だけの指摘 (${hidden.length} 件)`, level: 1 }, ...findingTables(hidden));
  if (errors.length) {
    out.push(
      { heading: `測れなかったページ (${errors.length} 件)`, level: 1 },
      { header: ['URL', '幅', '理由'], rows: errors.map((e) => [e.url, e.width ?? '-', e.message]) },
    );
  }
  return out;
}

// 端末の表示幅 (全角は2)
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|[\u{20000}-\u{3fffd}]/u;
const widthOf = (s) => [...s].reduce((w, c) => w + (WIDE.test(c) ? 2 : 1), 0);

export function formatTable(result) {
  const lines = [];
  for (const b of blocks(result)) {
    if (b.heading) {
      lines.push('', b.level === 1 ? `== ${b.heading} ==` : `-- ${b.heading} --`);
    } else if (b.text) {
      lines.push(b.text);
    } else {
      const rows = [b.header, ...b.rows].map((r) => r.map(String));
      const w = b.header.map((_, i) => Math.max(...rows.map((r) => widthOf(r[i]))));
      const line = (r) => r.map((c, i) => (i === r.length - 1 ? c : c + ' '.repeat(w[i] - widthOf(c)))).join('  ');
      lines.push(line(rows[0]), line(w.map((n) => '-'.repeat(n))), ...rows.slice(1).map(line));
    }
  }
  return lines.slice(1).join('\n') + '\n';
}

const cell = (v) => String(v).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

export function formatMarkdown(result) {
  const lines = [];
  for (const b of blocks(result)) {
    if (b.heading) {
      if (lines.length && lines.at(-1) !== '') lines.push('');
      lines.push(`${b.level === 1 ? '##' : '###'} ${b.heading}`, '');
    } else if (b.text) {
      lines.push(b.text);
    } else {
      const row = (r) => `| ${r.map(cell).join(' | ')} |`;
      lines.push(row(b.header), `|${b.header.map(() => '---').join('|')}|`, ...b.rows.map(row));
    }
  }
  return lines.join('\n') + '\n';
}
