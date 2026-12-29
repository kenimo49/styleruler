// ソースを数えた結果 (source.js の analyzeSource) を、端末の表と Markdown の表にする。
// 並びは テーマの使用率 (T1、サイト全体 → ファイルごと) → 直書きの多いファイル (T4) → 指摘 (T1・T5) (→ 読めなかったファイル)。
import { renderMarkdown, renderTable } from './report.js';
import { PROPERTIES, ratioLabel } from './source.js';

const TITLES = { T1: 'テーマの使用率', T4: '直書きの多いファイル', T5: 'ほぼ同じ値の書き分け' };
const PROPS = Object.keys(PROPERTIES);
const LABELS = PROPS.map((p) => PROPERTIES[p]);
const MAX_PLACES = 3; // T5 の書き方ごとの場所

// 変数の割合と、変数の数 / 数えた数
const ratioCell = (c) => (c.ratio === null ? '-' : `${ratioLabel(c.ratio)} (${c.token}/${c.token + c.literal})`);

// T5 の場所を書き方ごとに (先頭3件)
const placesCell = (f) => {
  const byValue = new Map();
  for (const ex of f.examples) {
    if (!byValue.has(ex.value)) byValue.set(ex.value, []);
    byValue.get(ex.value).push(`${ex.file}:${ex.line}`);
  }
  return [...byValue].map(([value, places]) => {
    const more = places.length > MAX_PLACES ? ` ほか ${places.length - MAX_PLACES} か所` : '';
    return `${value}: ${places.slice(0, MAX_PLACES).join('・')}${more}`;
  }).join('; ');
};

const findingTables = (findings) => ['T1', 'T5'].flatMap((id) => {
  const list = findings.filter((f) => f.id === id);
  if (!list.length) return [];
  const table = id === 'T1'
    ? {
      header: ['性質', '変数の割合', '説明', '直書きの多いファイル'],
      rows: list.map((f) => [PROPERTIES[f.property], ratioLabel(f.value), f.message,
        f.examples.map((ex) => `${ex.file} (${ex.literal})`).join('; ')]),
    }
    : {
      header: ['性質', '値', '説明', '場所'],
      rows: list.map((f) => [PROPERTIES[f.property], f.value, f.message, placesCell(f)]),
    };
  return [{ heading: `${id} ${TITLES[id]} (${list.length} 件)`, level: 2 }, table];
});

function blocks(result) {
  const { summary, files, ranking, findings, errors } = result;
  const out = [
    { heading: `${TITLES.T1} (T1、${files.length} ファイル)`, level: 1 },
    {
      header: ['性質', '変数', '直書き', '変数の割合'],
      rows: PROPS.map((p) => [PROPERTIES[p], summary[p].token, summary[p].literal, ratioLabel(summary[p].ratio)]),
    },
    { heading: 'ファイルごと', level: 2 },
    { header: ['ファイル', ...LABELS], rows: files.map((f) => [f.file, ...PROPS.map((p) => ratioCell(f.counts[p]))]) },
    { heading: `${TITLES.T4} (T4、${ranking.length} ファイル)`, level: 1 },
    ranking.length
      ? {
        header: ['順位', 'ファイル', ...LABELS, '合計'],
        rows: ranking.map((r, i) => [i + 1, r.file, ...PROPS.map((p) => r.literal[p]), r.total]),
      }
      : { text: '直書きはありません' },
    { heading: `指摘 (${findings.length} 件)`, level: 1 },
    ...(findings.length ? findingTables(findings) : [{ text: '指摘はありません' }]),
  ];
  if (errors.length) {
    out.push(
      { heading: `読めなかったファイル (${errors.length} 件)`, level: 1 },
      { header: ['ファイル', '理由'], rows: errors.map((e) => [e.file, e.message]) },
    );
  }
  return out;
}

export const formatSourceTable = (result) => renderTable(blocks(result));
export const formatSourceMarkdown = (result) => renderMarkdown(blocks(result));
