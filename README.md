# styleruler

Count the style drift your pages actually render.

サイトを実際にブラウザで開き、画面に出た文字サイズ・行間・色・余白の種類を数えて、
自分で決めた目盛りから外れた値、ほぼ同じだが違う値、ほかのページから浮いているページ、
日本語として読みにくい組み方を、ページと要素まで指します。

AI っぽいかどうかは見ません。見るのは、そのサイトが自分の目盛りを守っているかと、ページ同士がそろっているかだけです。

状態: 開発中 (段1)。設計は [docs/DESIGN.md](docs/DESIGN.md)。

## 使い方 (開発中)

```
styleruler <url|file>... [--sitemap <url>] [--widths 1366,390] [--max-pages 30] [--group-depth <n>] [--delay 3000] [--scale 12,14,16,...] [--json | --markdown]
```

sitemap のページが `--max-pages` を超えるときは、グループごとに均等に選びます。グループは最初の階層 (`/learn/`) ですが、
最初の階層が言語の接頭辞 (`/ja/`・`/pt-br/` など) なら2階層目まで (`/ja/learn/`) で、言語ごとに均等に回します。
`--group-depth <n>` を付けると言語は見ず、先頭から n 階層までで分けます。

画面だけで測れる観点 (F1 F2 F3 F4 F6 F7 J1 J2 J3 C1 C2 P1、[docs/DESIGN.md](docs/DESIGN.md) §3) を判定して、
既定は端末の表、`--markdown` は Markdown の表、`--json` は計測結果に `summary`・`findings`・`groups` を足した JSON で出します。
`findings` は指摘1件ずつ (ページ・幅ごと)、`groups` は同じ観点・同じ値でページ・幅だけが違う指摘を1つにまとめたもので
(F7 は 12px 未満の値ごと)、表はまとめた指摘を1行ずつ出します。
F3 の目盛りは既定で Tailwind の段 (12/14/16/18/20/24/30/36/48/60/72/96/128px)。`--scale` (px、カンマ区切り) で差し替えます。

終了コード: 0 = 指摘なし / 2 = 指摘あり / 1 = 測れなかったページがある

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
