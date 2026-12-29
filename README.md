# styleruler

Count the style drift your pages actually render.

サイトを実際にブラウザで開き、画面に出た文字サイズ・行間・色・余白の種類を数えて、
自分で決めた目盛りから外れた値、ほぼ同じだが違う値、ほかのページから浮いているページ、
日本語として読みにくい組み方を、ページと要素まで指します。

AI っぽいかどうかは見ません。見るのは、そのサイトが自分の目盛りを守っているかと、ページ同士がそろっているかだけです。

状態: 開発中 (段2)。設計は [docs/DESIGN.md](docs/DESIGN.md)。

## 使い方 (開発中)

```
styleruler <url|file>... [--sitemap <url>] [--widths 1366,390] [--max-pages 30] [--group-depth <n>] [--delay 3000] [--scale 12,14,16,...] [--baseline <前回の.json>] [--json | --markdown]
```

sitemap のページが `--max-pages` を超えるときは、グループごとに均等に選びます。グループは最初の階層 (`/learn/`) ですが、
最初の階層が言語の接頭辞 (`/ja/`・`/pt-br/` など) なら2階層目まで (`/ja/learn/`) で、言語ごとに均等に回します。
`--group-depth <n>` を付けると言語は見ず、先頭から n 階層までで分けます。

画面だけで測れる観点 (F1 F2 F3 F4 F6 F7 J1 J2 J3 C1 C2 P1) と、ページが読み込んだ CSS のテーマ (CSS 変数) を使う観点
(T2 T3 C3 C4) を判定して ([docs/DESIGN.md](docs/DESIGN.md) §3)、既定は端末の表、`--markdown` は Markdown の表、
`--json` は計測結果に `summary`・`findings`・`groups` を足した JSON で出します。
`findings` は指摘1件ずつ (ページ・幅ごと)、`groups` は同じ観点・同じ値でページ・幅だけが違う指摘を1つにまとめたもので
(F7 は 12px 未満の値ごと)、表はまとめた指摘を1行ずつ出します。

テーマは、各ページ・幅で `<html>` に効いている `--*` の計算値で読み、色 (`theme.colors`、rgb())、文字サイズの目盛り
(`theme.sizes`、名前に text・font・fs・size・leading を含み font-size になる値、px)、長さ (`theme.lengths`、px・rem・em) に分けます。
Tailwind・UnoCSS の内部の値 (`--tw-*`・`--un-*`) は入れません。中を読めないシート (別オリジンで CORS なし、file:// のページの `<link>`) は
`theme.skipped` に URL を残します。テーマに色・文字サイズの定義が無ければ T2 で知らせます。
文字サイズは、テーマに目盛りがあれば T3 (テーマの目盛りに無いサイズ)、無ければ F3 で見ます。
F3 の目盛りは既定で Tailwind の段 (12/14/16/18/20/24/30/36/48/60/72/96/128px)。`--scale` (px、カンマ区切り) を付けると、テーマに目盛りがあっても
その目盛りの F3 で見ます。C3 はテーマの色に無い文字色です。

C4 は、画面に出た文字色 × 背景色の組ごとの WCAG の比で、4.5 未満 (24px 以上か 18.66px 以上の太字は 3 未満) の組を1件ずつ出します。
背景色は祖先を辿って最初の不透明な背景色 (無ければ白) で、透明度のある色は重ねてから比べます。背景画像・グラデーションの上と、
後ろに祖先でない層 (画像・動画・canvas・svg、背景のある要素、位置を決めて置いた `::before`・`::after`) が重なる字は判定せず、
字数を `summary.c4Skipped` に出します。

終了コード: 0 = 指摘なし / 2 = 指摘あり / 1 = 測れなかったページがある

`--baseline <前回の.json>` を付けると、前に `--json` で保存した結果 (基準) と比べ、新しく増えたものを出します (P4)。
比べるのは、サイト全体の値の集合 (文字サイズ・行間・文字色・組み合わせ・サイズ/行間) と指摘のグループで、
どちらも両方にあるページ (URL と幅の組) だけで作り直して比べます。`--json` には
`baseline: {file, added, removed, newGroups, pagesAdded, pagesRemoved}` を足し、表は最後に「基準との比較」の節を出します。

- ページの突き合わせ: http(s) は origin を除いた path+search (ポートが違っても同じページ)。file:// はパスの違いを先頭の1か所の置き換え
  (`/wt/main/` → `/wt/pr/` など) とみなし、いちばん多くのページが一致する置き換えを使います。status 400 以上のページは無いページとして扱います
- 新しい指摘: F1・J3・P1 は同じページ・幅の数が基準より増えたとき、F4 は書体の数が増えたとき、J1 は同じサイズに基準に無かった行間が出たとき。
  ほかは観点と値が基準に無いとき
- 終了コード: 0 = 増えた値も新しい指摘も無い (前からあるずれでは 2 にしない) / 2 = 増えた値か新しい指摘がある /
  1 = 測れなかったページがある・基準のファイルが読めない・基準と同じページが1つも無い

### ソースを数える (画面は開かない)

```
styleruler src <dir> [--min-token-ratio <0〜1>] [--json | --markdown]
```

`<dir>` の下の `.css`・`.scss`・`.astro`・`.vue`・`.svelte`・`.html`・`.jsx`・`.tsx` を読み (`node_modules`・`dist`・`.git`・`build`・`.astro` は除く)、
色・文字サイズ・行間・余白・角丸が、テーマ (CSS 変数・Tailwind のテーマのクラス) で書かれた割合を出します ([docs/DESIGN.md](docs/DESIGN.md) §3 の T1・T4・T5)。

- CSS の宣言は、値が `var(--…)` を含めば変数、`#fff`・`rgb()`・`hsl()`・`white`・`12px`・`1.7`・`calc()` などは直書き。`inherit`・`currentColor`・`transparent`・`auto`・`0` は数えない。
  `border`・`outline`・`font` のまとめ書きの中の色・文字サイズ・行間と、`row-gap`・`column-gap` も数える
- Tailwind のクラス (`class`・`className`・`class:list`・Vue の `:class`。`{…}` の式なら中の文字列を全部) は、
  `text-sm`・`bg-paper` のようなテーマのクラスは変数、`text-[1.0625rem]`・`bg-[#fff]` のような任意値は直書き (`text-[var(--x)]` は変数)。
  `text-<名前>` は、既定のサイズ名か `@theme` の `--text-<名前>` なら文字サイズ、それ以外は色
- T1: 性質ごとの変数の割合 (サイト全体とファイルごと)。T4: 直書きの多いファイルの順位。
  T5: 正規化すると同じか近い直書きの値 (`.85rem` と `0.85rem`、差が 0.5px 未満の `.74rem` と `.76rem`、`#fff` と `white`、ΔE 3 未満の色) と、そのファイル・行

終了コード: 0 = 指摘なし / 2 = T5 があるか、変数の割合が `--min-token-ratio` を下回る性質がある / 1 = 読めない (対象のファイルが無いときも)

## License

MIT
