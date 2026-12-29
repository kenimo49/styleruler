// 判定の結果 (analyze.js の summary・findings・groups を足した計測結果) を、端末の表と Markdown の表にする。
// 指摘は groups (同じ原因の指摘をまとめたもの) を1行ずつ出す。
// 並びは サイト全体の数字 → 指摘を ID ごと → 見えない文字だけの指摘 (→ 測れなかったページ → 基準との比較)。
import { partsOf } from './analyze.js';
import { ROLE_CHECKS, THEME_CHECKS } from './baseline.js';

const TITLES = {
  T2: 'テーマに無い性質', T3: 'テーマ外のサイズ',
  F1: 'サイズの種類', F2: 'ほぼ同じサイズ', F3: '目盛り外のサイズ', F4: '書体の種類',
  F6: '組み合わせ (サイズ/太さ/書体)', F7: '小さすぎる字', J1: '行間の種類', J2: '本文の行間', J3: '1行の字数',
  C1: '文字色の種類', C2: 'ほぼ同じ色', C3: 'テーマ外の色', C4: 'コントラスト', P1: '浮いているページ',
};
const SUMMARY_ROWS = [['F1', 'fontSizes'], ['F4', 'fontFamilies'], ['F6', 'combos'], ['J1', 'lineHeights'], ['C1', 'colors']];
// 基準と比べる値 (baseline.js の VALUE_PROPS)
const VALUE_TITLES = { fontSize: '文字サイズ', lineHeight: '行間', color: '文字色', combo: '組み合わせ', sizeLineHeight: 'サイズ/行間' };
// 基準と比べなかった観点 (baseline.js の skippedChecks) の理由。理由ごとに1行で知らせる
const SKIP_REASONS = [[THEME_CHECKS, 'テーマの情報'], [ROLE_CHECKS, '役割 (見出し・本文) ごとの行間の情報']];
const MAX_EXAMPLES = 3;
const MAX_PAGES = 5;

const exampleLabel = (ex, withPage) => {
  if (ex.selector === undefined) return `${ex.value} (${ex.chars} 字)`;
  const parts = [];
  if (ex.value !== undefined) parts.push(ex.value);
  parts.push(ex.text !== undefined ? `${ex.selector}「${ex.text}」` : ex.selector);
  if (ex.lineChars !== undefined) parts.push(`1行 ${ex.lineChars} 字`);
  if (ex.hidden) parts.push('(見えない)');
  if (withPage) parts.push(`@ ${ex.page} (${ex.width})`);
  return parts.join(' ');
};

// 1ページ (1幅) の行でなければ、例にページ・幅を添える
const examplesCell = (g) => {
  const labels = g.examples.slice(0, MAX_EXAMPLES).map((ex) => exampleLabel(ex, g.count > 1 || !g.pages.length));
  if (g.examples.length > MAX_EXAMPLES) labels.push(`ほか ${g.examples.length - MAX_EXAMPLES} 件`);
  return labels.join('; ');
};

// 2件以上まとめた行は「N ページ・幅」とページの一覧 (先頭5件)。全部の幅に出ていないページには幅を添える。
// 見える指摘の行に見えない文字だけの指摘が混ざっていれば、見える文字が出ている幅を添えて、見えない分の数を書き足す
const pagesCell = (g) => {
  if (!g.pages.length) return 'サイト全体';
  if (g.count === 1) return g.pages[0];
  // ページ・幅ごとの hiddenOnly。JSON から読み直した groups には無いので、そのときは幅を添えない
  const parts = partsOf(g) ?? [];
  const hidden = g.hiddenOnly ? 0 : parts.filter((x) => x.hiddenOnly).length;
  const label = (url) => {
    if (!parts.length) return url;
    const ws = new Set(parts.filter((x) => x.page === url && (g.hiddenOnly || !x.hiddenOnly)).map((x) => x.width));
    if (!ws.size) return `${url} (見えない)`;
    return ws.size === g.widths.length ? url : `${url} (${g.widths.filter((w) => ws.has(w)).join('・')})`;
  };
  const list = g.pages.slice(0, MAX_PAGES).map(label).join('・');
  const more = g.pages.length > MAX_PAGES ? ` ほか ${g.pages.length - MAX_PAGES} 件` : '';
  return `${g.count} ページ・幅${hidden ? ` (うち見えない文字だけ ${hidden})` : ''}: ${list}${more}`;
};

const groupRow = (g) => [pagesCell(g), g.widths.join('・') || '-', g.value, g.message, examplesCell(g)];

const findingTables = (groups) => {
  const ids = [...new Set(groups.map((g) => g.id))];
  return ids.flatMap((id) => {
    const list = groups.filter((g) => g.id === id);
    return [
      { heading: `${id} ${TITLES[id]} (${list.length} 件)`, level: 2 },
      { header: ['ページ', '幅', '値', '説明', '例'], rows: list.map(groupRow) },
    ];
  });
};

const valueRows = (values) => Object.entries(values).flatMap(([prop, vs]) => vs.map((v) => [VALUE_TITLES[prop], v]));

// 基準との比較: (比べなかった観点 →) 増えた値 → 新しい指摘 → 減った値 → 増えたページ → 消えたページ (無いものは出さない)
function baselineBlocks({ file, added, removed, newGroups, skippedChecks, pagesAdded, pagesRemoved }) {
  const [addedRows, removedRows] = [valueRows(added), valueRows(removed)];
  const pageTable = (list) => ({ header: ['URL', '幅'], rows: list.map((p) => [p.url, p.width]) });
  const out = [{ heading: `基準との比較 (${file})`, level: 1 }];
  for (const [checks, what] of SKIP_REASONS) {
    const ids = (skippedChecks ?? []).filter((id) => checks.includes(id));
    if (ids.length) out.push({ text: `基準に${what}が無いので、${ids.join('・')} は比べていません。基準を今の版で取り直してください` });
  }
  if (!addedRows.length && !newGroups.length) out.push({ text: '基準に無かった値・指摘はありません' });
  if (addedRows.length) out.push({ heading: `増えた値 (${addedRows.length} 件)`, level: 2 }, { header: ['観点', '値'], rows: addedRows });
  if (newGroups.length) {
    out.push(
      { heading: `新しい指摘 (${newGroups.length} 件)`, level: 2 },
      { header: ['ID', 'ページ', '幅', '値', '説明', '例'], rows: newGroups.map((g) => [g.id, ...groupRow(g)]) },
    );
  }
  if (removedRows.length) out.push({ heading: `減った値 (${removedRows.length} 件)`, level: 2 }, { header: ['観点', '値'], rows: removedRows });
  if (pagesAdded.length) out.push({ heading: `増えたページ (${pagesAdded.length} 件)`, level: 2 }, pageTable(pagesAdded));
  if (pagesRemoved.length) out.push({ heading: `消えたページ (${pagesRemoved.length} 件)`, level: 2 }, pageTable(pagesRemoved));
  return out;
}

// 見出し ({heading, level})・表 ({header, rows})・文 ({text}) の並び
function blocks(result) {
  const { summary, groups, pages, errors, widths, baseline } = result;
  const shown = groups.filter((g) => !g.hiddenOnly);
  const hidden = groups.filter((g) => g.hiddenOnly);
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
  if (baseline) out.push(...baselineBlocks(baseline));
  return out;
}

// 端末の表示幅 (全角は2)
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|[\u{20000}-\u{3fffd}]/u;
const widthOf = (s) => [...s].reduce((w, c) => w + (WIDE.test(c) ? 2 : 1), 0);

// 見出し・表・文の並び (blocks) を端末の表にする
export function renderTable(list) {
  const lines = [];
  for (const b of list) {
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

export function renderMarkdown(list) {
  const lines = [];
  for (const b of list) {
    if (b.heading) {
      if (lines.length && lines.at(-1) !== '') lines.push('');
      lines.push(`${b.level === 1 ? '##' : '###'} ${b.heading}`, '');
    } else if (b.text) {
      // 文が続くときも、1つの段落にならないよう空行で分ける
      if (lines.length && lines.at(-1) !== '') lines.push('');
      lines.push(b.text);
    } else {
      const row = (r) => `| ${r.map(cell).join(' | ')} |`;
      lines.push(row(b.header), `|${b.header.map(() => '---').join('|')}|`, ...b.rows.map(row));
    }
  }
  return lines.join('\n') + '\n';
}

export const formatTable = (result) => renderTable(blocks(result));
export const formatMarkdown = (result) => renderMarkdown(blocks(result));
